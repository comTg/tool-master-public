"use client";

// 方块像素草原：层叠草坡、一棵块状树、近景草簇与夜间萤火虫。

import { mulberry32 } from "@/lib/prng";
import { useMemo } from "react";
import PixelStage, { VoxelBlock } from "./PixelStage";
import { type SceneProps, aerial, litSurface, mixColor } from "./_shared";

const GRASS = Array.from({ length: 42 }, (_, index) => ({
  x: index * 8 - 4,
  y: 148 + ((index * 7) % 22),
  height: 5 + ((index * 11) % 10),
}));

const FIREFLIES = (() => {
  const random = mulberry32(0x9a5504);
  return Array.from({ length: 18 }, (_, index) => ({
    id: `grass-fly-${index}`,
    x: 10 + random() * 300,
    y: 126 + random() * 43,
    delay: -random() * 10,
    duration: 4 + random() * 6,
  }));
})();

export default function Grassland({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;
  const tone = useMemo(() => {
    const grass = litSurface("#65a943", light, palette.zenith, 1.02);
    const leaf = litSurface("#34783b", light, palette.zenith, 0.9);
    return {
      far: aerial(grass, palette.horizon, 0.12),
      grass,
      grassShade: mixColor(grass, "#28542d", 0.52),
      leaf,
      leafShade: mixColor(leaf, "#163d2c", 0.58),
      leafLight: mixColor(leaf, light.color, 0.22 * light.intensity),
      soil: mixColor(litSurface("#795a37", light, palette.zenith, 0.76), palette.groundNear, 0.38),
      trunk: litSurface("#735038", light, palette.zenith, 0.78),
      trunkShade: litSurface("#493327", light, palette.zenith, 0.66),
    };
  }, [palette, light]);

  return (
    <PixelStage>
      {/* 远坡采用大台阶，中心地平线保持低矮开阔。 */}
      <path
        fill={tone.far}
        d="M0 180V128H24V124H48V120H72V116H96V118H120V122H144V124H168V122H192V118H216V114H240V116H264V120H288V124H320V180Z"
      />
      <path
        fill={tone.grass}
        d="M0 180V144H20V140H44V136H68V138H92V142H116V146H140V142H164V138H188V134H212V136H236V140H260V144H284V140H304V136H320V180Z"
      />
      <path
        fill={tone.soil}
        d="M0 158V148H20V144H44V140H68V142H92V146H116V150H140V146H164V142H188V138H212V140H236V144H260V148H284V144H304V140H320V180H0Z"
      />
      <path
        fill={tone.grassShade}
        d="M0 154V144H20V140H44V136H68V138H92V142H116V146H140V142H164V138H188V134H212V136H236V140H260V144H284V140H304V136H320V146H304V144H284V148H260V152H236V148H212V144H188V146H164V150H140V154H116V150H92V146H68V144H44V148H20V152Z"
      />

      {/* 标志性方块树靠近中心但不压住主标题。 */}
      <g transform="translate(250 158)">
        <rect x={-6} y={-34} width={12} height={42} fill={tone.trunk} />
        <rect x={0} y={-34} width={6} height={42} fill={tone.trunkShade} />
        <rect x={-14} y={-42} width={28} height={12} fill={tone.leafShade} />
        <rect x={-26} y={-54} width={52} height={20} fill={tone.leaf} />
        <rect x={-18} y={-64} width={36} height={12} fill={tone.leaf} />
        <rect x={-8} y={-70} width={24} height={8} fill={tone.leafLight} />
        <rect x={-34} y={-48} width={12} height={16} fill={tone.leafShade} />
        <rect x={22} y={-46} width={14} height={14} fill={tone.leafShade} />
        <rect x={-20} y={-54} width={18} height={8} fill={tone.leafLight} />
      </g>

      {/* 近景草叶每根只占 2px，整组用整格步进摆动。 */}
      <g className={animate ? "sky-pixel-grass" : undefined} fill={tone.grass}>
        {GRASS.slice(0, quality === "full" ? GRASS.length : 24).map((blade) => (
          <g key={blade.x}>
            <rect x={blade.x} y={blade.y - blade.height} width={2} height={blade.height} />
            <rect x={blade.x + 2} y={blade.y - Math.round(blade.height * 0.65)} width={4} height={2} />
          </g>
        ))}
      </g>

      {quality === "full" && (
        <g fill={tone.grassShade} opacity={0.82}>
          <rect x={18} y={166} width={18} height={4} />
          <rect x={86} y={156} width={14} height={4} />
          <rect x={142} y={170} width={22} height={4} />
          <rect x={238} y={160} width={18} height={4} />
          <rect x={286} y={172} width={20} height={4} />
        </g>
      )}

      <VoxelBlock
        x={-6}
        y={172}
        width={72}
        height={13}
        depth={4}
        top={tone.grass}
        front={tone.soil}
        side={tone.grassShade}
      />
      <VoxelBlock
        x={103}
        y={174}
        width={58}
        height={11}
        depth={4}
        top={tone.grass}
        front={tone.soil}
        side={tone.grassShade}
      />
      <VoxelBlock
        x={201}
        y={171}
        width={64}
        height={14}
        depth={4}
        top={tone.grass}
        front={tone.soil}
        side={tone.grassShade}
      />
      <VoxelBlock
        x={294}
        y={175}
        width={34}
        height={10}
        depth={4}
        top={tone.grass}
        front={tone.soil}
        side={tone.grassShade}
      />

      {quality === "full" && render.palette.stars > 0.3 && (
        <g opacity={render.palette.stars}>
          {FIREFLIES.map((fly) => (
            <rect
              key={fly.id}
              x={fly.x}
              y={fly.y}
              width={2}
              height={2}
              fill="#efff86"
              className={animate ? "sky-firefly" : undefined}
              style={animate ? { animationDelay: `${fly.delay}s`, animationDuration: `${fly.duration}s` } : undefined}
            />
          ))}
        </g>
      )}
    </PixelStage>
  );
}
