"use client";
// 工作台桌面：桌面级渲染所有浮动窗口 + 底部任务栏（最小化/切换）+ 空状态。
// 移动端（<768px）按需求不支持多窗口：只全屏显示当前激活工具，用顶部选择器切换。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "@/store/workspace";
import { getTool } from "@/data/tool-registry";
import { useIsMobile } from "@/hooks/use-mobile";
import { FloatingWindow } from "./FloatingWindow";
import { ToolFrame } from "./ToolFrame";
import { ToolLauncher } from "./ToolLauncher";
import { WindowProvider } from "./WindowContext";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { ThemeToggle } from "@/components/shared/ThemeToggle";
import Link from "next/link";
import { House, LayoutGrid, X } from "lucide-react";

function useBounds() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setBounds({ width: el.clientWidth, height: el.clientHeight });
    });
    ro.observe(el);
    setBounds({ width: el.clientWidth, height: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return { ref, bounds };
}

function EmptyState() {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
      <LayoutGrid className="h-10 w-10 text-muted-foreground/50" />
      <div className="text-sm text-muted-foreground">
        工作台空空如也
        <br />
        点击左上角「打开工具」，可同时开多个工具并排运行
      </div>
    </div>
  );
}

/** 桌面端：全高画布 + 悬浮顶栏 + 悬浮底部任务栏。 */
function DesktopWorkspace() {
  const { ref, bounds } = useBounds();
  const windows = useWorkspace((s) => s.windows);
  const activeId = useWorkspace((s) => s.activeId);
  const interacting = useWorkspace((s) => s.interacting);
  const restoreWindow = useWorkspace((s) => s.restoreWindow);
  const focusWindow = useWorkspace((s) => s.focusWindow);
  const closeAll = useWorkspace((s) => s.closeAll);

  return (
    <div className="relative h-full min-h-0 w-full">
      {/* 全高桌面画布 */}
      <div
        ref={ref}
        className={cn(
          "absolute inset-0 overflow-hidden bg-muted/20",
          // 拖拽/缩放时禁用 iframe 指针事件，避免 iframe 吞掉 pointermove。
          interacting && "[&_iframe]:pointer-events-none",
        )}
      >
        {windows.length === 0 && <EmptyState />}
        {bounds.width > 0 &&
          windows.map((win) => (
            <FloatingWindow
              key={win.id}
              win={win}
              bounds={bounds}
              isActive={win.id === activeId && !win.minimized}
            />
          ))}
      </div>

      {/* 悬浮顶部工具条：内容宽度的紧凑药丸，贴左上，不横贯整行。z 足够大以压住递增 z 的窗口。 */}
      <div className="absolute left-2 top-2 z-[9999] flex items-center gap-1 rounded-lg border bg-card/80 px-1.5 py-1 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/60">
        <SidebarTrigger className="cursor-pointer" />
        <ToolLauncher />
        <span className="hidden px-1 text-xs text-muted-foreground md:inline">
          {windows.length > 0 ? `${windows.length} 个工具运行中` : "无运行工具"}
        </span>
        {windows.length > 0 && (
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={closeAll}>
            <X className="mr-1 h-3.5 w-3.5" />
            全部关闭
          </Button>
        )}
        <Button asChild variant="ghost" size="icon" className="size-7" aria-label="返回工具首页">
          <Link href="/tool">
            <House className="size-5" />
          </Link>
        </Button>
        <ThemeToggle />
      </div>

      {/* 悬浮底部任务栏：贴左下、宽度随内容，超出可横向滚动。 */}
      {windows.length > 0 && (
        <div className="absolute bottom-2 left-2 z-[9999] flex max-w-[calc(100%-1rem)] items-center gap-1 overflow-x-auto rounded-lg border bg-card/80 px-2 py-1.5 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/60">
          {windows.map((win) => {
            const tool = getTool(win.toolId);
            const Icon = tool?.icon;
            const active = win.id === activeId && !win.minimized;
            return (
              <button
                key={win.id}
                type="button"
                onClick={() => (win.minimized ? restoreWindow(win.id) : focusWindow(win.id))}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs",
                  active
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-transparent bg-muted/60 text-muted-foreground hover:bg-muted",
                  win.minimized && "opacity-60",
                )}
                title={tool?.title}
              >
                {Icon && <Icon className="h-3.5 w-3.5" />}
                <span className="max-w-[8rem] truncate">{tool?.title ?? win.toolId}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** 移动端：不支持多窗口，只全屏展示激活工具，用顶部选择器切换。 */
function MobileWorkspace() {
  const windows = useWorkspace((s) => s.windows);
  const activeId = useWorkspace((s) => s.activeId);
  const closeWindow = useWorkspace((s) => s.closeWindow);
  const active = windows.find((w) => w.id === activeId) ?? windows[windows.length - 1];
  const tool = active ? getTool(active.toolId) : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5">
        <SidebarTrigger className="cursor-pointer" />
        <ToolLauncher triggerLabel={tool ? "切换" : "打开工具"} />
        {tool && <span className="flex-1 truncate text-sm font-medium">{tool.title}</span>}
        {!tool && <span className="flex-1" />}
        {active && (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label="关闭"
            onClick={() => closeWindow(active.id)}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
        <ThemeToggle />
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto">
        {active ? (
          <WindowProvider value={{ instanceId: active.id, isActive: true }}>
            <ToolFrame toolId={active.toolId} />
          </WindowProvider>
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
            移动端一次使用一个工具
            <br />
            点击上方「打开工具」开始
          </div>
        )}
      </div>
    </div>
  );
}

export function Workspace() {
  // 避免 SSR 与持久化水合不一致：挂载后再渲染窗口内容。
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const isMobile = useIsMobile();

  if (!mounted) {
    return <div className="h-full w-full" />;
  }
  return isMobile ? <MobileWorkspace /> : <DesktopWorkspace />;
}
