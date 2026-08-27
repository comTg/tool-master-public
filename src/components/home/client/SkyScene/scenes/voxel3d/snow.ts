// 雪山的三维体素世界（方案阶段 3 · VOX-03）。
//
// 构图按 §6：**两侧主峰、中央低山口、前景雪原**。三条脊线分别落在
// 120 / 175 / 280 格处，靠雾拉开纵深；中央那道口子是给 Hero 让位的，不是省事。
//
// 与大海的结构差异只有一处，但它决定了整个文件的形状：
// 大海的主体在脚下 20 ~ 60 格，雪山的主体在 100 ~ 300 格。
// 于是**同一套相机下，"多高才算高"完全换了一个量级**——
// 山高必须按屏幕占比反解，不能照着"比浪高几倍"去给：
//
//   高出地平线的屏占比 = 高度 / (距离 × 2tan(fov/2)) = 高度 / (距离 × 1.063)
//   低于地平线的屏占比 = 相机高 / 距离 / 1.063     （地面退到多远看起来在哪）
//
// 主峰 82 格 @175 → 高出地平线 44%（画面 22% 处）；中央山口 4.4 格 @120 → 3.4%（62.6% 处）。
// 后者是硬指标：§4.1 的 Hero 安全区下沿在画面 60%，地平线在 66%，
// 也就是说中央的山只有 6% 的余量，任何"看着挺好"的加高都会怼到主标题上。
//
// 三处第一版踩过的坑记在这里，抄这个文件做别的场景时不必再翻一遍：
//
// 1. **高斯包络画不出山，只能画出馒头。** 钟形函数的顶部曲率是连续的，
//    横向用它、纵深也用 smoothstep，两个方向都是圆的，合起来必然是一个穹顶。
//    山峰的辨识特征是**直的斜边**，所以两个方向都换成线性锥形（见 cone / ridgeDepth）。
// 2. **雪原起伏给小了会读成一块白瓷砖地板。** 第一版给 ±2 格，
//    在 40 格处只有 4.7% 的屏幕起伏，画面下四分之一是一整片同色。
//    §4.1 那条「单一同色块连续可见高度 ≤ 12%」就是冲着这个来的。
//    抬到 ±4.5 格之后同一片地面上有了明暗，但近端必须抹平，理由同大海的 nearCalm。
// 3. **雪必须单独钳制染色。** WebGL 路径的光色是全局的、一乘到底，
//    近白的反照率会在黄昏被整片烤成棕色（§2.5 点名的病）。
//    所以雪/冰与岩石分成两个 mesh，各挂一份 materialTint。

import type { SkyRender } from "@/lib/sky-scene";
import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  InstancedMesh,
  type InstancedMesh as InstancedMeshType,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  type Scene,
  Vector3,
} from "three";
import type { MaterialId } from "../voxel/types";
import { type CameraSetup, frustumHalfWidth } from "./camera";
import { type VoxelWorld, type WorldEnv, materialTint } from "./engine";
import {
  type GroundCell,
  type GroundRow,
  type GroundSpec,
  buildGroundRows,
  countCells,
  writeGroundRows,
} from "./ground";
import { chamferBox } from "./roundedBox";
import {
  BEVEL,
  BOX_XZ,
  BOX_Y,
  TOP_OFFSET,
  type Voxel,
  albedoOf,
  buildVoxelMesh,
  clamp01,
  ridgeNoise,
  smoothstep,
  valueNoise,
} from "./voxels";

/** 高度量化步长。与大海同口径，两个场景的颗粒感才对得上（§4.2） */
const Y_STEP = 0.7;

/** 网格远端。之外由兜底雪原板 + 雾接管 */
const Z_FAR = 360;

/** 主峰高度（世界单位）。屏占比换算见文件头 */
const MAIN_H = 82;

const quant = (h: number) => Math.round(h / Y_STEP) * Y_STEP;

/**
 * 锥形：`c` 处为 1，`w` 外为 0，斜边是**直的**。
 *
 * 幂次 0.85 只把斜边压得略微外凸一点点（山脚比山腰宽），
 * 给到 0.5 以上就又变回穹顶了——这是本场景第一版翻车的地方。
 */
