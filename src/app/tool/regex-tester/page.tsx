"use client"

import { useMemo, useState } from "react"
import { Regex, Copy, Check, AlertCircle, Info } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import {
  buildFlags,
  runRegex,
  runReplace,
  toSegments,
  DEFAULT_FLAGS,
  FLAG_META,
  CHEAT_TOKENS,
  COMMON_PATTERNS,
  type RegexFlagState,
} from "@/lib/regex-tester"

const SAMPLE_TEXT = `联系我们：support@example.com 或 sales@example.org
官网 https://example.com，备用 http://test.example.net
手机 13812345678，座机请拨打前台。
日期：2024-01-15 到 2024-12-31。`

// 相邻匹配交替配色，便于区分挨在一起的多个匹配。
const HL = [
  "bg-amber-200/70 dark:bg-amber-500/40",
  "bg-sky-200/70 dark:bg-sky-500/40",
]

export default function RegexTester() {
  const [pattern, setPattern] = useState("[\\w.+-]+@[\\w-]+\\.[\\w.-]+")
  const [flags, setFlags] = useState<RegexFlagState>(DEFAULT_FLAGS)
  const [text, setText] = useState(SAMPLE_TEXT)
  const [replacement, setReplacement] = useState("[邮箱]")
  const [copied, setCopied] = useState(false)

  const flagStr = useMemo(() => buildFlags(flags), [flags])
  const result = useMemo(() => runRegex(pattern, flagStr, text), [pattern, flagStr, text])
  const segments = useMemo(
    () => (result.ok ? toSegments(text, result.matches) : []),
    [result, text],
  )
  const replaced = useMemo(
    () => runReplace(pattern, flagStr, text, replacement),
    [pattern, flagStr, text, replacement],
  )

  const toggleFlag = (key: keyof RegexFlagState) =>
    setFlags((f) => ({ ...f, [key]: !f[key] }))

  const copyRegex = async () => {
    if (!pattern) return
    try {
      await navigator.clipboard.writeText(`/${pattern}/${flagStr}`)
      setCopied(true)
      toast.success("已复制正则")
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("复制失败")
    }
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="flex flex-col p-2 sm:p-4 md:p-6 gap-3 sm:gap-4 max-w-5xl mx-auto w-full">
        <div className="shrink-0 flex items-center justify-center gap-2">
          <Regex className="w-5 h-5 sm:w-6 sm:h-6" />
          <h1 className="text-lg sm:text-2xl font-bold">正则表达式测试</h1>
          <span className="hidden md:inline text-xs text-muted-foreground font-normal ml-1">
            实时匹配高亮、分组查看与替换预览，纯浏览器本地处理
          </span>
        </div>

        {/* 正则输入 + flags */}
        <Card className="p-4 sm:p-5 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label className="text-muted-foreground">正则表达式</Label>
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground font-mono select-none">/</span>
              <div className="relative flex-1 min-w-0">
                <Input
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  placeholder="输入正则，例如 \d+"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  className={cn(
                    "font-mono pr-9",
                    !result.ok && "border-destructive focus-visible:border-destructive",
                  )}
                />
                <button
                  type="button"
                  onClick={copyRegex}
                  aria-label="复制正则"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
                </button>
              </div>
              <span className="text-muted-foreground font-mono select-none">
                /{flagStr}
              </span>
            </div>

            {/* flags 开关，移动端换行 */}
            <div className="flex flex-wrap gap-1.5 mt-1">
              {FLAG_META.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  title={f.desc}
                  onClick={() => toggleFlag(f.key)}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs font-mono transition-colors",
                    flags[f.key]
                      ? "bg-primary/15 border-primary/40 text-primary"
                      : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {!result.ok && (
              <div className="mt-1 flex items-start gap-1.5 text-xs text-destructive">
                <AlertCircle className="size-3.5 mt-0.5 shrink-0" />
                <span className="font-mono break-all">{result.error}</span>
              </div>
            )}
          </div>
        </Card>

        <Tabs defaultValue="match" className="w-full">
          <TabsList className="grid w-full grid-cols-2 max-w-xs">
            <TabsTrigger value="match">匹配</TabsTrigger>
            <TabsTrigger value="replace">替换</TabsTrigger>
          </TabsList>

          {/* 匹配 */}
          <TabsContent value="match" className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
            <Card className="p-4 sm:p-5 gap-2">
              <div className="flex items-center justify-between">
                <Label className="text-muted-foreground">测试文本</Label>
                <span className="text-xs text-muted-foreground">
                  {result.ok ? `${result.matches.length} 处匹配` : "正则无效"}
                  {result.truncated && "（已截断）"}
                </span>
              </div>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                spellCheck={false}
                className="font-mono min-h-40 sm:min-h-56 resize-y"
              />
              {/* 高亮预览 */}
              <div className="rounded-md border bg-muted/30 p-3 text-sm font-mono whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                {result.ok && result.matches.length > 0 ? (
                  segments.map((seg, i) =>
                    seg.matchIndex === null ? (
                      <span key={i}>{seg.text}</span>
                    ) : (
                      <mark
                        key={i}
                        className={cn("rounded-sm px-0.5 text-foreground", HL[seg.matchIndex % 2])}
                      >
                        {seg.text}
                      </mark>
                    ),
                  )
                ) : (
                  <span className="text-muted-foreground">无匹配</span>
                )}
              </div>
            </Card>

            {/* 匹配详情 */}
            <Card className="p-4 sm:p-5 gap-2">
              <Label className="text-muted-foreground">匹配详情</Label>
              <div className="max-h-[26rem] overflow-y-auto flex flex-col gap-2">
                {result.ok && result.matches.length > 0 ? (
                  result.matches.map((mt, i) => (
                    <div key={i} className="rounded-md border p-2.5 text-sm">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground tabular-nums">
                          #{i + 1}
                        </span>
                        <code className="font-mono break-all">{mt.match || "（空匹配）"}</code>
                        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                          {mt.index}–{mt.end}
                        </span>
                      </div>
                      {mt.groups.length > 0 && (
                        <div className="mt-1.5 flex flex-col gap-0.5 text-xs">
                          {mt.groups.map((g, gi) => (
                            <div key={gi} className="flex gap-2">
                              <span className="text-muted-foreground shrink-0">组 {gi + 1}</span>
                              <code className="font-mono break-all">
                                {g === undefined ? "—" : g}
                              </code>
                            </div>
                          ))}
                          {Object.entries(mt.namedGroups).map(([name, g]) => (
                            <div key={name} className="flex gap-2">
                              <span className="text-muted-foreground shrink-0">?&lt;{name}&gt;</span>
                              <code className="font-mono break-all">
                                {g === undefined ? "—" : g}
                              </code>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="flex items-center justify-center h-32 text-sm text-muted-foreground">
                    {result.ok ? "暂无匹配" : "请修正正则表达式"}
                  </div>
                )}
              </div>
            </Card>
          </TabsContent>

          {/* 替换 */}
          <TabsContent value="replace" className="mt-3 flex flex-col gap-3 sm:gap-4">
            <Card className="p-4 sm:p-5 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label className="text-muted-foreground">替换为</Label>
                <Input
                  value={replacement}
                  onChange={(e) => setReplacement(e.target.value)}
                  placeholder="支持 $1、$<name>、$& 等"
                  spellCheck={false}
                  className="font-mono"
                />
                <span className="text-xs text-muted-foreground">
                  未勾选 <code className="font-mono">g</code> 时仅替换首个匹配。
                </span>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label className="text-muted-foreground">原文</Label>
                  <Textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    spellCheck={false}
                    className="font-mono min-h-40 resize-y"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label className="text-muted-foreground">替换结果</Label>
                  <div className="rounded-md border bg-muted/30 p-3 text-sm font-mono whitespace-pre-wrap break-words min-h-40 max-h-64 overflow-y-auto">
                    {replaced.ok ? (
                      replaced.result
                    ) : (
                      <span className="text-destructive">{replaced.error}</span>
                    )}
                  </div>
                </div>
              </div>
            </Card>
          </TabsContent>
        </Tabs>

        {/* 速查表 */}
        <details className="shrink-0 text-xs sm:text-sm text-muted-foreground border rounded-lg px-3 py-1.5 sm:px-4 sm:py-2">
          <summary className="cursor-pointer font-medium text-foreground select-none flex items-center gap-1.5">
            <Info size={14} />
            语法速查 & 常用正则（点击填入）
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            <div>
              <div className="mb-1.5 font-medium text-foreground">常用模式</div>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_PATTERNS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => setPattern(p.pattern)}
                    className="rounded-md border px-2.5 py-1 hover:bg-muted transition-colors"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 font-medium text-foreground">语法元素</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1">
                {CHEAT_TOKENS.map((t) => (
                  <div key={t.token} className="flex items-center gap-2">
                    <code className="font-mono text-foreground shrink-0">{t.token}</code>
                    <span className="truncate">{t.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </details>
      </div>
    </div>
  )
}
