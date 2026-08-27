// WebGL 渲染引擎：three.js 场景、相机、光照、雾与渲染循环（方案 §5.1 / §5.3）。
//
// 这一层只管「怎么渲染」，不管「渲染什么」。场景内容由 VoxelWorld 提供，
// 大海、雪山、城市各写一个，共用同一套相机反解与光照映射——
// 这是八个场景不风格漂移的机制保证，和 SVG 时代靠共享材质 token 是同一个道理。
//
// 只在客户端、只在 next/dynamic 之后加载：three 不能进首屏包（§5.5 是硬前提）。

import type { SkyRender } from "@/lib/sky-scene";
import {
  AmbientLight,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from "three";
import { type CameraSetup, cameraSetup } from "./camera";

/**
 * 场景的环境参数。
 *
 * 这几个数**必须逐场景给**，不能沿用大海那一套：它们全都跟"识别物离相机多远"挂钩。
 * 大海的主体是脚下 20 ~ 60 格的水，雾密度 0.0052 在 224 格处吃掉九成正合适；
 * 同一个密度放到雪山上，200 格外的主峰会被吃掉七成——山峰是这个场景的主角，
 * 褪成一团灰就等于没画。阴影取景范围同理，按投影体的实际距离收紧，
 * 放宽一倍等于把阴影贴图的有效分辨率砍掉四分之三。
 */
export interface WorldEnv {
  /** 雾密度（FogExp2）。可见度按 `1 − exp(−(密度 × 距离)²)` 走 */
  fogDensity?: number;
  /**
   * 雾往回拉的那一档地表色。
   *
   * 雾色不能直接用天空的地平线色：那样远处的地表会一路褪成天空色、地平线整条消失，
   * 而参考图里远景虽然被冲淡，仍与天空之间有一道可读的界。
   */
  hazeColor?: string;
  /** 往 hazeColor 拉回多少（再乘光强），0 为纯天空色 */
  hazeMix?: number;
  /** 方向光阴影相机的取景半宽 */
  shadowSpan?: number;
  shadowFar?: number;
  /** 方向光瞄准的深度。让阴影贴图的取景中心落在投影体上 */
  targetZ?: number;
}

/** 一个可挂载到引擎上的场景内容 */
export interface VoxelWorld {
  /** 把内容加进场景。返回的函数负责释放几何与材质 */
  mount(scene: Scene, setup: CameraSetup, aspect: number): () => void;
  /** 每帧推进动效。`t` 为秒。不需要动效的场景可以不实现 */
  animate?(t: number): void;
  /** 光照变化时的额外响应（例如城市窗灯、月光波道） */
  onLight?(render: SkyRender): void;
  /** 雾与阴影的取景参数。缺省是大海那一组 */
  env?: WorldEnv;
  /**
   * 逐时刻的雾密度。给了就覆盖 `env.fogDensity`。
   *
   * 存在的理由只有一个：**晨雾是随时刻变的**（§6 森林一行）。
   * 雾密度不像光色那样能靠材质端表达——它是场景级的一个标量，
   * 而"清晨很浓、正午散尽"这件事只有时刻知道。
   */
  fogDensityAt?(render: SkyRender): number;
}

export interface EngineHandle {
  /**
   * 更新时刻相关的一切：光源方向、光色、雾色。
   * @param scrubbing 时间正被逐帧改写。此时抑制阴影重烘，松手后再结算一次
   */
  setRender(render: SkyRender, scrubbing?: boolean): void;
  /** 视口尺寸变化 */
  resize(width: number, height: number): void;
  /** 开关渲染循环。页面不可见、reduced-motion 静帧时用 */
  setRunning(running: boolean): void;
  /** 立刻渲染一帧（静帧模式下改完光照要手动出图） */
  renderOnce(): void;
  dispose(): void;
}

/** 主光源在天空里的横向视场。与 lib/sky-scene 的 projectCelestial 保持同一口径 */
const VIEW_FOV_DEG = 260;

/** 环境参数缺省值 = 大海那一组（阶段 2R 标定，见 §5.3） */
const DEFAULT_ENV: Required<WorldEnv> = {
  /**
   * 雾密度。
   *
   * 这是画面里唯一的空气透视来源（§3.2 明令不引入后处理），大海的标定点有两个：
   * 100 格处约五成、224 格（网格远端）处约九成。前者让中景开始褪色但仍读得出浪，
   * 后者让远端兜底板与地平线自然接上，不露出一条硬边。
   * 相机压到 7.6 之后同样的距离在画面上被压得更扁，所以密度要比返工前那版
   * （0.0016，配 11 格高的相机）高出三倍多，否则整片海从近到远一个色，平得像张纸。
   */
  fogDensity: 0.0052,
  /** 取 C 版远水实测色，夜里按光强自动收掉 */
  hazeColor: "#4ca4db",
  hazeMix: 0.5,
  // 投影体只有岛与树，取景范围按岛的距离收紧
  shadowSpan: 46,
  shadowFar: 160,
  targetZ: -70,
};

/**
 * 光强单位换算：`π`。
 *
 * three 的漫反射走的是 `BRDF_Lambert = 反照率 / π`，**四路光无一例外**
 * （环境光与半球光同样过这一步）。所以在纸上按"顶面 = 反照率 × 1.31"配好的系数，
 * 落到 three 里实际只有 1.31/π ≈ 0.42——整幅画暗掉三分之二。
 * 第一版就踩在这儿：象牙白的浪冠渲染出来是 #898885 的水泥灰。
 *
 * 把系数统一乘上 π，纸面推导与实际渲染才是同一套数，反照率标定也才对得上。
 */
const LIGHT_UNIT = Math.PI;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 四路光此刻各自的强度权重（未乘 π）。
 *
 * 单独抽成纯函数的理由不是复用，是**口径必须只有一份**：
 * setRender 用它点灯，materialTint 用它反解"这束光有多偏色"。
 * 两处各写一遍的话，改了灯的配比而忘了改钳制，黄昏的雪会悄悄变棕——
 * 而这种偏差在单张截图上看不出来，只有把正午与黄昏并排才发现。
 */
function lightWeights(render: SkyRender) {
  const lit = render.light.intensity;
  /**
   * 夜间总压暗。
   *
   * `light.intensity` 里已经掺进了月光加成——满月时它在半夜也有 0.5 上下，
   * 这个口径对"光是什么颜色、从哪来"是对的，对"整幅画该有多亮"却完全不对：
   * 照它配光，夜景会读成「白天的海配了一张夜空」（第一版就是那样）。
   *
   * 所以另取一条只跟太阳高度角走的 `palette.intensity` 当总闸：
   * 它在半夜是 0.09、天光初现才爬起来。两者相乘之后，
   * 夜间顶面约是正午的 7%（人眼感受约三分之一），而月光的方向与色相仍然保留。
   */
  const dim = 0.1 + 0.9 * render.palette.intensity;
  // 光源沉到地平线以下时方向光要收掉，否则夜里会从水下打上来
  const above = clamp01((render.light.altitude + 2) / 8);
  return {
    dim,
    sun: (0.05 + 0.41 * lit) * above * dim,
    fill: (0.07 + 0.23 * lit) * dim,
    sky: (0.08 + 0.26 * lit) * dim,
    ambient: (0.12 + 0.4 * lit) * dim,
  };
}

const WHITE = new Color(0xffffff);
const mixA = new Color();
const mixB = new Color();

/**
 * 四路光合成后的等效光色（线性空间）。
 *
 * 取的是顶面的口径（四路都吃满）。侧面吃到的天光只有一半，
 * 但染色钳制关心的是**色相偏了多少**而不是绝对亮度，两者的色相差别可以忽略。
 */
function lightMix(render: SkyRender, out: Color): Color {
  const w = lightWeights(render);
  const total = w.sun + w.fill + w.sky + w.ambient || 1;
  out.set(render.light.color).multiplyScalar(w.sun);
  out.add(mixB.set(render.light.color).lerp(WHITE, 0.5).multiplyScalar(w.fill));
  out.add(mixB.set(render.palette.zenith).lerp(WHITE, 0.35).multiplyScalar(w.sky));
  out.add(mixB.copy(WHITE).multiplyScalar(w.ambient));
  return out.multiplyScalar(1 / total);
}

export interface TintSpec {
  /**
   * 允许被环境光染色的上限，按「光色的饱和度」计量，0 ~ 1（§4.4 的 duskTintLimit）。
   *
   * 黄昏光色 #ff9c5e 的饱和度约 0.63，雪取 0.20 就意味着最多只被染到那个程度的三分之一。
   * 岩石可以放开到 0.44（本来就该被夕照染暖），雪与冰压到 0.2 以下（染棕就毁了）。
   */
  duskTintLimit: number;
  /**
   * 夜间冷调。雪、冰需要，岩石不需要。
   *
   * 四路光里环境光是白的且占最大一份，所以夜里雪面会收敛成**中性灰**——
   * 而 §6 要求雪山的夜间表现是"蓝灰雪面"。灰和蓝灰差的不是亮度是色相，
   * 只压暗永远得不到，必须显式往冷色推一把。
   * 传进来的色会先按亮度归一，所以它只改色相、不改明暗。
   */
  nightTint?: string;
  /**
   * 夜间提亮（§4.4 的 nightFloor 在 WebGL 路径的落法）。
   *
   * 夜里总闸把整幅画压到正午的 7% 上下，对水、岩、草是对的，
   * 对冰面不是——§6 明确要求冰川"不把冰面压成黑色"。
   * 0.6 的意思是夜里额外乘 1.6，白天一分不动。
   */
  nightGain?: number;
}

/**
 * 逐材质的染色钳制系数（§4.4）。
 *
 * SVG 路径的 duskTintLimit / nightFloor 走的是 resolveMaterial 里的逐材质解算，
 * WebGL 路径没有那一步——光色是全局的，一乘到底。近白的材质（雪、冰、云、白立面）
 * 因此会在黄昏被整片烤成棕色，正是 §2.5 点名的那个病。
 *
 * 这里把钳制做成**逐 mesh 的一个 uniform**：返回值直接赋给 material.color，
 * 于是拖拽时间时只更新一个颜色、不触碰任何实例数据（§5.3 的硬前提）。
 * 代价是同一场景里染色上限不同的材质必须分 mesh——这不违反 §9 那条
 * 「分 mesh 按投影属性而不是材质」：那条针对的是"每种材质各一个 mesh"（七八个 draw call），
 * 而这里分的是**染色钳制类**，一个场景通常只有两类。
 */
export function materialTint(render: SkyRender, spec: TintSpec, out: Color): Color {
  lightMix(render, mixA);
  const { r, g, b } = mixA;
  const max = Math.max(r, g, b) || 1e-6;
  const chroma = (max - Math.min(r, g, b)) / max;
  const k = chroma > spec.duskTintLimit ? spec.duskTintLimit / chroma : 1;
  // 中性参照取线性亮度：去色但保亮度，于是黄昏该有的暖意还在，只是雪不会变成棕色的雪
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const f = (c: number) => (c > 1e-6 ? (y + (c - y) * k) / c : 1);
  out.setRGB(f(r), f(g), f(b));

  // 天光初现（palette.intensity 约 0.4）之前逐渐把夜间处理加满
  const night = 1 - clamp01(render.palette.intensity / 0.4);
  if (night > 0.01) {
    if (spec.nightTint) {
      mixB.set(spec.nightTint);
      const ty = 0.2126 * mixB.r + 0.7152 * mixB.g + 0.0722 * mixB.b || 1;
      mixB.multiplyScalar(1 / ty);
      out.multiply(mixB.lerp(WHITE, 1 - 0.55 * night));
    }
    if (spec.nightGain) out.multiplyScalar(1 + spec.nightGain * night);
  }
  return out;
}

/**
 * 把屏幕百分比 + 高度角还原成三维光照方向。
 *
 * `projectCelestial` 把天体压成了屏幕坐标，这里要反过来。方位角用的是同一个
 * 260° 视场口径，否则太阳在天上的位置和地表受光面会对不上——
 * 那正是"光从左边来、影子却往左倒"这类穿帮的来源。
 */
function lightDirection(render: SkyRender): [number, number, number] {
  const azimuth = (((render.light.xPct - 50) / 100) * VIEW_FOV_DEG * Math.PI) / 180;
  const altitude = (render.light.altitude * Math.PI) / 180;
  const cosAlt = Math.cos(altitude);
  // 方位角 0 = 正前方（-z），正值偏右
  return [Math.sin(azimuth) * cosAlt, Math.sin(altitude), -Math.cos(azimuth) * cosAlt];
}

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  world: VoxelWorld;
  width: number;
  height: number;
  quality: "full" | "lite";
  /** false 时不跑动效，只在光照变化后出静帧 */
  animate: boolean;
}

