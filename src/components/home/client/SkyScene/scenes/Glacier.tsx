"use client";

// 方块像素冰川：蓝冰断面、阶梯冰塔、浮冰与像素裂隙。

import { useMemo } from "react";
import PixelStage, { VoxelBlock } from "./PixelStage";
import { type SceneProps, aerial, litSurface, mixColor } from "./_shared";

const FLOES = [
  "M8 152H32V148H52V152H64V158H48V162H20V158H8Z",
  "M82 164H104V158H128V162H140V170H116V174H92V170H82Z",
  "M176 150H196V146H216V150H232V156H220V160H188V156H176Z",
  "M250 166H270V160H296V164H312V172H288V176H262V172H250Z",
];

export default function Glacier({ render, quality, animate }: SceneProps) {
  const { palette, light } = render;
  const tone = useMemo(() => {
    const ice = litSurface("#bff5ff", light, palette.zenith, 1.24);
    const blue = litSurface("#35b8d4", light, palette.zenith, 1.02);
    return {
      far: aerial(blue, palette.horizon, 0.12),
      ice,
      top: mixColor(ice, "#ffffff", 0.3),
      blue,
      deep: mixColor(blue, "#07577f", 0.58),
      water: mixColor(palette.groundFar, "#176c91", 0.62),
      waterDeep: mixColor(palette.groundNear, "#062e52", 0.55),
      crack: mixColor(palette.groundNear, "#001727", 0.72),
    };
  }, [palette, light]);

  const aurora = render.palette.stars * 0.38;

  return (
    <>
      {quality === "full" && aurora > 0.03 && (
        <PixelStage className={animate ? "sky-pixel-aurora" : undefined} style={{ opacity: aurora }}>
          <g fill="#62ffc4" opacity={0.38} style={{ mixBlendMode: "screen" }}>
            <path d="M12 30H44V38H76V46H108V42H140V50H172V58H204V54H236V46H268V38H300V30H320V42H292V50H260V58H228V66H196V70H164V62H132V58H100V54H68V46H36V42H12Z" />
            <path
              fill="#74a8ff"
              opacity={0.6}
              d="M0 50H32V58H64V62H96V70H128V74H160V70H192V66H224V70H256V62H288V54H320V64H292V72H260V78H228V82H196V78H164V82H132V78H100V74H68V70H36V66H0Z"
            />
          </g>
        </PixelStage>
      )}

      <PixelStage className="sky-pixel-mobile-lower">
        {/* 远端冰原。 */}
        <path
          fill={tone.far}
          d="M0 180V124H28V120H56V124H84V118H112V122H140V116H168V122H196V118H224V124H252V120H280V124H320V180Z"
        />

        {/* 主冰川断面：顶部锯齿是自然崩裂后的冰塔，不画成等距栅栏。 */}
        <path
          fill={tone.blue}
          d="M0 180V130H12V122H24V106H36V114H48V98H60V108H72V116H88V104H100V92H112V112H124V120H140V110H152V100H164V116H180V122H196V108H208V96H220V106H232V118H248V112H260V102H272V92H284V108H296V120H308V126H320V180Z"
        />
        <path
          fill={tone.ice}
          d="M12 122H24V106H36V114H48V98H60V108H72V116H60V112H48V106H40V118H28V128H12ZM88 104H100V92H112V112H124V120H112V108H104V102H96V112H88ZM140 110H152V100H164V116H180V122H164V112H156V108H148V116H140ZM196 108H208V96H220V106H232V118H220V112H208V106H204V116H196ZM248 112H260V102H272V92H284V108H296V120H284V110H276V102H268V110H260V120H248Z"
        />
        <path
          fill={tone.top}
          d="M16 114H24V106H36V110H28V118H16ZM44 102H48V98H60V104H52V108H44ZM96 96H100V92H112V100H104V104H96ZM148 104H152V100H164V108H156V112H148ZM204 100H208V96H220V102H212V106H204ZM264 98H272V92H284V100H276V104H264Z"
        />

        {/* 垂直蓝冰阴影把冰墙切成体块。 */}
        <g fill={tone.deep} opacity={0.72}>
          <path d="M36 114H48V142H40V154H32V132H36Z" />
          <path d="M72 116H88V148H80V160H68V136H72Z" />
          <path d="M112 112H124V152H116V162H104V132H112Z" />
          <path d="M164 116H180V148H172V160H160V136H164Z" />
          <path d="M220 106H232V146H224V158H212V128H220Z" />
          <path d="M284 108H296V150H288V162H276V130H284Z" />
        </g>

        {/* 冻海与离散水平色带。 */}
        <path fill={tone.water} d="M0 142H320V180H0Z" />
        <path fill={tone.waterDeep} opacity={0.7} d="M0 158H64V162H124V166H188V162H248V168H320V180H0Z" />
        {FLOES.slice(0, quality === "full" ? FLOES.length : 2).map((d, index) => (
          <path key={d} d={d} fill={index % 2 ? tone.ice : tone.top} />
        ))}
        <VoxelBlock x={14} y={160} width={38} height={7} depth={4} top={tone.top} front={tone.ice} side={tone.deep} />
        <VoxelBlock x={112} y={170} width={42} height={6} depth={4} top={tone.top} front={tone.ice} side={tone.deep} />
        <VoxelBlock x={204} y={158} width={34} height={7} depth={4} top={tone.top} front={tone.ice} side={tone.deep} />
        <VoxelBlock x={282} y={171} width={35} height={6} depth={4} top={tone.top} front={tone.ice} side={tone.deep} />

        {quality === "full" && (
          <g fill={tone.crack} opacity={0.72}>
            <path d="M52 166H72V170H64V174H44V172H52Z" />
            <path d="M142 150H154V154H166V158H154V156H142Z" />
            <path d="M224 172H244V176H228V178H212V176H224Z" />
            <rect x={276} y={150} width={24} height={3} />
          </g>
        )}
      </PixelStage>
    </>
  );
}
