"use client";

// 极光帘幕（方案 §6 冰川一行的「夜间极光」）。
//
// **为什么它是 DOM 层而不是画在 WebGL 画布里**（第一版就是画在画布里的，值得记下来）：
//
// 极光是加性光。可画布是**透明**合成到页面上的——透明区域里做加性混合时，
// three 的 AdditiveBlending 会把 `dst.a` 也加到 1，于是那块像素变成不透明，
// 整条帘幕把身后的星空、云和天体全挡掉，画面上是一排发光的栅栏。
// 想只加 RGB 不动 alpha 也不行：alpha 留 0 的话合成时 RGB 直接被丢掉，帘幕消失。
// 根子在于「alpha 合成的画布上做不了纯加性发光」，换参数解决不了。
//
// 而 DOM 层用 `mix-blend-mode: screen` 就是天生的加性合成，
// 又因为它排在场景画布**之前**（同一个绝对定位容器里，后者画在上面），
// 冰壁与浮冰仍然会正确地把它挡住——遮挡关系一分不差，这是把它放进场景组件而不是
// 天空层的原因。同一条思路 §4.5 的云层也在用。

import type { SkyRender } from "@/lib/sky-scene";
import { useMemo } from "react";
import { HORIZON_PCT } from "./_shared";

/** 帘幕的网格宽（viewBox 单位）。与地表体素无关，只求"看得出是一格一格的" */
const GRAIN = 8;
/**
 * 画布尺寸。
 *
 * 高度取 130 而不是 180：viewBox 必须**装得下最高的那根辉柱**。
 * 第一版把 viewBox 的上沿放在 50、柱高却能到 96，柱顶被整条裁掉，
 * 三条帘幕于是读成三块横着码起来的色板——正是极光最不该有的样子。
 */
const VB_W = 320;
const VB_H = 130;

interface Curtain {
  key: string;
  /** 帘幕底边（viewBox y） */
  base: number;
  /** 峰值高度（格） */
  peak: number;
  /** 横向相位 */
  phase: number;
  /** 一轮多少秒。三条帘幕各不相同，同步起伏会读成一块布 */
  seconds: number;
  opacity: number;
  gradient: string;
}

const CURTAINS: readonly Curtain[] = [
  { key: "back", base: 112, peak: 11, phase: 0.4, seconds: 63, opacity: 0.46, gradient: "aurora-cool" },
  { key: "mid", base: 119, peak: 8, phase: 2.3, seconds: 48, opacity: 0.7, gradient: "aurora-warm" },
  { key: "front", base: 125, peak: 5.5, phase: 4.1, seconds: 37, opacity: 0.58, gradient: "aurora-cool" },
];

/** 固定 seed 的哈希。辉柱的疏密要靠它，正弦会让柱子等距排开 */
const hash = (v: number) => {
  const n = Math.sin(v * 127.1) * 43758.5453;
  return n - Math.floor(n);
};

/**
 * 一条帘幕的辉柱。
 *
 * 关键不是柱高怎么算，而是**必须留竖向的缝**：极光的辨识特征是一根根辉柱，
 * 柱子挨着排满、相邻高度又差不多的话，整条帘幕会合并成一块有台阶顶边的色板
 * （第一版正是如此，读成横着码起来的三块板子）。所以这里两件事一起做：
 *   - 约四成的列直接跳过，留出缝；
 *   - 相邻柱高的差别给足（高频项占到四成），台阶才读得出是"一根根"。
 * 全部是确定性函数，不掷随机数——服务端与客户端必须掷出同一片极光。
 */
