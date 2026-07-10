// 正则表达式测试引擎：与框架无关的纯逻辑。
// 负责编译正则、扫描全部匹配（含分组/命名组/索引）、生成高亮分段、执行替换。
// 所有处理均在浏览器本地完成，不涉及网络。

export interface RegexFlagState {
  g: boolean // 全局匹配
  i: boolean // 忽略大小写
  m: boolean // 多行：^ $ 匹配每行
  s: boolean // dotAll：. 匹配换行
  u: boolean // Unicode
  y: boolean // sticky 粘连
}

export const DEFAULT_FLAGS: RegexFlagState = {
  g: true,
  i: false,
  m: false,
  s: false,
  u: false,
  y: false,
}

export const FLAG_META: { key: keyof RegexFlagState; label: string; desc: string }[] = [
  { key: "g", label: "g", desc: "全局：查找所有匹配而非首个" },
  { key: "i", label: "i", desc: "忽略大小写" },
  { key: "m", label: "m", desc: "多行：^ 与 $ 匹配每行首尾" },
  { key: "s", label: "s", desc: "dotAll：. 也匹配换行符" },
  { key: "u", label: "u", desc: "Unicode：按码点处理，支持 \\u{...}" },
  { key: "y", label: "y", desc: "粘连：仅从 lastIndex 处匹配" },
]

export function buildFlags(state: RegexFlagState): string {
  return (Object.keys(state) as (keyof RegexFlagState)[])
    .filter((k) => state[k])
    .join("")
}

export interface RegexMatch {
  index: number // 匹配起始下标
  end: number // 匹配结束下标（不含）
  match: string // 完整匹配文本
  groups: (string | undefined)[] // 编号捕获组 1..n
  namedGroups: Record<string, string | undefined> // 命名捕获组
}

export interface RegexRunResult {
  ok: boolean
  error?: string // 编译失败时的错误信息
  matches: RegexMatch[]
  truncated: boolean // 是否因超出上限而截断
}

// 扫描上限：避免病态正则（如空匹配）或超长文本导致的内存/卡顿问题。
const MAX_MATCHES = 5000

// 为「扫描全部匹配」构造 flags：去重并确保带 g（否则 exec 只返回首个）。
function scanFlags(flags: string): string {
  const set = new Set(flags.split(""))
  set.add("g")
  return [...set].join("")
}

/**
 * 编译并扫描全部匹配。始终以全局方式查找，便于展示与高亮。
 * 编译失败返回 { ok:false, error }；成功返回匹配列表。
 */
export function runRegex(pattern: string, flags: string, text: string): RegexRunResult {
  if (!pattern) {
    return { ok: true, matches: [], truncated: false }
  }

  let re: RegExp
  try {
    re = new RegExp(pattern, scanFlags(flags))
  } catch (e) {
    return { ok: false, error: (e as Error).message, matches: [], truncated: false }
  }

  const matches: RegexMatch[] = []
  let truncated = false
  let m: RegExpExecArray | null

  // eslint-disable-next-line no-cond-assign
  while ((m = re.exec(text)) !== null) {
    matches.push({
      index: m.index,
      end: m.index + m[0].length,
      match: m[0],
      groups: m.slice(1),
      namedGroups: m.groups ? { ...m.groups } : {},
    })
    // 空匹配时手动前移，避免死循环。
    if (m.index === re.lastIndex) re.lastIndex++
    if (matches.length >= MAX_MATCHES) {
      truncated = true
      break
    }
  }

  return { ok: true, matches, truncated }
}

export interface Segment {
  text: string
  matchIndex: number | null // null=普通文本；数字=第几个匹配（用于相邻匹配交替配色）
}

/**
 * 将原文按匹配区间切成分段，供高亮渲染。相邻/重叠匹配按 matchIndex 区分。
 */
export function toSegments(text: string, matches: RegexMatch[]): Segment[] {
  if (matches.length === 0) return [{ text, matchIndex: null }]

  const segments: Segment[] = []
  let cursor = 0
  matches.forEach((mt, i) => {
    // 跳过与前一匹配重叠的部分（防御性处理）。
    if (mt.index < cursor) return
    if (mt.index > cursor) {
      segments.push({ text: text.slice(cursor, mt.index), matchIndex: null })
    }
    segments.push({ text: text.slice(mt.index, mt.end), matchIndex: i })
    cursor = mt.end
  })
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matchIndex: null })
  }
  return segments
}

export interface ReplaceResult {
  ok: boolean
  error?: string
  result?: string
}

/**
 * 执行替换。尊重用户实际 flags（是否带 g 决定替换全部还是首个）。
 * replacement 支持 $1、$<name>、$&、$` 等标准替换语法。
 */
export function runReplace(
  pattern: string,
  flags: string,
  text: string,
  replacement: string,
): ReplaceResult {
  if (!pattern) return { ok: true, result: text }
  try {
    const re = new RegExp(pattern, flags)
    return { ok: true, result: text.replace(re, replacement) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

// 常用正则速查：可点击填入。
export const CHEAT_TOKENS: { token: string; desc: string }[] = [
  { token: ".", desc: "任意字符（除换行）" },
  { token: "\\d", desc: "数字 0-9" },
  { token: "\\w", desc: "单词字符 [A-Za-z0-9_]" },
  { token: "\\s", desc: "空白字符" },
  { token: "^", desc: "行/串首" },
  { token: "$", desc: "行/串尾" },
  { token: "*", desc: "0 次或多次" },
  { token: "+", desc: "1 次或多次" },
  { token: "?", desc: "0 或 1 次" },
  { token: "{n,m}", desc: "n 到 m 次" },
  { token: "[abc]", desc: "字符集合" },
  { token: "[^abc]", desc: "排除字符集合" },
  { token: "(...)", desc: "捕获分组" },
  { token: "(?<name>...)", desc: "命名捕获组" },
  { token: "(?:...)", desc: "非捕获分组" },
  { token: "a|b", desc: "或" },
  { token: "\\b", desc: "单词边界" },
]

export const COMMON_PATTERNS: { name: string; pattern: string }[] = [
  { name: "邮箱", pattern: "[\\w.+-]+@[\\w-]+\\.[\\w.-]+" },
  { name: "URL", pattern: "https?://[^\\s]+" },
  { name: "手机号(中国)", pattern: "1[3-9]\\d{9}" },
  { name: "IPv4", pattern: "\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b" },
  { name: "日期 YYYY-MM-DD", pattern: "\\d{4}-\\d{2}-\\d{2}" },
  { name: "十六进制颜色", pattern: "#[0-9a-fA-F]{6}\\b" },
  { name: "中文字符", pattern: "[\\u4e00-\\u9fa5]+" },
  { name: "整数/小数", pattern: "-?\\d+(?:\\.\\d+)?" },
]
