"use client";

// 草原 · 渲染路径选择器（方案阶段 4 · VOX-04）。
//
// 主路径是 WebGL（voxel3d/grassland.ts：低坡草地 + 单棵主树 + 分区草浪 + 萤火），
// 回落是同一份构图口径的 SVG 体素带（GrasslandSvg）。

import GrasslandSvg from "./GrasslandSvg";
import type { SceneProps } from "./_shared";
import VoxelScene from "./_webgl";

export default function Grassland(props: SceneProps) {
  return <VoxelScene {...props} world="grassland" fallback={<GrasslandSvg {...props} />} />;
}
