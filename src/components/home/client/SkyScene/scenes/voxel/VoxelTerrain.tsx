"use client";

// 地形构造器：把「轮廓 + 分层」翻译成体素场，输出交给 VoxelCluster 渲染（方案 §5.1）。
//
// 山体、岛屿、台地在结构上是同一样东西：一条高度轮廓线，加上从上往下的材质分层
// （草 → 土 → 岩，或 雪 → 岩，或 草 → 沙 → 岩）。差别只在轮廓怎么来、分层怎么排。
//
// 轮廓一律用**配置数组或确定性函数**生成，禁止每次渲染重新掷随机数：
// 服务端和客户端各掷一次会得到两座不同的山，水合直接报错（§5.2）。

import { useMemo } from "react";
import VoxelCluster from "./VoxelCluster";
import { type ColumnLayer, fieldFromColumns } from "./projection";
import type { Grain, MaterialId } from "./types";

/** 一档退台：宽度（格）与相对上一档的抬升（格） */
export interface TerraceStep {
  cols: number;
  /** 正数抬升、负数下沉。第一档相对基准高度 */
  rise: number;
}

export interface TerrainLayer {
  material: MaterialId;
  /** 这一层的厚度（格）。最后一层通常给 Infinity 一直填到底 */
  rows: number;
}

interface VoxelTerrainProps {
  grain: Grain;
  /** 网格原点，必须是 grain 的整数倍 */
  originX: number;
  originY: number;
  /** 网格总行数。够深即可，多出来的空行不产生任何面 */
  rows: number;
  /**
   * 每列的顶行。0 = 贴着 originY，越大越低。
   * 一般由 terraceTops 之类的构造器生成，也可以直接手写。
   */
  tops: readonly number[];
  /** 从顶往下的材质分层。给函数可以让不同列有不同分层（比如向阳面多一层草） */
  layers: readonly TerrainLayer[] | ((col: number) => readonly TerrainLayer[]);
  depth?: number;
  seamScale?: number;
  className?: string;
}

/**
 * 梯田状轮廓：从外侧往内一档档抬升，是 C 版参考图里岛屿与台地的基本形。
 *
 * @param base   最外侧那一档的顶行
 * @param steps  由外向内的退台序列
 * @param mirror 生成右半边（退台方向反过来）
 */
export function terraceTops(base: number, steps: readonly TerraceStep[], mirror = false): number[] {
  const tops: number[] = [];
  let top = base;
  for (const step of steps) {
    top -= step.rise;
    for (let i = 0; i < step.cols; i++) tops.push(top);
  }
  return mirror ? tops.reverse() : tops;
}

/**
 * 给轮廓加上确定性的小起伏。
 *
 * 用两条互不成整数比的正弦叠加而不是随机数：结果和 seed 一样稳定，
 * 但不会出现随机噪声那种"每一格都在抖"的碎感，读起来仍然是一条地形线。
 */
export function roughen(tops: readonly number[], amount = 1, phase = 0): number[] {
  return tops.map((top, i) => {
    const wobble = Math.sin((i + phase) * 0.7) * 0.6 + Math.sin((i + phase) * 1.9) * 0.4;
    return Math.round(top + wobble * amount);
  });
}

export default function VoxelTerrain({
  grain,
  originX,
  originY,
  rows,
  tops,
  layers,
  depth,
  seamScale,
  className,
}: VoxelTerrainProps) {
  const field = useMemo(() => {
    const pick = typeof layers === "function" ? layers : () => layers;
    return fieldFromColumns(grain, originX, originY, rows, tops, (col) =>
      pick(col).map((l) => ({ material: l.material, rows: l.rows }) as ColumnLayer),
    );
  }, [grain, originX, originY, rows, tops, layers]);

  return <VoxelCluster field={field} depth={depth} seamScale={seamScale} className={className} />;
}
