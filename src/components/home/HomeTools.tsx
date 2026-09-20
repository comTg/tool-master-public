// 首页工具区：搜索框 + 按分类的工具网格。
// Client Component：直接 import ToolApp/AppItem（图标等在客户端解析，不跨 Server→Client 边界），
// 按 title/description 实时过滤（顺带补上全站缺失的搜索能力，见 OPTIMIZATION.md UI-06）。
"use client";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import ToolApp from "@/data/tools";
import AppItem from "@/components/tool/AppItem";
import { CommandPaletteTrigger } from "@/components/shared/CommandPalette";

export default function HomeTools() {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ToolApp;
    return ToolApp.map((cat) => ({
      ...cat,
      list: cat.list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q),
      ),
    })).filter((cat) => cat.list.length > 0);
  }, [query]);

  const total = useMemo(
    () => filtered.reduce((n, c) => n + c.list.length, 0),
    [filtered],
  );

  return (
    <section id="tools" className="mx-auto max-w-[1200px] scroll-mt-20 px-4 py-12">
      <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h2 className="text-2xl font-bold">全部工具</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            按分类浏览，或直接搜索你需要的工具
          </p>
        </div>
        <div className="flex w-full items-center gap-2 md:w-auto">
          <div className="relative w-full md:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索工具，如 JSON、二维码、颜色…"
              aria-label="搜索工具"
              className="w-full rounded-lg border border-border bg-card py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </div>
          {/* 本地过滤只作用于下方网格；要跨页面直达（含工作台开窗）走命令面板 */}
          <CommandPaletteTrigger className="hidden shrink-0 py-2.5 md:inline-flex" />
        </div>
      </div>

      {total === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-16 text-center text-muted-foreground">
          没有找到与 “{query}” 匹配的工具
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {filtered.map((cat) => (
            <div key={cat.id}>
              <h3 className="mb-4 text-lg font-semibold">{cat.title}</h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                {cat.list.map((app) => (
                  <AppItem key={app.href} {...app} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
