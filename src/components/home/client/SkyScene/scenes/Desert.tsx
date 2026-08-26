"use client";

// 方块像素沙漠：台阶沙丘、层状岩台、仙人掌和正午热浪。

import { useMemo } from "react";
import PixelStage, { VoxelBlock } from "./PixelStage";
import { type SceneProps, aerial, litSurface, mixColor } from "./_shared";

export default function Desert({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;
  const tone = useMemo(() => {
    const sand = litSurface("#e0ad58", light, palette.zenith, 1.08);
    const rock = litSurface("#b56f42", light, palette.zenith, 0.92);
    return {
      farSand: aerial(sand, palette.horizon, 0.1),
      sand,
      sandLight: mixColor(sand, light.color, 0.22 * light.intensity),
      sandShade: mixColor(sand, "#9a6038", 0.48),
      near: mixColor(sand, palette.groundNear, 0.42),
      rock,
      rockShade: mixColor(rock, "#6e382e", 0.52),
      cactus: litSurface("#39734b", light, palette.zenith, 0.84),
      cactusShade: litSurface("#23513d", light, palette.zenith, 0.72),
    };
  }, [palette, light]);

  const heat = Math.max(0, light.highFactor - 0.38) / 0.62;

  return (
    <PixelStage>
      {/* 远沙丘保持低平，避免与天空文案争抢层级。 */}
      <path
        fill={tone.farSand}
        d="M0 180V128H24V124H48V120H72V116H96V120H120V126H144V130H168V126H192V120H216V116H240V120H264V126H288V130H320V180Z"
      />

      {/* 左右两座侵蚀岩台，按地层分色。 */}
      <path fill={tone.rock} d="M14 136V116H22V104H30V96H54V100H62V108H70V116H82V136Z" />
      <path fill={tone.rockShade} d="M54 100H62V108H70V116H82V136H54Z" />
      <rect x={22} y={108} width={42} height={4} fill={tone.sandLight} opacity={0.55} />
      <rect x={18} y={124} width={58} height={5} fill={tone.rockShade} opacity={0.62} />
      <path fill={tone.rock} d="M252 138V120H260V108H268V100H292V104H300V112H308V122H320V138Z" />
      <path fill={tone.rockShade} d="M292 104H300V112H308V122H320V138H292Z" />
      <rect x={260} y={112} width={42} height={4} fill={tone.sandLight} opacity={0.5} />

      {/* 主沙丘用整齐的大台阶塑造体积，受光面与背光面明确分开。 */}
      <path
        fill={tone.sand}
        d="M0 180V154H24V150H48V146H72V142H96V138H120V134H144V130H168V134H192V138H216V142H240V146H264V150H288V146H304V142H320V180Z"
      />
      <path
        fill={tone.sandLight}
        d="M0 160V154H24V150H48V146H72V142H96V138H120V134H144V130H168V136H148V138H128V142H108V146H88V150H68V154H44V158H20V162Z"
      />
      <path
        fill={tone.sandShade}
        d="M168 134H192V138H216V142H240V146H264V150H288V146H304V142H320V166H296V162H272V166H248V162H224V158H200V154H184V150H168Z"
      />
      <path fill={tone.near} d="M0 180V170H32V166H68V170H104V166H140V170H176V166H212V170H248V166H284V170H320V180Z" />

      {/* 中心偏右的仙人掌在窄屏也能保留，轮廓全部是 4px 方块。 */}
      <g transform="translate(196 154)">
        <rect x={-4} y={-30} width={8} height={34} fill={tone.cactus} />
        <rect x={0} y={-30} width={4} height={34} fill={tone.cactusShade} />
        <rect x={-14} y={-22} width={10} height={8} fill={tone.cactus} />
        <rect x={-14} y={-30} width={6} height={16} fill={tone.cactus} />
        <rect x={4} y={-16} width={12} height={8} fill={tone.cactusShade} />
        <rect x={10} y={-24} width={6} height={16} fill={tone.cactusShade} />
      </g>

      {quality === "full" && (
        <g fill={tone.rockShade} opacity={0.6}>
          <rect x={34} y={166} width={14} height={4} />
          <rect x={112} y={156} width={10} height={4} />
          <rect x={218} y={164} width={18} height={4} />
          <rect x={276} y={174} width={12} height={4} />
        </g>
      )}

      {quality === "full" && heat > 0.05 && (
        <g
          className={animate ? "sky-heat" : undefined}
          fill={tone.sandLight}
          opacity={heat * 0.24}
          style={{ mixBlendMode: "screen" }}
        >
          <rect x={88} y={118} width={54} height={2} />
          <rect x={150} y={122} width={38} height={2} />
          <rect x={206} y={116} width={48} height={2} />
        </g>
      )}
      <VoxelBlock
        x={-8}
        y={171}
        width={74}
        height={14}
        depth={5}
        top={tone.sandLight}
        front={tone.sand}
        side={tone.sandShade}
      />
      <VoxelBlock
        x={90}
        y={175}
        width={58}
        height={10}
        depth={5}
        top={tone.sandLight}
        front={tone.sand}
        side={tone.sandShade}
      />
      <VoxelBlock
        x={218}
        y={172}
        width={72}
        height={13}
        depth={5}
        top={tone.sandLight}
        front={tone.sand}
        side={tone.sandShade}
      />
    </PixelStage>
  );
}
