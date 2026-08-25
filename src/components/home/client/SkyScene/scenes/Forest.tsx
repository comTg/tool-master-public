"use client";

// 森林主体改用透明写实资源；晨昏雾光继续由实时日角控制。

import RasterLandscape from "./RasterLandscape";
import type { SceneProps } from "./_shared";
import { withAlpha } from "./_shared";

const RAYS = [
  { angle: -22, width: 7, opacity: 0.36 },
  { angle: -11, width: 5, opacity: 0.58 },
  { angle: 2, width: 8, opacity: 0.42 },
  { angle: 15, width: 5, opacity: 0.3 },
] as const;

export default function Forest({ render, quality, animate }: SceneProps) {
  const { light, palette } = render;
  const mist = (0.22 + 0.78 * light.lowFactor) * (0.25 + 0.75 * palette.intensity);
  const rayStrength =
    light.onScreen && light.altitude > -1 && light.altitude < 22
      ? Math.min(1, (light.altitude + 1) / 8) *
        (1 - Math.max(0, light.altitude - 12) / 10) *
        light.intensity *
        (1 - light.moonWeight)
      : 0;

  return (
    <>
      <RasterLandscape render={render} src="/sky-scenes/forest.webp" exposure={0.9} warmGlow={0.28} />

      {/* 资源已有层间薄雾，这一层只在晨昏略微加强，不再用雾带遮住树木细节。 */}
      {quality === "full" && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-[-8%] bottom-[8%] h-[31%] blur-[16px]"
          style={{
            opacity: mist * 0.28,
            background: `radial-gradient(ellipse at 50% 55%, ${withAlpha(palette.horizon, 0.72)}, transparent 70%)`,
          }}
        />
      )}

      {quality === "full" && rayStrength > 0.04 && (
        <div
          aria-hidden
          className="pointer-events-none absolute"
          style={{ left: `${light.xPct}%`, top: `${Math.max(8, light.yPct)}%`, opacity: rayStrength * 0.48 }}
        >
          {RAYS.map((ray, index) => (
            <div
              key={ray.angle}
              className={
                animate ? "sky-ray absolute -translate-x-1/2 blur-[8px]" : "absolute -translate-x-1/2 blur-[8px]"
              }
              style={{
                width: `${ray.width}vw`,
                height: "68vh",
                transformOrigin: "top center",
                transform: `rotate(${ray.angle}deg)`,
                opacity: ray.opacity,
                background: `linear-gradient(to bottom, ${withAlpha(light.color, 0.5)}, ${withAlpha(light.color, 0.1)} 48%, transparent 82%)`,
                mixBlendMode: "screen",
                animationDuration: `${10 + index * 2.5}s`,
                animationDelay: `${-index * 2.2}s`,
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}
