"use client";
// 工具卡片上的收藏星标：一个极小的 client 岛，叠在 Server Component 渲染的 AppItem 之上。
// 它被渲染在 Link / IframeLauncher 的**兄弟位置**（见 AppItem 的注释：交互元素不能嵌套），
// 因此点击不会冒泡到卡片链接上；preventDefault + stopPropagation 仍然保留，
// 挡住某些浏览器在重叠元素上的默认行为。
import { Star } from "lucide-react";
import { useIsFavoriteTool } from "@/hooks/use-favorite-tools";
import { toggleFavoriteTool } from "@/lib/favorite-tools";
import { cn } from "@/lib/utils";

export function FavoriteStar({
  href,
  title,
  className,
}: {
  href: string;
  title: string;
  className?: string;
}) {
  const favorited = useIsFavoriteTool(href);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleFavoriteTool(href);
      }}
      className={cn(
        "absolute right-2 top-1/2 z-10 -translate-y-1/2 cursor-pointer rounded-full p-1.5 transition",
        "hover:bg-muted focus-visible:opacity-100",
        // 已收藏时常显；未收藏时触屏常显（无 hover）、桌面端悬停卡片才出现
        favorited
          ? "text-amber-500"
          : "text-muted-foreground opacity-100 md:opacity-0 md:group-hover/card:opacity-100",
        className,
      )}
      aria-pressed={favorited}
      aria-label={favorited ? `取消收藏${title}` : `收藏${title}`}
      title={favorited ? "取消收藏" : "收藏"}
    >
      <Star className={cn("size-4", favorited && "fill-current")} />
    </button>
  );
}
