"use client";

// 城市 · 渲染路径选择器（方案阶段 5 · VOX-05）。
//
// 主路径是 WebGL（voxel3d/city.ts：三层天际线 + 退台 + 窗格窗灯 + 信标），
// 回落是同一份构图口径的 SVG 体素带（CitySvg）。

import CitySvg from "./CitySvg";
import type { SceneProps } from "./_shared";
import VoxelScene from "./_webgl";

export default function City(props: SceneProps) {
  return <VoxelScene {...props} world="city" fallback={<CitySvg {...props} />} />;
}
