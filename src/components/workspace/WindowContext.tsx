"use client";
// 窗口激活态 Context：组件模式下同一 React 树里可能同时挂载多个工具，
// 用 window/document 级全局监听（如键盘）的工具需要「仅在自己是激活窗口时才响应」，
// 否则多个实例会互相串事件。工具用 useWindowContext().isActive 门控即可。
// 默认 isActive=true：工具在独立路由（非窗口）中运行时行为不变。
import { createContext, useContext } from "react";

export interface WindowContextValue {
  instanceId: string;
  isActive: boolean;
}

const WindowContext = createContext<WindowContextValue>({
  instanceId: "",
  isActive: true,
});

export const WindowProvider = WindowContext.Provider;

export function useWindowContext(): WindowContextValue {
  return useContext(WindowContext);
}
