// 体素树的构造器（方案 §6：草原的主树、森林的两侧高树、大海岛上的小树）。
//
// 抽出来的判据和 voxels.ts 一样：只要两个场景各写一套树，颗粒与配色必然漂移，
// 而"树长什么样"是这套美术语言里最容易一眼看出不一致的东西。
//
// 三条从阶段 2 抄来的教训（当时在岛屿的树上翻过车）：
//
// 1. **树是地形上的细节，颗粒必须比地形细一档。** 让树跟着地形同档，
//    一棵树的树冠会比半座岛还宽，读起来像岛上摆了几盆盆栽。
// 2. **树冠至少两档绿。** 单色树冠是一坨没有体积的剪影；
//    受光侧偏亮黄绿、背光侧偏深蓝绿，形体才出来。
// 3. **轮廓要啃碎。** 规则的方形/菱形树冠一眼看出是程序生成的，
//    按坐标哈希砍掉边缘那一圈，轮廓才参差。

import type { MaterialId } from "../voxel/types";
import { type Voxel, hash2 } from "./voxels";

/** 树冠母版：从**下往上**每层的半宽（格）。三种形状足够覆盖八个场景 */
export const CROWNS: Record<"round" | "cone" | "broad" | "tall", readonly number[]> = {
  round: [2, 3, 3, 2, 1],
  cone: [3, 3, 2, 2, 1, 1],
  broad: [3, 4, 4, 3, 2],
  tall: [2, 2, 3, 3, 2, 2, 1],
};

export interface TreeSpec {
  /** 树干底部中心 */
  x: number;
  y: number;
  z: number;
  /** 树干高度，单位是 `step` 的倍数 */
  trunk: number;
  crown: readonly number[];
  /** 颗粒。远景的树用大格，近景用 1 */
  step?: number;
  /** 每层的层高。缺省等于 step，压扁一点会让阔叶树更"摊开" */
  layer?: number;
  wood?: MaterialId;
  leaf?: MaterialId;
  leafDeep?: MaterialId;
  /** 受光侧：正值表示光在右边，于是左侧转深 */
  lightBias?: number;
  seed: number;
}

/**
 * 生成一棵树的体素。
 *
 * 返回的数组里**树冠在后、树干在前**，调用方若要单独动画树梢，
 * 可以按 `material` 是叶子来筛（森林的"局部树梢摇动"就是这么做的）。
 */
export function buildTree(spec: TreeSpec): Voxel[] {
  const {
    x,
    y,
    z,
    trunk,
    crown,
    step = 1,
    layer = step,
    wood = "wood",
    leaf = "leaf",
    leafDeep = "leafDeep",
    lightBias = 1,
    seed,
  } = spec;
  const out: Voxel[] = [];

  // 树干：一根柱子。深度给满树干高度，切段没有意义（树干本来就是一根）
  const trunkTop = y + trunk * layer;
  out.push({ x, y: trunkTop, z, depth: trunk * layer + 0.6, material: wood, ao: 1, step });

  for (let i = 0; i < crown.length; i++) {
    const half = crown[i];
    const top = trunkTop + (i + 1) * layer;
    for (let dx = -half; dx <= half; dx++) {
      for (let dz = -half; dz <= half; dz++) {
        // 欧氏轮廓 + 哈希啃边：方的树冠一眼假，纯圆的又太规整
        const r = Math.hypot(dx, dz);
        if (r > half + 0.35 - hash2(x + dx * 3.1, z + dz * 5.7 + seed + i) * 1.2) continue;
        // 背光侧压深一档。lightBias > 0 表示光在右边，于是左侧转深
        const side = dx * (lightBias >= 0 ? -1 : 1);
        const material = side > 0 ? leafDeep : leaf;
        out.push({
          x: x + dx * step,
          y: top,
          z: z + dz * step,
          // 深度只需盖住一层：上一层的树冠会压在这一层上面，多给纯属浪费
          depth: layer + 0.35,
          material,
          // 树冠内部越深越暗。这一步顶替了"树冠自投影"，比开阴影便宜两个数量级
          ao: 1 - 0.055 * Math.max(0, half - r) - 0.03 * (crown.length - 1 - i),
          step,
        });
      }
    }
  }

  return out;
}

/** 树冠体素的判据。逐帧动画树梢时用它筛 */
export function isLeaf(v: Voxel): boolean {
  return v.material === "leaf" || v.material === "leafDeep";
}