const cone = (v: number, c: number, w: number) => clamp01(1 - Math.abs(v - c) / w) ** 0.85;

// ---------------------------------------------------------------------------
// 山体
// ---------------------------------------------------------------------------

interface Ridge {
  /** 脊线距离（格） */
  crest: number;
  /** 山脚到脊线的水平距离。它与高度之比就是前坡坡度 */
  front: number;
  /** 脊线往后落到 25% 高度的距离 */
  back: number;
  height: number;
  /**
   * 横向轮廓，返回 0 ~ 1。
   *
   * 入参 `u` 是 x 归一到**主脊处视锥半宽**的结果，不是世界坐标。
   * 这一步是构图能跨宽高比复用的关键：竖屏在 175 格处只看得到 54 格宽，
   * 按世界坐标摆峰会让两座主峰整个跑出画面，按 u 摆则始终落在屏幕 80% / 20% 处。
   * 而噪声用**世界坐标**喂，所以岩体的碎法不随视口缩放——两者刻意分开。
   */
  profile: (u: number, x: number) => number;
}

/**
 * 三条脊线。
 *
 * **竖屏要单独一组横向参数**，这是 §7.2 那条"竖屏降一档颗粒 + 收 inset"在本场景的落法。
 * 竖屏在主脊 175 格处只看得到 54 格宽（横屏 2:1 是 186 格），
 * 横屏那组把主峰摆在 u=0.60，换到竖屏就是两座峰几乎贴着画面中线——
 * 画出来是一条窄峡谷，中央山口整个被吃掉，Hero 文案两侧全是白墙。
 * 把峰推到 u=0.86 并把山口压得更宽之后，竖屏读到的仍是"两侧主峰 + 中央山口"。
 */
function ridges(portrait: boolean): readonly Ridge[] {
  const peakU = portrait ? 0.86 : 0.6;
  const passLow = portrait ? 0.14 : 0.22;
  return [
    {
      // 前山丘：横贯画面的一道低丘，中央压低给 Hero 让位
      crest: 120,
      front: 40,
      back: 36,
      height: 20,
      profile: (u, x) =>
        (passLow + (1 - passLow) * smoothstep(0.3, 0.86, Math.abs(u))) * (0.82 + 0.36 * ridgeNoise(x, 120, 26)),
    },
    {
      /**
       * 主峰：**只在两侧存在**。
       *
       * 两个锥形而不是一个宽包络：宽包络给出的是"一整片高原"，
       * 而参考语言里的主峰是一座一座的，峰与峰之间要能看到后面的远山。
       * 横屏 0.60 / 0.99 换算成屏幕是 80% 与 99.5%，都在 Hero 安全区之外。
       * 左右不对称（左峰乘 0.93）是刻意的：完全镜像的两座峰一眼看出是复制的。
       */
      crest: 175,
      front: 72,
      back: 56,
      height: MAIN_H,
      profile: (u, x) => {
        const a = Math.abs(u);
        const twin = Math.max(0.98 * cone(a, peakU, 0.31), 0.66 * cone(a, peakU + 0.39, 0.24));
        const lean = u < 0 ? 0.93 : 1;
        // 噪声只有 ±0.13：给多了主峰会被啃成一排小丘，锥形就白用了
        return twin * lean * (0.87 + 0.26 * ridgeNoise(x + 61, 175, 34));
      },
    },
    {
      // 远山：连绵一片，中央压低是为了从山口里露出一层更远的山影。
      // 280 格处雾已吃掉 55%，属于 §4.1 允许进入安全区的"低对比远景"
      crest: 280,
      front: 88,
      back: 66,
      height: 68,
      profile: (u, x) =>
        (passLow + 0.12 + (0.88 - passLow) * smoothstep(0.2, 0.94, Math.abs(u))) *
        (0.78 + 0.44 * ridgeNoise(x + 211, 280, 44)),
    },
  ];
}

/**
 * 一条脊线在距离 d 处的高度占比。**线性**斜坡，不是 smoothstep。
 *
 * 背坡不掉到 0（只落到 25%），否则两条脊线之间会露出一条通到雪原的沟，
 * 画面上是一道横贯的亮带。让它留个底，后一条脊的前坡用 `max` 接上去就看不出接缝。
 */
