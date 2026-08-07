"use client";
// 使用记录埋点：挂在 /tool 布局里，路径变成 /tool/<id> 时记一次。
// 覆盖三种入口——独立页面直接访问、首页/工具页跳转、工作台里以 iframe(?bare=1) 打开的工具
// （iframe 与主页面同源，写入会通过 storage 事件同步回外层页面）。
// 工作台里 component 模式的工具不走路由，其记录在 store/workspace.ts 的 openTool 中完成。
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { recordToolUse } from "@/lib/recent-tools";

export function RecentToolRecorder() {
  const pathname = usePathname();

  useEffect(() => {
    const matched = pathname?.match(/^\/tool\/([^/?#]+)/);
    if (!matched) return;
    recordToolUse(`/tool/${matched[1]}`);
  }, [pathname]);

  return null;
}
