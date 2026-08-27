"use client";

// 冰川 · SVG 体素回落（方案阶段 3 · VOX-03，§5.4）。
//
// 主路径是 WebGL（voxel3d/glacier.ts），这里只保证"WebGL 拿不到时仍有一张正确的静态画面"。
// 构图口径与主路径同源：两侧冰壁贴着画面外侧、中央是开阔冰海、前景是浮冰带。
// 动效（浮冰微漂、极光）是 WebGL 路径的能力，回落只给正确的静态画面（§5.4）。

import { useMemo } from "react";
import type { SceneProps } from "./_shared";
import VoxelBands, { type BandsScene } from "./voxel/VoxelBands";
import type { Grain, MaterialId } from "./voxel/types";

const USED: readonly MaterialId[] = ["ice", "iceDeep", "snow", "water", "waterDeep", "waterShallow"];
const GRAINS: readonly Grain[] = [4, 6, 8, 12];

const norm = (col: number, cols: number) => (cols <= 1 ? 0 : (col / (cols - 1)) * 2 - 1);
const wobble = (col: number, phase: number, amp: number) =>
  (Math.sin(col * 0.7 + phase) * 0.6 + Math.sin(col * 1.9 + phase * 1.7) * 0.4) * amp;
const smooth = (a: number, b: number, v: number) => {
  const u = Math.max(0, Math.min(1, (v - a) / (b - a || 1)));
  return u * u * (3 - 2 * u);
};
/** 固定 seed 的斑块噪声。裂隙与浮冰这类"零星"的东西不能用正弦——会排成等距条纹 */
const patch = (col: number, seed: number) => {
  const v = Math.sin(col * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/** 冰壁的分层：顶上覆雪、中段青冰、底部深青。裂隙列整列走深青 */
const wall = (col: number): readonly { material: MaterialId; rows: number }[] =>
  patch(col, 5) > 0.86
    ? [{ material: "iceDeep", rows: Number.POSITIVE_INFINITY }]
    : [
        { material: "snow", rows: 1 },
        { material: "ice", rows: 5 },
        { material: "iceDeep", rows: Number.POSITIVE_INFINITY },
      ];

const SCENE: BandsScene = {
  materials: USED,
  grains: GRAINS,
  // 地平线以下先铺一层水。冰壁与浮冰之间的空隙靠它兜住，否则会透出天空
  floor: "water",
  bands: [
    {
      /**
       * 远端冰原：一条几乎贴着地平线的低带。
       *
       * 高度只给 1.6 × 12 / 360 = 5.3%（画面 61%），刚好落在 §4.1 的
       * Hero 安全区下沿之外——冰川的远景本来就是一片平的，抬高只会怼到主标题。
       */
      key: "plain",
      grain: 12,
      baseline: 0.02,
      rise: (col) => 1.2 + wobble(col, 2.4, 0.5),
      layers: [
        { material: "snow", rows: 1 },
        { material: "ice", rows: Number.POSITIVE_INFINITY },
      ],
      seamScale: 0.55,
    },
    {
      /**
       * 两侧冰壁：`|u| > 0.44` 之外**一刀切起**，中央留空。
       *
       * 用 smooth 的陡门槛（0.40 → 0.48）而不是缓坡：冰壁的辨识特征是竖直的崖面，
       * 缓坡会让它读成一座蓝色的雪山——这也是主路径那边刻意不用锥形的原因。
       * 崖顶 11 × 8 / 360 = 24% → 落在画面 42%。
       */
      key: "cliff",
      grain: 8,
      baseline: 0.06,
      rise: (col, cols) => {
        const a = Math.abs(norm(col, cols));
        const body = smooth(0.4, 0.48, a);
        // 冰塔：崖顶上稀疏的尖顶，§6 点名的标志性体素
        const tower = patch(col, 11) > 0.84 ? 2.4 : 0;
        return body * (9 + 2.5 * smooth(0.48, 0.95, a) + tower + wobble(col, 0.9, 0.8));
      },
      layers: (col) => wall(col),
    },
    {
      /** 冰海：整片冰盖，几条裂隙。它是"冰壁与浮冰"之间的那一层 */
      key: "sheet",
      grain: 6,
      baseline: 0.42,
      rise: (col) => 1 + wobble(col, 3.1, 0.7),
      layers: (col) =>
        patch(col, 7) > 0.82
          ? [
              { material: "iceDeep", rows: 1 },
              { material: "ice", rows: Number.POSITIVE_INFINITY },
            ]
          : [{ material: "ice", rows: Number.POSITIVE_INFINITY }],
    },
    {
      /**
       * 前景浮冰带：错落的冰排浮在深水上。
       *
       * §6 的"错层"就落在这里——冰排之间必须露出水，连成一片就不是浮冰了。
       * 所以这一带的 rise 有一半列是 0（露水），另一半抬起一格（冰排）。
       */
      key: "floes",
      grain: 8,
      baseline: 0.74,
      rise: (col) => (patch(col, 13) > 0.42 ? 1.6 + wobble(col, 4.7, 0.4) : -0.6),
      layers: (_col, rise) =>
        rise > 0
          ? [
              { material: "ice", rows: 1 },
              { material: "iceDeep", rows: 1 },
              { material: "waterDeep", rows: Number.POSITIVE_INFINITY },
            ]
          : [
              { material: "water", rows: 1 },
              { material: "waterDeep", rows: Number.POSITIVE_INFINITY },
            ],
    },
    {
      /** 最近一排浮冰。前景要有棱角的东西，否则下三分之一只有水色 */
      key: "near",
      grain: 8,
      baseline: 0.94,
      rise: (col) => (patch(col, 19) > 0.5 ? 1.8 + wobble(col, 6.3, 0.4) : -0.8),
      layers: (_col, rise) =>
        rise > 0
          ? [
              { material: "ice", rows: 1 },
              { material: "iceDeep", rows: Number.POSITIVE_INFINITY },
            ]
          : [{ material: "waterDeep", rows: Number.POSITIVE_INFINITY }],
      lite: false,
    },
  ],
};

export default function GlacierSvg({ render, quality, scrubbing }: SceneProps) {
  const scene = useMemo(() => SCENE, []);
  return <VoxelBands scene={scene} render={render} quality={quality} scrubbing={scrubbing} />;
}
