// 拖拽天体 → 反解出一个「虚拟时刻」。
//
// 交互语义是**固定轨道**：天体只能沿它当天真实的轨迹滑动，拖拽实际改变的是时间，
// 而不是把天体钉到任意坐标。这么定的理由不是偷懒，而是它让整个场景永远自洽——
// 反解出时刻 t 之后，太阳位置、月亮位置、月相、作息时间全部由同一个 t 推出，
// 于是日月交替是**自然发生**的：太阳被拖到地平线下，天就黑，月亮就从它该在的位置升起，
// 没有任何一处需要写"现在该换成月亮了"。
//
// 为什么用数值搜索而不是解析求逆：projectCelestial 里有 clamp、cos(alt) 横向收拢和
// 方位角折算，解析逆变换分支多、且在极区退化；而 celestial.ts 里一次位置计算只有
// 几十次三角运算，一帧里跑两百次也远低于一次 React 重渲染的成本，不值得为此增加复杂度。
//
// 除了「屏幕点 → 时刻」的反解，这里还有它的兜底：isStrandedAt / findRescueTime。
// 固定轨道语义有一个死角——把太阳拖到地平线下深处、而月亮恰好也不在天上时松手，
// 画面上就没有任何可抓的东西了。救援函数负责找回最近的"天上有天体"的时刻。
//
// 纯函数模块：无 React、无 DOM、不读当前时间。

import { type GeoPoint, getMoonPosition, getSunPosition } from "./celestial";
import {
  type CelestialKind,
  HANDLE_MIN_OPACITY,
  moonLayerOpacity,
  projectCelestial,
  sunLayerOpacity,
} from "./sky-scene";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/**
 * 搜索窗口半宽（小时）。
 *
 * 取值是两个约束的折中：够大，一次 pointermove 能跨越大半个天穹；又不能大到让
 * 解跳到轨道的另一段——搜索中心是上一帧的解，窗口越窄，"拖拽是连续的"这件事越有保证。
 * ±6h 意味着单帧最多跳半天，而 rAF 节流下每帧的指针位移只有几像素，绰绰有余。
 */
const WINDOW_HOURS = 6;
/** 粗扫采样数。12h / 144 ≈ 5 分钟一档，太阳在这个间隔内只移动 1.25°，不会漏过极小值 */
const COARSE_STEPS = 144;
/** 细化轮数。每轮把区间缩到 1/8，4 轮后精度约 5min / 4096 ≈ 0.07 秒 */
const REFINE_ROUNDS = 4;
const REFINE_STEPS = 8;

export interface SolveTimeOptions {
  /** 被拖拽的天体 */
  kind: CelestialKind;
  /** 目标屏幕点，视口百分比 */
  target: { xPct: number; yPct: number };
  /** 观察者位置 */
  at: GeoPoint;
  /** 搜索中心。传上一帧的解，保证拖拽连续 */
  around: Date;
  /**
   * 视口宽高比（宽 / 高）。
   * xPct 是视口**宽度**的百分比、yPct 是**高度**的百分比，不换算到同一尺度的话，
   * "离指针最近的轨道点"在竖屏手机上会明显偏向横轴。
   */
  aspect: number;
}

/**
 * 在天体当天的轨道上，找出投影位置离目标屏幕点最近的时刻。
 *
 * 拖到轨道之外（比如把太阳往天顶上方拽）不会报错，会停在轨道上离指针最近的那一点，
 * 表现为"顶到头了"——这正是固定轨道语义下期望的手感。
 */
