"use client";

// 沙漠 · 渲染路径选择器（方案阶段 4 · VOX-04）。
//
// 主路径是 WebGL（voxel3d/desert.ts：左右岩台 + 中央沙丘 + 仙人掌 + 热浪风沙），
// 回落是同一份构图口径的 SVG 体素带（DesertSvg）。

import DesertSvg from "./DesertSvg";
import type { SceneProps } from "./_shared";
import VoxelScene from "./_webgl";

export default function Desert(props: SceneProps) {
  return <VoxelScene {...props} world="desert" fallback={<DesertSvg {...props} />} />;
}
