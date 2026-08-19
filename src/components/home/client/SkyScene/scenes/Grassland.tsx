"use client";
// 草原：两重缓丘 + 一棵孤树 + 前景草叶，入夜起萤火。
//
// 草地的颜色几乎完全由光决定：正午的草是黄绿的（阳光偏白，叶绿素反射峰在 550nm），
// 黄昏是橄榄金，夜里则被天光压成蓝墨色，绿意只剩一点点。litSurface 干的就是这件事，
// 所以这里只给一个"干草绿"的反照率，剩下交给天光。
//
// 草浪不是逐根草叶各自摇——那样只会看到一片噪声。真实的风是成片过境的，
// 所以把草叶分成几组，整组做 skewX 摆动、组间错开相位，看到的才是一道浪推过去。

import { mulberry32 } from "@/lib/prng";
import { hillPath } from "@/lib/scene-shapes";
import { useMemo } from "react";
import {
  HORIZON_PCT,
  type SceneProps,
  aerial,
  bandAspect,
  lightBias,
  litSurface,
  mixColor,
  vp,
  withAlpha,
} from "./_shared";

const FAR_TOP = HORIZON_PCT - 7;
const MID_TOP = HORIZON_PCT - 2.5;

// 起伏只有几个视口百分点：草原的地平线本来就近乎平直，丘陵一高就变成山地了
const HILL_FAR = hillPath({ seed: 0x9a5501, waves: 5, baseY: vp(9, FAR_TOP), amplitude: vp(5.5, FAR_TOP) });
const HILL_MID = hillPath({ seed: 0x9a5502, waves: 7, baseY: vp(6, MID_TOP), amplitude: vp(4, MID_TOP) });

/** 草叶分组。同组共用一条摆动动画，组间错开相位形成行进的草浪 */
const SWAY_GROUPS = ["a", "b", "c", "d", "e", "f"];

interface Blade {
  id: string;
  d: string;
  group: string;
  /** 0 = 远端细矮，1 = 近端粗高 */
  depth: number;
}

/**
 * 前景草叶。只铺在画面最下缘那一条：草叶是"贴着镜头的前景"，一旦向上蔓延到
 * 半个屏幕，观众读到的就不是草原而是一片灌木剪影。
 *
 * 宽度按 bandAspect 折算——草叶细长，横竖单位不换算的话会长成一排芭蕉叶。
 */
const BLADES: Blade[] = (() => {
  const rnd = mulberry32(0x9a5503);
  const unit = bandAspect(HORIZON_PCT);
  return Array.from({ length: 150 }, (_, i) => {
    const x = rnd() * 116 - 8;
    // 越靠画面下方的草越近、越高
    const depth = rnd() ** 0.8;
    const h = 9 + depth * 26;
    const base = 84 + depth * 24;
    const w = (1.6 + depth * 2.6) * unit;
    const bend = (rnd() - 0.5) * h * 0.7 * unit;
    const tipY = base - h;
    const d =
      `M${(x - w).toFixed(2)} ${base.toFixed(1)} ` +
      `Q${(x + bend * 0.3).toFixed(2)} ${(base - h * 0.55).toFixed(1)} ${(x + bend).toFixed(2)} ${tipY.toFixed(1)} ` +
      `Q${(x + bend * 0.25 + w * 1.5).toFixed(2)} ${(base - h * 0.5).toFixed(1)} ${(x + w).toFixed(2)} ${base.toFixed(1)} Z`;
    return { id: `blade-${i}`, d, group: SWAY_GROUPS[i % SWAY_GROUPS.length], depth };
  });
})();

interface Firefly {
  id: string;
  left: number;
  top: number;
  size: number;
  duration: number;
  delay: number;
}

/** 萤火虫。只在天黑后出现，位置集中在草丛上方一两米，也就是画面下三分之一 */
const FIREFLIES: Firefly[] = (() => {
  const rnd = mulberry32(0x9a5504);
  return Array.from({ length: 22 }, (_, i) => ({
    id: `fly-${i}`,
    left: rnd() * 100,
    top: 68 + rnd() * 28,
    size: 2 + rnd() * 3,
    duration: 4 + rnd() * 6,
    delay: -rnd() * 10,
  }));
})();

