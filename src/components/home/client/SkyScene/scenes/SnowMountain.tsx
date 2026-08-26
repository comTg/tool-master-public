"use client";

// 方块像素雪山：阶梯状山脊、块状积雪和前景冻原。

import { useMemo } from "react";
import PixelStage, { VoxelBlock } from "./PixelStage";
import { type SceneProps, aerial, lightBias, litSurface, mixColor } from "./_shared";

export default function SnowMountain({ render, quality }: SceneProps) {
  const { palette, light } = render;
  const tone = useMemo(() => {
    const bias = lightBias(light);
    const snow = litSurface("#f5fbff", light, palette.zenith, 1.35);
    const rock = litSurface("#56647a", light, palette.zenith, 0.94);
    return {
      farRock: aerial(rock, palette.horizon, 0.08),
      midRock: aerial(rock, palette.horizon, 0.48),
      nearRock: mixColor(rock, palette.groundNear, 0.5),
      snow,
      snowShade: mixColor(snow, "#7f9fbd", 0.42),
      shadow: mixColor(rock, "#1b2940", 0.48),
      glow: mixColor(light.color, "#ff9a55", 0.38),
      bias,
      alpen: (1 - light.moonWeight) * Math.max(0, 1 - Math.abs(light.altitude - 2) / 10),
    };
  }, [palette, light]);

  const litFace = tone.bias >= 0 ? tone.midRock : tone.shadow;
  const shadeFace = tone.bias >= 0 ? tone.shadow : tone.midRock;

  return (
    <PixelStage className="sky-pixel-mobile-lower">
      {/* 远山只保留大色块，空气透视让它退到背景。 */}
      <path
        fill={tone.farRock}
        d="M0 142V120H16V112H24V104H32V96H40V88H48V96H56V104H64V112H80V118H92V116H108V112H124V110H140V116H156V120H176V118H192V114H208V110H224V116H240V120H256V112H264V104H272V96H280V88H288V98H296V108H304V116H320V180H0Z"
      />
      <path
        fill={tone.snowShade}
        d="M24 104H32V96H40V88H48V96H56V104H48V100H40V104H32V108H24ZM108 112H124V110H140V116H124V114H108ZM192 114H208V110H224V116H208V114H192ZM264 104H272V96H280V88H288V98H296V108H288V102H280V98H272V108H264Z"
      />

      {/* 中景两座主峰刻意避开正中央文案。 */}
      <path
        fill={tone.midRock}
        d="M0 180V136H12V128H24V120H36V108H48V96H60V84H72V96H84V108H96V120H116V132H132V126H144V118H156V110H168V118H180V128H196V136H208V126H220V114H232V102H244V90H256V102H268V114H280V126H296V136H320V180Z"
      />
      <path
        fill={litFace}
        d="M12 136V128H24V120H36V108H48V96H60V84V136ZM132 126H144V118H156V110H168V118H180V128H168V122H156V118H144V130H132ZM208 126H220V114H232V102H244V90V138H208Z"
      />
      <path
        fill={shadeFace}
        d="M60 84H72V96H84V108H96V120H116V140H60ZM168 118H180V128H196V140H168ZM244 90H256V102H268V114H280V126H296V142H244Z"
      />
      <path
        fill={tone.snow}
        d="M24 120H36V108H48V96H60V84H72V96H84V108H72V104H60V96H48V108H36V124H24ZM220 114H232V102H244V90H256V102H268V114H256V110H244V102H232V118H220Z"
      />
      <path
        fill={tone.snowShade}
        d="M48 108H60V96H72V104H84V112H72V108H60V116H48ZM232 118V102H244V110H256V114H268V122H252V116H244V122Z"
      />

      {tone.alpen > 0.03 && (
        <g fill={tone.glow} opacity={tone.alpen * 0.78} style={{ mixBlendMode: "screen" }}>
          <rect x={48} y={96} width={12} height={4} />
          <rect x={60} y={84} width={12} height={4} />
          <rect x={232} y={102} width={12} height={4} />
          <rect x={244} y={90} width={12} height={4} />
          <rect x={112} y={110} width={12} height={4} />
          <rect x={204} y={110} width={12} height={4} />
        </g>
      )}

      {/* 近景冻原用离散色阶而不是渐变，像方块世界里的雪层。 */}
      <path
        fill={tone.nearRock}
        d="M0 180V148H20V144H44V140H72V144H96V148H124V144H152V140H180V144H208V148H236V144H264V140H292V144H320V180Z"
      />
      <path
        fill={tone.snow}
        d="M0 160V148H20V144H44V140H72V144H96V148H124V144H152V140H180V144H208V148H236V144H264V140H292V144H320V158H300V154H276V158H248V154H220V160H188V154H160V158H132V154H104V160H72V154H44V158H20V160Z"
      />
      {quality === "full" && (
        <g fill={tone.snowShade} opacity={0.72}>
          <rect x={16} y={166} width={28} height={4} />
          <rect x={76} y={158} width={20} height={4} />
          <rect x={116} y={170} width={36} height={4} />
          <rect x={184} y={162} width={24} height={4} />
          <rect x={232} y={172} width={40} height={4} />
          <rect x={288} y={160} width={20} height={4} />
        </g>
      )}
      {/* 前景雪台阶用标准三面方块收边，让画面从山脊过渡到镜头前。 */}
      <VoxelBlock
        x={-8}
        y={166}
        width={70}
        height={18}
        depth={5}
        top={tone.snow}
        front={tone.snowShade}
        side={tone.shadow}
      />
      <VoxelBlock
        x={86}
        y={171}
        width={60}
        height={14}
        depth={5}
        top={tone.snow}
        front={tone.snowShade}
        side={tone.shadow}
      />
      <VoxelBlock
        x={178}
        y={166}
        width={64}
        height={19}
        depth={5}
        top={tone.snow}
        front={tone.snowShade}
        side={tone.shadow}
      />
      <VoxelBlock
        x={268}
        y={170}
        width={58}
        height={15}
        depth={5}
        top={tone.snow}
        front={tone.snowShade}
        side={tone.shadow}
      />
    </PixelStage>
  );
}
