"use client";

// 城市主体改用透明写实资源；窗灯与城市光污染继续随太阳高度和本地作息渐变。

import { mulberry32 } from "@/lib/prng";
import { useMemo } from "react";
import RasterLandscape from "./RasterLandscape";
import type { SceneProps } from "./_shared";
import { withAlpha } from "./_shared";

const CITY_SRC = "/sky-scenes/city.webp";

const OCCUPANCY: Array<[number, number]> = [
  [0, 0.42],
  [2, 0.24],
  [4, 0.14],
  [6, 0.28],
  [8, 0.48],
  [12, 0.5],
  [17, 0.7],
  [19, 0.9],
  [21, 0.86],
  [23, 0.62],
  [24, 0.42],
];

const LIGHTS = (() => {
  const random = mulberry32(0xc17004);
  return Array.from({ length: 150 }, (_, index) => ({
    id: `city-light-${index}`,
    left: 2 + random() * 96,
    top: 55 + random() * 39,
    threshold: random(),
    cool: random() > 0.82,
    size: 1 + random() * 1.3,
  })).sort((a, b) => a.threshold - b.threshold);
})();

function occupancyAt(hour: number): number {
  const normalized = ((hour % 24) + 24) % 24;
  let index = 0;
  while (index < OCCUPANCY.length - 2 && normalized > OCCUPANCY[index + 1][0]) index++;
  const [fromHour, fromValue] = OCCUPANCY[index];
  const [toHour, toValue] = OCCUPANCY[index + 1];
  return fromValue + ((toValue - fromValue) * (normalized - fromHour)) / (toHour - fromHour);
}

export default function City({ render, quality }: SceneProps) {
  const { palette, localHour, sunAltitude } = render;
  const darkness = Math.max(0, Math.min(1, (2 - sunAltitude) / 9));
  const litRatio = useMemo(() => Math.round(darkness * occupancyAt(localHour) * 50) / 50, [darkness, localHour]);
  const lightPool = quality === "full" ? LIGHTS : LIGHTS.filter((_, index) => index % 2 === 0);
  const litCount = Math.round(lightPool.length * litRatio);

  return (
    <>
      {palette.stars > 0.05 && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0"
          style={{
            top: "28%",
            height: "44%",
            opacity: palette.stars * 0.5 * (0.35 + 0.65 * litRatio),
            background: `radial-gradient(ellipse 72% 100% at 50% 100%, ${withAlpha("#ff9a4a", 0.4)} 0%, ${withAlpha("#ff8c3c", 0.12)} 48%, transparent 78%)`,
            mixBlendMode: "screen",
          }}
        />
      )}

      <RasterLandscape render={render} src={CITY_SRC} exposure={0.94} warmGlow={0.3} />

      {litCount > 0 && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            WebkitMaskImage: `url("${CITY_SRC}")`,
            WebkitMaskPosition: "center bottom",
            WebkitMaskRepeat: "no-repeat",
            WebkitMaskSize: "cover",
            maskImage: `url("${CITY_SRC}")`,
            maskPosition: "center bottom",
            maskRepeat: "no-repeat",
            maskSize: "cover",
          }}
        >
          {lightPool.slice(0, litCount).map((light) => (
            <span
              key={light.id}
              className="absolute rounded-[1px] mix-blend-screen"
              style={{
                left: `${light.left}%`,
                top: `${light.top}%`,
                width: `${light.size}px`,
                height: `${Math.max(1, light.size * 0.72)}px`,
                background: light.cool ? "#d9ecff" : "#ffd08a",
                boxShadow: light.cool ? "0 0 4px #9ac7ff" : "0 0 5px #ffad55",
                opacity: 0.5 + 0.5 * litRatio,
              }}
            />
          ))}
        </div>
      )}

      {palette.stars > 0.05 && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[25%] blur-[8px] mix-blend-screen"
          style={{
            opacity: palette.stars * 0.42,
            background: `linear-gradient(to bottom, transparent, ${withAlpha("#ffb15e", 0.28)})`,
          }}
        />
      )}
    </>
  );
}
