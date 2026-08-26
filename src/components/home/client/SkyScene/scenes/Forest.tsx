"use client";

// 方块像素森林：层叠针叶林、苔藓地表、林间薄雾与晨昏光柱。

import { mulberry32 } from "@/lib/prng";
import { useMemo } from "react";
import PixelStage, { VoxelBlock } from "./PixelStage";
import { type SceneProps, aerial, litSurface, mixColor } from "./_shared";

interface PineSpec {
  x: number;
  y: number;
  scale: number;
  depth: number;
}

const PINES: PineSpec[] = [
  { x: 10, y: 148, scale: 1.5, depth: 1 },
  { x: 34, y: 146, scale: 1.15, depth: 0.72 },
  { x: 58, y: 148, scale: 1.65, depth: 0.96 },
  { x: 84, y: 145, scale: 0.82, depth: 0.58 },
  { x: 108, y: 148, scale: 0.55, depth: 0.82 },
  { x: 136, y: 146, scale: 0.45, depth: 0.48 },
  { x: 160, y: 148, scale: 0.5, depth: 0.68 },
  { x: 184, y: 146, scale: 0.45, depth: 0.5 },
  { x: 208, y: 148, scale: 0.58, depth: 0.88 },
  { x: 236, y: 146, scale: 0.78, depth: 0.62 },
  { x: 262, y: 148, scale: 1.62, depth: 1 },
  { x: 292, y: 146, scale: 1.18, depth: 0.74 },
  { x: 316, y: 148, scale: 1.48, depth: 0.94 },
];

const FIREFLIES = (() => {
  const random = mulberry32(0xf04e57);
  return Array.from({ length: 18 }, (_, index) => ({
    id: `forest-fly-${index}`,
    x: 8 + random() * 304,
    y: 124 + random() * 42,
    delay: -random() * 8,
    duration: 4 + random() * 5,
  }));
})();

function Pine({ spec, foliage, shade, trunk }: { spec: PineSpec; foliage: string; shade: string; trunk: string }) {
  return (
    <g transform={`translate(${spec.x} ${spec.y}) scale(${spec.scale})`}>
      <rect x={-3} y={-26} width={6} height={30} fill={trunk} />
      <path
        fill={shade}
        d="M-4-58H4V-52H10V-46H16V-40H10V-34H20V-28H14V-22H24V-16H8V-10H-8V-16H-24V-22H-14V-28H-20V-34H-10V-40H-16V-46H-10V-52H-4Z"
      />
      <path fill={foliage} opacity={0.72} d="M-4-61H4V-56H10V-50H2V-47H-8V-51H-12V-55H-6Z" />
      <path
        fill={foliage}
        d="M-4-58H2V-52H8V-46H2V-40H10V-34H4V-28H12V-22H6V-16H0V-10H-8V-16H-16V-22H-8V-28H-14V-34H-6V-40H-12V-46H-6V-52H-4Z"
      />
      <rect x={-10} y={-34} width={8} height={6} fill={foliage} />
      <rect x={4} y={-22} width={10} height={6} fill={shade} />
    </g>
  );
}

