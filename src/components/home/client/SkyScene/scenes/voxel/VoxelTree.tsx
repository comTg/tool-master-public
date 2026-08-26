"use client";

// 体素树：树干 + 分层树冠。
//
// 树冠走 VoxelCluster 而不是逐块 VoxelCuboid——一棵树的树冠有二三十格，
// 八个场景摆下来就是几百个节点，合并之后每棵树只剩四五条 path。
//
// 树冠用深浅两档绿：C 版参考图里每棵树的受光侧偏亮黄绿、背光侧偏深蓝绿，
// 少了这一档，树冠会读成一坨没有体积的绿色剪影。

import { useMemo } from "react";
import VoxelCluster from "./VoxelCluster";
import VoxelCuboid from "./VoxelCuboid";
import type { Grain, MaterialId, VoxelField } from "./types";

/** 树冠形状：每一层的半宽（格）。从上往下 */
export type CrownShape = readonly number[];

/** 三种树冠母版。同一片林子里混用，避免整排复制粘贴感 */
export const CROWNS: Record<"round" | "cone" | "broad", CrownShape> = {
  round: [1, 2, 2, 1],
  cone: [1, 1, 2, 2, 3],
  broad: [2, 3, 3, 2, 1],
};

interface VoxelTreeProps {
  /** 树干底部中心 */
  x: number;
  y: number;
  grain: Grain;
  /** 树干高度（格） */
  trunk: number;
  crown: CrownShape;
  /** 受光侧。决定深浅两档绿往哪边分 */
  lightBias?: number;
  wood?: MaterialId;
  leaf?: MaterialId;
  leafDeep?: MaterialId;
  className?: string;
}

export default function VoxelTree({
  x,
  y,
  grain,
  trunk,
  crown,
  lightBias = 0,
  wood = "wood",
  leaf = "leaf",
  leafDeep = "leafDeep",
  className,
}: VoxelTreeProps) {
  const field = useMemo<VoxelField>(() => {
    const maxHalf = Math.max(...crown);
    const cols = maxHalf * 2 + 1;
    const rows = crown.length;
    const cells: (MaterialId | null)[][] = Array.from({ length: rows }, () => new Array(cols).fill(null));

    for (let row = 0; row < rows; row++) {
      const half = crown[row];
      for (let col = maxHalf - half; col <= maxHalf + half; col++) {
        // 背光侧压深一档。lightBias > 0 表示光在右边，于是左侧转深
        const side = (col - maxHalf) * (lightBias >= 0 ? -1 : 1);
        cells[row][col] = side > 0 ? leafDeep : leaf;
      }
    }

    return {
      grain,
      // 原点要落在颗粒网格上，否则接缝 pattern 会错半格
      originX: Math.round((x - (maxHalf + 0.5) * grain) / grain) * grain,
      originY: Math.round((y - (trunk + rows) * grain) / grain) * grain,
      cols,
      rows,
      cells,
    };
  }, [x, y, grain, trunk, crown, lightBias, leaf, leafDeep]);

  const trunkX = Math.round((x - grain / 2) / grain) * grain;
  const trunkTop = field.originY + field.rows * grain;

  return (
    <g className={className}>
      {/* 树干先画：树冠底层要压在它上面，接口处才不会露出一截浮空的杆 */}
      <VoxelCuboid
        x={trunkX}
        y={trunkTop}
        width={grain}
        height={trunk * grain}
        depth={grain / 2}
        material={wood}
        faces={{ top: false }}
      />
      <VoxelCluster field={field} />
    </g>
  );
}
