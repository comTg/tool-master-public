// 海面粼光：把"太阳在水面的镜面反射"生成为一组离散的碎光片。
//
// 为什么不用 repeating-linear-gradient：
// 均匀周期的横条纹有三个致命的人造感来源——
//   1. 没有透视压缩。真实水面近地平线处波列间距趋近于零（应糊成一片辉光），
//      近处才拉开；固定像素周期从上到下一样宽，正是"跑道横向标线"的特征。
//   2. 完全周期性。真实粼光是随机的：每个波面小平面各自闪一下又灭掉。
//   3. 形状恒定。按 Cox-Munk 波面斜率分布，太阳越高反射区越短越宽，
//      接近天顶时退化成观察者附近一片散乱亮斑，而不是一条通向地平线的路。
//
// 这里的做法：行的 y 坐标沿用与波纹层（Ocean 的 WAVE_ROWS）同一套指数透视序列，
// 每行放若干随机位置/长度/亮度的碎光片，逐片独立闪烁，整体的横向铺开宽度与
// 纵向亮度包络都是太阳高度角的函数。
//
// 布局的随机部分在模块加载时用固定种子生成一次并复用：
// 位置若每次重算就会跳动，而随高度角变化的只是派生量（宽度、亮度、尺寸）。

/** 行数（full 档）。lite 档隔行取半 */
const ROW_COUNT = 20;
/** 闪烁分组数。同组共用一条 CSS 动画，避免为每个碎光片各起一条 */
export const GLINT_GROUP_COUNT = 6;

/** mulberry32：短小的确定性伪随机数发生器 */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface BaseGlint {
  id: string;
  /** 归一化横向位置，[-1, 1]。实际 x 由行宽换算 */
  u: number;
  /** 长度随机系数 */
  lengthFactor: number;
  /** 亮度随机系数 */
  brightnessFactor: number;
  /** 闪烁分组 */
  group: number;
}

interface BaseRow {
  index: number;
  /** 0 = 远（地平线），1 = 近（观察者） */
  depth: number;
  /** viewBox 纵向坐标，0~100 */
  y: number;
  glints: BaseGlint[];
}

const BASE_ROWS: BaseRow[] = (() => {
  const rnd = mulberry32(0x5ea91117);
  return Array.from({ length: ROW_COUNT }, (_, i) => {
    // 与波纹层同一套透视律：y ∝ t^1.6，行在地平线附近密集、向观察者方向拉开
    const depth = (i + 1) / ROW_COUNT;
    const y = 100 * depth ** 1.6;
    // 远处单位面积内的波面更多，所以远端行的碎光片更密。
    // 密度要足够高才像"碎光场"，太稀会读成零星的亮点。
    const count = Math.round(7 + 12 * (1 - depth));

    return {
      index: i,
      depth,
      y,
      glints: Array.from({ length: count }, (_, j) => ({
        id: `glint-${i}-${j}`,
        // 随机而非均匀分布，避免任何残余的规则间距
        u: rnd() * 2 - 1,
        lengthFactor: 0.5 + rnd(),
        brightnessFactor: 0.35 + 0.65 * rnd(),
        group: Math.floor(rnd() * GLINT_GROUP_COUNT),
      })),
    };
  });
})();

export interface SeaGlint {
  id: string;
  /** 中心 x，viewBox 单位（0~100 对应海面容器整宽） */
  x: number;
  /** 中心 y，viewBox 单位 */
  y: number;
  width: number;
  height: number;
  opacity: number;
  group: number;
}

export interface GlintRow {
  id: string;
  /** 横向摇摆位移，viewBox 单位。用 alternate 往复，不累积位移，
      因此碎光片不会漂出自己所在的亮度包络 */
  sway: number;
  duration: number;
  delay: number;
  glints: SeaGlint[];
}

export interface SeaGlintInput {
  /** 反射带中心的 x（天体所在横向位置），0~100 */
  centerX: number;
  /** 天体高度角接近天顶的程度，0~1 */
  highFactor: number;
  /** 整体强度，0~1。为 0 时不生成任何节点 */
  opacity: number;
  quality: "full" | "lite";
  /** 是否启用闪烁动画（prefers-reduced-motion 时为 false） */
  animate: boolean;
}

export function buildSeaGlints({ centerX, highFactor, opacity, quality, animate }: SeaGlintInput): GlintRow[] {
  if (opacity <= 0.01) return [];

  // 闪烁动画让透明度在 0.18~1 间振荡，时间平均约为基础值的 0.59。
  // 关闭动效时碎光片会停在满值，整片粼光明显更亮——这里补一个静态衰减，
  // 让两种模式的观感强度一致。
  const motionScale = animate ? 1 : 0.6;

  const rows = quality === "full" ? BASE_ROWS : BASE_ROWS.filter((_, i) => i % 2 === 0);

  // 太阳越高，反射区越宽
  const spread = 22 + 45 * highFactor;
  // 最亮处随太阳升高从地平线附近移向观察者
  const peakDepth = 0.06 + 0.72 * highFactor;
  // 太阳低时反射带拉得长，高时收缩集中
  const sigma = 0.55 - 0.18 * highFactor;

  return rows
    .map((row) => {
      // 纵向亮度包络（高斯）
      const envelope = Math.exp(-(((row.depth - peakDepth) / sigma) ** 2));
      // 横向铺开：远端窄、近端宽，形成自然的反射带而非硬边梯形
      const halfWidth = spread * (0.06 + 0.94 * row.depth);
      const glints = quality === "full" ? row.glints : row.glints.filter((_, j) => j % 2 === 0);

      return {
        id: `glint-row-${row.index}`,
        sway: -(1.5 + 4 * row.depth),
        duration: 4 + 6 * (1 - row.depth),
        delay: -row.index * 0.9,
        glints: glints
          .map((g) => {
            // 横向衰减：中心亮、两侧渐隐，取代原来的 clip-path 硬边
            const lateral = (1 - g.u * g.u) ** 1.5;
            return {
              id: g.id,
              x: centerX + g.u * halfWidth,
              y: row.y,
              width: (0.4 + 2.6 * row.depth) * g.lengthFactor,
              height: 0.25 + 0.9 * row.depth,
              opacity: opacity * motionScale * envelope * lateral * g.brightnessFactor,
              group: g.group,
            };
          })
          // 看不见的和跑到画面外的直接不生成节点
          .filter((g) => g.opacity > 0.008 && g.x > -8 && g.x < 108),
      };
    })
    .filter((row) => row.glints.length > 0);
}
