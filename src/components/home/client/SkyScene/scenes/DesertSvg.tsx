"use client";

// 沙漠 · SVG 体素回落（方案阶段 4 · VOX-04，§5.4）。
//
// 主路径是 WebGL（voxel3d/desert.ts），这里只保证"WebGL 拿不到时仍有一张正确的静态画面"。
// 构图口径与主路径同源：两侧平顶岩台、中央沙丘、少量仙人掌。
// 动效（热浪、风沙）是 WebGL 路径的能力，回落只给静态画面（§5.4）。

import { useMemo } from "react";
import type { SceneProps } from "./_shared";
import VoxelBands, { type BandsScene } from "./voxel/VoxelBands";
import type { Grain, MaterialId } from "./voxel/types";

const USED: readonly MaterialId[] = ["sand", "sandWarm", "rock", "rockCool", "rockDark", "cactus"];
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

/** 侵蚀岩的层理是水平的：三档交替，才读得出"一层一层被风吹出来" */
const strata: readonly { material: MaterialId; rows: number }[] = [
  { material: "sand", rows: 1 },
  { material: "rock", rows: 2 },
  { material: "rockCool", rows: 1 },
  { material: "rockDark", rows: 2 },
  { material: "rock", rows: Number.POSITIVE_INFINITY },
];

/** 沙层：亮沙脊 + 暗沙谷 */
const dune = (col: number, seed: number): readonly { material: MaterialId; rows: number }[] => [
  { material: patch(col, seed) > 0.55 ? "sandWarm" : "sand", rows: 1 },
  { material: "sand", rows: Number.POSITIVE_INFINITY },
];

const SCENE: BandsScene = {
  materials: USED,
  grains: GRAINS,
  floor: "sand",
  bands: [
    {
      /** 远沙原：贴着地平线的一条低带。1.4 × 12 / 360 = 4.7% → 落在画面 61% */
      key: "far",
      grain: 12,
      baseline: 0.02,
      rise: (col) => 1.2 + wobble(col, 2.2, 0.4),
      layers: (col) => dune(col, 3),
      seamScale: 0.55,
    },
    {
      /**
       * 两侧岩台：`|u| > 0.48` 之外**一刀切起**，平顶。
       *
       * 用陡门槛（0.44 → 0.52）而不是缓坡：mesa 的辨识特征就是"平顶 + 垂直崖面"，
       * 缓坡会让它读成一座沙丘。台顶 8.6 × 8 / 360 = 19% → 落在画面 47%。
       */
      key: "mesa",
      grain: 8,
      baseline: 0.06,
      rise: (col, cols) => {
        const a = Math.abs(norm(col, cols));
        const body = smooth(0.44, 0.52, a);
        // 台顶只有两级：一级台面 + 一级残丘。平顶必须"平"，抖动只给 0.4
        const upper = patch(col, 9) > 0.62 ? 1.6 : 0;
        return body * (7 + 2 * smooth(0.52, 0.95, a) + upper + wobble(col, 0.8, 0.4));
      },
      layers: strata,
    },
    {
      /** 中央沙丘：主体。5.4 × 6 / 360 = 9% → 落在画面 57%，Hero 安全区之外 */
      key: "dunes",
      grain: 6,
      baseline: 0.34,
      rise: (col, cols) => 2.4 + 2.2 * (1 - smooth(0, 0.7, Math.abs(norm(col, cols)))) + wobble(col, 3.4, 1.5),
      layers: (col) => dune(col, 7),
      // 仙人掌：少量，摆在沙丘的两侧
      trees: { grain: 4, cols: [16, 52], crown: [1, 1, 1], trunk: 4, leaf: "cactus", leafDeep: "cactus" },
    },
    {
      /** 近景沙脊 + 碎石。前景要有棱角的东西，否则下三分之一只有沙 */
      key: "near",
      grain: 8,
      baseline: 0.78,
      rise: (col) => 1.6 + wobble(col, 5.5, 1.2),
      layers: (col) =>
        patch(col, 15) > 0.88
          ? [
              { material: "rockDark", rows: 1 },
              { material: "sand", rows: Number.POSITIVE_INFINITY },
            ]
          : dune(col, 15),
      lite: false,
    },
  ],
};

export default function DesertSvg({ render, quality, scrubbing }: SceneProps) {
  const scene = useMemo(() => SCENE, []);
  return <VoxelBands scene={scene} render={render} quality={quality} scrubbing={scrubbing} />;
}
