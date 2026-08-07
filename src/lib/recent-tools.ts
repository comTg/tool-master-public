// 最近使用工具：把用户用过的工具按 href 去重记录到 localStorage（纯本地，不上传）。
// 与框架无关的纯逻辑：SSR / 隐私模式下所有读写都安全降级为空数组。
//
// 变更通知走两条路：
//   - 同文档内：派发自定义事件 RECENT_TOOLS_EVENT；
//   - 跨文档（另一个标签页、工作台里的 iframe 工具）：浏览器原生 storage 事件。
// 两者都会让快照缓存失效，从而让页面上的「最近使用」实时刷新。

/** localStorage 键名。带版本号，后续结构变更时递增即可自然丢弃旧数据。 */
export const RECENT_TOOLS_KEY = "recent-tools:v1";
/** 同文档内的变更事件名 */
export const RECENT_TOOLS_EVENT = "recent-tools-change";
/** 最多保留的记录条数 */
export const RECENT_TOOLS_LIMIT = 8;

export interface RecentToolEntry {
  /** 工具链接，与 src/data/tools.ts 里的 href 一致，作为唯一键 */
  href: string;
  /** 最后一次使用的时间戳（ms） */
  at: number;
  /** 累计使用次数 */
  count: number;
}

// 冻结的空数组常量：保证「没有数据」时快照引用恒定（useSyncExternalStore 要求）。
const EMPTY: RecentToolEntry[] = [];

// 快照缓存。useSyncExternalStore 的 getSnapshot 必须返回稳定引用，
// 每次都重新 JSON.parse 会产生新数组导致无限重渲染，故只在写入/收到变更时失效。
let cache: RecentToolEntry[] | null = null;

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

/** 容错解析：脏数据、非数组、字段缺失一律丢弃，保证 UI 不会因坏数据崩溃。 */
function parse(raw: string | null): RecentToolEntry[] {
  if (!raw) return EMPTY;
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return EMPTY;
    const list = data
      .filter(
        (it): it is RecentToolEntry =>
          !!it &&
          typeof it === "object" &&
          typeof (it as RecentToolEntry).href === "string" &&
          typeof (it as RecentToolEntry).at === "number",
      )
      .map((it) => ({
        href: it.href,
        at: it.at,
        count: typeof it.count === "number" && it.count > 0 ? it.count : 1,
      }))
      .sort((a, b) => b.at - a.at)
      .slice(0, RECENT_TOOLS_LIMIT);
    return list.length > 0 ? list : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** 读取最近使用列表（已按时间倒序、已截断）。同一份数据多次调用返回同一引用。 */
export function getRecentTools(): RecentToolEntry[] {
  if (!isBrowser()) return EMPTY;
  if (cache) return cache;
  try {
    cache = parse(window.localStorage.getItem(RECENT_TOOLS_KEY));
  } catch {
    // localStorage 被禁用（隐私模式 / 第三方 cookie 限制）时静默降级
    cache = EMPTY;
  }
  return cache;
}

function write(list: RecentToolEntry[]) {
  cache = list.length > 0 ? list : EMPTY;
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(RECENT_TOOLS_KEY, JSON.stringify(cache));
  } catch {
    // 写入失败（配额 / 禁用）不影响当前页面的内存态
  }
  // 同文档内的订阅者通过该事件同步刷新（storage 事件只在其他文档触发）
  window.dispatchEvent(new Event(RECENT_TOOLS_EVENT));
}

/**
 * 记录一次使用。已存在则更新时间戳并累加次数，置顶到第一位。
 * @param href 工具链接，如 `/tool/json-formatter`
 */
export function recordToolUse(href: string, at: number = Date.now()): void {
  if (!isBrowser() || !href) return;
  const prev = getRecentTools();
  const existing = prev.find((it) => it.href === href);
  const next: RecentToolEntry[] = [
    { href, at, count: (existing?.count ?? 0) + 1 },
    ...prev.filter((it) => it.href !== href),
  ].slice(0, RECENT_TOOLS_LIMIT);
  write(next);
}

/** 从最近使用里移除某个工具 */
export function removeRecentTool(href: string): void {
  const prev = getRecentTools();
  if (!prev.some((it) => it.href === href)) return;
  write(prev.filter((it) => it.href !== href));
}

/** 清空最近使用 */
export function clearRecentTools(): void {
  if (getRecentTools().length === 0) return;
  write([]);
}

/**
 * 订阅变更（供 useSyncExternalStore 使用）。
 * 同时监听同文档自定义事件与跨文档 storage 事件。
 */
export function subscribeRecentTools(onChange: () => void): () => void {
  if (!isBrowser()) return () => {};
  const onLocal = () => {
    onChange();
  };
  const onStorage = (e: StorageEvent) => {
    // key 为 null 表示 localStorage.clear()，也需要失效
    if (e.key !== null && e.key !== RECENT_TOOLS_KEY) return;
    cache = null;
    onChange();
  };
  window.addEventListener(RECENT_TOOLS_EVENT, onLocal);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(RECENT_TOOLS_EVENT, onLocal);
    window.removeEventListener("storage", onStorage);
  };
}
