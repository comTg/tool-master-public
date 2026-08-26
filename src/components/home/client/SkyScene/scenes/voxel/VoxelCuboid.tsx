"use client";

// 单个三面体素。
//
// 只用于树冠、浪峰、楼顶这类**主景细节**——它们是少量、有个性、需要单独摆位的物件。
// 地形、海面、大片墙体一律走 VoxelCluster：那些东西格子数以千计，
// 一块一块画会在 §9 的节点预算上直接爆掉。

import { fillOf } from "./materials";
import { frontRectPath, sideFacePath, topFacePath } from "./projection";
import type { MaterialId } from "./types";

interface VoxelCuboidProps {
  /** 正面左上角 */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 深度向量长度。不给就取宽高里较小的一半，保持和网格体素同一套透视比例 */
  depth?: number;
  material: MaterialId;
  /** 省掉看不见的面。被别的方块挡住的面不画，是最便宜的一档节点优化 */
  faces?: { top?: boolean; side?: boolean; front?: boolean };
  className?: string;
  style?: React.CSSProperties;
}

export default function VoxelCuboid({
  x,
  y,
  width,
  height,
  depth,
  material,
  faces,
  className,
  style,
}: VoxelCuboidProps) {
  const d = depth ?? Math.min(width, height) / 2;
  const show = { top: true, side: true, front: true, ...faces };

  return (
    <g className={className} style={style}>
      {/* 顺序与 VoxelCluster 的三趟一致：侧面 → 顶面 → 正面 */}
      {show.side && <path d={sideFacePath(x + width, y, height, d)} style={{ fill: fillOf(material, "side") }} />}
      {show.top && <path d={topFacePath(x, y, width, d)} style={{ fill: fillOf(material, "top") }} />}
      {show.front && <path d={frontRectPath(x, y, width, height)} style={{ fill: fillOf(material, "front") }} />}
    </g>
  );
}
