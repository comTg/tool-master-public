"use client"

import { useEffect, useMemo, useState } from "react"
import { Clock, AlertCircle, CalendarClock, Info } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import {
  parseCron,
  nextRuns,
  FIELD_LABELS,
  CRON_PRESETS,
} from "@/lib/cron-parser"

function fmt(d: Date): string {
  return d.toLocaleString("zh-CN", { hour12: false })
}

function relative(target: Date, now: number): string {
  const diff = Math.round((target.getTime() - now) / 1000)
  if (diff < 60) return `${diff} 秒后`
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟后`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时后`
  return `${Math.floor(diff / 86400)} 天后`
}

export default function CronParser() {
  const [expr, setExpr] = useState("0 9 * * 1-5")
  // 当前时间用于计算相对时间与执行预测；仅初始化一次即可满足展示需求。
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => setNow(Date.now()), [])

  const parsed = useMemo(() => parseCron(expr), [expr])
  const runs = useMemo(() => {
    if (!parsed.ok || !parsed.fields || now === null) return []
    return nextRuns(parsed.fields, 8, new Date(now))
  }, [parsed, now])

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="flex flex-col p-2 sm:p-4 md:p-6 gap-3 sm:gap-4 max-w-4xl mx-auto w-full">
        <div className="shrink-0 flex items-center justify-center gap-2">
          <CalendarClock className="w-5 h-5 sm:w-6 sm:h-6" />
          <h1 className="text-lg sm:text-2xl font-bold">Cron 表达式解析</h1>
          <span className="hidden md:inline text-xs text-muted-foreground font-normal ml-1">
            解释含义、拆解字段并预测未来执行时间
          </span>
        </div>

        {/* 输入 */}
        <Card className="p-4 sm:p-5 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label className="text-muted-foreground">Cron 表达式（分 时 日 月 周）</Label>
            <Input
              value={expr}
              onChange={(e) => setExpr(e.target.value)}
              placeholder="例如 0 9 * * 1-5"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className={cn(
                "font-mono text-base sm:text-lg tracking-wide",
                !parsed.ok && expr.trim() && "border-destructive focus-visible:border-destructive",
              )}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CRON_PRESETS.map((p) => (
              <button
                key={p.expr}
                type="button"
                onClick={() => setExpr(p.expr)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs transition-colors",
                  expr === p.expr
                    ? "bg-primary/15 border-primary/40 text-primary"
                    : "hover:bg-muted text-muted-foreground",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>

          {parsed.ok ? (
            <div className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
              {parsed.description}
            </div>
          ) : (
            expr.trim() && (
              <div className="flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                <AlertCircle className="size-4 mt-0.5 shrink-0" />
                {parsed.error}
              </div>
            )
          )}
        </Card>

        {parsed.ok && parsed.fields && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
            {/* 字段拆解 */}
            <Card className="p-4 sm:p-5 gap-2">
              <Label className="text-muted-foreground">字段拆解</Label>
              <div className="rounded-lg border overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50 text-muted-foreground text-xs">
                        <th className="px-3 py-2 text-left font-medium">字段</th>
                        <th className="px-3 py-2 text-left font-medium">值</th>
                        <th className="px-3 py-2 text-left font-medium">含义</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.fields.map((f, i) => (
                        <tr key={FIELD_LABELS[i]} className="border-t">
                          <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                            {FIELD_LABELS[i]}
                          </td>
                          <td className="px-3 py-2 font-mono">{f.text}</td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {f.wildcard
                              ? "每个"
                              : `${[...f.values].sort((a, b) => a - b).join(", ")}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </Card>

            {/* 未来执行时间 */}
            <Card className="p-4 sm:p-5 gap-2">
              <Label className="text-muted-foreground flex items-center gap-1.5">
                <Clock className="size-4" />
                未来执行时间
              </Label>
              {now === null ? (
                <div className="h-40 flex items-center justify-center text-sm text-muted-foreground">
                  计算中…
                </div>
              ) : runs.length > 0 ? (
                <div className="flex flex-col gap-1.5 max-h-72 overflow-y-auto">
                  {runs.map((d, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
                    >
                      <span className="font-mono tabular-nums">{fmt(d)}</span>
                      <span className="text-xs text-muted-foreground whitespace-nowrap">
                        {relative(d, now)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="h-40 flex items-center justify-center text-sm text-muted-foreground text-center px-4">
                  在可预测范围内无匹配的执行时间（请检查日期组合是否存在）
                </div>
              )}
            </Card>
          </div>
        )}

        <details className="shrink-0 text-xs sm:text-sm text-muted-foreground border rounded-lg px-3 py-1.5 sm:px-4 sm:py-2">
          <summary className="cursor-pointer font-medium text-foreground select-none flex items-center gap-1.5">
            <Info size={14} />
            语法说明
          </summary>
          <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 leading-relaxed">
            <p><code className="font-mono">*</code> 任意值　<code className="font-mono">,</code> 列举（1,15）</p>
            <p><code className="font-mono">-</code> 区间（1-5）　<code className="font-mono">/</code> 步长（*/5）</p>
            <p>字段顺序：分(0-59) 时(0-23) 日(1-31) 月(1-12) 周(0-6，0=周日)</p>
            <p>支持 <code className="font-mono">@daily</code>、<code className="font-mono">@hourly</code> 等宏；月/周可用英文名（JAN、MON）</p>
            <p>执行时间按本机时区计算；日与周同时限定时取并集。</p>
          </div>
        </details>
      </div>
    </div>
  )
}
