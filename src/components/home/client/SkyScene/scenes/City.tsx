"use client";

// 方块像素城市：层叠天际线、立面侧影、昼夜窗灯和楼顶信标。

import { useMemo } from "react";
import PixelStage from "./PixelStage";
import { type SceneProps, aerial, litSurface, mixColor } from "./_shared";

interface BuildingSpec {
  id: string;
  x: number;
  width: number;
  top: number;
  base: number;
  depth: number;
  crown?: "step" | "antenna";
}

const FAR_BUILDINGS: BuildingSpec[] = [
  { id: "f0", x: -4, width: 20, top: 116, base: 150, depth: 0 },
  { id: "f1", x: 18, width: 18, top: 108, base: 150, depth: 0, crown: "step" },
  { id: "f2", x: 38, width: 24, top: 120, base: 150, depth: 0 },
  { id: "f3", x: 64, width: 16, top: 104, base: 150, depth: 0, crown: "antenna" },
  { id: "f4", x: 82, width: 28, top: 114, base: 150, depth: 0 },
  { id: "f5", x: 112, width: 18, top: 106, base: 150, depth: 0 },
  { id: "f6", x: 132, width: 24, top: 118, base: 150, depth: 0 },
  { id: "f7", x: 158, width: 18, top: 110, base: 150, depth: 0, crown: "step" },
  { id: "f8", x: 178, width: 26, top: 120, base: 150, depth: 0 },
  { id: "f9", x: 206, width: 18, top: 102, base: 150, depth: 0, crown: "antenna" },
  { id: "f10", x: 226, width: 24, top: 114, base: 150, depth: 0 },
  { id: "f11", x: 252, width: 16, top: 106, base: 150, depth: 0 },
  { id: "f12", x: 270, width: 28, top: 118, base: 150, depth: 0 },
  { id: "f13", x: 300, width: 22, top: 108, base: 150, depth: 0 },
];

const NEAR_BUILDINGS: BuildingSpec[] = [
  { id: "n0", x: -6, width: 28, top: 108, base: 164, depth: 0.78 },
  { id: "n1", x: 20, width: 24, top: 96, base: 164, depth: 0.86, crown: "step" },
  { id: "n2", x: 46, width: 22, top: 80, base: 164, depth: 1, crown: "antenna" },
  { id: "n3", x: 70, width: 30, top: 112, base: 164, depth: 0.82 },
  { id: "n4", x: 102, width: 22, top: 98, base: 164, depth: 0.94 },
  { id: "n5", x: 126, width: 28, top: 116, base: 164, depth: 0.8 },
  { id: "n6", x: 156, width: 24, top: 104, base: 164, depth: 0.9, crown: "step" },
  { id: "n7", x: 182, width: 30, top: 116, base: 164, depth: 0.82 },
  { id: "n8", x: 214, width: 20, top: 92, base: 164, depth: 0.96, crown: "antenna" },
  { id: "n9", x: 236, width: 28, top: 108, base: 164, depth: 0.86 },
  { id: "n10", x: 266, width: 24, top: 84, base: 164, depth: 1, crown: "step" },
  { id: "n11", x: 292, width: 30, top: 112, base: 164, depth: 0.82 },
];

const ROAD_MARKS = Array.from({ length: 20 }, (_, index) => ({
  id: `road-mark-${index}`,
  x: index * 18 - 6,
}));

const OCCUPANCY: Array<[number, number]> = [
  [0, 0.42],
  [4, 0.14],
  [7, 0.34],
  [12, 0.48],
  [17, 0.7],
  [19, 0.92],
  [22, 0.78],
  [24, 0.42],
];

function occupancyAt(hour: number): number {
  const normalized = ((hour % 24) + 24) % 24;
  let index = 0;
  while (index < OCCUPANCY.length - 2 && normalized > OCCUPANCY[index + 1][0]) index++;
  const [fromHour, fromValue] = OCCUPANCY[index];
  const [toHour, toValue] = OCCUPANCY[index + 1];
  return fromValue + ((toValue - fromValue) * (normalized - fromHour)) / (toHour - fromHour);
}

function windowThreshold(buildingIndex: number, column: number, row: number): number {
  return ((buildingIndex * 37 + column * 23 + row * 17) % 101) / 100;
}