export function createEngine({ canvas, world, width, height, quality, animate }: EngineOptions): EngineHandle {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: quality === "full",
    alpha: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(typeof devicePixelRatio === "number" ? devicePixelRatio : 1, 2));
  renderer.setSize(width, height, false);
  // 近景软阴影是 C 版方块"贴在水面上"而不是"浮着"的关键；远景交给雾，不投影
  renderer.shadowMap.enabled = quality === "full";
  renderer.shadowMap.type = PCFSoftShadowMap;

  const env = { ...DEFAULT_ENV, ...world.env };

  const scene = new Scene();
  const fog = new FogExp2(0x9fc4dd, env.fogDensity);
  scene.fog = fog;

  let aspect = width / Math.max(1, height);
  let setup: CameraSetup = cameraSetup(aspect);
  const camera = new PerspectiveCamera(setup.fovDeg, aspect, 0.5, 900);
  camera.position.set(0, setup.height, 0);
  camera.rotation.order = "YXZ";
  camera.rotation.x = setup.pitch;

  /**
   * 四路光，配比是从 C 版参考图**反解**出来的，不是调出来的。
   *
   * 在参考图上量同一种材质的三个面：顶面 1.00 / 正面 0.78 / 侧面 0.68。
   * 关键在正面那个 0.78——正午太阳在画面里（也就是在相机**前方**），
   * 朝向相机的正面根本吃不到直射光，只靠环境光和天光的话最多到 0.3，
   * 也就是返工前那版"顶面惨白、正面墨蓝"的由来。
   * 唯一能把正面抬到 0.78 的是一路来自相机方向的**补光**，
   * 这在风格化渲染里是标准做法，物理上对应"整个天穹的漫射"。
   *
   * 于是四路各司其职（括号内是正午的目标系数，见下面的 PI 换算）：
   *   ambient (0.52)  给所有面一个共同底：正是它决定暗部不塌黑
   *   hemisphere (0.34) 天光。顶面拿满、竖直面拿一半，负责"上亮下暗"，也是唯一带色的一路
   *   sun (0.46)      方向光。只打顶面与背光侧，形体感的唯一来源，也是唯一投影的
   *   fill (0.30)     相机方向补光。把正面从 0.30 抬到 0.78
   * 合成后顶 1.31 / 正 1.03 / 右侧 0.95 / 左侧 0.82，与参考图逐档对得上。
   * 材质反照率就是按"除以 1.31"标定的（见 types.ts 的 albedo3d）——
   * **这两处必须一起改**，动一边就是整幅画曝光失准。
   */
  const sun = new DirectionalLight(0xffffff, 0.46 * LIGHT_UNIT);
  sun.castShadow = quality === "full";
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = env.shadowFar;
  // 取景范围按投影体的实际距离收紧——放宽一倍等于把阴影贴图的
  // 有效分辨率砍掉四分之三，退台边缘立刻出锯齿
  const shadowSpan = env.shadowSpan;
  sun.shadow.camera.left = -shadowSpan;
  sun.shadow.camera.right = shadowSpan;
  sun.shadow.camera.top = shadowSpan;
  sun.shadow.camera.bottom = -shadowSpan;
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  const fill = new DirectionalLight(0xffffff, 0.3 * LIGHT_UNIT);
  // 略偏右上的相机方向：纯正前方会让正面平得没有起伏
  fill.position.set(24, 34, 96);
  scene.add(fill);

  const sky = new HemisphereLight(0x9fc4dd, 0x2a4a63, 0.34 * LIGHT_UNIT);
  scene.add(sky);

  const ambient = new AmbientLight(0xffffff, 0.52 * LIGHT_UNIT);
  scene.add(ambient);

  const unmountWorld = world.mount(scene, setup, aspect);

  /**
   * dev-only 预算读数（方案 §9：draw call ≤ 8、实例 full ≤ 60000 / lite ≤ 20000）。
   *
   * 和 SVG 路径那条 dev 节点数告警是同一个用途：这两个数只有在真机渲染时才拿得到，
   * 靠读代码估算必然算错（视锥裁剪、分环、按材质合并都会改变结果）。
   * 挂在 window 上而不是 console.log，是为了让截图脚本能直接取回来记进 metrics。
   */
  if (process.env.NODE_ENV !== "production") {
    (window as unknown as { __voxelBudget?: unknown }).__voxelBudget = {
      get drawCalls() {
        return renderer.info.render.calls;
      },
      get triangles() {
        return renderer.info.render.triangles;
      },
      get instances() {
        let n = 0;
        scene.traverse((obj) => {
          const count = (obj as { isInstancedMesh?: boolean; count?: number }).isInstancedMesh
            ? ((obj as { count?: number }).count ?? 0)
            : 0;
          n += count;
        });
        return n;
      },
    };
  }

  /**
   * 阴影贴图不逐帧更新。
   *
   * 一张 1024² 的阴影贴图等于把整个场景再画一遍，而太阳一分钟才移动 0.25°，
   * 逐帧重投影纯属浪费。只在光源方向真的转过一点点时才刷新一次。
   * 拖拽时间时光源逐帧在动，这条限流就是帧率不掉的关键。
   */
  renderer.shadowMap.autoUpdate = false;
  let shadowDir = Number.NaN;

  // 预编译着色器。不做的话第一次真正绘制会卡出一个上百毫秒的长帧，
  // 正好撞在用户刚开始拖时间的那一下
  renderer.compile(scene, camera);

  // 复用同一批 Color 实例，避免每次改时间都产生垃圾
  const tmpSun = new Color();
  const tmpSky = new Color();
  const tmpGround = new Color();
  const tmpFog = new Color();
  const tmpWater = new Color();

  let frame = 0;
  let running = false;
  let startedAt = 0;

  const draw = () => {
    renderer.render(scene, camera);
  };

  const loop = (now: number) => {
    if (!running) return;
    if (!startedAt) startedAt = now;
    world.animate?.((now - startedAt) / 1000);
    draw();
    frame = requestAnimationFrame(loop);
  };

  return {
    setRender(render, scrubbing = false) {
      const [dx, dy, dz] = lightDirection(render);
      // 方向光放在很远处：平行光只看方向，距离只影响阴影相机的取景
      sun.position.set(dx * 160, Math.max(6, dy * 160), dz * 160);
      sun.target.position.set(0, 0, env.targetZ);
      const lit = render.light.intensity;
      const w = lightWeights(render);
      tmpSun.set(render.light.color);
      sun.color.copy(tmpSun);
      sun.intensity = w.sun * LIGHT_UNIT;

      // 补光取光色与白的中间值：全用光色会让黄昏的正面也整片橙，
      // 而 §4.4 的 duskTintLimit 管的正是"材质别被环境色吃掉"这件事
      fill.color.copy(tmpSun).lerp(WHITE, 0.5);
      fill.intensity = w.fill * LIGHT_UNIT;

      // 天光的色相要收一半。天顶蓝是饱和的，原样打上去整个场景（连沙子）都发蓝，
      // 而参考图里沙台是暖色的——天光该给的是方向感，不是把画面统一染成一个色
      tmpSky.set(render.palette.zenith).lerp(WHITE, 0.35);
      tmpGround.set(render.palette.groundNear).lerp(WHITE, 0.25);
      sky.color.copy(tmpSky);
      sky.groundColor.copy(tmpGround);
      // 天光与环境光都不跟着强度掉到零：夜里剩下的就是它们，掉零画面直接全黑
      sky.intensity = w.sky * LIGHT_UNIT;
      ambient.intensity = w.ambient * LIGHT_UNIT;

      // 雾色不能直接用天空的地平线色。那样远处的地表会一路褪成天空色，
      // 地平线整条消失；而 C 版的远水虽然被冲淡，仍是明确的蓝（实测 #4ca4db，
      // 天空同处是 #add7f0），两者之间始终有一道可读的界。
      // 所以往地表色方向拉回一半——这也是"地平线那条线"唯一的来源
      tmpFog.set(render.palette.horizon).lerp(tmpWater.set(env.hazeColor), env.hazeMix * lit);
      fog.color.copy(tmpFog);
      if (world.fogDensityAt) fog.density = world.fogDensityAt(render);

      /**
       * 阴影重烘的时机。
       *
       * 一次重烘 = 把整个场景在 1024² 的深度图上再画一遍，实测 30 ~ 80ms。
       * 拖时间时光源逐帧在扫，每帧都烘必然掉出长帧（实测最长 84ms，撞穿 §9 的 32ms 线）。
       * 所以拖拽期一次都不烘——影子暂时停在原方向，肉眼在快速拖动中根本分辨不出——
       * 松手后按精确光向结算一次。这和 SVG 版拖拽期量化材质色是同一套思路。
       */
      const dirKey = Math.round(Math.atan2(dx, dz) * 38) + Math.round(dy * 38) * 1000;
      if (!scrubbing && dirKey !== shadowDir) {
        shadowDir = dirKey;
        renderer.shadowMap.needsUpdate = true;
      }

      world.onLight?.(render);
      if (!running) draw();
    },

    resize(w, h) {
      aspect = w / Math.max(1, h);
      const next = cameraSetup(aspect);
      setup = next;
      renderer.setSize(w, h, false);
      camera.aspect = aspect;
      camera.fov = next.fovDeg;
      camera.position.y = next.height;
      camera.rotation.x = next.pitch;
      camera.updateProjectionMatrix();
      if (!running) draw();
    },

    setRunning(next) {
      if (next === running) return;
      running = next;
      if (next && animate) {
        startedAt = 0;
        frame = requestAnimationFrame(loop);
      } else {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        running = false;
        draw();
      }
    },

    renderOnce: draw,

    dispose() {
      if (frame) cancelAnimationFrame(frame);
      running = false;
      unmountWorld();
      sun.dispose();
      fill.dispose();
      sky.dispose();
      ambient.dispose();
      renderer.dispose();
    },
  };
}
