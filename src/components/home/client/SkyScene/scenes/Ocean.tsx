"use client";
// 大海：水体渐变 + 地平线亮线 + 天体倒影 + 粼光 + 波纹。
//
// 粼光是这个场景的灵魂，也是最容易露怯的一层：碎光片的位置/尺寸/亮度由
// lib/sea-glints.ts 生成（透视行距 + 随机分布 + 随高度角变化的形状），
// 这里只负责把它们画成 SVG 并挂上闪烁与摇摆动画。
// 太阳低时是贴地平线的细长反射带，太阳高时是观察者附近一片散乱亮斑。

import { buildSeaGlints } from "@/lib/sea-glints";
import { useMemo } from "react";
import { HORIZON_PCT, type SceneProps, mixColor, withAlpha } from "./_shared";

/** 波纹行的 y 坐标（占海面高度 %）。越大越靠近观察者 */
const WAVE_ROWS = [3, 7, 12, 18, 25, 33, 42, 52, 64, 78, 93];

interface WaveRow {
  id: string;
  d: string;
  strokeWidth: number;
  /** 0 = 远处，1 = 近处 */
  depth: number;
  duration: number;
  delay: number;
}

/** 模块加载时生成一次波纹路径（纯几何，不随时间变化） */
const WAVES: WaveRow[] = WAVE_ROWS.map((y, i) => {
  const far = 1 - y / 100;
  const amplitude = 0.35 + (1 - far) * 2.6;
  const frequency = 3 + far * 16;

  // 画三段相同波形便于无缝横向平移
  let d = "";
  for (let seg = 0; seg < 3; seg++) {
    const ox = seg * 50 - 25;
    d += `M${ox} ${y}`;
    for (let x = 0; x <= 50; x += 2) {
      const yy = y + Math.sin((x / 50) * frequency * Math.PI * 2 + i) * amplitude;
      d += ` L${(ox + x).toFixed(1)} ${yy.toFixed(2)}`;
    }
  }

  return {
    id: `wave-${y}`,
    d,
    strokeWidth: 0.5 + (1 - far) * 1.3,
    depth: 1 - far,
    duration: 5 + (1 - far) * 16,
    delay: -i * 1.7,
  };
});

export default function Ocean({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;

  // lite 档只画间隔行，节点数与描边数量直接减半
  const waves = quality === "full" ? WAVES : WAVES.filter((_, i) => i % 2 === 0);

  const sea = useMemo(() => {
    const glitterVisible = light.onScreen && light.altitude > -0.5;
    return {
      gradient: `linear-gradient(to bottom, ${mixColor(palette.horizon, palette.groundFar, 0.55)} 0%, ${palette.groundFar} 16%, ${mixColor(palette.groundFar, palette.groundNear, 0.6)} 52%, ${palette.groundNear} 100%)`,
      horizonLine: withAlpha(mixColor(palette.horizon, "#ffffff", 0.35), 0.5 + 0.35 * palette.intensity),
      // 镜面倒影只在天体贴近地平线时出现
      reflectOpacity: light.onScreen && light.altitude > -1.5 && light.altitude < 14 ? 0.55 * light.intensity : 0,
      reflectGradient: `radial-gradient(ellipse 55% 100% at 50% 0%, ${withAlpha(light.color, 0.95)} 0%, ${withAlpha(light.color, 0.35)} 40%, transparent 78%)`,
      glitterOpacity: glitterVisible ? Math.min(0.95, light.intensity * (0.45 + 0.55 * light.lowFactor)) : 0,
      waveStroke: withAlpha(mixColor(palette.groundFar, light.color, 0.55), 0.35 + 0.65 * light.intensity),
    };
  }, [palette, light]);

  const glintRows = useMemo(
    () =>
      buildSeaGlints({
        centerX: light.xPct,
        highFactor: light.highFactor,
        opacity: sea.glitterOpacity,
        quality,
        animate,
      }),
    [light.xPct, light.highFactor, sea.glitterOpacity, quality, animate],
  );

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden"
      style={{ top: `${HORIZON_PCT}%`, background: sea.gradient }}
    >
      {/* 地平线亮线：一像素，但决定了"海天分界"是否立得住 */}
      <div className="absolute inset-x-0 top-0 h-px" style={{ background: sea.horizonLine }} />

      {/* 天体在水面的镜面倒影，紧贴地平线 */}
      <div
        className="absolute top-0 h-[26%] w-[16%] -translate-x-1/2 blur-[3px] mix-blend-screen"
        style={{
          left: `${light.xPct}%`,
          opacity: sea.reflectOpacity,
          background: sea.reflectGradient,
        }}
      />

      {/* 粼光：离散碎光片。逐片闪烁 + 每行往复摇摆，
          形状（横向铺开、纵向亮度包络）已在 buildSeaGlints 里按高度角算好 */}
      {glintRows.length > 0 && (
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full blur-[0.4px] mix-blend-screen"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          fill={light.color}
        >
          {glintRows.map((row) => (
            <g
              key={row.id}
              className={animate ? "sky-glint-sway" : undefined}
              style={
                animate
                  ? ({
                      "--sway": `${row.sway.toFixed(2)}px`,
                      animationDuration: `${row.duration.toFixed(1)}s`,
                      animationDelay: `${row.delay.toFixed(1)}s`,
                    } as React.CSSProperties)
                  : undefined
              }
            >
              {row.glints.map((g) => (
                <rect
                  key={g.id}
                  x={g.x - g.width / 2}
                  y={g.y - g.height / 2}
                  width={g.width}
                  height={g.height}
                  rx={g.height / 2}
                  // 基础亮度用 fill-opacity，CSS 动画改的是 opacity，两者相乘
                  fillOpacity={g.opacity}
                  className={animate ? `sky-glint-${g.group}` : undefined}
                />
              ))}
            </g>
          ))}
        </svg>
      )}

      {/* 波纹：远处细密、近处粗疏，速度分层 */}
      <svg
        aria-hidden="true"
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        {waves.map((w) => (
          <g
            key={w.id}
            className={animate ? "sky-swell" : undefined}
            style={animate ? { animationDuration: `${w.duration}s`, animationDelay: `${w.delay}s` } : undefined}
          >
            <path
              d={w.d}
              fill="none"
              stroke={sea.waveStroke}
              strokeWidth={w.strokeWidth}
              strokeOpacity={0.06 + 0.2 * w.depth}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
