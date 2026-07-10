// Cron 表达式解析引擎：与框架无关的纯逻辑。
// 支持标准 5 段（分 时 日 月 周），含 * ? , - / 与月份/星期英文名，以及 @yearly 等宏。
// 提供中文可读描述与「未来 N 次执行时间」计算，全部在浏览器本地完成。

const MONTH_NAMES = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
const DOW_NAMES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]
const DOW_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]

const MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
}

interface FieldSpec {
  min: number
  max: number
  names?: string[]
  unit: string
}

const FIELDS: FieldSpec[] = [
  { min: 0, max: 59, unit: "分钟" },
  { min: 0, max: 23, unit: "小时" },
  { min: 1, max: 31, unit: "日" },
  { min: 1, max: 12, names: MONTH_NAMES, unit: "月" },
  { min: 0, max: 6, names: DOW_NAMES, unit: "星期" },
]

export interface ParsedField {
  values: Set<number>
  wildcard: boolean // 原始是否为 * / ?
  text: string // 原始文本
}

export interface ParsedCron {
  ok: boolean
  error?: string
  fields?: ParsedField[] // [分, 时, 日, 月, 周]
  description?: string
}

function resolveToken(token: string, spec: FieldSpec): number {
  const upper = token.toUpperCase()
  if (spec.names) {
    const idx = spec.names.indexOf(upper)
    if (idx >= 0) return spec.min + idx
  }
  const n = Number(token)
  if (!Number.isInteger(n)) throw new Error(`无法识别的取值「${token}」`)
  return n
}

function parseField(raw: string, spec: FieldSpec): ParsedField {
  const wildcard = raw === "*" || raw === "?"
  const values = new Set<number>()

  for (const part of raw.split(",")) {
    // 拆分步长：range/step
    const [rangePart, stepPart] = part.split("/")
    const step = stepPart === undefined ? 1 : Number(stepPart)
    if (!Number.isInteger(step) || step < 1) throw new Error(`非法步长「${part}」`)

    let start: number
    let end: number
    if (rangePart === "*" || rangePart === "?") {
      start = spec.min
      end = spec.max
    } else if (rangePart.includes("-")) {
      const [a, b] = rangePart.split("-")
      start = resolveToken(a, spec)
      end = resolveToken(b, spec)
    } else {
      start = resolveToken(rangePart, spec)
      // 单值带步长（如 5/10）表示从该值到字段上限
      end = stepPart === undefined ? start : spec.max
    }

    // 星期 7 归一为 0（周日）
    const norm = (v: number) => (spec.unit === "星期" && v === 7 ? 0 : v)
    start = norm(start)
    end = norm(end)

    if (start < spec.min || end > spec.max || start > end) {
      throw new Error(`取值超出范围「${part}」（应在 ${spec.min}-${spec.max}）`)
    }
    for (let v = start; v <= end; v += step) values.add(v)
  }

  if (values.size === 0) throw new Error(`字段「${raw}」未解析出有效取值`)
  return { values, wildcard, text: raw }
}

