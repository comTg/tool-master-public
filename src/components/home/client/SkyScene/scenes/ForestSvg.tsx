"use client";

// 森林 · SVG 体素回落（方案阶段 4 · VOX-04，§5.4）。
//
// 主路径是 WebGL（voxel3d/forest.ts），这里只保证"WebGL 拿不到时仍有一张正确的静态画面"。
// 构图口径与主路径同源：两侧成林、中央林间空地、苔藓地面。
// 动效（树梢摇动、晨雾、光柱、萤火）是 WebGL 路径的能力，回落只给静态画面（§5.4）。

import { useMemo } from "react";
import type { SceneProps } from "./_shared";
import VoxelBands, { type BandsScene } from "./voxel/VoxelBands";
import { CROWNS } from "./voxel/VoxelTree";
import type { Grain, MaterialId } from "./voxel/types";

const USED: readonly MaterialId[] = ["leaf", "leafDeep", "wood", "grass", "grassLush", "soil"];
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

/** 林地：苔藓顶层 + 落叶土。两档绿交错，整片一个绿会读成塑料草坪 */
const floor = (col: number, seed: number): readonly { material: MaterialId; rows: number }[] => {
  const p = patch(col, seed);
  return [
    { material: p > 0.66 ? "grass" : "grassLush", rows: 1 },
    { material: "soil", rows: Number.POSITIVE_INFINITY },
  ];
};

/**
 * 树冠带：把一整条"林墙"当地形画，顶线就是林冠线。
 *
 * 这是回落与主路径最大的做法差异：主路径是一棵棵离散的树，
 * 回落把两侧的林子当成一条**有起伏顶边的绿墙**——SVG 路径逐棵画树会撞节点预算
 * （一棵树的树冠二三十格，两侧二十几棵就是几百个节点，而 §9 给的是 1200 个总额）。
 * 中央 |u| < 0.44 高度归零，那就是林间空地。
 */
const canopy = (col: number, cols: number, peak: number, phase: number) => {
  const a = Math.abs(norm(col, cols));
  const wall = smooth(0.4, 0.56, a);
  return wall * (peak + wobble(col, phase, 1.6) + patch(col, phase) * 2.2);
};

const SCENE: BandsScene = {
  materials: USED,
  grains: GRAINS,
  floor: "grassLush",
  bands: [
    {
      /** 远林：一条低林冠线，中央留空。9 × 8 / 360 = 20% → 落在画面 46% */
      key: "far",
      grain: 8,
      baseline: 0.04,
      rise: (col, cols) => canopy(col, cols, 7, 2.3),
      layers: [
        { material: "leaf", rows: 2 },
        { material: "leafDeep", rows: 4 },
        { material: "wood", rows: Number.POSITIVE_INFINITY },
      ],
      seamScale: 0.6,
    },
    {
      /** 中林：更高更密，是画面里的主体。14 × 8 / 360 = 31% → 落在画面 35% */
      key: "mid",
      grain: 8,
      baseline: 0.1,
      rise: (col, cols) => canopy(col, cols, 12, 0.7),
      layers: [
        { material: "leaf", rows: 3 },
        { material: "leafDeep", rows: 6 },
        { material: "wood", rows: Number.POSITIVE_INFINITY },
      ],
    },
    {
      /** 林地：苔藓地面，几棵小树立在空地边上 */
      key: "ground",
      grain: 6,
      baseline: 0.46,
      rise: (col) => 1.2 + wobble(col, 3.3, 0.8),
      layers: (col) => floor(col, 7),
      trees: { grain: 4, cols: [22, 30, 46, 54], crown: CROWNS.cone, trunk: 3, leaf: "leaf", leafDeep: "leafDeep" },
    },
    {
      /** 近景林地。前景要有棱角的东西，否则下三分之一只有平地 */
      key: "near",
      grain: 8,
      baseline: 0.86,
      rise: (col) => 1.3 + wobble(col, 5.1, 1),
      layers: (col) => floor(col, 13),
      lite: false,
    },
  ],
};

export default function ForestSvg({ render, quality, scrubbing }: SceneProps) {
  const scene = useMemo(() => SCENE, []);
  return <VoxelBands scene={scene} render={render} quality={quality} scrubbing={scrubbing} />;
}
