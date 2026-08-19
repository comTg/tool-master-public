"use client";
// 雪山：三重山脊 + 前景雪原。
//
// 这个场景的记忆点是**日照金山**——太阳贴地平线的那二十分钟里，只有雪线以上
// 被染成金红，山谷仍陷在冷蓝的阴影里。之所以成立，是因为低角度的阳光被大气
// 滤成暖色后只能照到高处，山体自身挡住了下半部分。实现上就是一层按高度收敛的
// 暖色渐变，强度跟着太阳高度角走。
//
// 每条山脊画三遍，顺序不能变：
//   岩体（横向渐变，受光面朝太阳）→ 积雪（纵向渐变，雪线以下淡出）→ 金山（screen 叠加）

import { type Silhouette, ridgePath } from "@/lib/scene-shapes";
import { useMemo } from "react";
import { HORIZON_PCT, type SceneProps, aerial, lightBias, litSurface, mixColor, withAlpha } from "./_shared";

/** 一条山脊的几何与它在纵深中的位置 */
interface Range {
  id: string;
  /** 山脊带的顶边（视口 %） */
  topPct: number;
  shape: Silhouette;
  /** 0 = 最远，1 = 最近。控制大气透视强度 */
  depth: number;
  /** 雪线在 band 内的 y。这条线以下积雪淡出 */
  snowLine: number;
  /** 峰顶大致 y，金山渐变从这里起算 */
  crestY: number;
}

// 远山最高、近山最矮：山越近，人眼仰角越小，看到的反而是山脚。
// 反过来做（近山戳得更高）会立刻读成"一堆重叠的三角形"。
const RANGES: Range[] = [
  {
    id: "far",
    topPct: HORIZON_PCT - 32,
    shape: ridgePath({ seed: 0x5e01, peaks: 4, baseY: 74, amplitude: 62, sharpness: 0.9, roughness: 0.5 }),
    depth: 0,
    snowLine: 52,
    crestY: 8,
  },
  {
    id: "mid",
    topPct: HORIZON_PCT - 17,
    shape: ridgePath({ seed: 0x5e02, peaks: 6, baseY: 72, amplitude: 58, sharpness: 0.8, roughness: 0.6 }),
    depth: 0.45,
    snowLine: 56,
    crestY: 12,
  },
  {
    id: "near",
    topPct: HORIZON_PCT - 5,
    shape: ridgePath({ seed: 0x5e03, peaks: 8, baseY: 66, amplitude: 46, sharpness: 0.62, roughness: 0.7 }),
    depth: 0.8,
    snowLine: 60,
    crestY: 20,
  },
];

/** 前景雪原的起伏 */
const SNOW_FIELD = ridgePath({ seed: 0x5e04, peaks: 5, baseY: 46, amplitude: 26, sharpness: 0.25, roughness: 0.9 });

/** 雪原上的风痕。低幅正弦，越近越粗越疏 */
const WIND_STREAKS = Array.from({ length: 7 }, (_, i) => {
  const y = 22 + i ** 1.55 * 5.5;
  let d = `M-4 ${y.toFixed(1)}`;
  for (let x = 0; x <= 108; x += 6) {
    d += ` Q${(x + 3).toFixed(0)} ${(y + Math.sin(x / 13 + i) * (0.6 + i * 0.35)).toFixed(2)} ${(x + 6).toFixed(0)} ${y.toFixed(1)}`;
  }
  return { id: `streak-${i}`, d, width: 0.4 + i * 0.22, opacity: 0.05 + i * 0.022 };
});

