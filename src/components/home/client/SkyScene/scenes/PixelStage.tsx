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

/**
 * 生成可无缝横移的阶梯波形。首尾各多画一段，动画位移时不会露出空白。
 */
export function pixelWavePath(y: number, amplitude: number, phase = 0, floor = 180): string {
  const step = 8;
  let d = `M-32 ${floor}V${y}`;
  for (let x = -32; x <= 352; x += step) {
    const slot = Math.floor((x + 32) / step) + phase;
    const level = slot % 6;
    const offset = level === 1 || level === 2 ? -amplitude : level === 4 ? amplitude : 0;
    d += `H${x + step}V${y + offset}`;
  }
  return `${d}V${floor}H-32Z`;
}

/** 阶梯云顶，heights 按 8px 一格循环，可配合整格位移动画。 */
export function pixelCloudPath(y: number, heights: readonly number[], floor = 180): string {
  const step = 8;
  let d = `M-32 ${floor}V${y}`;
  for (let x = -32, i = 0; x <= 352; x += step, i++) {
    d += `H${x + step}V${y - heights[i % heights.length]}`;
  }
  return `${d}V${floor}H-32Z`;
}
