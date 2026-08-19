"use client";
// 沙漠：四重沙丘 + 沙纹，正午起热浪。
//
// 沙丘的形状是**不对称**的（见 lib/scene-shapes 的 dunePath）：迎风坡长而缓，
// 背风的落沙面短而陡。方向由常年主风决定，跟太阳无关，所以这里的几何是固定的，
// 随时间变的只有光——早上照亮迎风坡、下午照亮落沙面，同一道脊线的明暗整个翻过来。
//
// 沙子是这几个场景里反照率最"中庸"的：既不像雪那样几乎照抄天色，也不像草那样
// 把光吃掉大半，所以它对色温最敏感——正午发白，黄昏是纯粹的橙金，夜里只剩紫灰。

import { mulberry32 } from "@/lib/prng";
import { type Silhouette, dunePath } from "@/lib/scene-shapes";
import { useMemo } from "react";
import { HORIZON_PCT, type SceneProps, aerial, lightBias, litSurface, mixColor, withAlpha } from "./_shared";

interface DuneLayer {
  id: string;
  topPct: number;
  shape: Silhouette;
  /** 0 = 最远，1 = 最近 */
  depth: number;
  /** 这一层是否画沙纹。只有近处才分辨得出 */
  ripples: boolean;
}

// 落沙面统一朝右：沙丘场是被同一股主风塑造出来的，朝向必须一致，
// 一层朝左一层朝右会立刻读成"随便画的波浪"。
const DUNES: DuneLayer[] = [
  {
    id: "far",
    topPct: HORIZON_PCT - 2,
    shape: dunePath({ seed: 0xd0e01, dunes: 6, baseY: 16, amplitude: 11, facing: "right" }),
    depth: 0,
    ripples: false,
  },
  {
    id: "mid",
    topPct: HORIZON_PCT + 2,
    shape: dunePath({ seed: 0xd0e02, dunes: 4, baseY: 22, amplitude: 17, facing: "right" }),
    depth: 0.34,
    ripples: false,
  },
  {
    id: "near",
    topPct: HORIZON_PCT + 9,
    shape: dunePath({ seed: 0xd0e03, dunes: 3, baseY: 30, amplitude: 24, facing: "right" }),
    depth: 0.68,
    ripples: true,
  },
  {
    id: "front",
    topPct: HORIZON_PCT + 21,
    shape: dunePath({ seed: 0xd0e04, dunes: 2, baseY: 36, amplitude: 28, facing: "right" }),
    depth: 1,
    ripples: true,
  },
];

/** 沙纹：一组随透视变疏变粗的浅弧。风蚀出来的横向波列，间距约 10cm */
const RIPPLES = (() => {
  const rnd = mulberry32(0xd0e05);
  return Array.from({ length: 14 }, (_, i) => {
    const t = (i + 1) / 14;
    const y = 100 * t ** 1.55;
    const sag = 1 + t * 5;
    const d = `M-4 ${(y - sag).toFixed(1)} Q50 ${(y + sag).toFixed(1)} 104 ${(y - sag * (0.4 + rnd() * 0.8)).toFixed(1)}`;
    return { id: `ripple-${i}`, d, width: 0.25 + t * 1.1, opacity: 0.05 + t * 0.12 };
  });
})();

