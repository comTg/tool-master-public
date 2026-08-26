"use client";

// 首页 2.5D 方块场景的公共 SVG 画布。
//
// 统一使用 320 × 180 的设计网格，山体、树木和浪花都由顶面、正面、
// 侧面组成。边缘保持清晰，但不再追求低分辨率位图那种粗糙的大色块。

import type { CSSProperties, ReactNode } from "react";

interface PixelStageProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export default function PixelStage({ children, className = "", style }: PixelStageProps) {
  return (
    <svg
      aria-hidden="true"
      // 节点预算的统一量点：截图脚本按这个属性找场景根，数 querySelectorAll("*").length
      data-scene-root="pixel"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
      viewBox="0 0 320 180"
      preserveAspectRatio="xMidYMax slice"
      shapeRendering="crispEdges"
      style={{ imageRendering: "pixelated", ...style }}
    >
      {children}
    </svg>
  );
}

interface VoxelBlockProps {
  x: number;
  y: number;
  width: number;
  height: number;
  depth?: number;
  top: string;
  front: string;
  side: string;
  className?: string;
}

/**
 * 统一的 2.5D 方块：顶面朝右上退深，右侧面压暗。
 * x/y 是正面左上角，所有参数都使用画布逻辑坐标。
 */
export function VoxelBlock({ x, y, width, height, depth = 4, top, front, side, className }: VoxelBlockProps) {
  return (
    <g className={className}>
      <path fill={front} d={`M${x} ${y}H${x + width}V${y + height}H${x}Z`} />
      <path
        fill={side}
        d={`M${x + width} ${y}L${x + width + depth} ${y - depth}V${y + height - depth}L${x + width} ${y + height}Z`}
      />
      <path fill={top} d={`M${x} ${y}L${x + depth} ${y - depth}H${x + width + depth}L${x + width} ${y}Z`} />
    </g>
  );
}

// pixelWavePath 已随大海迁到体素系统而废弃（唯一调用方是旧版 Ocean）。
// 它正是方案 §2.3 点名的病根：四条水带共用同一个阶梯轮廓，只靠相位平移区分，
// 于是整片海是一个母版复制四次，规则阵列感消不掉。新实现见 voxel/VoxelWave.tsx。

/** 阶梯云顶，heights 按 8px 一格循环，可配合整格位移动画。 */
export function pixelCloudPath(y: number, heights: readonly number[], floor = 180): string {
  const step = 8;
  let d = `M-32 ${floor}V${y}`;
  for (let x = -32, i = 0; x <= 352; x += step, i++) {
    d += `H${x + step}V${y - heights[i % heights.length]}`;
  }
  return `${d}V${floor}H-32Z`;
}
