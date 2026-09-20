"use client";
// 订阅「收藏工具」列表。与 use-recent-tools 同构：
// - 服务端渲染与首次客户端渲染都拿到空列表，不会 hydration mismatch；
// - 同页面写入、其他标签页 / 工作台 iframe 写入都能实时刷新。
import { useSyncExternalStore } from "react";
import {
  type FavoriteToolEntry,
  getFavoriteTools,
  subscribeFavoriteTools,
} from "@/lib/favorite-tools";

const SERVER_SNAPSHOT: FavoriteToolEntry[] = [];

export function useFavoriteTools(): FavoriteToolEntry[] {
  return useSyncExternalStore(
    subscribeFavoriteTools,
    getFavoriteTools,
    () => SERVER_SNAPSHOT,
  );
}

/** 单个工具的收藏态（内部仍订阅整表，列表规模只有几十项，开销可忽略）。 */
export function useIsFavoriteTool(href: string): boolean {
  const list = useFavoriteTools();
  return list.some((it) => it.href === href);
}