export default function Desert({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;

  const tone = useMemo(() => {
    const bias = lightBias(light);
    return {
      bias,
      sandLit: litSurface("#d8b077", light, palette.zenith, 0.95),
      sandShade: mixColor("#6b4d33", palette.zenith, 0.5),
      /** 脊线镶边。太阳越低越明显，是沙漠傍晚最标志性的一笔 */
      rim: withAlpha(mixColor(light.color, "#ffd7a0", 0.4), 0.7 * light.intensity * light.lowFactor),
    };
  }, [palette, light]);

  const ground = `linear-gradient(to bottom, ${aerial(tone.sandLit, palette.horizon, 0.08)} 0%, ${mixColor(tone.sandLit, tone.sandShade, 0.5)} 100%)`;
  // 太阳高于 ~24° 才有像样的地表加热，热浪也才看得出来
  const heat = Math.max(0, light.highFactor - 0.4) / 0.6;

  return (
    <>
      {/* 沙原底色 */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0"
        style={{ top: `${HORIZON_PCT}%`, background: ground }}
      >
        <div
          className="absolute inset-x-0 top-0 h-px"
          style={{ background: withAlpha(mixColor(palette.horizon, "#fff2d8", 0.45), 0.4 + 0.4 * palette.intensity) }}
        />
      </div>

      {/* 热浪：贴着地平线的一条抖动亮带。只在正午前后出现 */}
      {quality === "full" && heat > 0.05 && (
        <div
          className={
            animate ? "sky-heat pointer-events-none absolute inset-x-0" : "pointer-events-none absolute inset-x-0"
          }
          style={{
            top: `${HORIZON_PCT - 1.2}%`,
            height: "3.5%",
            opacity: heat * 0.5,
            background: `linear-gradient(to bottom, transparent, ${withAlpha(palette.horizon, 0.85)} 55%, transparent)`,
            filter: "blur(3px)",
          }}
        />
      )}

      {DUNES.map((dune) => {
        const lit = aerial(tone.sandLit, palette.horizon, dune.depth);
        const shade = aerial(tone.sandShade, palette.horizon, dune.depth);
        // 受光端跟着太阳走：太阳在右，渐变的亮端就在右
        const litX = 50 + tone.bias * 55;

        return (
          <div
            key={dune.id}
            className="pointer-events-none absolute inset-x-0 bottom-0"
            style={{ top: `${dune.topPct}%` }}
          >
            <svg
              aria-hidden="true"
              className="absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <defs>
                {/* 纵向：脊线亮、坡脚暗。沙丘的体积感主要靠这一层 */}
                <linearGradient id={`desert-body-${dune.id}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={lit} />
                  <stop offset="45%" stopColor={mixColor(lit, shade, 0.45)} />
                  <stop offset="100%" stopColor={shade} />
                </linearGradient>
                {/* 横向：整片沙丘场朝太阳的一侧更亮。soft-light 叠上去，不改变原有明度关系 */}
                <linearGradient
                  id={`desert-sun-${dune.id}`}
                  gradientUnits="userSpaceOnUse"
                  x1={litX - 80}
                  x2={litX + 80}
                  y1="0"
                  y2="0"
                >
                  <stop offset="0%" stopColor="#000000" stopOpacity="0.5" />
                  <stop offset="50%" stopColor="#ffffff" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#000000" stopOpacity="0.5" />
                </linearGradient>
              </defs>

              <path d={dune.shape.d} fill={`url(#desert-body-${dune.id})`} />
              <path
                d={dune.shape.d}
                fill={`url(#desert-sun-${dune.id})`}
                opacity={0.35 + 0.35 * light.intensity}
                style={{ mixBlendMode: "soft-light" }}
              />

              {dune.ripples &&
                quality === "full" &&
                RIPPLES.map((r) => (
                  <path
                    key={`${dune.id}-${r.id}`}
                    d={r.d}
                    fill="none"
                    stroke={mixColor(lit, "#ffffff", 0.35)}
                    strokeWidth={r.width}
                    strokeOpacity={r.opacity * (0.4 + 0.6 * light.intensity)}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}

              {/* 脊线镶边 */}
              {light.lowFactor > 0.15 && (
                <path
                  d={dune.shape.edge}
                  fill="none"
                  stroke={tone.rim}
                  strokeWidth={0.9 + dune.depth * 0.8}
                  vectorEffect="non-scaling-stroke"
                  style={{ mixBlendMode: "screen" }}
                />
              )}
            </svg>
          </div>
        );
      })}
    </>
  );
}