function ridgeDepth(d: number, r: Ridge): number {
  if (d <= r.crest - r.front) return 0;
  if (d < r.crest) return (d - (r.crest - r.front)) / r.front;
  return 1 - 0.75 * clamp01((d - r.crest) / r.back);
}

/**
 * 雪原起伏：±4.5 格的风吹雪垄，近端抹平。
 *
 * 近端抹平的理由和大海的 nearCalm 一样：画面底边打到地面只有 21 格，
 * 更近的起伏只有在冒出底边时才入画，而那种格子的屏占比是中景的三四倍——
 * 一块雪就糊掉画面左下角三分之一。12 格以内全平、30 格外满幅。
 */
function snowDrift(x: number, z: number): number {
  const fade = smoothstep(12, 30, Math.abs(z));
  return ((ridgeNoise(x, z, 32) - 0.5) * 6.4 + (valueNoise(x * 1.5, z * 1.5, 11) - 0.5) * 2.2) * fade;
}

// ---------------------------------------------------------------------------
// 环境
// ---------------------------------------------------------------------------

const ENV: WorldEnv = {
  /**
   * 雾密度按**主峰要留多少细节**反解，不能沿用大海那条 0.0052。
   *
   * 可见度 `1 − exp(−(密度 × 距离)²)`：0.0034 在主脊 175 格处吃掉 31%、
   * 远山 280 格处 60%、网格远端 360 格处 78%。三档拉开就是 §4.3 要的大气纵深。
   * 照大海那条 0.0052 走，主峰会被吃掉 57%——山峰是这个场景的主角，褪成一团灰等于没画。
   */
  fogDensity: 0.0034,
  /** 远雪的那一档冷调。雾色不能纯用天空色，否则雪线与天空之间那道界会整条消失 */
  hazeColor: "#c9dbec",
  hazeMix: 0.42,
  // 投影体只有前景那几块雪岩，取景范围按它们的距离收紧
  shadowSpan: 40,
  shadowFar: 130,
  targetZ: -38,
};

/** 雪与冰：染色上限压到最低一档，夜里往蓝灰推（§6 的"蓝灰雪面"） */
const SNOW_TINT = { duskTintLimit: 0.2, nightTint: "#93b6de" };
/** 岩石本来就该被夕照染暖，上限放开一倍多；夜里不额外加冷调 */
const ROCK_TINT = { duskTintLimit: 0.44 };

const isSnow = (id: MaterialId) => id === "snow" || id === "ice" || id === "iceDeep";

/**
 * 前景雪岩。
 *
 * 它不是装饰，承担两件别处拿不到的事：
 *   1. **唯一的投影体**。雪山的山体离相机 100 格以上，落在阴影相机取景之外
 *      （硬要覆盖就得把 shadowSpan 放到 300，等于把阴影贴图的有效分辨率砍掉两个数量级）。
 *      没有近景投影，§4.3 的"软阴影"这条就完全没兑现。
 *   2. **近景颗粒的参照物**。整片雪原是缓丘，画面下三分之一没有任何有棱角的东西，
 *      体素感全靠接缝，读起来偏软。
 *
 * 高度按 §4.1 那条「单一同色块的连续可见高度 ≤ 视口 12%」反解：
 * 30 格处一格占 3.1%，所以露出水面的部分不超过四格。
 */
function buildOutcrop(cx: number, cz: number, radius: number, seed: number, baseY: number): Voxel[] {
  const out: Voxel[] = [];
  const rise = 0.9;
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      const d = Math.max(Math.abs(dx), Math.abs(dz));
      if (d > radius) continue;
      const wobble = Math.sin(dx * 1.1 + dz * 0.7 + seed) * 0.55 + Math.sin(dx * 0.6 - dz * 1.5 + seed * 2) * 0.4;
      const y = quant(baseY + (radius - d) * rise + wobble);
      if (y <= baseY + 0.2) continue;
      // 雪线在方块世界里就是"高处给雪、迎风的棱给岩"：顶上积雪，靠中心的陡棱露岩
      const material: MaterialId = d <= 1 && y > baseY + radius * rise * 0.5 ? "rockDark" : "snow";
      out.push({ x: cx + dx, y, z: cz + dz, depth: y - baseY + 1.8, material, ao: 1 - 0.05 * Math.max(0, 2 - d) });
    }
  }
  return out;
}

