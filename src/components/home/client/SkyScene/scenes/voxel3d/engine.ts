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

/** 一个可挂载到引擎上的场景内容 */
export interface VoxelWorld {
  /** 把内容加进场景。返回的函数负责释放几何与材质 */
  mount(scene: Scene, setup: CameraSetup, aspect: number): () => void;
  /** 每帧推进动效。`t` 为秒。不需要动效的场景可以不实现 */
  animate?(t: number): void;
  /** 光照变化时的额外响应（例如城市窗灯、月光波道） */
  onLight?(render: SkyRender): void;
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

  const scene = new Scene();
  // 雾密度按「远端网格 168 格处刚好淡到七成」定。第一版给了 0.0042，
  // 中景就糊成一片，海面的层次全被吃掉
  const fog = new FogExp2(0x9fc4dd, 0.0016);
  scene.fog = fog;

  let aspect = width / Math.max(1, height);
  let setup: CameraSetup = cameraSetup(aspect);
  const camera = new PerspectiveCamera(setup.fovDeg, aspect, 0.5, 900);
  camera.position.set(0, setup.height, 0);
  camera.rotation.order = "YXZ";
  camera.rotation.x = setup.pitch;

  // 三路光：方向光给形体，半球光给天光与地面反弹，环境光只兜夜间下限
  const sun = new DirectionalLight(0xffffff, 2.4);
  sun.castShadow = quality === "full";
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 220;
  const shadowSpan = 90;
  sun.shadow.camera.left = -shadowSpan;
  sun.shadow.camera.right = shadowSpan;
  sun.shadow.camera.top = shadowSpan;
  sun.shadow.camera.bottom = -shadowSpan;
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  const sky = new HemisphereLight(0x9fc4dd, 0x2a4a63, 1.1);
  scene.add(sky);

  const ambient = new AmbientLight(0xffffff, 0.12);
  scene.add(ambient);

  const unmountWorld = world.mount(scene, setup, aspect);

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
      sun.target.position.set(0, 0, -70);
      tmpSun.set(render.light.color);
      sun.color.copy(tmpSun);
      // 光源沉到地平线以下时方向光要收掉，否则夜里会从水下打上来
      const above = Math.max(0, Math.min(1, (render.light.altitude + 2) / 8));
      sun.intensity = (0.35 + 2.35 * render.light.intensity) * above;

      tmpSky.set(render.palette.zenith);
      tmpGround.set(render.palette.groundNear);
      sky.color.copy(tmpSky);
      sky.groundColor.copy(tmpGround);
      // 天光不跟着强度掉到零：夜里剩的就是天光，掉零画面直接全黑
      sky.intensity = 0.55 + 1.15 * render.light.intensity;
      ambient.intensity = 0.1 + 0.08 * render.light.intensity;

      tmpFog.set(render.palette.horizon);
      fog.color.copy(tmpFog);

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
      sky.dispose();
      ambient.dispose();
      renderer.dispose();
    },
  };
}
