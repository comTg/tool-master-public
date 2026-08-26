"use client";

// 大海 · 渲染路径选择器（方案阶段 2R · VOX-02R）。
//
// 主路径是 WebGL，回落是阶段 2 建成的 SVG 实现。这个文件只做一件事：决定用哪个。
//
// three.js 走 next/dynamic 是**硬约束**而不是优化（§5.5）：
// 首页 First Load JS 的基线是 170 kB，three 核心一个人就有 150 kB 上下，
// 静态引入会让首屏包直接翻倍。首帧本来就是兜底渐变、场景晚一点淡入，
// 动态加载那点延迟正好藏在淡入窗口里。

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import OceanSvg from "./OceanSvg";
import type { SceneProps } from "./_shared";

/**
 * 注意这里**只能**动态引 OceanCanvas，本文件不得出现任何通向 three 的静态 import。
 * 曾经把 createOceanWorld 静态引进来过一次，dynamic 立刻形同虚设：
 * 首页 First Load JS 从 175 kB 涨到 240 kB。
 */
const OceanCanvas = dynamic(() => import("./voxel3d/OceanCanvas"), { ssr: false });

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

export default function Ocean(props: SceneProps) {
  // 惰性初始化：探测要建一个 canvas，不该每次渲染都跑一遍
  const [mode, setMode] = useState<"webgl" | "svg">(() => (hasWebGL() ? "webgl" : "svg"));
  const fallback = useCallback(() => setMode("svg"), []);

  if (mode === "svg") return <OceanSvg {...props} />;

  return <OceanCanvas render={props.render} quality={props.quality} animate={props.animate} onUnsupported={fallback} />;
}