export function createSnowWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];
  /** 按染色钳制类分的两组材质。时刻一变只改这几个 material.color，不碰实例 */
  let snowMaterials: MeshLambertMaterial[] = [];
  let rockMaterials: MeshLambertMaterial[] = [];

  /** 日照金山：山脊上一层加性亮块，颜色逐帧改，位置永不动 */
  let alpenMesh: InstancedMeshType | null = null;
  let alpenAt: Float32Array = new Float32Array(0);
  let alpenSpan = 1;
  /** 强度与色相由 onLight 存下来，animate 每帧只做"扫到哪里了" */
  let alpenStrength = 0;
  const alpenColor = new Color(0xffb27a);
  const tmpColor = new Color();
  let lastT = 0;

  /**
   * 日照金山的扫过周期（秒）。
   *
   * 90 秒一趟是按"一瞥能感受到在动"定的，和云漂移（96 ~ 161s）同一个口径：
   * 实机反馈过一次"云不动"，根因是 10px/s 在 2 秒帧差里只改动 1.6% 的像素。
   * 这里亮带宽度约占画宽三成，90 秒走完全宽 → 约 22px/s @2048，同量级。
   */
  const ALPEN_PERIOD = 90;

  const paintAlpen = (t: number) => {
    if (!alpenMesh) return;
    lastT = t;
    const visible = alpenStrength > 0.02;
    alpenMesh.visible = visible;
    if (!visible) return;
    const n = alpenAt.length / 4;
    // 亮带中心从左扫到右，再从头开始。边缘用高斯淡出——硬边会让"日照"读成一块贴上去的色片
    const sweep = -alpenSpan + ((t / ALPEN_PERIOD) % 1) * 2 * alpenSpan;
    const width = alpenSpan * 0.55;
    for (let i = 0; i < n; i++) {
      const x = alpenAt[i * 4];
      // rel 是这一格在山脊上的相对高度：高处先亮、久亮，与真实的日照金山一致
      const rel = alpenAt[i * 4 + 3];
      const band = Math.exp(-(((x - sweep) / width) ** 2));
      tmpColor.copy(alpenColor).multiplyScalar(alpenStrength * band * (0.35 + 0.65 * rel));
      alpenMesh.setColorAt(i, tmpColor);
    }
    if (alpenMesh.instanceColor) alpenMesh.instanceColor.needsUpdate = true;
  };

  return {
    env: ENV,

    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      // 主脊处的视锥半宽。整幅构图都按它归一，见 Ridge.profile
      const RIDGE_SET = ridges(setup.portrait);
      const halfMain = frustumHalfWidth(RIDGE_SET[1].crest, aspect, setup.fovDeg);

      const mountains = (x: number, z: number): number => {
        const d = -z;
        let h = 0;
        for (const r of RIDGE_SET) {
          const depth = ridgeDepth(d, r);
          if (depth <= 0) continue;
          h = Math.max(h, r.height * clamp01(r.profile(x / halfMain, x)) * depth);
        }
        return h;
      };

      const spec: GroundSpec = {
        rings: lite
          ? [
              { from: 0, to: 104, step: 2, slab: 3 },
              { from: 104, to: 220, step: 6, slab: 8 },
              { from: 220, to: Z_FAR, step: 8, slab: 10 },
            ]
          : [
              { from: 0, to: 62, step: 1, slab: 2 },
              { from: 62, to: 104, step: 2, slab: 3 },
              { from: 104, to: 150, step: 4, slab: 6 },
              { from: 150, to: 220, step: 5, slab: 8 },
              { from: 220, to: Z_FAR, step: 6, slab: 9 },
            ],
        // 山体一格之间能落差六七个单位，固定 slab 会在陡坡上露出一条透到天空的缝
        fillDrops: true,
        height(x, z) {
          return quant(Math.max(snowDrift(x, z), mountains(x, z)));
        },
        material(cell: GroundCell) {
          const top = cell.top;
          const rel = top / MAIN_H;
          // 坡度按"与更矮邻居的落差 ÷ 格宽"算，也就是 tan(坡角)
          const steep = (top - Math.min(cell.front, cell.left, cell.right)) / cell.step;

          /**
           * 先分清"这一格是山还是雪原"，两者的材质规则完全不同。
           *
           * 少了这一刀，雪线那套规则会把整片雪原也算成"低海拔"，
           * 于是画面下半部整片变成深灰岩——第二版就是这么翻车的，
           * 而它在山上看起来是对的，只有连着雪原一起看才发现。
           */
          if (mountains(cell.x, cell.z) < 5) {
            /**
             * 雪原上的冻湖。整片纯雪会读成一张白纸——和山上的岩层带是同一个目的：
             * 让大面积同色里有可读的层次。
             *
             * 特征尺度必须给大（26 格）：给 15 时画面下四分之一散着十来块青斑，
             * 读成"雪地上撒了糖纸"。给大之后是两三片能一眼认出形状的冻湖。
             */
            return valueNoise(cell.x + 37, cell.z - 19, 26) > 0.84 ? "ice" : "snow";
          }

          /**
           * 雪线是这个场景最难配的一条规则，第一版整座山都成了裸岩，值得写清楚为什么。
           *
           * 直觉写法是"陡坡挂不住雪"，判据取坡度。但**主峰的前坡坡度是恒定的**
           * （高 82 / 前坡 72 = 1.14，每一格都一样），于是任何单一阈值的效果都是
           * 整片全岩或整片全雪——第一版取 0.82，主峰从山脚到峰顶全是深灰岩。
           *
           * 所以主判据必须是**高度 + 斑块噪声**，坡度只当修正项：
           *   - `cover` 是雪线，**按绝对高度**给（2 ~ 24 格）而不是按占主峰的比例：
           *     按比例给会让 20 格高的前山丘整座落在"低海拔"里，全变成岩；
           *   - `rough` 是岩体的斑块（特征 17 格 ≈ 三四格宽的一块），
           *     它决定"这一块是岩还是雪"，于是雪与岩交错成有机的岩肋；
           *   - 陡处再多露一点岩。
           * 山顶（rel > 0.72）一律积雪：雪冠是雪山最强的辨识特征，不能被噪声吃掉。
           */
          if (rel <= 0.72) {
            const cover = smoothstep(2, 24, top);
            const rough = valueNoise(cell.x, cell.z, 17);
            if (rough > 0.3 + 0.7 * cover - 0.2 * clamp01(steep - 0.9)) return "rockDark";

            /**
             * 沉积岩带。用 `sin(高度)` 而不是噪声给主周期：岩层是**水平**的，
             * 同一高度上应当连成一条横贯山体的带子，噪声只负责把边缘啃碎。
             */
            if (rel > 0.26) {
              const band = Math.sin(top * 0.4) + 1.7 * (valueNoise(cell.x, cell.z, 22) - 0.5);
              if (band > 0.82) return "rockCool";
            }

            /**
             * 冰河。判据是"比左右两侧矮"——山谷线天然连续，
             * 而按噪声撒冰会得到一地互不相干的蓝斑（阶段 2R 在白沫上验过同一件事）。
             */
            const gully = (cell.left + cell.right) / 2 - top;
            if (rel > 0.2 && rel < 0.54 && gully > 0.5 * cell.step) return "ice";
          }

          return "snow";
        },
      };

      const tanDown = Math.tan((setup.fovDeg * Math.PI) / 360 - setup.pitch);
      // 近端起伏已被 snowDrift 抹平，所以起点就是"底边射线打到基准面"的距离
      const zNear = Math.max(3, Math.floor(setup.height / tanDown) - 3);
      const rows = buildGroundRows(spec, setup, aspect, zNear);
      const cells = countCells(rows);

      /**
       * 地形分成雪与岩两个 mesh。
       *
       * 分的依据是**染色钳制类**（§4.4 的 duskTintLimit），不是材质本身：
       * 雪的上限 0.20、岩石 0.44，而钳制在 WebGL 路径下是逐 mesh 的一个 uniform。
       * 不分的话黄昏时整座山（雪、岩一起）被烤成同一个棕色，
       * §2.5 点名的"黄昏全局棕橙过强"原样复现。
       *
       * 两个 mesh 都不投影：一次阴影重烘等于把所有 castShadow 的实例在深度图上再画一遍，
       * 一万多个实例丢进去一次就是几十毫秒，正好撞穿 §9 的 32ms 线（阶段 2R 的原话）。
       * 山体自投影的效果本来就由逐实例 AO 表达了；真正需要投影的是前景雪岩。
       */
      const geo = chamferBox(BEVEL);
      const makeTerrain = (accept: (id: MaterialId) => boolean, presampled: boolean) => {
        const material = new MeshLambertMaterial({ color: 0xffffff });
        const mesh = new InstancedMesh(geo, material, cells);
        mesh.castShadow = false;
        mesh.receiveShadow = quality === "full";
        writeGroundRows(mesh, rows, spec, 0, { accept, presampled });
        scene.add(mesh);
        meshes.push(mesh);
        return material;
      };
      snowMaterials = [makeTerrain(isSnow, false)];
      rockMaterials = [makeTerrain((id) => !isSnow(id), true)];

      // --- 前景雪岩：本场景唯一的投影体 ---
      const outcrops: Voxel[] = [];
      const spot = (d: number, side: number, frac: number, radius: number, seed: number) => {
        const x = Math.round(side * frustumHalfWidth(d, aspect, setup.fovDeg) * frac);
        outcrops.push(...buildOutcrop(x, -d, radius, seed, quant(snowDrift(x, -d))));
      };
      spot(38, -1, 0.7, 4, 5);
      spot(30, 1, 0.84, 3, 11);
      if (!lite) {
        spot(56, -1, 0.4, 5, 3);
        spot(48, 1, 0.52, 4, 17);
      }
      const rockLambert = new MeshLambertMaterial({ color: 0xffffff });
      const snowLambert = new MeshLambertMaterial({ color: 0xffffff });
      for (const [material, accept] of [
        [snowLambert, isSnow] as const,
        [rockLambert, (id: MaterialId) => !isSnow(id)] as const,
      ]) {
        const mesh = buildVoxelMesh(
          outcrops.filter((v) => accept(v.material)),
          material,
          { castShadow: quality === "full", receiveShadow: quality === "full" },
        );
        scene.add(mesh);
        meshes.push(mesh);
      }
      snowMaterials.push(snowLambert);
      rockMaterials.push(rockLambert);

      // --- 日照金山 ---
      /**
       * 只取山脊：`top >= back && top >= front` 是"沿深度方向的局部极大"，
       * 也就是从相机看过去这一列的最高点。整座山都点亮会变成一团发光的糖，
       * 而日照金山的辨识特征恰恰是**只有脊线那一条亮**。
       */
      const caps: number[] = [];
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        if (row.z < RIDGE_SET[0].crest) continue;
        const prev = rows[r - 1];
        const next = rows[r + 1];
        for (let i = 0; i < row.h.length; i++) {
          const top = row.h[i];
          const rel = top / MAIN_H;
          if (rel < 0.34) continue;
          const x = row.x0 + i * row.step;
          const front = prev ? pickAt(prev, x, top) : top;
          const back = next ? pickAt(next, x, top) : top;
          if (top < back || top < front) continue;
          caps.push(x, top, -row.z, clamp01((rel - 0.34) / 0.5), row.step);
        }
      }
      const capCount = Math.floor(caps.length / 5);
      alpenAt = new Float32Array(capCount * 4);
      alpenSpan = 1;
      alpenMesh = new InstancedMesh(
        geo,
        // 加性混合 + 不写深度：这一层只往画面里加光，不参与遮挡。
        // 写深度会让它把身后的天空挡掉，脊线上多出一圈方方正正的暗边
        new MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: AdditiveBlending, depthWrite: false }),
        Math.max(1, capCount),
      );
      alpenMesh.count = capCount;
      {
        const matrix = new Matrix4();
        const quat = new Quaternion();
        const pos = new Vector3();
        const box = new Vector3();
        for (let i = 0; i < capCount; i++) {
          const x = caps[i * 5];
          const y = caps[i * 5 + 1];
          const z = caps[i * 5 + 2];
          const rel = caps[i * 5 + 3];
          const step = caps[i * 5 + 4];
          alpenAt[i * 4] = x;
          alpenAt[i * 4 + 1] = y;
          alpenAt[i * 4 + 2] = z;
          alpenAt[i * 4 + 3] = rel;
          alpenSpan = Math.max(alpenSpan, Math.abs(x));
          // 只盖住脊线顶面那一薄层：给满格厚会把整面坡都点亮
          const thickness = 0.34 * step;
          box.set(step * BOX_XZ, thickness * BOX_Y, step * BOX_XZ);
          pos.set(x, y + 0.06 - thickness * BOX_Y * TOP_OFFSET, z);
          matrix.compose(pos, quat, box);
          alpenMesh.setMatrixAt(i, matrix);
        }
        alpenMesh.instanceMatrix.needsUpdate = true;
      }
      paintAlpen(0);
      scene.add(alpenMesh);
      meshes.push(alpenMesh);

      // --- 远端兜底雪原 ---
      // 网格之外还有一大片雪。这块板子贴着雪原基准面，交给雾淡出到地平线色；
      // Z_FAR 处雾已经吃掉八成，所以它在画面上只是地平线下那条很窄的带子
      const farMat = new MeshLambertMaterial({ color: new Color(albedoOf("snow")) });
      const far = new InstancedMesh(new BoxGeometry(9000, 1, 4000), farMat, 1);
      const m = new Matrix4();
      m.compose(new Vector3(0, -0.5, -Z_FAR - 2000), new Quaternion(), new Vector3(1, 1, 1));
      far.setMatrixAt(0, m);
      far.instanceMatrix.needsUpdate = true;
      scene.add(far);
      meshes.push(far);
      snowMaterials.push(farMat);

      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh);
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((mat) => mat.dispose());
          mesh.dispose();
        }
        meshes = [];
        snowMaterials = [];
        rockMaterials = [];
        alpenMesh = null;
        alpenAt = new Float32Array(0);
      };
    },

    animate(t: number) {
      // 地形一格都不动（§8：地形主体不做整体浮动），逐帧只重涂日照金山那一层
      if (alpenStrength > 0.02) paintAlpen(t);
    },

    onLight(render: SkyRender) {
      // 逐材质的染色钳制：一个 mesh 一个 uniform，不触碰任何实例数据（§5.3）
      for (const material of snowMaterials) materialTint(render, SNOW_TINT, material.color);
      for (const material of rockMaterials) materialTint(render, ROCK_TINT, material.color);

      /**
       * 日照金山只有太阳给得起，所以乘 `(1 - moonWeight)` 而不是写 if——
       * SkyRender 那一头刻意把日月做成了平滑加权，用 if 会把曲线打回布尔跳变，
       * 黄昏那几分钟会看到金光"啪"地消失。
       *
       * 高度角窗口取 -3.5° ~ 12.5°（峰值 4.5°）：日照金山是太阳擦着地平线时的现象，
       * 太阳一升高，山脊与山谷受光就一样了，那道金边自然该消失。
       */
      const low = Math.max(0, 1 - Math.abs(render.light.altitude - 4.5) / 8);
      alpenStrength = (1 - render.light.moonWeight) * low * 1.15;
      // 色相取光色往橙金推一档。纯用光色的话正午前后会变成白光，读不出"金"
      alpenColor.set(render.light.color).lerp(new Color(0xff9a45), 0.45);
      paintAlpen(lastT);
    },
  };
}

/** 在另一行里按 x 取高度。跨环时格宽不同，取最近的那一格即可 */
function pickAt(row: GroundRow, x: number, fallback: number): number {
  const i = Math.round((x - row.x0) / row.step);
  return i >= 0 && i < row.h.length ? row.h[i] : fallback;
}
