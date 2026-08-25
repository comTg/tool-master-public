"use client";

// 大海主体改用透明写实资源；多层纹理视差、波纹与天体反射共同提供真实海浪动感。

import { buildSeaGlints } from "@/lib/sea-glints";
import { useMemo } from "react";
import RasterLandscape from "./RasterLandscape";
import { HORIZON_PCT, type SceneProps, mixColor, withAlpha } from "./_shared";

const OCEAN_SRC = "/sky-scenes/ocean.webp";
const WAVE_ROWS = [4, 9, 15, 23, 33, 45, 59, 74, 91];

const WAVES = WAVE_ROWS.map((y, index) => {
  const depth = y / 100;
  const amplitude = 0.28 + depth * 2.3;
  const frequency = 17 - depth * 12;
  let d = "";

  // 三段相同曲线允许整组横移而不露出空白边。
  for (let segment = 0; segment < 3; segment++) {
    const offsetX = segment * 50 - 25;
    d += `M${offsetX} ${y}`;
    for (let x = 0; x <= 50; x += 2) {
      const yy = y + Math.sin((x / 50) * frequency * Math.PI * 2 + index) * amplitude;
      d += ` L${(offsetX + x).toFixed(1)} ${yy.toFixed(2)}`;
    }
  }

  return {
    id: `wave-${y}`,
    d,
    depth,
    strokeWidth: 0.45 + depth * 1.45,
    duration: 7 + depth * 15,
    delay: -index * 1.9,
  };
});

export default function Ocean({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;
  const waves = quality === "full" ? WAVES : WAVES.filter((_, index) => index % 2 === 0);
  const glitterOpacity =
    light.onScreen && light.altitude > -0.5 ? Math.min(0.9, light.intensity * (0.42 + 0.58 * light.lowFactor)) : 0;

  const glintRows = useMemo(
    () =>
      buildSeaGlints({
        centerX: light.xPct,
        highFactor: light.highFactor,
        opacity: glitterOpacity,
        quality,
        animate,
      }),
    [light.xPct, light.highFactor, glitterOpacity, quality, animate],
  );

  const reflectionOpacity = light.onScreen && light.altitude > -1.5 && light.altitude < 16 ? 0.58 * light.intensity : 0;
  const waveStroke = withAlpha(mixColor(palette.groundFar, light.color, 0.58), 0.42 + 0.5 * light.intensity);

  return (
    <>
      <RasterLandscape render={render} src={OCEAN_SRC} exposure={0.98} warmGlow={0.26} />

      {/* 两层同源纹理只在水面下半段轻微错位，模拟近浪滚动与远浪横移。 */}
      {quality === "full" && animate && (
        <>
          <div
            aria-hidden
            className="sky-ocean-roll pointer-events-none absolute inset-0 mix-blend-screen"
            style={{
              backgroundImage: `url("${OCEAN_SRC}")`,
              backgroundPosition: "center bottom",
              backgroundRepeat: "no-repeat",
              backgroundSize: "cover",
              filter: `brightness(${(0.28 + light.intensity * 0.72).toFixed(3)})`,
              opacity: 0.08 + 0.08 * light.intensity,
              WebkitMaskImage: "linear-gradient(to bottom, transparent 56%, rgba(0,0,0,.35) 68%, #000 100%)",
              maskImage: "linear-gradient(to bottom, transparent 56%, rgba(0,0,0,.35) 68%, #000 100%)",
            }}
          />
          <div
            aria-hidden
            className="sky-ocean-roll sky-ocean-roll-reverse pointer-events-none absolute inset-0 mix-blend-soft-light"
            style={{
              backgroundImage: `url("${OCEAN_SRC}")`,
              backgroundPosition: "center bottom",
              backgroundRepeat: "no-repeat",
              backgroundSize: "cover",
              opacity: 0.11,
              WebkitMaskImage: "linear-gradient(to bottom, transparent 68%, #000 88%)",
              maskImage: "linear-gradient(to bottom, transparent 68%, #000 88%)",
            }}
          />
        </>
      )}

      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden"
        style={{ top: `${HORIZON_PCT}%` }}
      >
        <div
          className="absolute top-0 h-[34%] w-[18%] -translate-x-1/2 blur-[4px] mix-blend-screen"
          style={{
            left: `${light.xPct}%`,
            opacity: reflectionOpacity,
            background: `radial-gradient(ellipse 55% 100% at 50% 0%, ${withAlpha(light.color, 0.95)} 0%, ${withAlpha(light.color, 0.3)} 42%, transparent 80%)`,
          }}
        />

        {glintRows.length > 0 && (
          <svg
            aria-hidden="true"
            className="absolute inset-0 h-full w-full blur-[0.35px] mix-blend-screen"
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
                {row.glints.map((glint) => (
                  <rect
                    key={glint.id}
                    x={glint.x - glint.width / 2}
                    y={glint.y - glint.height / 2}
                    width={glint.width}
                    height={glint.height}
                    rx={glint.height / 2}
                    fillOpacity={glint.opacity}
                    className={animate ? `sky-glint-${glint.group}` : undefined}
                  />
                ))}
              </g>
            ))}
          </svg>
        )}

        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          {waves.map((wave) => (
            <g
              key={wave.id}
              className={animate ? "sky-swell" : undefined}
              style={animate ? { animationDuration: `${wave.duration}s`, animationDelay: `${wave.delay}s` } : undefined}
            >
              <path
                d={wave.d}
                fill="none"
                stroke={waveStroke}
                strokeWidth={wave.strokeWidth}
                strokeOpacity={0.07 + 0.24 * wave.depth}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
        </svg>
      </div>
    </>
  );
}
