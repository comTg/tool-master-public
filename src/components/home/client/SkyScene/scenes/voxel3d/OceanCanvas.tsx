"use client";

// 大海场景的动态入口。
//
// 存在的唯一理由是**包体积**：只要有任何一条静态引用链能从 Ocean.tsx 走到
// 引入 three 的模块，webpack 就会把 three 打进首屏包。第一版把 createOceanWorld
// 静态 import 进了 Ocean.tsx，dynamic() 只懒加载了 canvas 组件，
// 结果首页 First Load JS 从 175 kB 涨到 240 kB——形式上分包了，实际一点没省。
//
// 所以世界工厂必须和引擎待在 dynamic 边界的同一侧。以后每个场景各加一个这样的入口。

import type { SkyRender } from "@/lib/sky-scene";
import VoxelCanvas from "./VoxelCanvas";
import { createOceanWorld } from "./ocean";

interface OceanCanvasProps {
  render: SkyRender;
  quality: "full" | "lite";
  animate: boolean;
  scrubbing?: boolean;
  onUnsupported: () => void;
}

export default function OceanCanvas({ render, quality, animate, scrubbing, onUnsupported }: OceanCanvasProps) {
  return (
    <VoxelCanvas
      render={render}
      quality={quality}
      animate={animate}
      scrubbing={scrubbing}
      createWorld={createOceanWorld}
      onUnsupported={onUnsupported}
    />
  );
}
