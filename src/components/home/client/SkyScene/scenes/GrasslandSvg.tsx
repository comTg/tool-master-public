"use client";

// 草原 · SVG 体素回落（方案阶段 4 · VOX-04，§5.4）。
//
// 主路径是 WebGL（voxel3d/grassland.ts），这里只保证"WebGL 拿不到时仍有一张正确的静态画面"。
// 构图口径与主路径同源：低坡、一棵偏左的主树、远处两丛小树群。
// 动效（草浪、萤火）是 WebGL 路径的能力，回落只给正确的静态画面（§5.4）。

import { useMemo } from "react";
import type { SceneProps } from "./_shared";
import VoxelBands, { type BandsScene } from "./voxel/VoxelBands";
import { CROWNS } from "./voxel/VoxelTree";
import type { Grain, MaterialId } from "./voxel/types";

const USED: readonly MaterialId[] = ["grass", "grassLush", "grassDry", "soil", "wood", "leaf", "leafDeep"];
const GRAINS: readonly Grain[] = [4, 6, 8, 12];

const norm = (col: number, cols: number) => (cols <= 1 ? 0 : (col / (cols - 1)) * 2 - 1);
const wobble = (col: number, phase: number, amp: number) =>
  (Math.sin(col * 0.7 + phase) * 0.6 + Math.sin(col * 1.9 + phase * 1.7) * 0.4) * amp;
const smooth = (a: number, b: number, v: number) => {
  const u = Math.max(0, Math.min(1, (v - a) / (b - a || 1)));
  return u * u * (3 - 2 * u);
};
const patch = (col: number, seed: number) => {
  const v = Math.sin(col * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * 草皮分层：顶上一行草、底下是土。
 *
 * 三档绿按列分：整片一个绿会读成塑料草坪。判据用哈希而不是正弦——
 * 正弦会让干草区排成等距条纹。
 */
const turf = (col: number, seed: number): readonly { material: MaterialId; rows: number }[] => {
  const p = patch(col, seed);
  const top: MaterialId = p > 0.72 ? "grassDry" : p < 0.3 ? "grassLush" : "grass";
  return [
    { material: top, rows: 1 },
    { material: "soil", rows: Number.POSITIVE_INFINITY },
  ];
};

const SCENE: BandsScene = {
  materials: USED,
  grains: GRAINS,
  floor: "grass",
  bands: [
    {
      /**
       * 远坡：一条几乎贴着地平线的低丘。
       *
       * 高度 2 × 12 / 360 = 6.7%（画面 59%）——刚好在 §4.1 的 Hero 安全区下沿之外。
       * 草原没有能顶在画面上方的识别物，任何"看着挺好"的加高都会怼到主标题上。
       */
      key: "far",
      grain: 12,
      baseline: 0.02,
      rise: (col, cols) => 1 + 1.4 * smooth(0.25, 0.9, Math.abs(norm(col, cols))) + wobble(col, 2.6, 0.4),
      layers: (col) => turf(col, 2),
      seamScale: 0.55,
      trees: { grain: 6, cols: [4, 7, 10, 30, 34], crown: CROWNS.cone, trunk: 2 },
    },
    {
      /** 中坡：主树站的那一条。左侧略高，主树摆在坡顶 */
      key: "mid",
      grain: 8,
      baseline: 0.2,
      rise: (col, cols) => {
        const u = norm(col, cols);
        return 2.2 + 1.8 * smooth(0.2, 0.95, Math.abs(u)) - 0.8 * u + wobble(col, 1.1, 0.7);
      },
      layers: (col) => turf(col, 5),
      // 主树：偏左，落在画宽约 22% 处。整棵必须在核心区内（§4.1）
      trees: { grain: 6, cols: [11], crown: CROWNS.broad, trunk: 4 },
    },
    {
      /** 近坡：低缓起伏，铺满画面下三分之一 */
      key: "near",
      grain: 6,
      baseline: 0.56,
      rise: (col) => 1.4 + wobble(col, 3.9, 1.1),
      layers: (col) => turf(col, 11),
    },
    {
      /** 最近一条草台。前景要有棱角的东西，否则下三分之一只有缓坡 */
      key: "front",
      grain: 8,
      baseline: 0.9,
      rise: (col) => 1.2 + wobble(col, 5.7, 0.9),
      layers: (col) => turf(col, 17),
      lite: false,
    },
  ],
};

export default function GrasslandSvg({ render, quality, scrubbing }: SceneProps) {
  const scene = useMemo(() => SCENE, []);
  return <VoxelBands scene={scene} render={render} quality={quality} scrubbing={scrubbing} />;
}
