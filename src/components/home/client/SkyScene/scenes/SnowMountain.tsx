"use client";

// 雪山 · 渲染路径选择器（方案阶段 3 · VOX-03）。
//
// 主路径是 WebGL（voxel3d/snow.ts：三条脊线 + 前景雪原 + 日照金山），
// 回落是同一份构图口径的 SVG 体素带（SnowMountainSvg）。

import SnowMountainSvg from "./SnowMountainSvg";
import type { SceneProps } from "./_shared";
import VoxelScene from "./_webgl";

export default function SnowMountain(props: SceneProps) {
  return <VoxelScene {...props} world="snow" fallback={<SnowMountainSvg {...props} />} />;
}