export default function SnowMountain({ render, quality }: SceneProps) {
  const { palette, light } = render;

  const tone = useMemo(() => {
    const bias = lightBias(light);
    return {
      bias,
      /**
       * 日照金山的强度。以太阳高度角 2° 为中心的三角窗，跨度 ±9°：
       * 高于 11° 阳光已经变白且能照满山体，低于 -7° 山已经全黑。
       * 月光不触发——月光是冷的，染出来的"金山"只会像调色出了错；
       * 但要按 moonWeight 渐隐而不是布尔关断，否则日月交接的那一帧金山会整片消失。
       */
      alpen: (1 - light.moonWeight) * Math.max(0, 1 - Math.abs(light.altitude - 2) / 9),
      rockLit: litSurface("#4e5262", light, palette.zenith, 0.95),
      rockShade: litSurface("#232a3d", light, palette.zenith, 0.7),
      snow: litSurface("#f4f8ff", light, palette.zenith, 1.35),
      glow: mixColor(light.color, "#ff9a4e", 0.35),
    };
  }, [palette, light]);

  return (
    <>
      {/* 山脊由远及近。每层的岩体先被大气透视推向天空色，再叠积雪与金山 */}
      {RANGES.map((range) => {
        const rockA = aerial(tone.rockLit, palette.horizon, range.depth);
        const rockB = aerial(tone.rockShade, palette.horizon, range.depth);
        // 受光面朝太阳：太阳在右（bias > 0）时渐变亮端在右
        const litX = 50 + tone.bias * 45;

        return (
          <div
            key={range.id}
            className="pointer-events-none absolute inset-x-0 bottom-0"
            style={{ top: `${range.topPct}%` }}
          >
            <svg
              aria-hidden="true"
              className="absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient
                  id={`snow-rock-${range.id}`}
                  gradientUnits="userSpaceOnUse"
                  x1={litX - 70}
                  x2={litX + 70}
                >
                  <stop offset="0%" stopColor={rockB} />
                  <stop offset="50%" stopColor={rockA} />
                  <stop offset="100%" stopColor={rockB} />
                </linearGradient>
                {/* 积雪：峰顶满覆盖，到雪线彻底化开。硬边的雪线一眼假 */}
                <linearGradient
                  id={`snow-cap-${range.id}`}
                  gradientUnits="userSpaceOnUse"
                  y1={range.crestY}
                  y2={range.snowLine}
                  x1="0"
                  x2="0"
                >
                  <stop offset="0%" stopColor={tone.snow} stopOpacity="0.97" />
                  <stop offset="55%" stopColor={tone.snow} stopOpacity="0.72" />
                  <stop offset="100%" stopColor={tone.snow} stopOpacity="0" />
                </linearGradient>
                <linearGradient
                  id={`snow-alpen-${range.id}`}
                  gradientUnits="userSpaceOnUse"
                  y1={range.crestY - 2}
                  y2={range.snowLine * 0.72}
                  x1="0"
                  x2="0"
                >
                  <stop offset="0%" stopColor={tone.glow} stopOpacity="0.9" />
                  <stop offset="100%" stopColor={tone.glow} stopOpacity="0" />
                </linearGradient>
              </defs>

              <path d={range.shape.d} fill={`url(#snow-rock-${range.id})`} />
              <path d={range.shape.d} fill={`url(#snow-cap-${range.id})`} />
              {tone.alpen > 0.01 && (
                <>
                  <path
                    d={range.shape.d}
                    fill={`url(#snow-alpen-${range.id})`}
                    opacity={tone.alpen * (0.55 + 0.45 * (1 - range.depth))}
                    style={{ mixBlendMode: "screen" }}
                  />
                  {/* 山脊镶边。金山最亮的永远是那条对着太阳的棱线本身 */}
                  <path
                    d={range.shape.edge}
                    fill="none"
                    stroke={tone.glow}
                    strokeWidth={1.1}
                    strokeOpacity={tone.alpen * 0.75}
                    vectorEffect="non-scaling-stroke"
                    style={{ mixBlendMode: "screen" }}
                  />
                </>
              )}
            </svg>

            {/* 山脚谷雾：把每层的底边化掉，制造层与层之间的空气感。
                没有它，三条山脊会像三张剪纸叠在一起 */}
            {quality === "full" && (
              <div
                className="absolute inset-x-0 bottom-0 h-[34%] blur-[6px]"
                style={{
                  background: `linear-gradient(to top, ${withAlpha(palette.horizon, 0.5 * (1 - range.depth) + 0.12)}, transparent)`,
                }}
              />
            )}
          </div>
        );
      })}

      {/* 前景雪原。雪的反照率接近 0.9，几乎是天空的一面镜子——
          所以它的颜色主要来自天顶色，而不是"白色" */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${HORIZON_PCT + 6}%` }}>
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="snow-field" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={tone.snow} />
              <stop offset="45%" stopColor={mixColor(tone.snow, palette.groundNear, 0.32)} />
              <stop offset="100%" stopColor={mixColor(tone.snow, palette.groundNear, 0.62)} />
            </linearGradient>
          </defs>
          <path d={SNOW_FIELD.d} fill="url(#snow-field)" />
          {/* 风痕是被风吹出来的固定雪脊，不该动——这里刻意不挂动画 */}
          <g stroke={mixColor(palette.zenith, tone.snow, 0.3)} fill="none">
            {WIND_STREAKS.map((s) => (
              <path
                key={s.id}
                d={s.d}
                strokeWidth={s.width}
                strokeOpacity={s.opacity * (0.5 + 0.5 * light.intensity)}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>
        </svg>
      </div>
    </>
  );
}
