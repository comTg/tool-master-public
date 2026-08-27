"use client";

// 冰川 · 渲染路径选择器（方案阶段 3 · VOX-03）。
//
// 主路径是 WebGL（voxel3d/glacier.ts：两侧冰壁 + 冰塔裂隙 + 浮冰微漂），
// 回落是同一份构图口径的 SVG 体素带（GlacierSvg）。
//
// 极光是**两条路径共用**的一层，而且必须排在场景之前（画在下面）：
// 它是加性发光，画在 alpha 合成的 WebGL 画布里会把身后的星空整片挡掉，
// 详见 GlacierAurora.tsx 顶部。排在下面之后，冰壁与浮冰仍然正确地把它挡住。

import GlacierAurora from "./GlacierAurora";
import GlacierSvg from "./GlacierSvg";
import type { SceneProps } from "./_shared";
import VoxelScene from "./_webgl";

export default function Glacier(props: SceneProps) {
  return (
    <>
      <GlacierAurora render={props.render} quality={props.quality} animate={props.animate} />
      <VoxelScene {...props} world="glacier" fallback={<GlacierSvg {...props} />} />
    </>
  );
}
