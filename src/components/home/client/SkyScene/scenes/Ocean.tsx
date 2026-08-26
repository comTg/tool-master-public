"use client";

// 2.5D 方块海岸：多层水体、有厚度的浪峰、边缘岛屿与实时天体倒光。

import { useMemo } from "react";
import PixelStage, { VoxelBlock, pixelWavePath } from "./PixelStage";
import { type SceneProps, litSurface, mixColor, withAlpha } from "./_shared";

const REFLECTION = [
  { y: 121, offset: 0, width: 7, opacity: 0.38 },
  { y: 128, offset: -4, width: 13, opacity: 0.46 },
  { y: 136, offset: 5, width: 10, opacity: 0.38 },
  { y: 146, offset: -8, width: 19, opacity: 0.48 },
  { y: 158, offset: 4, width: 28, opacity: 0.38 },
  { y: 172, offset: -9, width: 42, opacity: 0.28 },
] as const;

interface WaveCrestProps {
  x: number;
  y: number;
  scale?: number;
  front: string;
  shade: string;
  foam: string;
  animate: boolean;
  reverse?: boolean;
  duration: number;
}

function WaveCrest({ x, y, scale = 1, front, shade, foam, animate, reverse, duration }: WaveCrestProps) {
  return (
    <g
      transform={`translate(${x} ${y}) scale(${scale})`}
      className={animate ? `sky-pixel-wave${reverse ? " sky-pixel-wave-reverse" : ""}` : undefined}
      style={animate ? { animationDuration: `${duration}s` } : undefined}
    >
      <path fill={shade} d="M0 12H8V8H16V4H28V1H40V4H52V8H64V12H72V29H0Z" />
      <path fill={front} d="M0 8H8V4H16V0H28V-3H40V0H52V4H64V8H72V21H64V17H52V13H40V10H28V12H16V16H8V19H0Z" />
      <path fill={foam} d="M0 6H8V2H16V-2H28V-5H40V-2H52V2H64V6H72V10H62V7H50V3H40V1H30V3H20V7H10V10H0Z" />
      <path fill={withAlpha(foam, 0.56)} d="M18 11H30V8H42V10H54V13H44V15H30V14H18ZM4 22H15V19H25V21H18V24H4Z" />
    </g>
  );
}

interface IslandProps {
  side: "left" | "right";
  rock: string;
  rockSide: string;
  sand: string;
  grass: string;
  leaf: string;
  leafSide: string;
}

function Island({ side, rock, rockSide, sand, grass, leaf, leafSide }: IslandProps) {
  const offset = side === "left" ? 0 : 286;
  return (
    <g transform={`translate(${offset} 0)`}>
      <VoxelBlock x={-8} y={126} width={46} height={13} depth={6} top={sand} front={rock} side={rockSide} />
      <VoxelBlock x={4} y={116} width={31} height={14} depth={5} top={grass} front={rock} side={rockSide} />
      <VoxelBlock x={14} y={108} width={20} height={12} depth={4} top={grass} front={rock} side={rockSide} />
      <g transform="translate(25 108)">
        <rect x={-2} y={-18} width={4} height={21} fill={rockSide} />
        <path fill={leafSide} d="M-13-13H-5V-19H3V-15H11V-7H4V-3H-8V-7H-13Z" />
        <path fill={leaf} d="M-13-16H-5V-22H3V-18H11V-12H4V-8H-8V-11H-13Z" />
      </g>
    </g>
  );
}

