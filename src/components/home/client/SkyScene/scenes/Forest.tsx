"use client";
// 森林：三重针叶林剪影 + 层间雾带，日角低时透出丁达尔光。
//
// 针叶林之所以适合做剪影，是因为它的信息几乎全在轮廓上——树冠是一层层的水平枝盘，
// 侧影是带缺口的锯齿三角。所以这里不给树任何内部细节，只把锯齿画准。
//
// 让"一片林子"和"一排三角形"区分开的是雾：每一排树的脚下垫一条雾带，
// 后排就被推远了。这条雾带在晨昏最浓（水汽在近地面凝结），正午基本散尽。

import { mulberry32 } from "@/lib/prng";
import { useMemo } from "react";
import { HORIZON_PCT, type SceneProps, aerial, bandAspect, litSurface, mixColor, withAlpha } from "./_shared";

interface TreeRow {
  id: string;
  topPct: number;
  /** 整排树合成的一条 path。逐棵一个节点没必要，浏览器只需要一条路径 */
  d: string;
  /** 树脚所在的 y（band 坐标），这条线以下是林地 */
  floorY: number;
  /** 0 = 最远，1 = 最近 */
  depth: number;
}

/**
 * 一棵冷杉的侧影。
 *
 * 枝盘的画法：从树梢往下，每一层先向外下方甩出一根枝梢，再收回靠近树干，
 * 下一层再甩得更远。所以顶点序列必须是"外—内—外—内"且外点单调变宽；
 * 少了收回那一步，轮廓就变成一串菱形。
 */
const TIERS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0.16, 0.84],
  [0.07, 0.8],
  [0.34, 0.63],
  [0.16, 0.58],
  [0.58, 0.38],
  [0.28, 0.32],
  [0.82, 0.11],
  [0.4, 0.05],
  [1, 0],
];

function conifer(x: number, base: number, w: number, h: number, lean: number): string {
  const pt = (fx: number, fy: number, side: number) =>
    `${(x + side * w * fx + lean * fy).toFixed(2)} ${(base - h * fy).toFixed(2)}`;
  const left = TIERS.map(([fx, fy]) => `L${pt(fx, fy, -1)}`);
  const right = [...TIERS]
    .reverse()
    .slice(1)
    .map(([fx, fy]) => `L${pt(fx, fy, 1)}`);
  return `M${pt(0, 1, 1)} ${left.join(" ")} ${right.join(" ")} Z`;
}

function buildRow(seed: number, topPct: number, base: number, minH: number, maxH: number, spacing: number): string {
  const rnd = mulberry32(seed);
  // 冠幅要按 band 的横竖比例折算，否则宽屏上一棵树会摊成一张饼
  const unit = bandAspect(topPct);
  let x = -8;
  let d = "";
  while (x < 108) {
    const h = minH + rnd() * (maxH - minH);
    // 冠幅与树高强相关：同一片林子里矮树也是瘦的，随机解耦会显得很假
    const w = h * (0.2 + rnd() * 0.08) * unit;
    d += `${conifer(x, base, w, h, (rnd() - 0.5) * h * 0.05 * unit)} `;
    x += w * spacing * (0.7 + rnd() * 0.8);
  }
  return d;
}

const ROWS: TreeRow[] = [
  {
    id: "far",
    topPct: HORIZON_PCT - 8,
    d: buildRow(0xf0e01, HORIZON_PCT - 8, 42, 20, 34, 1.5),
    floorY: 42,
    depth: 0,
  },
  {
    id: "mid",
    topPct: HORIZON_PCT - 4,
    d: buildRow(0xf0e02, HORIZON_PCT - 4, 56, 32, 54, 1.35),
    floorY: 56,
    depth: 0.4,
  },
  {
    id: "near",
    topPct: HORIZON_PCT + 3,
    d: buildRow(0xf0e03, HORIZON_PCT + 3, 92, 52, 96, 1.15),
    floorY: 92,
    depth: 0.85,
  },
];

/** 丁达尔光的光束。角度围绕竖直方向张开，宽度随机 */
const RAYS = (() => {
  const rnd = mulberry32(0xf0e04);
  return Array.from({ length: 7 }, (_, i) => ({
    id: `ray-${i}`,
    angle: -26 + i * 8.5 + (rnd() - 0.5) * 4,
    width: 1.4 + rnd() * 3.4,
    opacity: 0.3 + rnd() * 0.7,
  }));
})();

