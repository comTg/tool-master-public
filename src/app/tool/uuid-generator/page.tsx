"use client"

import { useMemo, useState } from "react"
import { Fingerprint, RefreshCw, Copy, Check, CopyCheck } from "lucide-react"
import { toast } from "sonner"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import {
  uuidV4,
  uuidV7,
  nanoId,
  randomString,
  type RandomStringOptions,
} from "@/lib/id-generator"

type IdType = "v4" | "v7" | "nanoid" | "custom"

const TYPES: { key: IdType; label: string; hint: string }[] = [
  { key: "v4", label: "UUID v4", hint: "完全随机，最通用" },
  { key: "v7", label: "UUID v7", hint: "含时间戳，可排序" },
  { key: "nanoid", label: "NanoID", hint: "URL 安全短 ID" },
  { key: "custom", label: "自定义随机串", hint: "可作密码，自选字符集" },
]

const MAX_COUNT = 100

export default function UuidGenerator() {
  const [type, setType] = useState<IdType>("v4")
  const [count, setCount] = useState(5)
  const [seed, setSeed] = useState(0) // 递增以触发重新生成

  // UUID 输出选项
  const [upper, setUpper] = useState(false)
  const [noDash, setNoDash] = useState(false)

  // 长度（NanoID / 自定义）
  const [length, setLength] = useState(21)

  // 自定义随机串选项
  const [opts, setOpts] = useState<Omit<RandomStringOptions, "length">>({
    uppercase: true,
    lowercase: true,
    digits: true,
    symbols: false,
    excludeAmbiguous: false,
  })

  const results = useMemo(() => {
    // seed 参与依赖以支持「重新生成」；此处调用为纯输出、无外部副作用。
    void seed
    const n = Math.min(MAX_COUNT, Math.max(1, count))
    const list: string[] = []
    for (let i = 0; i < n; i++) {
      if (type === "v4") list.push(uuidV4())
      else if (type === "v7") list.push(uuidV7())
      else if (type === "nanoid") list.push(nanoId(length))
      else list.push(randomString({ ...opts, length }))
    }
    if (type === "v4" || type === "v7") {
      return list.map((s) => {
        let out = s
        if (noDash) out = out.replace(/-/g, "")
        if (upper) out = out.toUpperCase()
        return out
      })
    }
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, count, length, opts, upper, noDash, seed])

  const noCharset =
    type === "custom" && !opts.uppercase && !opts.lowercase && !opts.digits && !opts.symbols

  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const copyOne = async (value: string, i: number) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedIdx(i)
      setTimeout(() => setCopiedIdx(null), 1200)
    } catch {
      toast.error("复制失败")
    }
  }

  const copyAll = async () => {
    if (results.length === 0) return
    try {
      await navigator.clipboard.writeText(results.join("\n"))
      toast.success(`已复制 ${results.length} 条`)
    } catch {
      toast.error("复制失败")
    }
  }

  const showLength = type === "nanoid" || type === "custom"

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="flex flex-col p-2 sm:p-4 md:p-6 gap-3 sm:gap-4 max-w-4xl mx-auto w-full">
        <div className="shrink-0 flex items-center justify-center gap-2">
          <Fingerprint className="w-5 h-5 sm:w-6 sm:h-6" />
          <h1 className="text-lg sm:text-2xl font-bold">UUID / 随机串生成</h1>
          <span className="hidden md:inline text-xs text-muted-foreground font-normal ml-1">
            UUID v4 / v7、NanoID 与自定义随机串，基于密码学安全随机源
          </span>
        </div>

        <Card className="p-4 sm:p-5 gap-4">
          {/* 类型选择 */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setType(t.key)}
                className={cn(
                  "rounded-lg border p-2.5 text-left transition-colors",
                  type === t.key
                    ? "bg-primary/10 border-primary/40"
                    : "hover:bg-muted border-border",
                )}
              >
                <div
                  className={cn(
                    "text-sm font-medium",
                    type === t.key ? "text-primary" : "text-foreground",
                  )}
                >
                  {t.label}
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">{t.hint}</div>
              </button>
            ))}
          </div>

          {/* 通用：数量 */}
          <div className="flex items-center gap-3 flex-wrap">
            <Label className="text-muted-foreground">数量</Label>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_COUNT}
              value={count}
              onChange={(e) => setCount(Math.max(1, Math.min(MAX_COUNT, Number(e.target.value) || 1)))}
              className="w-24"
            />
            <span className="text-xs text-muted-foreground">最多 {MAX_COUNT} 条</span>
          </div>

          {/* 长度（NanoID / 自定义） */}
          {showLength && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <Label className="text-muted-foreground">长度</Label>
                <span className="text-sm font-mono tabular-nums">{length}</span>
              </div>
              <div className="flex items-center gap-3">
                <Slider
                  min={4}
                  max={64}
                  value={[length]}
                  onValueChange={(v) => setLength(v[0])}
                  className="flex-1"
                />
              </div>
            </div>
          )}

          {/* UUID 选项 */}
          {(type === "v4" || type === "v7") && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <label className="flex items-center gap-2 cursor-pointer text-sm">
                <Switch checked={upper} onCheckedChange={setUpper} />
                大写
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-sm">
                <Switch checked={noDash} onCheckedChange={setNoDash} />
                去掉连字符
              </label>
            </div>
          )}

          {/* 自定义随机串选项 */}
          {type === "custom" && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              {(
                [
                  ["uppercase", "大写 A-Z"],
                  ["lowercase", "小写 a-z"],
                  ["digits", "数字 0-9"],
                  ["symbols", "符号"],
                  ["excludeAmbiguous", "排除易混淆"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer text-sm">
                  <Switch
                    checked={opts[key]}
                    onCheckedChange={(v) => setOpts((o) => ({ ...o, [key]: v }))}
                  />
                  {label}
                </label>
              ))}
            </div>
          )}

          <div className="flex gap-2">
            <Button onClick={() => setSeed((s) => s + 1)} disabled={noCharset} className="gap-1.5">
              <RefreshCw className="size-4" />
              重新生成
            </Button>
            <Button
              variant="outline"
              onClick={copyAll}
              disabled={results.length === 0}
              className="gap-1.5"
            >
              <CopyCheck className="size-4" />
              复制全部
            </Button>
          </div>
        </Card>

        {/* 结果 */}
        <Card className="p-4 sm:p-5 gap-2">
          <Label className="text-muted-foreground">结果（{results.length}）</Label>
          {noCharset ? (
            <div className="h-32 flex items-center justify-center text-sm text-muted-foreground">
              请至少选择一种字符集
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 max-h-[26rem] overflow-y-auto">
              {results.map((value, i) => (
                <div
                  key={i}
                  className="group flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2"
                >
                  <code className="flex-1 min-w-0 font-mono text-sm break-all">{value}</code>
                  <button
                    type="button"
                    onClick={() => copyOne(value, i)}
                    aria-label="复制"
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    {copiedIdx === i ? (
                      <Check className="size-4 text-emerald-500" />
                    ) : (
                      <Copy className="size-4" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