export default function Ocean({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;
  const tone = useMemo(() => {
    const water = litSurface("#238fb8", light, palette.zenith, 1.04);
    const foam = mixColor(litSurface("#f2fdff", light, palette.zenith, 1.32), light.color, 0.1);
    const rock = litSurface("#7f7060", light, palette.zenith, 0.78);
    const grass = litSurface("#63a64c", light, palette.zenith, 0.94);
    const leaf = litSurface("#347c50", light, palette.zenith, 0.86);
    return {
      far: mixColor(palette.groundFar, "#5bc4dd", 0.48),
      mid: mixColor(water, "#167ca8", 0.32),
      bright: mixColor(water, "#3bb7cf", 0.3),
      near: mixColor(water, "#08688f", 0.55),
      deep: mixColor(palette.groundNear, "#032e57", 0.62),
      foam,
      foamShade: mixColor(foam, "#77bbcb", 0.42),
      glint: light.color,
      rock,
      rockSide: mixColor(rock, "#3d3c43", 0.52),
      sand: litSurface("#e8c37c", light, palette.zenith, 1.02),
      grass,
      leaf,
      leafSide: mixColor(leaf, "#173f35", 0.55),
    };
  }, [palette, light]);

  const reflectionOpacity = light.onScreen ? Math.min(0.82, light.intensity * (0.4 + 0.5 * light.lowFactor)) : 0;
  const centerX = light.xPct * 3.2;

  return (
    <PixelStage>
      <rect x={0} y={115} width={320} height={65} fill={tone.deep} />
      <path fill={tone.far} d={pixelWavePath(115, 1, 1)} />
      <path fill={tone.mid} d={pixelWavePath(126, 2, 3)} />
      <path fill={tone.bright} d={pixelWavePath(139, 2, 0)} />
      <path fill={tone.near} d={pixelWavePath(154, 3, 2)} />

      <Island side="left" {...tone} />
      <Island side="right" {...tone} />

      <rect x={0} y={115} width={320} height={1.5} fill={withAlpha(tone.foam, 0.66)} />
      <g fill={tone.foam} opacity={0.58}>
        <path d="M46 122H56V120H66V122H78V124H62V125H46Z" />
        <path d="M102 130H114V127H125V129H136V132H122V133H102Z" />
        <path d="M184 122H198V120H210V123H220V125H202V124H184Z" />
        <path d="M238 134H250V131H264V134H276V136H258V138H238Z" />
      </g>

      <WaveCrest
        x={-18}
        y={145}
        scale={0.82}
        front={tone.bright}
        shade={tone.deep}
        foam={tone.foam}
        animate={animate}
        duration={14}
      />
      <WaveCrest
        x={72}
        y={150}
        scale={0.72}
        front={tone.mid}
        shade={tone.deep}
        foam={tone.foamShade}
        animate={animate}
        reverse
        duration={12}
      />
      <WaveCrest
        x={142}
        y={143}
        scale={0.9}
        front={tone.bright}
        shade={tone.near}
        foam={tone.foam}
        animate={animate}
        duration={15}
      />
      <WaveCrest
        x={227}
        y={151}
        scale={0.76}
        front={tone.mid}
        shade={tone.deep}
        foam={tone.foam}
        animate={animate}
        reverse
        duration={11}
      />
      <WaveCrest
        x={292}
        y={142}
        scale={0.88}
        front={tone.bright}
        shade={tone.near}
        foam={tone.foam}
        animate={animate}
        duration={13}
      />

      {quality === "full" && (
        <>
          <WaveCrest
            x={25}
            y={174}
            scale={1.05}
            front={tone.near}
            shade={tone.deep}
            foam={tone.foam}
            animate={animate}
            reverse
            duration={10}
          />
          <WaveCrest
            x={112}
            y={176}
            scale={0.9}
            front={tone.bright}
            shade={tone.deep}
            foam={tone.foamShade}
            animate={animate}
            duration={12}
          />
          <WaveCrest
            x={205}
            y={173}
            scale={1.08}
            front={tone.near}
            shade={tone.deep}
            foam={tone.foam}
            animate={animate}
            reverse
            duration={9}
          />
        </>
      )}

      {reflectionOpacity > 0.03 && (
        <g
          fill={tone.glint}
          opacity={reflectionOpacity}
          className={animate ? "sky-pixel-glint" : undefined}
          style={{ mixBlendMode: "screen" }}
        >
          {REFLECTION.slice(0, quality === "full" ? REFLECTION.length : 4).map((glint) => (
            <rect
              key={glint.y}
              x={centerX + glint.offset - glint.width / 2}
              y={glint.y}
              width={glint.width}
              height={glint.y < 140 ? 1.5 : 2}
              opacity={glint.opacity}
            />
          ))}
        </g>
      )}
    </PixelStage>
  );
}
