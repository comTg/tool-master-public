"use client";

// WebGL 场景的 React 外壳：挂载、尺寸、可见性、减少动效、上下文丢失（方案 §5.1 / §5.4）。
//
// 这个文件会把 three 拉进来，因此**只能被 next/dynamic 引用**（§5.5）。
// 谁要是直接 import 它，three 就进首屏包了，First Load JS 的账立刻穿。

import type { SkyRender } from "@/lib/sky-scene";
import { useEffect, useRef, useState } from "react";
import { type EngineHandle, type VoxelWorld, createEngine } from "./engine";

interface VoxelCanvasProps {
  render: SkyRender;
  quality: "full" | "lite";
  animate: boolean;
  /** 时间正被逐帧改写。拖拽期抑制阴影重烘，见 engine.setRender */
  scrubbing?: boolean;
  /** 场景内容工厂。每次 quality 变化会重建 */
  createWorld: (quality: "full" | "lite") => VoxelWorld;
  /** WebGL 起不来时通知调用方切回落 */
  onUnsupported: () => void;
}

export default function VoxelCanvas({
  render,
  quality,
  animate,
  scrubbing = false,
  createWorld,
  onUnsupported,
}: VoxelCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<EngineHandle | null>(null);
  const [ready, setReady] = useState(false);

  // 引擎的生命周期只跟 quality / animate 走。时刻变化不重建引擎，只推 uniform——
  // 这是 §9「拖拽不重建实例数据」的落点，所以 render / scrubbing 刻意不进依赖数组
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let engine: EngineHandle;
    try {
      engine = createEngine({
        canvas,
        world: createWorld(quality),
        width: window.innerWidth,
        height: window.innerHeight,
        quality,
        animate,
      });
    } catch (err) {
      // 上下文创建失败（老浏览器、显卡黑名单、被策略禁用）走回落，不重试
      if (process.env.NODE_ENV !== "production") console.warn("[VoxelCanvas] WebGL 初始化失败，切回落", err);
      onUnsupported();
      return;
    }

    engineRef.current = engine;
    engine.setRender(render, scrubbing);
    setReady(true);

    const onResize = () => engine.resize(window.innerWidth, window.innerHeight);
    const onVisibility = () => engine.setRunning(!document.hidden && animate);
    const onLost = (e: Event) => {
      e.preventDefault();
      engine.setRunning(false);
    };
    const onRestored = () => engine.setRunning(!document.hidden && animate);

    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    document.addEventListener("visibilitychange", onVisibility);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    engine.setRunning(!document.hidden && animate);

    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      engineRef.current = null;
      setReady(false);
      engine.dispose();
    };
  }, [quality, animate, createWorld, onUnsupported]);

  // 时刻变化：只推光照，不碰实例
  useEffect(() => {
    engineRef.current?.setRender(render, scrubbing);
  }, [render, scrubbing]);

  return (
    // 无障碍标记挂在外层 div 上而不是 canvas 上。
    // canvas 在无障碍规则里算交互元素，直接给它 aria-hidden 或 role="presentation"
    // 都会被判为「把可聚焦元素从无障碍树里摘掉」的矛盾状态；
    // 包一层纯装饰容器则两边都干净。
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <canvas
        ref={canvasRef}
        data-scene-root="webgl"
        // 画布就绪前保持透明，露出底下的兜底渐变，避免闪一帧黑
        className="absolute inset-0 h-full w-full"
        style={{ opacity: ready ? 1 : 0, transition: "opacity 420ms ease-out" }}
      />
    </div>
  );
}
