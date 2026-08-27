"use client";

// 云海 · SVG 体素回落（方案阶段 5 · VOX-05，§5.4）。
//
// 主路径是 WebGL（voxel3d/cloudsea.ts），这里只保证"WebGL 拿不到时仍有一张正确的静态画面"。
// 构图口径与主路径同源：云顶占下三分之一、两座山峰从云里穿出来、云隙露出更暗的底。
// 动效（各层差速漂移、破云光）是 WebGL 路径的能力，回落只给静态画面（§5.4）。

import { useMemo } from "react";
import type { SceneProps } from "./_shared";
import VoxelBands, { type BandsScene } from "./voxel/VoxelBands";
import type { Grain, MaterialId } from "./voxel/types";

const USED: readonly MaterialId[] = ["cloudBody", "waterDeep", "snow", "rockDark"];
const GRAINS: readonly Grain[] = [4, 6, 8, 12];

const norm = (col: number, cols: number) => (cols <= 1 ? 0 : (col / (cols - 1)) * 2 - 1);
const wobble = (col: number, phase: number, amp: number) =>
  (Math.sin(col * 0.7 + phase) * 0.6 + Math.sin(col * 1.9 + phase * 1.7) * 0.4) * amp;
const patch = (col: number, seed: number) => {
  const v = Math.sin(col * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
};
const cone = (v: number, c: number, w: number) => Math.max(0, 1 - Math.abs(v - c) / w) ** 0.85;

/** 云层：顶上一行亮云体，往下是暗的云腹。云隙那几列整列换成深蓝 */
const cloud = (col: number, seed: number): readonly { material: MaterialId; rows: number }[] =>
  patch(col, seed) > 0.9
    ? [{ material: "waterDeep", rows: Number.POSITIVE_INFINITY }]
    : [
        { material: "cloudBody", rows: 2 },
        { material: "waterDeep", rows: Number.POSITIVE_INFINITY },
      ];

const SCENE: BandsScene = {
  materials: USED,
  grains: GRAINS,
  floor: "waterDeep",
  bands: [
    {
      /**
       * 山峰：两座，从云里穿出来。20 × 8 / 360 = 44% 高出基准 → 峰顶落在画面 24%。
       * 锥形（直斜边）而不是钟形——钟形画出来是穹顶，不是峰。
       */
      key: "peaks",
      grain: 8,
      baseline: 0.16,
      rise: (col, cols) => {
        const a = Math.abs(norm(col, cols));
        const twin = Math.max(cone(a, 0.56, 0.26), 0.72 * cone(a, 0.96, 0.2));
        return twin * (20 + wobble(col, 0.6, 1.4));
      },
      layers: (_col, rise) =>
        rise > 12
          ? [
              { material: "snow", rows: 2 },
              { material: "rockDark", rows: Number.POSITIVE_INFINITY },
            ]
          : rise > 4
            ? [{ material: "rockDark", rows: Number.POSITIVE_INFINITY }]
            : [{ material: "cloudBody", rows: Number.POSITIVE_INFINITY }],
    },
    {
      /** 远云层：把山脚埋住。云海的下三分之一从这里开始 */
      key: "far",
      grain: 8,
      baseline: 0.34,
      rise: (col) => 1.6 + wobble(col, 2.4, 1),
      layers: (col) => cloud(col, 3),
      seamScale: 0.6,
    },
    {
      /** 中云层 */
      key: "mid",
      grain: 6,
      baseline: 0.56,
      rise: (col) => 1.8 + wobble(col, 3.7, 1.3),
      layers: (col) => cloud(col, 9),
    },
    {
      /** 近云层。前景要有棱角的东西，否则下三分之一只有一片白 */
      key: "near",
      grain: 8,
      baseline: 0.84,
      rise: (col) => 2 + wobble(col, 5.3, 1.6),
      layers: (col) => cloud(col, 17),
      lite: false,
    },
  ],
};

export default function CloudSeaSvg({ render, quality, scrubbing }: SceneProps) {
  const scene = useMemo(() => SCENE, []);
  return <VoxelBands scene={scene} render={render} quality={quality} scrubbing={scrubbing} />;
}