/** 解析 cron 表达式（支持宏）。 */
export function parseCron(expr: string): ParsedCron {
  const trimmed = expr.trim()
  if (!trimmed) return { ok: false, error: "请输入 Cron 表达式" }

  const normalized = MACROS[trimmed.toLowerCase()] ?? trimmed
  const parts = normalized.split(/\s+/)
  if (parts.length !== 5) {
    return {
      ok: false,
      error: `应为 5 段（分 时 日 月 周），当前为 ${parts.length} 段${
        MACROS[trimmed.toLowerCase()] ? "" : "。如需秒级请去掉秒字段"
      }`,
    }
  }

  try {
    const fields = parts.map((p, i) => parseField(p, FIELDS[i]))
    return { ok: true, fields, description: describeCron(fields) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

function listValues(f: ParsedField, spec: FieldSpec, render: (n: number) => string): string {
  if (f.wildcard) return ""
  const sorted = [...f.values].sort((a, b) => a - b)
  // 检测等差数列 → 用「每 N」表达
  if (sorted.length > 2) {
    const step = sorted[1] - sorted[0]
    const isArith = sorted.every((v, i) => i === 0 || v - sorted[i - 1] === step)
    if (isArith && sorted[0] === spec.min && step > 1) return `每 ${step} ${spec.unit}`
  }
  return sorted.map(render).join("、")
}

/** 生成中文可读描述（尽力而为）。 */
export function describeCron(fields: ParsedField[]): string {
  const [minF, hourF, domF, monthF, dowF] = fields

  // 时间部分
  let timePart: string
  if (minF.wildcard && hourF.wildcard) {
    timePart = "每分钟"
  } else if (hourF.wildcard && !minF.wildcard) {
    timePart = `每小时的第 ${[...minF.values].sort((a, b) => a - b).join("、")} 分钟`
  } else if (!hourF.wildcard && minF.values.size === 1 && hourF.values.size === 1) {
    const h = [...hourF.values][0]
    const m = [...minF.values][0]
    timePart = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
  } else {
    const hs = hourF.wildcard ? "每小时" : listValues(hourF, FIELDS[1], (n) => `${n}时`)
    const ms = minF.wildcard ? "每分钟" : listValues(minF, FIELDS[0], (n) => `${n}分`)
    timePart = `${hs} ${ms}`.trim()
  }

  // 日期部分
  const parts: string[] = []
  if (!monthF.wildcard) {
    parts.push(listValues(monthF, FIELDS[3], (n) => `${n}月`))
  }
  const domRestricted = !domF.wildcard
  const dowRestricted = !dowF.wildcard
  if (domRestricted && dowRestricted) {
    parts.push(
      `${listValues(domF, FIELDS[2], (n) => `${n}日`)} 或 ${listValues(dowF, FIELDS[4], (n) => DOW_CN[n])}`,
    )
  } else if (domRestricted) {
    parts.push(listValues(domF, FIELDS[2], (n) => `${n}日`))
  } else if (dowRestricted) {
    parts.push(listValues(dowF, FIELDS[4], (n) => DOW_CN[n]))
  }

  const datePart = parts.length > 0 ? parts.join("、") + "，" : "每天，"
  return `${datePart}${timePart}`
}

function dayMatches(date: Date, fields: ParsedField[]): boolean {
  const [, , domF, , dowF] = fields
  const domOk = domF.values.has(date.getDate())
  const dowOk = dowF.values.has(date.getDay())
  if (domF.wildcard && dowF.wildcard) return true
  if (domF.wildcard) return dowOk
  if (dowF.wildcard) return domOk
  return domOk || dowOk // 二者都受限时取并集（Vixie cron 规则）
}

/**
 * 计算未来 count 次执行时间（本地时区）。from 之后、不含 from。
 */
export function nextRuns(fields: ParsedField[], count: number, from: Date = new Date()): Date[] {
  const [minF, hourF, , monthF] = fields
  const results: Date[] = []

  const d = new Date(from)
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1)

  let guard = 0
  const LIMIT = 500_000 // 上限：覆盖多年边界（如仅 2-29）同时防止死循环
  while (results.length < count && guard < LIMIT) {
    guard++
    if (!monthF.values.has(d.getMonth() + 1)) {
      // 跳到下月 1 日 00:00
      d.setMonth(d.getMonth() + 1, 1)
      d.setHours(0, 0, 0, 0)
      continue
    }
    if (!dayMatches(d, fields)) {
      d.setDate(d.getDate() + 1)
      d.setHours(0, 0, 0, 0)
      continue
    }
    if (!hourF.values.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0)
      continue
    }
    if (!minF.values.has(d.getMinutes())) {
      d.setMinutes(d.getMinutes() + 1, 0, 0)
      continue
    }
    results.push(new Date(d))
    d.setMinutes(d.getMinutes() + 1)
  }
  return results
}

export const FIELD_LABELS = ["分钟", "小时", "日", "月", "星期"]

export const CRON_PRESETS: { label: string; expr: string }[] = [
  { label: "每分钟", expr: "* * * * *" },
  { label: "每 5 分钟", expr: "*/5 * * * *" },
  { label: "每小时整点", expr: "0 * * * *" },
  { label: "每天 0 点", expr: "0 0 * * *" },
  { label: "每天 9:30", expr: "30 9 * * *" },
  { label: "每周一 8 点", expr: "0 8 * * 1" },
  { label: "每月 1 号 0 点", expr: "0 0 1 * *" },
  { label: "工作日 18 点", expr: "0 18 * * 1-5" },
]
