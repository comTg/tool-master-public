// 收藏工具：把用户标星的工具按 href 记到 localStorage（纯本地，不上传）。
// 存储结构、事件通知与快照缓存三件事完全照搬 src/lib/recent-tools.ts 的范式：
//   - 同文档内：派发自定义事件 FAVORITE_TOOLS_EVENT；
//   - 跨文档（另一个标签页、工作台里的 iframe 工具）：浏览器原生 storage 事件。
// 与「最近使用」的差别只有两点：收藏是显式行为（不自动写入），且列表更长（不做 8 条截断）。

/** localStorage 键名。带版本号，后续结构变更时递增即可自然丢弃旧数据。 */
export const FAVORITE_TOOLS_KEY = "favorite-tools:v1";
/** 同文档内的变更事件名 */
export const FAVORITE_TOOLS_EVENT = "favorite-tools-change";
/** 最多保留的收藏条数。上限只为挡住脏数据无限膨胀，正常用不到。 */
export const FAVORITE_TOOLS_LIMIT = 64;

export interface FavoriteToolEntry {
  /** 工具链接，与 src/data/tools.ts 里的 href 一致，作为唯一键 */
  href: string;
  /** 收藏时间戳（ms），列表按其倒序排列 */
  at: number;
}

// 冻结的空数组常量：保证「没有数据」时快照引用恒定（useSyncExternalStore 要求）。
const EMPTY: FavoriteToolEntry[] = [];

// 快照缓存。getSnapshot 必须返回稳定引用，每次重新 JSON.parse 会产生新数组
// 导致无限重渲染，故只在写入 / 收到变更时失效。
let cache: FavoriteToolEntry[] | null = null;

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

/** 容错解析：脏数据、非数组、字段缺失一律丢弃，保证 UI 不会因坏数据崩溃。 */
function parse(raw: string | null): FavoriteToolEntry[] {
  if (!raw) return EMPTY;
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return EMPTY;
    const seen = new Set<string>();
    const list = data
      .filter(
        (it): it is FavoriteToolEntry =>
          !!it &&
          typeof it === "object" &&
          typeof (it as FavoriteToolEntry).href === "string" &&
          typeof (it as FavoriteToolEntry).at === "number",
      )
      // 同一 href 只保留第一条，避免历史脏数据造成重复卡片
      .filter((it) => {
        if (seen.has(it.href)) return false;
        seen.add(it.href);
        return true;
      })
      .map((it) => ({ href: it.href, at: it.at }))
      .sort((a, b) => b.at - a.at)
      .slice(0, FAVORITE_TOOLS_LIMIT);
    return list.length > 0 ? list : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** 读取收藏列表（已按收藏时间倒序去重）。同一份数据多次调用返回同一引用。 */
export function getFavoriteTools(): FavoriteToolEntry[] {
  if (!isBrowser()) return EMPTY;
  if (cache) return cache;
  try {
    cache = parse(window.localStorage.getItem(FAVORITE_TOOLS_KEY));
  } catch {
    // localStorage 被禁用（隐私模式 / 第三方 cookie 限制）时静默降级
    cache = EMPTY;
  }
  return cache;
}

function write(list: FavoriteToolEntry[]) {
  cache = list.length > 0 ? list : EMPTY;
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(FAVORITE_TOOLS_KEY, JSON.stringify(cache));
  } catch {
    // 写入失败（配额 / 禁用）不影响当前页面的内存态
  }
  // 同文档内的订阅者通过该事件同步刷新（storage 事件只在其他文档触发）
  window.dispatchEvent(new Event(FAVORITE_TOOLS_EVENT));
}

/** 某个工具是否已收藏 */
export function isFavoriteTool(href: string): boolean {
  if (!href) return false;
  return getFavoriteTools().some((it) => it.href === href);
}

/** 加入收藏。已收藏则不动（保留原收藏时间，避免重复点击打乱排序）。 */
export function addFavoriteTool(href: string, at: number = Date.now()): void {
  if (!isBrowser() || !href) return;
  const prev = getFavoriteTools();
  if (prev.some((it) => it.href === href)) return;
  write([{ href, at }, ...prev].slice(0, FAVORITE_TOOLS_LIMIT));
}

/** 取消收藏 */
export function removeFavoriteTool(href: string): void {
  if (!isBrowser() || !href) return;
  const prev = getFavoriteTools();
  if (!prev.some((it) => it.href === href)) return;
  write(prev.filter((it) => it.href !== href));
}

/**
 * 切换收藏状态。
 * @returns 切换后是否处于收藏状态（供调用方做 toast 文案）
 */
export function toggleFavoriteTool(href: string, at: number = Date.now()): boolean {
  if (!isBrowser() || !href) return false;
  if (isFavoriteTool(href)) {
    removeFavoriteTool(href);
    return false;
  }
  addFavoriteTool(href, at);
  return true;
}

/** 清空收藏 */
export function clearFavoriteTools(): void {
  if (getFavoriteTools().length === 0) return;
  write([]);
}

/**
 * 订阅变更（供 useSyncExternalStore 使用）。
 * 同时监听同文档自定义事件与跨文档 storage 事件。
 */
export function subscribeFavoriteTools(onChange: () => void): () => void {
  if (!isBrowser()) return () => {};
  const onLocal = () => {
    onChange();
  };
  const onStorage = (e: StorageEvent) => {
    // key 为 null 表示 localStorage.clear()，也需要失效
    if (e.key !== null && e.key !== FAVORITE_TOOLS_KEY) return;
    cache = null;
    onChange();
  };
  window.addEventListener(FAVORITE_TOOLS_EVENT, onLocal);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(FAVORITE_TOOLS_EVENT, onLocal);
    window.removeEventListener("storage", onStorage);
  };
}
