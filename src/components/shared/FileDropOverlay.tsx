// 整窗拖入文件时的遮罩，配合 useFileDrop 使用，规范见 AGENTS.md「文件拖入」。
import { FILE_DROP_BUSY_HINT } from "@/hooks/use-file-drop";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * 挂到 useFileDrop 给的 dropTarget 上：独立页面是 body（铺满窗口），工作台里是浮窗内容区（只盖住本窗口），
 * 所以在组件树的哪一层渲染都行。busy 与传给 useFileDrop 的相同，处理中显示「稍后再拖」的提示。
 * 遮罩不接收指针事件：它一旦成为拖放的命中目标，每次出现都会让下面的元素收到 dragleave，拖放状态就会来回闪。
 */
export function FileDropOverlay({
  show,
  target,
  busy = false,
  children,
}: {
  show: boolean;
  target: HTMLElement | null;
  busy?: boolean;
  children: ReactNode;
}) {
  if (!show || !target) return null;
  return createPortal(
    <div
      className={cn(
        "pointer-events-none inset-0 z-50 flex bg-primary/10 p-3",
        target === document.body ? "fixed" : "absolute",
      )}
    >
      <div className="flex flex-1 items-center justify-center rounded-xl border-2 border-dashed border-primary/60">
        <span className="rounded-full bg-background/95 px-4 py-2 text-sm font-medium text-primary shadow-sm">
          {busy ? FILE_DROP_BUSY_HINT : children}
        </span>
      </div>
    </div>,
    target,
  );
}
