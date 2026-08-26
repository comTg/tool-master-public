"use client";

// 方块像素云海：露出云面的山尖、分层方块云顶与破云光柱。

import { useMemo } from "react";
import PixelStage, { pixelCloudPath } from "./PixelStage";
import { type SceneProps, aerial, litSurface, mixColor } from "./_shared";

const CLOUD_ROWS = [
  { y: 118, heights: [0, 4, 8, 12, 8, 4, 0, 4, 8, 4], depth: 0.08, duration: 68, delay: -12 },
  { y: 132, heights: [4, 8, 16, 20, 16, 12, 4, 8, 12, 8], depth: 0.34, duration: 56, delay: -24 },
  { y: 148, heights: [8, 16, 24, 28, 20, 12, 8, 16, 20, 12], depth: 0.65, duration: 44, delay: -8 },
  { y: 168, heights: [12, 24, 32, 38, 30, 20, 12, 18, 28, 20], depth: 1, duration: 36, delay: -18 },
] as const;

export default function CloudSea({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;
  const tone = useMemo(() => {
    const cloud = litSurface("#f4fbff", light, palette.zenith, 1.38);
    const mountain = litSurface("#536179", light, palette.zenith, 0.86);
    return {
      cloud,
      cloudShade: mixColor(cloud, "#8298b5", 0.48),
      cloudDeep: mixColor(cloud, palette.groundNear, 0.58),
      mountain: aerial(mountain, palette.horizon, 0.14),
      mountainShade: aerial(mixColor(mountain, "#24334d", 0.62), palette.horizon, 0.14),
      rim: mixColor(cloud, light.color, 0.34),
    };
  }, [palette, light]);

  const shaftStrength =
    light.onScreen && light.altitude > -2 && light.altitude < 18
      ? Math.min(1, (light.altitude + 2) / 7) *
        (1 - Math.max(0, light.altitude - 9) / 9) *
        light.intensity *
        (1 - light.moonWeight)
      : 0;

  return (
    <PixelStage>
      {/* 云上山峰只露出尖顶，主峰分布在两侧，中央保持较低。 */}
      <path
        fill={tone.mountain}
        d="M0 150V120H16V112H28V104H40V92H52V80H64V92H76V104H88V116H104V132H120V124H132V116H144V108H156V100H168V108H180V118H192V132H208V120H220V108H232V96H244V84H256V96H268V108H280V120H296V128H320V180H0Z"
      />
      <path
        fill={tone.mountainShade}
        d="M52 80H64V92H76V104H88V116H104V136H52ZM168 108H180V118H192V134H168ZM244 84H256V96H268V108H280V120H296V136H244Z"
      />
      <path
        fill={tone.rim}
        opacity={0.34}
        d="M38 94L52 80H64L50 86ZM142 110L156 100H164L152 106ZM230 98L244 84H256L242 90Z"
      />
      <g fill={tone.rim} opacity={light.lowFactor * 0.48} style={{ mixBlendMode: "screen" }}>
        <rect x={40} y={92} width={12} height={4} />
        <rect x={52} y={80} width={12} height={4} />
        <rect x={144} y={108} width={12} height={4} />
        <rect x={232} y={96} width={12} height={4} />
        <rect x={244} y={84} width={12} height={4} />
      </g>

      {shaftStrength > 0.04 && quality === "full" && (
        <g
          className={animate ? "sky-ray" : undefined}
          fill={light.color}
          opacity={shaftStrength * 0.2}
          style={{ mixBlendMode: "screen" }}
        >
          <path
            d={`M${light.xPct * 3.2 - 8} 42H${light.xPct * 3.2 + 4}L${light.xPct * 3.2 - 34} 148H${light.xPct * 3.2 - 60}Z`}
          />
          <path
            d={`M${light.xPct * 3.2 + 12} 50H${light.xPct * 3.2 + 22}L${light.xPct * 3.2 + 54} 148H${light.xPct * 3.2 + 34}Z`}
          />
        </g>
      )}

      {CLOUD_ROWS.slice(0, quality === "full" ? CLOUD_ROWS.length : 3).map((row, index) => {
        const top = aerial(tone.cloud, palette.horizon, row.depth);
        const shade = mixColor(top, index < 2 ? tone.cloudShade : tone.cloudDeep, 0.4 + row.depth * 0.3);
        return (
          <g
            key={row.y}
            className={animate ? "sky-pixel-cloud" : undefined}
            style={animate ? { animationDuration: `${row.duration}s`, animationDelay: `${row.delay}s` } : undefined}
          >
            <path fill={shade} d={pixelCloudPath(row.y + 6, row.heights)} />
            <path fill={top} d={pixelCloudPath(row.y, row.heights, row.y + 12 + row.depth * 8)} />
            <path
              fill={tone.rim}
              opacity={0.18 + 0.36 * light.intensity}
              d={pixelCloudPath(row.y - 1, row.heights, row.y + 2)}
            />
          </g>
        );
      })}
    </PixelStage>
  );
}
