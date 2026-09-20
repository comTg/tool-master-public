"use client";
// 全局命令面板（Cmd/Ctrl + K）。
//
// 为什么要它：工具数量到了八十多个之后，「找到工具」比「工具够不够多」更是瓶颈。
// 在此之前首页与工作台各有一套独立搜索，跨页面找工具必须先回首页。
//
// 三条设计约束：
//   1. 只在顶层文档生效。工具在工作台里以 /tool/<id>?bare=1 的 iframe 挂载，
//      那份文档同样会渲染 Providers；若不拦住，Cmd+K 会在 iframe 内弹面板并在 iframe 内跳转。
//   2. 空搜索时按「收藏 → 最近使用 → 导航」排；一旦输入关键字就只出「全部工具 + 导航」，
//      避免同一个工具在多个分组里重复出现。
//   3. 在工作台按回车 = 在工作台开窗口，在其他页面 = 路由跳转。工作台 store 仅在需要时动态
//      import，这样首页不必为了命令面板把整张工具注册表拉进包里。
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  Home,
  LayoutGrid,
  MonitorCog,
  Moon,
  Search,
  Star,
  Sun,
  History,
  Wrench,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import ToolApp from "@/data/tools";
import { cn } from "@/lib/utils";
import { useFavoriteTools } from "@/hooks/use-favorite-tools";
import { useRecentTools } from "@/hooks/use-recent-tools";

/** 任意组件都可以派发这个事件来打开面板（首页搜索框、工具页顶栏的入口按钮都用它） */
export const OPEN_COMMAND_PALETTE_EVENT = "open-command-palette";

/** 供非 React 代码 / 其他组件调用的打开入口 */
export function openCommandPalette() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT));
}

type ToolCard = (typeof ToolApp)[number]["list"][number];

// href → 工具卡片，模块级构建一次（收藏 / 最近使用里只存 href）。
const TOOL_BY_HREF = new Map<string, ToolCard>();
for (const cat of ToolApp) {
  for (const app of cat.list) {
    if (!TOOL_BY_HREF.has(app.href)) TOOL_BY_HREF.set(app.href, app);
  }
}

