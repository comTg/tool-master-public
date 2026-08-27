"use client";

// 八个体素场景**共用的动态入口**。
//
// 存在的唯一理由是包体积（§5.5 / §9）：只要有任何一条静态引用链能从场景组件走到
// 引入 three 的模块，webpack 就会把 three 打进首屏包。阶段 2R 第一版把
// createOceanWorld 静态 import 进了 Ocean.tsx，dynamic() 只懒加载了 canvas 组件，
// 结果首页 First Load JS 从 175 kB 涨到 240 kB——形式上分包了，实际一点没省。
//
// 所以**世界工厂必须和引擎待在 dynamic 边界的同一侧**。而把八个工厂收进同一个文件
// 而不是各给一个入口，正是 §9 的决策：八个场景静态引入到同一个动态 chunk 内，
// 因为体素几何是代码生成而非字面 path 数据，每个场景只有几 KB；
// 拆成八个 chunk 反而会在每次切场景时多一次网络往返，地表比天空晚半秒才出现。

import type { SkyRender } from "@/lib/sky-scene";
import VoxelCanvas from "./VoxelCanvas";
import { createCityWorld } from "./city";
import { createCloudSeaWorld } from "./cloudsea";
import { createDesertWorld } from "./desert";
import type { VoxelWorld } from "./engine";
import { createForestWorld } from "./forest";
import { createGlacierWorld } from "./glacier";
import { createGrasslandWorld } from "./grassland";
import { createOceanWorld } from "./ocean";
import { createSnowWorld } from "./snow";

/** 已迁到 WebGL 体素的场景。八个全部到位（阶段 2R ~ 5） */
export type VoxelSceneId = "ocean" | "snow" | "glacier" | "grassland" | "forest" | "desert" | "city" | "cloudsea";

/**
 * 场景 id → 世界工厂。
 *
 * 引用必须是**模块级常量**：VoxelCanvas 把 createWorld 放进了 effect 的依赖数组，
 * 每次渲染新建一个箭头函数会让引擎每帧重建一次（几万个实例重新装配），
 * 表现为切场景后帧率直接掉到个位数。
 */
const WORLDS: Record<VoxelSceneId, (quality: "full" | "lite") => VoxelWorld> = {
  ocean: createOceanWorld,
  snow: createSnowWorld,
  glacier: createGlacierWorld,
  grassland: createGrasslandWorld,
  forest: createForestWorld,
  desert: createDesertWorld,
  city: createCityWorld,
  cloudsea: createCloudSeaWorld,
};

interface SceneCanvasProps {
  world: VoxelSceneId;
  render: SkyRender;
  quality: "full" | "lite";
  animate: boolean;
  scrubbing?: boolean;
  onUnsupported: () => void;
}

export default function SceneCanvas({ world, render, quality, animate, scrubbing, onUnsupported }: SceneCanvasProps) {
  return (
    <VoxelCanvas
      render={render}
      quality={quality}
      animate={animate}
      scrubbing={scrubbing}
      createWorld={WORLDS[world]}
      onUnsupported={onUnsupported}
    />
  );
}