export function solveTimeForScreenPoint({ kind, target, at, around, aspect }: SolveTimeOptions): Date {
  const position = kind === "moon" ? getMoonPosition : getSunPosition;

  /** 目标点到天体在时刻 ms 的投影位置的距离平方，统一折算到"视口高度 %" */
  const cost = (ms: number) => {
    const p = projectCelestial(position(new Date(ms), at), at.latitude);
    const dx = (p.xPct - target.xPct) * aspect;
    const dy = p.yPct - target.yPct;
    return dx * dx + dy * dy;
  };

  const base = around.valueOf();
  let step = (2 * WINDOW_HOURS * HOUR_MS) / COARSE_STEPS;
  let bestMs = base;
  let bestCost = Number.POSITIVE_INFINITY;

  for (let i = 0; i <= COARSE_STEPS; i++) {
    const ms = base - WINDOW_HOURS * HOUR_MS + step * i;
    const c = cost(ms);
    if (c < bestCost) {
      bestCost = c;
      bestMs = ms;
    }
  }

  // 在粗扫胜出的那个样本邻域内反复收紧。每轮只看 ±step，因此始终收敛到粗扫锁定的
  // 同一个局部极小值，不会中途翻到轨道另一侧——这是拖拽不跳变的保证。
  for (let round = 0; round < REFINE_ROUNDS; round++) {
    const lo = bestMs - step;
    step = (2 * step) / REFINE_STEPS;
    for (let i = 0; i <= REFINE_STEPS; i++) {
      const ms = lo + step * i;
      const c = cost(ms);
      if (c < bestCost) {
        bestCost = c;
        bestMs = ms;
      }
    }
  }

  // 对齐到整秒：亚秒精度对画面没有任何贡献，但会让 Date 的等值判断永远不成立
  return new Date(Math.round(bestMs / 1000) * 1000);
}

// ---------------------------------------------------------------------------
// 搁浅救援
// ---------------------------------------------------------------------------

/**
 * 浮回目标的最低高度角（度）。
 *
 * 救援找的不是"手柄刚好重新出现"的临界点——那对应不透明度 0.05，肉眼几乎不可见，
 * 浮回去等于没浮。2° 意味着圆盘上缘明确露出地平线、光晕完整，一眼可见、一抓就中。
 */
const RESCUE_MIN_ALT_DEG = 2;
/** 粗扫步长。5 分钟内天体最多移动约 1.25°，不会整段跳过一次升落 */
const RESCUE_COARSE_MS = 5 * MINUTE_MS;
/** 粗扫范围：前后各一天。有人居住的纬度上 24 小时内必有一次日出，扫空只在理论上存在 */
const RESCUE_RANGE_MS = 24 * HOUR_MS;

/**
 * 该时刻是否「搁浅」：太阳和月亮都淡出到抓不到，两枚拖拽手柄都不存在。
 * 判定曲线与渲染层完全同源（sky-scene 的图层不透明度），不会出现"看得见却判没有"。
 */
export function isStrandedAt(time: Date, at: GeoPoint): boolean {
  const sunAlt = getSunPosition(time, at).altitude;
  const moonAlt = getMoonPosition(time, at).altitude;
  return sunLayerOpacity(sunAlt) <= HANDLE_MIN_OPACITY && moonLayerOpacity(moonAlt, sunAlt) <= HANDLE_MIN_OPACITY;
}

/**
 * 找离 around 最近的「至少一个天体明显在地平线上」的时刻，找不到返回 null。
 *
 * 用途：拖拽在搁浅时刻松手后，把时间吸附回去，让刚沉下去的天体（或对面正要升起的
 * 那一个）浮回地平线——画面上永远留着一个可抓的东西，拖拽永远有下一步。
 */
export function findRescueTime(around: Date, at: GeoPoint): Date | null {
  const visible = (ms: number) => {
    const d = new Date(ms);
    return (
      getSunPosition(d, at).altitude >= RESCUE_MIN_ALT_DEG || getMoonPosition(d, at).altitude >= RESCUE_MIN_ALT_DEG
    );
  };

  const base = around.valueOf();
  const maxSteps = Math.ceil(RESCUE_RANGE_MS / RESCUE_COARSE_MS);

  for (let k = 1; k <= maxSteps; k++) {
    // 同等距离优先回头（-1 方向）：搁浅多半是"把天体拖下了地平线"，往回浮最符合直觉
    for (const dir of [-1, 1]) {
      const ms = base + dir * k * RESCUE_COARSE_MS;
      if (!visible(ms)) continue;
      // 在 [上一个不可见样本, 首个可见样本] 之间二分收紧到临界点附近，让吸附距离最小。
      // 不变量：hi 可见、lo 不可见，对两个方向同样成立
      let lo = ms - dir * RESCUE_COARSE_MS;
      let hi = ms;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        if (visible(mid)) hi = mid;
        else lo = mid;
      }
      return new Date(Math.round(hi / 1000) * 1000);
    }
  }
  return null;
}
