"use client";
// 首页背景场景的选择状态：默认每次访问随机，用户手动选过之后锁定。
//
// 两条约束决定了实现形状：
//   1. 水合安全。随机数和 localStorage 都只在客户端有意义，渲染期读会导致
//      hydration mismatch，因此首帧返回 null，由调用方渲染兜底背景。
//   2. 随机只掷一次。放在 useEffect 里而不是 useState 初始值，否则 React 严格模式
//      的双调用会掷两次，开发环境下能看到背景闪一下换一个。

import { type SceneId, isSceneId, pickRandomScene } from "@/lib/scenes";
import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "tool-master:sky-scene";

export interface SceneChoice {
  /** 挂载前为 null */
  scene: SceneId | null;
  /** 是否为用户手动锁定的场景（false 表示本次访问随机到的） */
  locked: boolean;
  /** 选定并锁定一个场景 */
  select: (id: SceneId) => void;
  /** 解除锁定并重新随机一个（不会掷回当前这个） */
  shuffle: () => void;
}

function readLocked(): SceneId | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isSceneId(saved) ? saved : null;
  } catch {
    // 隐私模式下 localStorage 可能直接抛异常，退化成"每次随机"
    return null;
  }
}

export function useScene(): SceneChoice {
  const [scene, setScene] = useState<SceneId | null>(null);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    const saved = readLocked();
    setScene(saved ?? pickRandomScene());
    setLocked(saved != null);
  }, []);

  const select = useCallback((id: SceneId) => {
    setScene(id);
    setLocked(true);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // 存不下就只在本次会话里生效，不影响观感
    }
  }, []);

  const shuffle = useCallback(() => {
    setScene((current) => pickRandomScene(current ?? undefined));
    setLocked(false);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 同上
    }
  }, []);

  return { scene, locked, select, shuffle };
}