/** /tool/json-formatter → json-formatter（工作台按 id 开窗口） */
function toolIdOf(href: string): string {
  return href.replace(/^\/tool\//, "");
}

/**
 * 自定义过滤：cmdk 默认的 commandScore 是为英文模糊匹配设计的，
 * 中文标题下「子串命中」比模糊评分更符合预期（搜「水印」要能命中「图片水印」）。
 * 规则：空格分隔的每个关键字都必须出现在 keywords 里，标题前缀命中的排更前。
 */
function filterItem(_value: string, search: string, keywords?: string[]): number {
  const q = search.trim().toLowerCase();
  if (!q) return 1;
  const hay = (keywords ?? []).join(" ").toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);
  if (!terms.every((t) => hay.includes(t))) return 0;
  // keywords[0] 约定为标题：标题以关键字开头的排在前面
  const title = (keywords?.[0] ?? "").toLowerCase();
  return title.startsWith(q) ? 1 : title.includes(q) ? 0.8 : 0.5;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  // 只在顶层文档挂载：iframe（工作台内嵌工具）与 ?bare=1 的裸壳文档都不参与。
  const [enabled, setEnabled] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const { setTheme } = useTheme();
  const favorites = useFavoriteTools();
  const recents = useRecentTools();

  useEffect(() => {
    const isTop = window.self === window.top;
    const isBare = new URLSearchParams(window.location.search).get("bare") === "1";
    setEnabled(isTop && !isBare);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    };
  }, [enabled]);

  // 每次打开都从空搜索开始，避免带着上次的关键字。
  useEffect(() => {
    if (open) setSearch("");
  }, [open]);

  const favoriteTools = useMemo(
    () =>
      favorites
        .map((it) => TOOL_BY_HREF.get(it.href))
        .filter((t): t is ToolCard => Boolean(t))
        .slice(0, 8),
    [favorites],
  );
  const recentTools = useMemo(
    () =>
      recents
        .map((it) => TOOL_BY_HREF.get(it.href))
        .filter((t): t is ToolCard => Boolean(t))
        .slice(0, 6),
    [recents],
  );

  // 关闭面板后再执行动作。Radix Dialog 关闭时要清理它挂在兄弟节点上的 aria-hidden，
  // 同一帧里跳路由会和这次清理抢跑，把 data-aria-hidden 留在被复用的 DOM 上
  // （dev 下表现为 hydration 属性不匹配的告警）。等一帧再动，用户完全无感。
  const afterClose = useCallback((fn: () => void) => {
    setOpen(false);
    requestAnimationFrame(fn);
  }, []);

  const openTool = useCallback(
    (href: string) => {
      afterClose(() => {
        if (pathname === "/workspace") {
          // 工作台：开一个浮动窗口而不是整页跳转。store 在此才动态引入，
          // 这样首页不必为了命令面板把整张工具注册表打进包里。
          void import("@/store/workspace").then(({ useWorkspace }) => {
            useWorkspace.getState().openTool(toolIdOf(href));
          });
          return;
        }
        router.push(href);
      });
    },
    [afterClose, pathname, router],
  );

  const go = useCallback(
    (href: string) => {
      afterClose(() => router.push(href));
    },
    [afterClose, router],
  );

  if (!enabled) return null;

  const searching = search.trim().length > 0;

  const renderTool = (app: ToolCard, group: string) => {
    const Icon = app.icon;
    return (
      <CommandItem
        key={`${group}:${app.href}`}
        value={`${group}:${app.href}`}
        keywords={[app.title, app.description, toolIdOf(app.href)]}
        onSelect={() => openTool(app.href)}
      >
        <Icon className={app.iconColor} />
        <span className="flex-1 truncate">{app.title}</span>
        <span className="hidden truncate text-xs text-muted-foreground sm:inline sm:max-w-[45%]">
          {app.description}
        </span>
      </CommandItem>
    );
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="命令面板"
      description="搜索并打开工具，或跳转到常用页面"
      className="sm:max-w-2xl"
      filter={filterItem}
    >
      <CommandInput
        value={search}
        onValueChange={setSearch}
        placeholder="搜索工具、跳转页面…"
      />
      <CommandList className="max-h-[min(70vh,420px)]">
        <CommandEmpty>没有找到匹配的工具</CommandEmpty>

        {!searching && favoriteTools.length > 0 && (
          <CommandGroup heading="我的收藏">
            {favoriteTools.map((app) => renderTool(app, "fav"))}
          </CommandGroup>
        )}

        {!searching && recentTools.length > 0 && (
          <CommandGroup heading="最近使用">
            {recentTools.map((app) => renderTool(app, "recent"))}
          </CommandGroup>
        )}

        {searching &&
          ToolApp.map((cat) => (
            <CommandGroup key={cat.id} heading={cat.title}>
              {cat.list.map((app) => renderTool(app, cat.id))}
            </CommandGroup>
          ))}

        <CommandSeparator />

        <CommandGroup heading="前往">
          <CommandItem value="nav:home" keywords={["首页", "home", "主页"]} onSelect={() => go("/")}>
            <Home />
            <span>首页</span>
          </CommandItem>
          <CommandItem
            value="nav:tools"
            keywords={["全部工具", "工具目录", "tools", "catalog"]}
            onSelect={() => go("/tool")}
          >
            <Wrench />
            <span>全部工具</span>
          </CommandItem>
          <CommandItem
            value="nav:workspace"
            keywords={["工作台", "workspace", "多窗口"]}
            onSelect={() => go("/workspace")}
          >
            <LayoutGrid />
            <span>工作台</span>
            <CommandShortcut>多窗口</CommandShortcut>
          </CommandItem>
          {!searching && favoriteTools.length === 0 && (
            <CommandItem
              value="nav:favorites-hint"
              keywords={["收藏", "favorite", "星标"]}
              onSelect={() => go("/tool")}
            >
              <Star />
              <span className="text-muted-foreground">
                还没有收藏，去工具卡片右侧点星标即可置顶
              </span>
            </CommandItem>
          )}
          {!searching && favoriteTools.length === 0 && recentTools.length === 0 && (
            <CommandItem value="nav:recent-hint" keywords={["最近使用"]} disabled>
              <History />
              <span className="text-muted-foreground">用过的工具会出现在「最近使用」里</span>
            </CommandItem>
          )}
        </CommandGroup>

        <CommandGroup heading="外观">
          <CommandItem
            value="theme:light"
            keywords={["浅色", "亮色", "light", "主题"]}
            onSelect={() => afterClose(() => setTheme("light"))}
          >
            <Sun />
            <span>切换到浅色主题</span>
          </CommandItem>
          <CommandItem
            value="theme:dark"
            keywords={["深色", "暗色", "dark", "主题"]}
            onSelect={() => afterClose(() => setTheme("dark"))}
          >
            <Moon />
            <span>切换到深色主题</span>
          </CommandItem>
          <CommandItem
            value="theme:system"
            keywords={["跟随系统", "system", "主题"]}
            onSelect={() => afterClose(() => setTheme("system"))}
          >
            <MonitorCog />
            <span>跟随系统主题</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

/**
 * 可见入口按钮：命令面板的发现成本本身也要压低——不放一个看得见的入口，
 * 大多数用户不会知道有 Cmd+K。首页搜索框旁与工具页顶栏各放一个。
 */
export function CommandPaletteTrigger({ className }: { className?: string }) {
  const [isMac, setIsMac] = useState(false);
  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
  }, []);
  return (
    <button
      type="button"
      onClick={openCommandPalette}
      className={cn(
        "inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground transition hover:border-primary/60 hover:text-foreground",
        className,
      )}
      aria-label="打开命令面板"
      title="打开命令面板"
    >
      <Search className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left">搜索工具…</span>
      <kbd className="hidden shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
        {isMac ? "⌘" : "Ctrl "}K
      </kbd>
    </button>
  );
}
