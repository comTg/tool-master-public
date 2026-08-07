"use client";
// 「最近使用」区块：读取 localStorage 里的使用记录（见 src/lib/recent-tools.ts），
// 按最近使用时间倒序渲染工具卡片，复用 AppItem 保持与「全部工具」一致的视觉。
// 记录里只存 href，标题/图标/配色每次都从 src/data/tools.ts 现取，
// 这样工具改名、换图标或下线后不会残留过期信息（下线的工具直接被过滤掉）。
import { useMemo } from "react";
import { History, Trash2, X } from "lucide-react";
import ToolApp from "@/data/tools";
import AppItem from "@/components/tool/AppItem";
import { useRecentTools } from "@/hooks/use-recent-tools";
import { clearRecentTools, removeRecentTool } from "@/lib/recent-tools";
import { cn } from "@/lib/utils";

type ToolCard = (typeof ToolApp)[number]["list"][number];

// href → 工具卡片信息的索引，模块级构建一次。
const TOOL_BY_HREF = new Map<string, ToolCard>();
for (const cat of ToolApp) {
  for (const app of cat.list) {
    if (!TOOL_BY_HREF.has(app.href)) TOOL_BY_HREF.set(app.href, app);
  }
}

interface RecentToolsProps {
  /** 区块外层容器类名（首页与工具页的留白不同，由调用方决定） */
  className?: string;
  /** 标题类名，默认与工具页分类标题一致 */
  headingClassName?: string;
}

export default function RecentTools({
  className,
  headingClassName = "text-lg font-bold",
}: RecentToolsProps) {
  const recent = useRecentTools();

  const tools = useMemo(
    () =>
      recent
        .map((entry) => TOOL_BY_HREF.get(entry.href))
        .filter((app): app is ToolCard => Boolean(app)),
    [recent],
  );

  // 没有记录时整块不渲染（首次访问的用户看不到空状态占位）。
  if (tools.length === 0) return null;

  return (
    <section id="recent" className={cn("scroll-mt-20", className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className={cn("flex items-center gap-2", headingClassName)}>
          <History className="size-4 shrink-0 text-muted-foreground" />
          最近使用
        </h2>
        <button
          type="button"
          onClick={clearRecentTools}
          className="flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label="清空最近使用记录"
        >
          <Trash2 className="size-3.5" />
          <span className="hidden sm:inline">清空</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {tools.map((app) => (
          <div key={app.href} className="group/recent relative">
            <AppItem {...app} />
            <button
              type="button"
              onClick={(e) => {
                // 卡片整体是链接/弹窗触发器，移除按钮需要阻止冒泡避免顺带打开工具。
                e.preventDefault();
                e.stopPropagation();
                removeRecentTool(app.href);
              }}
              // 触屏没有 hover，小屏常显；桌面端悬停或聚焦时才出现。
              className="absolute right-1.5 top-1.5 z-10 cursor-pointer rounded-full p-1 text-muted-foreground opacity-100 transition hover:bg-muted hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover/recent:opacity-100"
              aria-label={`从最近使用中移除${app.title}`}
              title="从最近使用中移除"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
