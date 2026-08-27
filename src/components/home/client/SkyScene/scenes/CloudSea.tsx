"use client";

// 云海 · 渲染路径选择器（方案阶段 5 · VOX-05）。
//
// 主路径是 WebGL（voxel3d/cloudsea.ts：云顶高度场 + 山峰穿云 + 各层差速 + 破云光），
// 回落是同一份构图口径的 SVG 体素带（CloudSeaSvg）。
//
// 公共天空云层（§4.5）在这个场景是关掉的：SkyScene 里那条 `showClouds` 判断，
// 云海自带一整片云顶，天上再飘几缕会打架。

import CloudSeaSvg from "./CloudSeaSvg";
import type { SceneProps } from "./_shared";
import VoxelScene from "./_webgl";

export default function CloudSea(props: SceneProps) {
  return <VoxelScene {...props} world="cloudsea" fallback={<CloudSeaSvg {...props} />} />;
}
