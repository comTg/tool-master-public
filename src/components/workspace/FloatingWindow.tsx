"use client";
// 浮动窗口：标题栏拖拽移动、八向边角缩放、最小/最大化、关闭、点击置顶。
// 拖拽/缩放用原生指针事件实现（零新依赖），交互时通过 store.interacting 让桌面上的
// iframe 临时关掉 pointer-events，避免 iframe 吞掉指针导致拖动中断。
import { useCallback, useEffect, useRef } from "react";
import { useWorkspace, type WinState } from "@/store/workspace";
import { getTool } from "@/data/tool-registry";
import { ToolFrame } from "./ToolFrame";
import { WindowProvider } from "./WindowContext";
import { cn } from "@/lib/utils";
import { X, Minus, Square, Copy } from "lucide-react";

const MIN_W = 300;
const MIN_H = 200;

type Mode = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export function FloatingWindow({
  win,
  bounds,
  isActive,
}: {
  win: WinState;
  bounds: { width: number; height: number };
  isActive: boolean;
}) {
  const { focusWindow, setBox, toggleMinimize, toggleMaximize, closeWindow, setInteracting } =
    useWorkspace();
  const tool = getTool(win.toolId);

  // 交互过程中的起始快照。
  const drag = useRef<{ mode: Mode; sx: number; sy: number; box: WinState["box"] } | null>(null);

  const onMove = useCallback(
    (e: PointerEvent) => {
      const it = drag.current;
      if (!it) return;
      const dx = e.clientX - it.sx;
      const dy = e.clientY - it.sy;
      let { x, y, width, height } = it.box;

      if (it.mode === "move") {
        x = it.box.x + dx;
        y = it.box.y + dy;
      } else {
        if (it.mode.includes("e")) width = it.box.width + dx;
        if (it.mode.includes("s")) height = it.box.height + dy;
        if (it.mode.includes("w")) {
          width = it.box.width - dx;
          x = it.box.x + dx;
        }
        if (it.mode.includes("n")) {
          height = it.box.height - dy;
          y = it.box.y + dy;
        }
        // 尺寸下限：触底后不再位移左/上边。
        if (width < MIN_W) {
          if (it.mode.includes("w")) x = it.box.x + (it.box.width - MIN_W);
          width = MIN_W;
        }
        if (height < MIN_H) {
          if (it.mode.includes("n")) y = it.box.y + (it.box.height - MIN_H);
          height = MIN_H;
        }
      }

      // 约束在桌面范围内。顶栏与底部任务栏都是悬浮层，窗口可自由滑到其下方，故 y 下限为 0。
      width = Math.min(width, bounds.width);
      height = Math.min(height, bounds.height);
      x = Math.max(0, Math.min(x, bounds.width - width));
      y = Math.max(0, Math.min(y, bounds.height - height));

      setBox(win.id, { x, y, width, height });
    },
    [bounds.width, bounds.height, setBox, win.id],
  );

  const onUp = useCallback(() => {
    drag.current = null;
    setInteracting(false);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
  }, [onMove, setInteracting]);

  const begin = useCallback(
    (mode: Mode) => (e: React.PointerEvent) => {
      // 缩放/拖动仅左键，且非最大化状态。
      if (e.button !== 0 || win.maximized) return;
      e.preventDefault();
      focusWindow(win.id);
      drag.current = { mode, sx: e.clientX, sy: e.clientY, box: { ...win.box } };
      setInteracting(true);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [win.maximized, win.id, win.box, focusWindow, setInteracting, onMove, onUp],
  );

  // 卸载时清理可能残留的监听。
  useEffect(() => {
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [onMove, onUp]);

  const style: React.CSSProperties = win.maximized
    ? { left: 0, top: 0, width: bounds.width, height: bounds.height, zIndex: win.z }
    : {
        left: win.box.x,
        top: win.box.y,
        width: win.box.width,
        height: win.box.height,
        zIndex: win.z,
        display: win.minimized ? "none" : undefined,
      };

  const Icon = tool?.icon;
  const resizable = !win.maximized && !win.minimized;

  return (
    <div
      className={cn(
        "absolute flex flex-col overflow-hidden rounded-lg border bg-card shadow-2xl",
        isActive ? "border-primary/40 ring-1 ring-primary/20" : "border-border",
        win.maximized && "rounded-none",
      )}
      style={style}
      onPointerDownCapture={() => focusWindow(win.id)}
    >
      {/* 标题栏 */}
      <div
        className="flex h-9 shrink-0 cursor-move select-none items-center gap-2 border-b bg-muted/50 px-2"
        onPointerDown={begin("move")}
        onDoubleClick={() => toggleMaximize(win.id)}
      >
        {Icon && <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />}
        <span className="flex-1 truncate text-sm font-medium">{tool?.title ?? win.toolId}</span>
        <div className="flex items-center gap-0.5" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            aria-label="最小化"
            title="最小化"
            onClick={() => toggleMinimize(win.id)}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-muted"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={win.maximized ? "还原" : "最大化"}
            title={win.maximized ? "还原" : "最大化"}
            onClick={() => toggleMaximize(win.id)}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-muted"
          >
            {win.maximized ? <Copy className="h-3 w-3" /> : <Square className="h-3 w-3" />}
          </button>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={() => closeWindow(win.id)}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-destructive hover:text-destructive-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 工具内容。data-tool-window 供 useFileDrop 找到本窗口：拖放只在窗口内接收，遮罩也挂在这里 */}
      <div data-tool-window={win.id} className="relative min-h-0 flex-1 overflow-auto">
        <WindowProvider value={{ instanceId: win.id, isActive }}>
          <ToolFrame toolId={win.toolId} />
        </WindowProvider>
      </div>

      {/* 八向缩放手柄 */}
      {resizable && (
        <>
          <div className="absolute inset-x-2 top-0 h-1 cursor-ns-resize" onPointerDown={begin("n")} />
          <div className="absolute inset-x-2 bottom-0 h-1 cursor-ns-resize" onPointerDown={begin("s")} />
          <div className="absolute inset-y-2 left-0 w-1 cursor-ew-resize" onPointerDown={begin("w")} />
          <div className="absolute inset-y-2 right-0 w-1 cursor-ew-resize" onPointerDown={begin("e")} />
          <div className="absolute left-0 top-0 h-2.5 w-2.5 cursor-nwse-resize" onPointerDown={begin("nw")} />
          <div className="absolute right-0 top-0 h-2.5 w-2.5 cursor-nesw-resize" onPointerDown={begin("ne")} />
          <div className="absolute bottom-0 left-0 h-2.5 w-2.5 cursor-nesw-resize" onPointerDown={begin("sw")} />
          <div className="absolute bottom-0 right-0 h-2.5 w-2.5 cursor-nwse-resize" onPointerDown={begin("se")} />
        </>
      )}
    </div>
  );
}
