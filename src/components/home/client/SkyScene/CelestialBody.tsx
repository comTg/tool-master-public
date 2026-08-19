"use client";
// 单个天体（太阳或月亮）的图层：圆盘 + 光晕。
//
// 太阳和月亮各挂一份这个组件，谁看得见由各自的 opacity 决定，而不是二选一渲染。
// 黄昏时两者会同时挂在天上——真实天空就是这样，也因此"日月切换"这件事在渲染层
// 根本不存在，拖着太阳落下时没有任何一帧需要卸载它、装载月亮。
//
// 月相用「白圆 + 暗半边矩形 + 一个椭圆」三个形状组成 SVG mask 实现，一个元素覆盖全部月相：
//   椭圆横半径 rx = R × |1 - 2F|（F 为照亮比例）
//   F < 0.5 时椭圆填黑（继续挖），F > 0.5 时填白（补回来）
// 校验：F=0.5 → rx=0，正好半边亮（上/下弦）；F→0 → 全黑（新月）；F→1 → 全亮（满月）。

import type { CelestialBodyRender } from "@/lib/sky-scene";

// SVG 视图里月球的半径。取值必须等于 viewBox 半宽（50），
// 否则圆盘只占容器的一部分，月亮的实际视觉直径就会小于 sizeCss，
// 与太阳圆盘（div 宽度即直径）不是一个基准。
const MOON_R = 50;

interface CelestialBodyProps {
  body: CelestialBodyRender;
}

export default function CelestialBody({ body }: CelestialBodyProps) {
  // 完全透明时直接不挂载，省掉一层光晕的合成开销
  if (body.opacity <= 0.005) return null;

  const position = {
    left: `${body.xPct}%`,
    top: `${body.yPct}%`,
  } as const;

  return (
    <div className="pointer-events-none absolute inset-0" style={{ opacity: body.opacity }}>
      {/* 光晕。screen 混合模式让它自然叠加在天空上而不是糊一块灰 */}
      <div
        className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full mix-blend-screen"
        style={{
          ...position,
          width: body.glowCss,
          height: body.glowCss,
          background: body.glowGradient,
        }}
      />

      {body.kind === "sun" ? (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            ...position,
            width: body.sizeCss,
            height: body.sizeCss,
            background: body.discGradient,
            boxShadow: body.discShadow,
          }}
        />
      ) : (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{
            ...position,
            width: body.sizeCss,
            height: body.sizeCss,
          }}
        >
          <svg aria-hidden="true" viewBox="-50 -50 100 100" width="100%" height="100%">
            <defs>
              <radialGradient id="sky-moon-surface" cx="38%" cy="32%" r="72%">
                <stop offset="0%" stopColor="#fffdf4" />
                <stop offset="62%" stopColor="#f2ecdc" />
                <stop offset="100%" stopColor="#d8d2c2" />
              </radialGradient>
              <mask id="sky-moon-phase">
                <circle r={MOON_R} fill="#fff" />
                {/* 暗半边：盈月亮面在右，所以遮左半；亏月相反 */}
                <rect x={body.phase?.waxing ? -MOON_R : 0} y={-MOON_R} width={MOON_R} height={MOON_R * 2} fill="#000" />
                <ellipse
                  rx={MOON_R * Math.abs(1 - 2 * (body.phase?.fraction ?? 1))}
                  ry={MOON_R}
                  fill={(body.phase?.fraction ?? 1) < 0.5 ? "#000" : "#fff"}
                />
              </mask>
            </defs>
            <circle r={MOON_R} fill="url(#sky-moon-surface)" mask="url(#sky-moon-phase)" />
          </svg>
        </div>
      )}
    </div>
  );
}
