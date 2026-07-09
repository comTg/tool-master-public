"use client";
// 工具选择器：按分类列出全部工具，点击即在工作台打开（去重聚焦由 store.openTool 处理）。
import { useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { TOOL_CATEGORIES } from "@/data/tool-registry";
import { useWorkspace } from "@/store/workspace";
import { cn } from "@/lib/utils";
import { Plus, Search } from "lucide-react";

export function ToolLauncher({
  className,
  triggerLabel = "打开工具",
}: {
  className?: string;
  triggerLabel?: string;
}) {
  const openTool = useWorkspace((s) => s.openTool);
  const windows = useWorkspace((s) => s.windows);
  const openIds = useMemo(() => new Set(windows.map((w) => w.toolId)), [windows]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  const categories = useMemo(() => {
    const kw = q.trim().toLowerCase();
    if (!kw) return TOOL_CATEGORIES;
    return TOOL_CATEGORIES.map((cat) => ({
      ...cat,
      tools: cat.tools.filter(
        (t) =>
          t.title.toLowerCase().includes(kw) ||
          (t.description ?? "").toLowerCase().includes(kw),
      ),
    })).filter((cat) => cat.tools.length > 0);
  }, [q]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border bg-card px-3 py-1.5 text-sm font-medium shadow-sm hover:bg-muted",
            className,
          )}
        >
          <Plus className="h-4 w-4" />
          {triggerLabel}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="border-b p-2">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索工具…"
              className="h-8 pl-8"
            />
          </div>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {categories.length === 0 && (
            <div className="py-6 text-center text-sm text-muted-foreground">未找到工具</div>
          )}
          {categories.map((cat) => (
            <div key={cat.id} className="mb-2 last:mb-0">
              <div className="px-1 py-1 text-xs font-semibold text-muted-foreground">
                {cat.title}
              </div>
              <div className="grid grid-cols-1 gap-0.5">
                {cat.tools.map((tool) => {
                  const Icon = tool.icon;
                  const isOpen = openIds.has(tool.id);
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => {
                        openTool(tool.id, tool.defaultSize);
                        setOpen(false);
                      }}
                      className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
                    >
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="flex-1 truncate">{tool.title}</span>
                      {isOpen && <span className="text-[10px] text-primary">已打开</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
