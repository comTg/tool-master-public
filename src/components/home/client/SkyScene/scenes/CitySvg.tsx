"use client";

// 城市 · SVG 体素回落（方案阶段 5 · VOX-05，§5.4）。
//
// 主路径是 WebGL（voxel3d/city.ts），这里只保证"WebGL 拿不到时仍有一张正确的静态画面"。
// 构图口径与主路径同源：三层天际线、中央低层区、冷暖两档立面。
// 动效（窗灯亮灭、信标闪烁）是 WebGL 路径的能力；回落给的是**静态**的窗灯，
// 亮灭仍按时刻解算，只是不逐帧变（§5.4）。

import { useMemo } from "react";
import type { SceneProps } from "./_shared";
import VoxelBands, { type BandsScene } from "./voxel/VoxelBands";
import type { Grain, MaterialId } from "./voxel/types";

const USED: readonly MaterialId[] = ["building", "buildingWarm", "rockDark", "soil"];
const GRAINS: readonly Grain[] = [4, 6, 8, 12];

const norm = (col: number, cols: number) => (cols <= 1 ? 0 : (col / (cols - 1)) * 2 - 1);
const patch = (col: number, seed: number) => {
  const v = Math.sin(col * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * 天际线：每 `w` 列一栈楼，同一栈等高。
 *
 * 关键是"等高的一段"——逐列各给一个高度会得到一排锯齿，读成山脊而不是楼群。
 * 中央（|u| < 0.42）压矮：§4.1 的 Hero 安全区下沿在画面 60%，高楼必须让位。
 */
const skyline = (col: number, cols: number, w: number, tall: number, seed: number) => {
  const block = Math.floor(col / w);
  const u = Math.abs(norm(col, cols));
  const central = u < 0.42;
  const h = patch(block, seed);
  return central ? 1.6 + h * 1.6 : 2.6 + h * (tall - 2.6);
};

/** 立面：冷暖两档，按栈分。同一栈必须同色，逐列换色会读成一排彩条 */
const facade = (col: number, w: number, seed: number): readonly { material: MaterialId; rows: number }[] => [
  {
    material: patch(Math.floor(col / w), seed + 3) > 0.5 ? "buildingWarm" : "building",
    rows: Number.POSITIVE_INFINITY,
  },
];

const SCENE: BandsScene = {
  materials: USED,
  grains: GRAINS,
  floor: "building",
  bands: [
    {
      /** 后层天际线：最远最矮。10 × 8 / 360 = 22% → 楼顶落在画面 44% */
      key: "back",
      grain: 8,
      baseline: 0.03,
      rise: (col, cols) => skyline(col, cols, 3, 10, 2),
      layers: (col) => facade(col, 3, 2),
      seamScale: 0.5,
    },
    {
      /** 中层天际线。13 × 8 / 360 = 29% → 楼顶落在画面 37% */
      key: "mid",
      grain: 8,
      baseline: 0.12,
      rise: (col, cols) => skyline(col, cols, 4, 13, 7),
      layers: (col) => facade(col, 4, 7),
      seamScale: 0.75,
    },
    {
      /** 前层天际线：最近最高，允许被视口底部裁切（§4.1） */
      key: "front",
      grain: 8,
      baseline: 0.3,
      rise: (col, cols) => skyline(col, cols, 5, 16, 13),
      layers: (col) => facade(col, 5, 13),
    },
    {
      /** 路面：一条横向的路 + 路肩 */
      key: "road",
      grain: 6,
      baseline: 0.74,
      rise: () => 1,
      layers: (col) => [
        { material: patch(col, 21) > 0.86 ? "rockDark" : "soil", rows: 1 },
        { material: "building", rows: Number.POSITIVE_INFINITY },
      ],
      lite: false,
    },
  ],
};

export default function CitySvg({ render, quality, scrubbing }: SceneProps) {
  const scene = useMemo(() => SCENE, []);
  return <VoxelBands scene={scene} render={render} quality={quality} scrubbing={scrubbing} />;
}