export default function Grassland({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;

  const tone = useMemo(() => {
    const bias = lightBias(light);
    return {
      bias,
      grassLit: litSurface("#8aa63f", light, palette.zenith, 0.9),
      grassMid: litSurface("#5c7c2e", light, palette.zenith, 0.75),
      grassNear: litSurface("#31491d", light, palette.zenith, 0.6),
      /** 逆光时草叶边缘的透光。太阳越低越明显，是草原黄昏最抓人的一笔 */
      rim: withAlpha(light.color, 0.45 * light.intensity * light.lowFactor),
    };
  }, [palette, light]);

  const ground = `linear-gradient(to bottom, ${aerial(tone.grassLit, palette.horizon, 0.1)} 0%, ${tone.grassMid} 30%, ${tone.grassNear} 100%)`;
  const night = palette.stars;

  return (
    <>
      {/* 远丘：几乎化在地平线的雾里 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${FAR_TOP}%` }}>
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <path d={HILL_FAR.d} fill={aerial(tone.grassLit, palette.horizon, 0.22)} />
        </svg>
      </div>

      {/* 孤树：单独一个保持宽高比的 SVG，站在中丘之后、被中丘的坡挡住树脚。
          放进被横向拉伸的 Band 里的话，宽屏上树冠会被抻成一团面饼——
          地形经得起拉伸，具体的东西经不起 */}
      <div
        className="pointer-events-none absolute"
        style={{ left: "17%", bottom: `${100 - MID_TOP - 3.5}%`, width: "16vh", height: "13vh" }}
      >
        <svg aria-hidden="true" viewBox="-30 -50 60 52" width="100%" height="100%" preserveAspectRatio="xMidYMax meet">
          <g fill={aerial(mixColor(tone.grassNear, "#000000", 0.4), palette.horizon, 0.75)}>
            {/* 主干与分枝：伞形冠必须能看见底下的枝，否则就是一朵蘑菇 */}
            <path d="M-2.2 2 L-1.6 -14 L-4.6 -21 L-6 -20.2 L-2.6 -13 L-3.4 2 Z" />
            <path d="M2.2 2 L1.4 -13 L5.8 -20.6 L7.2 -19.8 L2.8 -12.6 L3.4 2 Z" />
            <path d="M-1.4 -8 L-0.2 -22 L1.4 -22 L1.2 -8 Z" />
            <path d="M-4.4 -19 L-13 -24.6 L-14 -23.2 L-4 -17.6 Z" />
            <path d="M5.4 -19.4 L14.2 -25 L15.2 -23.6 L5 -18 Z" />
            {/* 伞形冠：草原上的树被常年的风与啃食修剪成这个扁平的样子 */}
            <path d="M0 -45.5 C11 -45.5 20.5 -41.5 24 -35 C26.5 -30.5 24 -26.5 17 -26 C10 -25.6 5 -27.4 0 -27.4 C-5 -27.4 -10 -25.6 -17 -26 C-24 -26.5 -26.5 -30.5 -24 -35 C-20.5 -41.5 -11 -45.5 0 -45.5 Z" />
            {/* 冠下几簇散开的枝叶，破掉伞盖过于完整的边 */}
            <ellipse cx="-19" cy="-24" rx="5.5" ry="2.6" />
            <ellipse cx="16" cy="-23.4" rx="6" ry="2.8" />
          </g>
          {/* 逆光轮廓光：太阳在树的哪一侧，哪一侧的冠缘就发亮 */}
          {light.lowFactor > 0.25 && (
            <path
              d="M0 -45.5 C11 -45.5 20.5 -41.5 24 -35 C26.5 -30.5 24 -26.5 17 -26 C10 -25.6 5 -27.4 0 -27.4 C-5 -27.4 -10 -25.6 -17 -26 C-24 -26.5 -26.5 -30.5 -24 -35 C-20.5 -41.5 -11 -45.5 0 -45.5 Z"
              fill="none"
              stroke={tone.rim}
              strokeWidth={1.4}
              transform={`translate(${(tone.bias * 1.2).toFixed(2)} -0.8)`}
            />
          )}
        </svg>
      </div>

      {/* 中丘 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${MID_TOP}%` }}>
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <path d={HILL_MID.d} fill={aerial(tone.grassMid, palette.horizon, 0.5)} />
          {/* 丘顶逆光的一条亮边：草尖透光，是黄昏草原最抓人的一笔 */}
          {light.lowFactor > 0.2 && (
            <path
              d={HILL_MID.edge}
              fill="none"
              stroke={tone.rim}
              strokeWidth={1.6}
              vectorEffect="non-scaling-stroke"
              style={{ mixBlendMode: "screen" }}
            />
          )}
        </svg>
      </div>

      {/* 草地 */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden"
        style={{ top: `${HORIZON_PCT}%`, background: ground }}
      >
        {/* 萤火虫 */}
        {quality === "full" && animate && night > 0.3 && (
          <div className="absolute inset-0" style={{ opacity: night }}>
            {FIREFLIES.map((f) => (
              <span
                key={f.id}
                className="sky-firefly absolute rounded-full"
                style={{
                  left: `${f.left}%`,
                  top: `${f.top}%`,
                  width: `${f.size}px`,
                  height: `${f.size}px`,
                  background: "#e8ff9a",
                  boxShadow: "0 0 7px 2px rgba(200,255,120,0.75)",
                  animationDuration: `${f.duration}s`,
                  animationDelay: `${f.delay}s`,
                }}
              />
            ))}
          </div>
        )}

        {/* 前景草叶 */}
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          {SWAY_GROUPS.map((group, g) => {
            const blades = BLADES.filter((b) => b.group === group && (quality === "full" || b.depth > 0.4));
            return (
              <g
                key={group}
                className={animate ? "sky-grass-sway" : undefined}
                style={
                  animate ? { animationDuration: `${3.6 + g * 0.7}s`, animationDelay: `${-g * 0.55}s` } : undefined
                }
              >
                {blades.map((b) => (
                  <path key={b.id} d={b.d} fill={mixColor(tone.grassNear, "#000000", 0.25 * b.depth)} />
                ))}
              </g>
            );
          })}
        </svg>
      </div>
    </>
  );
}