function bars(curtain: Curtain, cols: number): { x: number; y: number; h: number }[] {
  const out: { x: number; y: number; h: number }[] = [];
  for (let i = 0; i < cols; i++) {
    const u = i / (cols - 1);
    if (hash(i * 1.7 + curtain.phase * 11) < 0.38) continue;
    const wave = 0.5 + 0.5 * Math.sin(u * 9.1 + curtain.phase);
    const fine = hash(i * 3.1 + curtain.phase * 5);
    // 两端淡出：帘幕贴着画面边缘截断会读成一块贴上去的色块。
    // 中央再压一档（0.55 + 0.45·|2u−1|）：Hero 文案就在那儿，而 §4.1 只允许
    // 天空、光晕和低对比远景进安全区——极光算光晕，但压暗一档读起来也更像两片帘幕
    const env =
      Math.sin(Math.PI * Math.min(1, Math.max(0, u * 1.06 - 0.03))) ** 0.7 * (0.55 + 0.45 * Math.abs(2 * u - 1));
    const h = Math.round(curtain.peak * (0.2 + 0.8 * wave) * (0.6 + 0.4 * fine) * env) * GRAIN;
    if (h < GRAIN) continue;
    out.push({ x: i * GRAIN, y: curtain.base - h, h });
  }
  return out;
}

interface GlacierAuroraProps {
  render: SkyRender;
  quality: "full" | "lite";
  animate: boolean;
}

export default function GlacierAurora({ render, quality, animate }: GlacierAuroraProps) {
  /**
   * 可见度跟着**星空**走而不是跟着光强：`palette.stars` 在天文暮光结束后才到 1，
   * 正好是极光肉眼可见的窗口。照 `1 − intensity` 给的话黄昏就会亮起来，
   * 而那时天还亮着，极光在真实世界里根本看不见。
   */
  const strength = render.palette.stars;
  const cols = Math.floor(VB_W / GRAIN) + 1;
  const curtains = useMemo(
    () => (quality === "full" ? CURTAINS : CURTAINS.slice(0, 2)).map((c) => ({ c, list: bars(c, cols) })),
    [quality, cols],
  );

  if (strength < 0.04) return null;

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0"
      // 只铺到地平线：帘幕底边落在地平线之下会从冰面里"长出来"
      style={{ height: `${HORIZON_PCT}%`, opacity: strength * 0.52, mixBlendMode: "screen" }}
    >
      <svg
        aria-hidden="true"
        className="absolute inset-0 h-full w-full"
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
      >
        <defs>
          {/* 极光的色序是真的：底部青绿（氧 557.7nm）、顶部推向蓝紫。
              反过来给会立刻读成"假的霓虹" */}
          <linearGradient id="aurora-cool" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#2bffb4" stopOpacity="0.9" />
            <stop offset="55%" stopColor="#4fe8ff" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#7b8cff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="aurora-warm" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#57ffcf" stopOpacity="0.85" />
            <stop offset="60%" stopColor="#8ad4ff" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#c79bff" stopOpacity="0" />
          </linearGradient>
          {/* 横向格线：让帘幕读成一格一格的体素柱而不是一条平滑的光带。
              竖线不画——相邻柱子本来就有各自的高度差，竖向的边界已经在那儿了 */}
          <pattern id="aurora-cells" patternUnits="userSpaceOnUse" width={GRAIN} height={GRAIN}>
            <path d={`M0 0H${GRAIN}V0.9H0Z`} fill="#000" />
          </pattern>
        </defs>

        {curtains.map(({ c, list }) => (
          <g
            key={c.key}
            className={animate ? "sky-aurora" : undefined}
            style={animate ? { animationDuration: `${c.seconds}s` } : undefined}
            opacity={c.opacity}
          >
            {/* 一条 path 装下整条帘幕的所有柱子：三条帘幕共 6 个节点，
                逐柱一个 rect 会是上百个 —— §9 的节点预算不该被一层装饰吃掉 */}
            <path
              d={list.map((b) => `M${b.x} ${b.y}h${GRAIN}v${b.h}h${-GRAIN}Z`).join("")}
              fill={`url(#${c.gradient})`}
            />
            <path
              d={list.map((b) => `M${b.x} ${b.y}h${GRAIN}v${b.h}h${-GRAIN}Z`).join("")}
              fill="url(#aurora-cells)"
              opacity={0.35}
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