export default function Forest({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;

  const tone = useMemo(
    () => ({
      // 针叶林的反照率极低（约 0.09），是所有自然地表里最暗的一类，
      // 所以哪怕正午也应该是深墨绿，不该被打亮成草坪的颜色
      canopy: litSurface("#26422b", light, palette.zenith, 0.8),
      floor: litSurface("#39401f", light, palette.zenith, 0.7),
    }),
    [palette, light],
  );

  // 雾在晨昏最浓、正午散尽；夜里虽然也有雾，但没有光照亮它，所以要乘上天光强度
  const mist = (0.25 + 0.75 * light.lowFactor) * (0.28 + 0.72 * palette.intensity);
  // 丁达尔光要的是"光穿过有悬浮物的空气"，条件苛刻：太阳露头、角度不高、且天够亮。
  // (1 - moonWeight) 把"换成月光"这件事摊成渐变，否则暮光里光柱会突然断掉
  const rayStrength =
    light.onScreen && light.altitude > -1 && light.altitude < 22
      ? Math.min(1, (light.altitude + 1) / 8) *
        (1 - Math.max(0, light.altitude - 12) / 10) *
        light.intensity *
        (1 - light.moonWeight)
      : 0;

  return (
    <>
      {/* 林地底色 */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0"
        style={{
          top: `${HORIZON_PCT}%`,
          background: `linear-gradient(to bottom, ${aerial(tone.floor, palette.horizon, 0.1)} 0%, ${mixColor(tone.floor, palette.groundNear, 0.65)} 100%)`,
        }}
      />

      {ROWS.map((row) => (
        <div key={row.id} className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${row.topPct}%` }}>
          <svg
            aria-hidden="true"
            className="absolute inset-0 h-full w-full"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {/* 这一排树站着的地面。没有它，后排树之间会漏出更远的层，纵深就乱了 */}
            <rect
              x="-2"
              y={row.floorY - 0.5}
              width="104"
              height={100 - row.floorY + 1}
              fill={aerial(tone.floor, palette.horizon, row.depth)}
            />
            <path d={row.d} fill={aerial(tone.canopy, palette.horizon, row.depth)} />
          </svg>

          {/* 层间雾带：压在这一排树的脚下，把它推到后面去 */}
          <div
            className="absolute inset-x-0"
            style={{
              top: `${row.floorY - 16}%`,
              height: "26%",
              opacity: mist * (1 - row.depth * 0.55),
              background: `linear-gradient(to bottom, transparent, ${withAlpha(mixColor(palette.horizon, "#ffffff", 0.3), 0.85)} 62%, transparent)`,
              filter: "blur(5px)",
            }}
          />

          {/* 丁达尔光画在中景与近景之间：从后排林梢透出来，被前排树挡住下半截 */}
          {row.id === "mid" && quality === "full" && rayStrength > 0.04 && (
            <div
              className="absolute"
              style={{
                // light.yPct 是相对整个视口的，这里换算到本 band 的局部坐标
                left: `${light.xPct}%`,
                top: `${((light.yPct - row.topPct) / (100 - row.topPct)) * 100}%`,
                opacity: rayStrength * 0.5,
              }}
            >
              {RAYS.map((ray) => (
                <div
                  key={ray.id}
                  className={
                    animate ? "sky-ray absolute -translate-x-1/2 blur-[6px]" : "absolute -translate-x-1/2 blur-[6px]"
                  }
                  style={{
                    width: `${ray.width}vw`,
                    height: "62vh",
                    transformOrigin: "top center",
                    transform: `rotate(${ray.angle}deg)`,
                    opacity: ray.opacity,
                    background: `linear-gradient(to bottom, ${withAlpha(light.color, 0.5)}, ${withAlpha(light.color, 0.12)} 45%, transparent 82%)`,
                    mixBlendMode: "screen",
                    animationDuration: `${9 + ray.width * 2.5}s`,
                    animationDelay: `${-ray.width * 3}s`,
                  }}
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