export default function Forest({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;
  const tone = useMemo(() => {
    const leaf = litSurface("#246340", light, palette.zenith, 0.86);
    const moss = litSurface("#4f7b3d", light, palette.zenith, 0.88);
    return {
      leaf,
      leafShade: mixColor(leaf, "#102e2a", 0.58),
      farLeaf: aerial(leaf, palette.horizon, 0.08),
      trunk: litSurface("#725238", light, palette.zenith, 0.72),
      moss,
      soil: mixColor(litSurface("#59442d", light, palette.zenith, 0.72), palette.groundNear, 0.45),
      mist: mixColor(palette.horizon, "#d7eff0", 0.32),
    };
  }, [palette, light]);

  const rayStrength =
    light.onScreen && light.altitude > -1 && light.altitude < 22
      ? Math.min(1, (light.altitude + 1) / 8) *
        (1 - Math.max(0, light.altitude - 12) / 10) *
        light.intensity *
        (1 - light.moonWeight)
      : 0;

  return (
    <PixelStage>
      {/* 背景树墙压低对比度，中心留出较矮的树冠给 Hero 文案。 */}
      <path
        fill={tone.farLeaf}
        d="M0 180V120H8V112H16V104H24V112H32V118H40V108H48V100H56V108H64V116H72V110H80V104H88V112H96V120H108V114H116V108H124V116H132V122H144V118H152V112H160V120H168V124H180V118H188V110H196V116H204V122H216V114H224V106H232V114H240V120H252V112H260V102H268V110H276V118H288V110H296V100H304V108H312V116H320V180Z"
      />

      {rayStrength > 0.04 && quality === "full" && (
        <g
          className={animate ? "sky-ray" : undefined}
          fill={light.color}
          opacity={rayStrength * 0.22}
          style={{ mixBlendMode: "screen" }}
        >
          <path
            d={`M${light.xPct * 3.2 - 10} 44H${light.xPct * 3.2 + 4}L${light.xPct * 3.2 - 32} 146H${light.xPct * 3.2 - 56}Z`}
          />
          <path
            d={`M${light.xPct * 3.2 + 8} 52H${light.xPct * 3.2 + 18}L${light.xPct * 3.2 + 44} 146H${light.xPct * 3.2 + 24}Z`}
          />
        </g>
      )}

      {/* 林地先画，再把近树种在上面，树脚不会浮起来。 */}
      <path fill={tone.soil} d="M0 180V144H32V140H68V144H104V138H140V142H176V146H212V140H248V144H284V138H320V180Z" />
      <path
        fill={tone.moss}
        d="M0 152V144H32V140H68V144H104V138H140V142H176V146H212V140H248V144H284V138H320V152H288V148H252V152H220V148H180V154H144V148H108V152H72V148H36V152Z"
      />

      {PINES.filter((pine) => quality === "full" || pine.depth > 0.7).map((pine) => {
        const foliage = pine.depth < 0.6 ? aerial(tone.leaf, palette.horizon, 0.18) : tone.leaf;
        return (
          <Pine
            key={`${pine.x}-${pine.scale}`}
            spec={pine}
            foliage={foliage}
            shade={tone.leafShade}
            trunk={tone.trunk}
          />
        );
      })}

      {/* 地表像素碎片：苔藓、石块和落叶。 */}
      {quality === "full" && (
        <g>
          <g fill={tone.leafShade} opacity={0.7}>
            <rect x={18} y={164} width={12} height={4} />
            <rect x={78} y={154} width={8} height={4} />
            <rect x={124} y={170} width={16} height={4} />
            <rect x={194} y={160} width={12} height={4} />
            <rect x={278} y={166} width={18} height={4} />
          </g>
          <g fill={tone.mist} opacity={0.14 + 0.22 * light.lowFactor}>
            <rect x={0} y={128} width={76} height={4} />
            <rect x={92} y={132} width={92} height={4} />
            <rect x={204} y={126} width={116} height={4} />
          </g>
        </g>
      )}

      {quality === "full" && render.palette.stars > 0.35 && (
        <g opacity={render.palette.stars}>
          {FIREFLIES.map((fly) => (
            <rect
              key={fly.id}
              x={fly.x}
              y={fly.y}
              width={2}
              height={2}
              fill="#efff88"
              className={animate ? "sky-firefly" : undefined}
              style={animate ? { animationDelay: `${fly.delay}s`, animationDuration: `${fly.duration}s` } : undefined}
            />
          ))}
        </g>
      )}
      <VoxelBlock
        x={-8}
        y={172}
        width={74}
        height={13}
        depth={4}
        top={tone.moss}
        front={tone.soil}
        side={tone.leafShade}
      />
      <VoxelBlock
        x={92}
        y={175}
        width={58}
        height={10}
        depth={4}
        top={tone.moss}
        front={tone.soil}
        side={tone.leafShade}
      />
      <VoxelBlock
        x={186}
        y={171}
        width={68}
        height={14}
        depth={4}
        top={tone.moss}
        front={tone.soil}
        side={tone.leafShade}
      />
      <VoxelBlock
        x={288}
        y={174}
        width={40}
        height={11}
        depth={4}
        top={tone.moss}
        front={tone.soil}
        side={tone.leafShade}
      />
    </PixelStage>
  );
}
