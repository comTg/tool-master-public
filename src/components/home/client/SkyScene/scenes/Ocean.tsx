"use client";

// 大海 · 渲染路径选择器（方案阶段 2R · VOX-02R）。
//
// 主路径是 WebGL（voxel3d/ocean.ts），回落是阶段 2 建成的 SVG 体素实现。
// 探测与动态加载都在 _webgl.tsx 里，这个文件只负责说明"用哪个世界、回落给谁"。
//
// 大海的回落是**逐场景手写**的（OceanSvg），而其余七个场景走通用的 VoxelBands。
// 差别有历史原因：阶段 2 时 SVG 还是主路径，那一版做到了完整验收（341 节点、
// 60fps、五档水色），没有理由把它降格成配置驱动的带状地形。

import OceanSvg from "./OceanSvg";
import type { SceneProps } from "./_shared";
import Ocean3d from "./_webgl";

export default function Ocean(props: SceneProps) {
  return <Ocean3d {...props} world="ocean" fallback={<OceanSvg {...props} />} />;
}
