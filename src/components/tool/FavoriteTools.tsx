"use client";
// 「我的收藏」区块：读取 localStorage 里的收藏列表（见 src/lib/favorite-tools.ts），
// 按收藏时间倒序渲染工具卡片，复用 AppItem 保持与「全部工具」一致的视觉。
// 与 RecentTools 同构——记录里只存 href，标题/图标/配色每次都从 src/data/tools.ts 现取，
// 工具改名、换图标或下线后不会残留过期信息（下线的工具直接被过滤掉）。
// 区块内不额外放移除按钮：卡片右侧的星标本身就是「取消收藏」。
import { useMemo } from "react";
import { Star, Trash2 } from "lucide-react";
import ToolApp from "@/data/tools";
import AppItem from "@/components/tool/AppItem";
import { useFavoriteTools } from "@/hooks/use-favorite-tools";
import { clearFavoriteTools } from "@/lib/favorite-tools";
import { cn } from "@/lib/utils";

type ToolCard = (typeof ToolApp)[number]["list"][number];

// href → 工具卡片信息的索引，模块级构建一次。
const TOOL_BY_HREF = new Map<string, ToolCard>();
for (const cat of ToolApp) {
  for (const app of cat.list) {
    if (!TOOL_BY_HREF.has(app.href)) TOOL_BY_HREF.set(app.href, app);
  }
}

interface FavoriteToolsProps {
  /** 区块外层容器类名（首页与工具页的留白不同，由调用方决定） */
  className?: string;
  /** 标题类名，默认与工具页分类标题一致 */
  headingClassName?: string;
}

export default function FavoriteTools({
  className,
  headingClassName = "text-lg font-bold",
}: FavoriteToolsProps) {
  const favorites = useFavoriteTools();

  const tools = useMemo(
    () =>
      favorites
        .map((entry) => TOOL_BY_HREF.get(entry.href))
        .filter((app): app is ToolCard => Boolean(app)),
    [favorites],
  );

  // 没有收藏时整块不渲染（首次访问的用户看不到空状态占位）。
  if (tools.length === 0) return null;

  return (
    <section id="favorites" className={cn("scroll-mt-20", className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className={cn("flex items-center gap-2", headingClassName)}>
          <Star className="size-4 shrink-0 fill-amber-500 text-amber-500" />
          我的收藏
        </h2>
        <button
          type="button"
          onClick={clearFavoriteTools}
          className="flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label="清空收藏"
        >
          <Trash2 className="size-3.5" />
          <span className="hidden sm:inline">清空</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        {tools.map((app) => (
          <AppItem key={app.href} {...app} />
        ))}
      </div>
    </section>
  );
}
