"use client";

// 云海主体改用透明写实资源；低层云做缓慢视差，晨昏保留破云光束。

import RasterLandscape from "./RasterLandscape";
import type { SceneProps } from "./_shared";
import { withAlpha } from "./_shared";

const CLOUD_SEA_SRC = "/sky-scenes/cloud-sea.webp";
const SHAFTS = [
  { angle: -31, width: 8, opacity: 0.36 },
  { angle: -17, width: 6, opacity: 0.58 },
  { angle: -2, width: 10, opacity: 0.42 },
  { angle: 15, width: 7, opacity: 0.5 },
  { angle: 29, width: 8, opacity: 0.3 },
] as const;

export default function CloudSea({ render, quality, animate }: SceneProps) {
  const { light } = render;
  const shaftStrength =
    light.onScreen && light.altitude > -2 && light.altitude < 18
      ? Math.min(1, (light.altitude + 2) / 7) *
        (1 - Math.max(0, light.altitude - 9) / 9) *
        light.intensity *
        (1 - light.moonWeight)
      : 0;

  return (
    <>
      <RasterLandscape render={render} src={CLOUD_SEA_SRC} exposure={1.06} warmGlow={0.56} copyScrim={0.38} />

      {quality === "full" && animate && (
        <>
          <div
            aria-hidden
            className="sky-cloud-drift pointer-events-none absolute inset-[-2%] mix-blend-screen"
            style={{
              backgroundImage: `url("${CLOUD_SEA_SRC}")`,
              backgroundPosition: "center bottom",
              backgroundRepeat: "no-repeat",
              backgroundSize: "cover",
              opacity: 0.1,
              WebkitMaskImage: "linear-gradient(to bottom, transparent 52%, rgba(0,0,0,.45) 69%, #000 100%)",
              maskImage: "linear-gradient(to bottom, transparent 52%, rgba(0,0,0,.45) 69%, #000 100%)",
              animationDuration: "64s",
            }}
          />
          <div
            aria-hidden
            className="sky-cloud-drift pointer-events-none absolute inset-[-3%] mix-blend-soft-light"
            style={{
              backgroundImage: `url("${CLOUD_SEA_SRC}")`,
              backgroundPosition: "center bottom",
              backgroundRepeat: "no-repeat",
              backgroundSize: "cover",
              opacity: 0.08,
              WebkitMaskImage: "linear-gradient(to bottom, transparent 66%, #000 88%)",
              maskImage: "linear-gradient(to bottom, transparent 66%, #000 88%)",
              animationDuration: "86s",
              animationDirection: "alternate-reverse",
            }}
          />
        </>
      )}

      {quality === "full" && shaftStrength > 0.04 && (
        <div
          aria-hidden
          className="pointer-events-none absolute"
          style={{
            left: `${light.xPct}%`,
            top: `${Math.max(8, light.yPct)}%`,
            opacity: shaftStrength * 0.55,
          }}
        >
          {SHAFTS.map((shaft, index) => (
            <div
              key={shaft.angle}
              className={
                animate ? "sky-ray absolute -translate-x-1/2 blur-[10px]" : "absolute -translate-x-1/2 blur-[10px]"
              }
              style={{
                width: `${shaft.width}vw`,
                height: "72vh",
                transformOrigin: "top center",
                transform: `rotate(${shaft.angle}deg)`,
                opacity: shaft.opacity,
                background: `linear-gradient(to bottom, ${withAlpha(light.color, 0.52)}, ${withAlpha(light.color, 0.14)} 44%, transparent 82%)`,
                mixBlendMode: "screen",
                animationDuration: `${12 + index * 2.1}s`,
                animationDelay: `${-index * 2.6}s`,
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}
