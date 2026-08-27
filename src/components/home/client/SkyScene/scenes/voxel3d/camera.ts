// 相机反解：由「地平线必须落在视口 HORIZON_PCT」推出机位与俯仰角（方案 §5.2）。
//
// 纯函数模块：不 import three，只做几何。这样它能被测试、被截图脚本复算，
// 也不会把三维引擎拖进任何一条不需要它的引用链。
//
// 为什么这条推导值得单独写一节：地平线的位置是地表与天空之间唯一的硬契约。
// 天空层的雾霭、Hero 遮罩、天体落点全部钉在 HORIZON_PCT = 66%，
// 地平线一旦漂移，整幅画面会从中间裂开。SVG 时代靠 viewBox 的 y 原点补偿，
// 透视相机下更干净：它只跟 FOV 有关，跟宽高比无关。

import { HORIZON_PCT } from "@/lib/sky-scene";

/**
 * 垂直视场角（度）。
 *
 * 这个数和「能不能看到方块的顶面」直接挂钩，值得说明白：
 * 地平线钉在 66% 意味着海只占画面下方 34%，而抬头角只由 FOV 决定
 * （见 horizonPitch）。FOV 越窄，画面底边的俯角就越小，近处的浪就越是"平视"，
 * 只看得到侧面。第一版给了 32°，底边俯角只有 10.7°，海面读成一堵砖墙。
 * 放到 50° 之后底边俯角约 16°，顶面终于占到应有的比例。
 */
export const FOV_DEG = 56;

/**
 * 相机离水面的高度（体素单位，一个方块边长为 1）。
 *
 * 这个数**单独决定了体素的颗粒感**，是本场景最该讲清楚的一条换算。
 *
 * 画面底边打到水面的距离是 `H / tan(down)`，而一格在屏幕上占的高度比例
 * 与距离成反比，于是把两式合起来，底边那一格的屏占比只跟 H 有关：
 *
 *   底边格子屏占比 = tan(down) / (H × 2tan(fov/2))
 *                 = 0.3315 / (H × 1.0634)   （fov 56°、地平线 66% 时）
 *                 = 0.312 / H
 *
 * 也就是说**颗粒大小与分辨率、宽高比全都无关，只由相机高度定**。
 * C 版参考图上量到的近景格子（浪脊上一块白沫）约占画面高的 4.1%，
 * 反解得 H ≈ 7.6，而同一张图上一道大浪的浪幅是 5.3——相机稳稳高于浪尖，
 * 这一组数是自洽的（推导写在 ocean.ts 的 WAVE_AMP 上）。
 *
 * 早先按"近景格子占 7%"反解过一版（H ≈ 4.5），那是把两块同高并排的格子
 * 误当成一块量的。相机压那么低之后浪幅只能给到 3.4，画面上的浪只有参考图的一半高，
 * 而且浪谷全被最近那道浪挡住——参考图的浪谷是大片可见的深蓝，
 * 那正是画面里最重的那一档颜色，丢了它整片海会一起泛白。
 *
 * 改这个数等于改整幅画的颗粒，改完必须重跑截图比对。
 */
export const CAMERA_HEIGHT = 7.6;

/**
 * 相机俯仰角（弧度，正值为抬头）。
 *
 * 推导：相机空间里，偏离视轴 φ 的方向投影到 NDC 的 y = tan(φ) / tan(fov/2)。
 * 地平线是水平方向的无穷远点，抬头 a 度时它落在视轴下方 a 处，于是
 *   NDC_y = −tan(a) / tan(fov/2)
 * 而屏幕上从顶部数的比例 h 与 NDC 的关系是 NDC_y = 1 − 2h，代入即得下式。
 *
 * 注意结果**不含 aspect**：所以视口宽高比怎么变，地平线都在原地不动。
 */
export function horizonPitch(fovDeg = FOV_DEG, horizonPct = HORIZON_PCT): number {
  const h = horizonPct / 100;
  return Math.atan((2 * h - 1) * Math.tan((fovDeg * Math.PI) / 360));
}

/** 视锥在距离 z（正数）处的半宽 */
export function frustumHalfWidth(distance: number, aspect: number, fovDeg = FOV_DEG): number {
  return distance * aspect * Math.tan((fovDeg * Math.PI) / 360);
}

/**
 * 画面底边射线打到水面的距离。
 *
 * 底边对应视轴下方 fov/2，叠加抬头角 a 之后，射线相对水平面的俯角是 fov/2 − a；
 * 相机高 H，于是交点距离 H / tan(fov/2 − a)。
 * 这就是「最近的一格水在多远」，体素网格的近端边界由它定。
 */
export function nearWaterDistance(height = CAMERA_HEIGHT, fovDeg = FOV_DEG, horizonPct = HORIZON_PCT): number {
  const down = (fovDeg * Math.PI) / 360 - horizonPitch(fovDeg, horizonPct);
  // 抬头角大于半视场时底边也在地平线以上，此时画面里没有水，返回一个大数兜底
  return down <= 1e-4 ? 1e6 : height / Math.tan(down);
}

/** 竖屏（宽高比 < 0.9）的一组机位参数 */
export const PORTRAIT_ASPECT = 0.9;

/**
 * 竖屏相机。
 *
 * 竖屏的水平视野天然很窄，同样高度下画面里只剩一条窄缝的海，识别物摆不下。
 * 解法与 §7.2 方案一同构：把相机抬高、视场放宽，等于换一张更高的画布，
 * 而地平线仍由同一条 horizonPitch 钉在 66%，对齐机制一行不改。
 */
export const PORTRAIT_FOV_DEG = 68;
/**
 * 竖屏相机高度。同一条换算，只是 fov 68° 下系数变成 `0.297 / H`：
 * 8.2 对应近景格子占画面高 3.6%，比横屏细一档——正是 §7.2 要求的
 * 「竖屏降一档颗粒」，而不是把同一份画面裁窄。
 */
export const PORTRAIT_CAMERA_HEIGHT = 8.2;

export interface CameraSetup {
  portrait: boolean;
  fovDeg: number;
  height: number;
  /** 弧度，正值抬头 */
  pitch: number;
  /** 画面底边水面距离，体素网格近端边界 */
  nearWater: number;
}

export function cameraSetup(aspect: number): CameraSetup {
  const portrait = aspect < PORTRAIT_ASPECT;
  const fovDeg = portrait ? PORTRAIT_FOV_DEG : FOV_DEG;
  const height = portrait ? PORTRAIT_CAMERA_HEIGHT : CAMERA_HEIGHT;
  return {
    portrait,
    fovDeg,
    height,
    pitch: horizonPitch(fovDeg),
    nearWater: nearWaterDistance(height, fovDeg),
  };
}
