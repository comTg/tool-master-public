"use client";

// 雪山 · SVG 体素回落（方案阶段 3 · VOX-03，§5.4）。
//
// 主路径是 WebGL（voxel3d/snow.ts），这里只保证"WebGL 拿不到时仍有一张正确的静态画面"。
// 构图口径与主路径**同源**：两侧主峰落在画宽 19% / 81%，中央是低山口，
// 前景雪原占下三分之一。数值不共享（一边是世界坐标、一边是画布格子），
// 但构图比例必须一致，否则关掉 WebGL 会像换了个场景。

import { useMemo } from "react";
import type { SceneProps } from "./_shared";
import VoxelBands, { type BandsScene } from "./voxel/VoxelBands";
import type { Grain, MaterialId } from "./voxel/types";

/** 本场景用到的材质。只解算这些，全表二十几种每帧算一遍纯属浪费 */
const USED: readonly MaterialId[] = ["snow", "rockDark", "rockCool", "ice"];
const GRAINS: readonly Grain[] = [4, 6, 8, 12];

/** 归一到 −1 ~ 1 的列位置。构图按它给，与颗粒和视口宽度都无关 */
const norm = (col: number, cols: number) => (cols <= 1 ? 0 : (col / (cols - 1)) * 2 - 1);

/** 确定性起伏。两条互不成整数比的正弦，避免随机数导致水合不一致 */
const wobble = (col: number, phase: number, amp: number) =>
  (Math.sin(col * 0.7 + phase) * 0.6 + Math.sin(col * 1.9 + phase * 1.7) * 0.4) * amp;

const bell = (v: number, s: number) => Math.exp(-((v / s) ** 2));
const smooth = (a: number, b: number, v: number) => {
  const u = Math.max(0, Math.min(1, (v - a) / (b - a || 1)));
  return u * u * (3 - 2 * u);
};

/**
 * 雪线：高处给雪、低处露岩。
 *
 * 两个第一版踩过的坑：
 *
 * 1. 阈值必须按**该列的抬升格数**而不是列号。按列号分会得到一条竖直的分界，
 *    读起来是两块贴在一起的色卡而不是一座有雪线的山。
 * 2. **雪层必须给厚**。一条带在画面上的可见高度是"它的顶线到下一条带的顶线"，
 *    往往有十几个格子；只给 1 ~ 3 行雪、其余填岩，整座山就是一堵深灰的墙
 *    （第一版正是如此，雪只剩顶上一道白边）。这里给 7 行，
 *    再垫两行蓝灰岩当岩层带，剩下才是深岩。
 */
const snowCap = (rise: number, line: number): readonly { material: MaterialId; rows: number }[] =>
  rise >= line
    ? [
        { material: "snow", rows: 7 },
        { material: "rockCool", rows: 2 },
        { material: "rockDark", rows: Number.POSITIVE_INFINITY },
      ]
    : rise >= line - 3
      ? [
          { material: "snow", rows: 4 },
          { material: "rockCool", rows: 2 },
          { material: "rockDark", rows: Number.POSITIVE_INFINITY },
        ]
      : [
          { material: "snow", rows: 1 },
          { material: "rockCool", rows: 2 },
          { material: "rockDark", rows: Number.POSITIVE_INFINITY },
        ];

/** 固定 seed 的斑块噪声。冻湖这类"零星一片"的东西不能用正弦——会排成等距条纹 */
const patch = (col: number, seed: number) => {
  const v = Math.sin(col * 12.9898 + seed * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

const SCENE: BandsScene = {
  materials: USED,
  grains: GRAINS,
  floor: "snow",
  bands: [
    /**
     * 三条山带的高度是按**画面占比**倒推格数的：占比 = rise × grain / 360（见 BandSpec.rise）。
     * 主峰 16 × 8 / 360 = 36% 高出地平线 → 峰顶落在画面 32%；
     * 远山 6 × 12 / 360 = 20% → 47%；前山丘 6.8 × 8 / 360 = 15% → 58%。
     * 三档必须明确拉开，否则远山与主峰在画面上齐平，"两侧主峰"读不出来——
     * 第一版远山给到 7.8 格（26%），主峰只比它高 10%，整幅画是一堵连绵的白墙。
     */
    {
      // 远山：连绵一片，中央压低。它是主峰之间那道山口里露出的那一层
      key: "far",
      grain: 12,
      baseline: 0.02,
      rise: (col, cols) => 1.4 + 4.6 * smooth(0.18, 0.88, Math.abs(norm(col, cols))) + wobble(col, 2.1, 0.7),
      layers: (_col, rise) => snowCap(rise, 5),
      seamScale: 0.55,
    },
    {
      // 主峰：两座，落在画宽 19% / 81%（|u| = 0.62），Hero 安全区之外。
      // 左右不对称是刻意的，完全镜像一眼看出是复制的
      key: "main",
      grain: 8,
      baseline: 0.05,
      rise: (col, cols) => {
        const u = norm(col, cols);
        const a = Math.abs(u);
        const twin = 16 * bell(a - 0.62, 0.17) + 9 * bell(a - 0.97, 0.14);
        return twin * (u < 0 ? 0.94 : 1) + wobble(col, 0.4, 0.9);
      },
      layers: (_col, rise) => snowCap(rise, 9),
    },
    {
      // 前山丘：横贯画面的一道低丘，中央压到 1.8 格（4%）给 Hero 让位
      key: "foot",
      grain: 8,
      baseline: 0.22,
      rise: (col, cols) => 1.8 + 5 * smooth(0.3, 0.82, Math.abs(norm(col, cols))) + wobble(col, 1.3, 0.8),
      // 前山丘整条都在雪线之上：给 0 让每列都走"厚雪 + 岩层带"，
      // 否则低处只有一行雪，画面中部会出现一道虚线似的深灰边
      layers: (_col, rise) => snowCap(rise, 0),
      seamScale: 0.8,
    },
    {
      // 雪原：缓丘，零星几片冻湖。整片纯雪会读成一张白纸
      key: "field",
      grain: 6,
      baseline: 0.56,
      rise: (col) => 1 + wobble(col, 3.7, 1.4),
      layers: (col) =>
        patch(col, 3) > 0.9
          ? [
              { material: "ice", rows: 1 },
              { material: "snow", rows: Number.POSITIVE_INFINITY },
            ]
          : [{ material: "snow", rows: Number.POSITIVE_INFINITY }],
    },
    {
      // 近景雪台。前景要有棱角的东西，否则下三分之一全是缓丘，体素感全靠接缝
      key: "near",
      grain: 8,
      baseline: 0.88,
      rise: (col) => 1 + wobble(col, 5.2, 1.2),
      layers: (col) =>
        patch(col, 9) > 0.93
          ? [
              { material: "rockDark", rows: 1 },
              { material: "snow", rows: Number.POSITIVE_INFINITY },
            ]
          : [{ material: "snow", rows: Number.POSITIVE_INFINITY }],
      lite: false,
    },
  ],
};

export default function SnowMountainSvg({ render, quality, scrubbing }: SceneProps) {
  const scene = useMemo(() => SCENE, []);
  return <VoxelBands scene={scene} render={render} quality={quality} scrubbing={scrubbing} />;
}
