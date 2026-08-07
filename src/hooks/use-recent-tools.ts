"use client";
// 订阅「最近使用工具」列表。用 useSyncExternalStore 保证：
// - 服务端渲染与首次客户端渲染都拿到空列表，不会 hydration mismatch（localStorage 只在浏览器有）；
// - 同页面写入、其他标签页 / 工作台 iframe 写入都能实时刷新。
import { useSyncExternalStore } from "react";
import {
  getRecentTools,
  subscribeRecentTools,
  type RecentToolEntry,
} from "@/lib/recent-tools";

const SERVER_SNAPSHOT: RecentToolEntry[] = [];

export function useRecentTools(): RecentToolEntry[] {
  return useSyncExternalStore(
    subscribeRecentTools,
    getRecentTools,
    () => SERVER_SNAPSHOT,
  );
}
