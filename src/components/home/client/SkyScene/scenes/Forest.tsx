"use client";

// 森林 · 渲染路径选择器（方案阶段 4 · VOX-04）。
//
// 主路径是 WebGL（voxel3d/forest.ts：两侧成林 + 中央空地 + 树梢摇动 + 晨雾 + 林间光柱），
// 回落是同一份构图口径的 SVG 体素带（ForestSvg）。

import ForestSvg from "./ForestSvg";
import type { SceneProps } from "./_shared";
import VoxelScene from "./_webgl";

export default function Forest(props: SceneProps) {
  return <VoxelScene {...props} world="forest" fallback={<ForestSvg {...props} />} />;
}
