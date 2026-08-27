"use client";

// 渲染路径选择：WebGL 主路径 + SVG 回落（方案 §5.4）。
//
// 八个场景都要做同一件事——探一次 WebGL、失败就永久回落——所以抽在这里。
// 分散在八个文件里写八遍的代价不是重复本身，是**探测口径会漂**：
// 有的写 `getContext("webgl")`、有的加 webgl2、有的忘了 try/catch，
// 于是"哪些浏览器走回落"这个问题在八个场景里有八个答案。

import dynamic from "next/dynamic";
import type { ReactElement } from "react";
import { useCallback, useState } from "react";
import type { SceneProps } from "./_shared";
import type { VoxelSceneId } from "./voxel3d/SceneCanvas";

/**
 * 注意这里**只能**动态引 SceneCanvas，本文件不得出现任何通向 three 的静态 import。
 * 曾经把 createOceanWorld 静态引进来过一次，dynamic 立刻形同虚设：
 * 首页 First Load JS 从 175 kB 涨到 240 kB。
 */
const SceneCanvas = dynamic(() => import("./voxel3d/SceneCanvas"), { ssr: false });

/**
 * WebGL 能力探测。只在挂载时做一次，失败就永久回落，不重试——
 * 拿不到上下文的原因（显卡黑名单、企业策略、老浏览器）都不会在一次会话里变。
 */
function hasWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

interface VoxelSceneProps extends SceneProps {
  world: VoxelSceneId;
  /** WebGL 起不来时渲染它 */
  fallback: ReactElement;
}

export default function VoxelScene({ world, fallback, ...props }: VoxelSceneProps) {
  // 惰性初始化：探测要建一个 canvas，不该每次渲染都跑一遍
  const [mode, setMode] = useState<"webgl" | "svg">(() => (hasWebGL() ? "webgl" : "svg"));
  const toSvg = useCallback(() => setMode("svg"), []);

  if (mode === "svg") return fallback;

  return (
    <SceneCanvas
      world={world}
      render={props.render}
      quality={props.quality}
      // freeze 是截图入口的相位冻结。它对 SVG 场景靠 CSS 的 animation-play-state 生效，
      // 而 rAF 不受那条 CSS 管辖——WebGL 的动效会照跑，两次截图逐像素对不上（§11.2）。
      // 所以这里直接把动效关掉：t 恒为 0，出的就是确定的一帧。
      animate={props.animate && !props.freeze}
      // 少了这条，拖拽期的阴影限流形同虚设：engine.setRender 收到的 scrubbing
      // 永远是 false，光向每跨过 1.5° 就重烘一次阴影贴图（§9 的长帧来源之一）
      scrubbing={props.scrubbing}
      onUnsupported={toSvg}
    />
  );
}