function Building({
  spec,
  index,
  facade,
  topFace,
  side,
  darkWindow,
  litRatio,
  quality,
  animate,
}: {
  spec: BuildingSpec;
  index: number;
  facade: string;
  topFace: string;
  side: string;
  darkWindow: string;
  litRatio: number;
  quality: SceneProps["quality"];
  animate: boolean;
}) {
  const columns = Math.max(2, Math.floor((spec.width - 6) / 6));
  const rows = Math.max(2, Math.floor((spec.base - spec.top - 10) / 7));
  const gapX = (spec.width - 6) / columns;
  const windows = [];

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (quality === "lite" && (row + column) % 2) continue;
      const threshold = windowThreshold(index, column, row);
      const lit = threshold < litRatio;
      windows.push(
        <rect
          key={`${row}-${column}`}
          x={spec.x + 4 + column * gapX}
          y={spec.top + 7 + row * 7}
          width={2}
          height={3}
          fill={lit ? (threshold > 0.82 ? "#d9efff" : "#ffd477") : darkWindow}
          opacity={lit ? 0.95 : 0.62}
        />,
      );
    }
  }

  return (
    <g>
      {spec.crown === "step" && (
        <rect x={spec.x + 5} y={spec.top - 4} width={spec.width - 10} height={5} fill={facade} />
      )}
      {spec.crown === "antenna" && (
        <>
          <rect x={spec.x + spec.width / 2 - 1} y={spec.top - 10} width={2} height={10} fill={side} />
          <rect
            x={spec.x + spec.width / 2 - 1}
            y={spec.top - 12}
            width={2}
            height={2}
            fill="#ff5c5c"
            className={animate ? "sky-beacon" : undefined}
          />
        </>
      )}
      <rect x={spec.x} y={spec.top} width={spec.width} height={spec.base - spec.top} fill={facade} />
      <rect x={spec.x + spec.width - 5} y={spec.top} width={5} height={spec.base - spec.top} fill={side} />
      <path
        fill={topFace}
        d={`M${spec.x} ${spec.top}L${spec.x + 4} ${spec.top - 4}H${spec.x + spec.width + 4}L${spec.x + spec.width} ${spec.top}Z`}
      />
      {windows}
    </g>
  );
}

export default function City({ render, quality, animate }: SceneProps) {
  const { palette, light, localHour, sunAltitude } = render;
  const tone = useMemo(() => {
    const facade = litSurface("#66758d", light, palette.zenith, 0.9);
    return {
      far: aerial(facade, palette.horizon, 0.08),
      farTop: aerial(mixColor(facade, light.color, 0.22), palette.horizon, 0.08),
      farSide: aerial(mixColor(facade, "#33425c", 0.5), palette.horizon, 0.08),
      near: mixColor(facade, palette.groundNear, 0.22),
      nearTop: mixColor(facade, light.color, 0.24 * light.intensity),
      nearSide: mixColor(facade, "#26354e", 0.58),
      window: mixColor(palette.zenith, "#0b1728", 0.62),
      road: mixColor(palette.groundNear, "#141b2b", 0.68),
    };
  }, [palette, light]);

  const darkness = Math.max(0, Math.min(1, (2 - sunAltitude) / 9));
  const litRatio = Math.round(darkness * occupancyAt(localHour) * 20) / 20;
  return (
    <PixelStage className="sky-pixel-mobile-lower">
      {/* 夜间光污染也量化成水平像素色带。 */}
      {palette.stars > 0.05 && (
        <g fill="#ff9a4a" opacity={palette.stars * (0.08 + 0.13 * litRatio)} style={{ mixBlendMode: "screen" }}>
          <rect x={0} y={108} width={320} height={8} />
          <rect x={24} y={100} width={272} height={8} opacity={0.52} />
          <rect x={64} y={92} width={192} height={8} opacity={0.3} />
        </g>
      )}

      {FAR_BUILDINGS.map((building, index) => (
        <Building
          key={building.id}
          spec={building}
          index={index}
          facade={tone.far}
          topFace={tone.farTop}
          side={tone.farSide}
          darkWindow={tone.window}
          litRatio={litRatio * 0.7}
          quality={quality}
          animate={animate}
        />
      ))}
      {NEAR_BUILDINGS.map((building, index) => (
        <Building
          key={building.id}
          spec={building}
          index={index + FAR_BUILDINGS.length}
          facade={tone.near}
          topFace={tone.nearTop}
          side={tone.nearSide}
          darkWindow={tone.window}
          litRatio={litRatio}
          quality={quality}
          animate={animate}
        />
      ))}

      <rect x={0} y={160} width={320} height={20} fill={tone.road} />
      <rect x={0} y={160} width={320} height={4} fill={tone.nearSide} />
      <g fill="#ffd477" opacity={0.22 + 0.68 * litRatio}>
        {ROAD_MARKS.map((mark) => (
          <rect key={mark.id} x={mark.x} y={166} width={8} height={2} />
        ))}
      </g>
    </PixelStage>
  );
}
