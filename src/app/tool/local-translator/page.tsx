"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Languages,
  ArrowRightLeft,
  Loader2,
  Copy,
  Check,
  ChevronDown,
  Wand2,
} from "lucide-react"
import { toast } from "sonner"

// Chrome 内置 AI(Gemini Nano)翻译 / 语言检测 API 的最小类型声明。
// 这些 API 仅在支持的 Chrome(138+)桌面版存在,标准 lib.dom 尚未收录。
type Availability = "unavailable" | "downloadable" | "downloading" | "available"

interface DownloadMonitor {
  addEventListener: (
    type: "downloadprogress",
    listener: (e: { loaded: number }) => void
  ) => void
}

interface TranslatorInstance {
  translate: (input: string) => Promise<string>
  destroy?: () => void
}

interface LanguageDetectorInstance {
  detect: (
    input: string
  ) => Promise<{ detectedLanguage: string; confidence: number }[]>
  destroy?: () => void
}

interface TranslatorStatic {
  availability: (opts: {
    sourceLanguage: string
    targetLanguage: string
  }) => Promise<Availability>
  create: (opts: {
    sourceLanguage: string
    targetLanguage: string
    monitor?: (m: DownloadMonitor) => void
  }) => Promise<TranslatorInstance>
}

interface LanguageDetectorStatic {
  availability: () => Promise<Availability>
  create: (opts?: {
    monitor?: (m: DownloadMonitor) => void
  }) => Promise<LanguageDetectorInstance>
}

// 支持的语言(BCP-47 代码 + 中文名)。Chrome 翻译模型以英文为枢纽,
// 常见语言对均可用;不可用的语言对会在检测可用性时给出提示。
interface Lang {
  code: string
  name: string
}

const LANGS: Lang[] = [
  { code: "zh", name: "中文(简体)" },
  { code: "zh-Hant", name: "中文(繁体)" },
  { code: "en", name: "英语" },
  { code: "ja", name: "日语" },
  { code: "ko", name: "韩语" },
  { code: "fr", name: "法语" },
  { code: "de", name: "德语" },
  { code: "es", name: "西班牙语" },
  { code: "pt", name: "葡萄牙语" },
  { code: "it", name: "意大利语" },
  { code: "ru", name: "俄语" },
  { code: "ar", name: "阿拉伯语" },
  { code: "hi", name: "印地语" },
  { code: "th", name: "泰语" },
  { code: "vi", name: "越南语" },
  { code: "id", name: "印尼语" },
  { code: "tr", name: "土耳其语" },
  { code: "nl", name: "荷兰语" },
  { code: "pl", name: "波兰语" },
]

const AUTO = "auto"

function langName(code: string) {
  if (code === AUTO) return "自动检测"
  return LANGS.find((l) => l.code === code)?.name ?? code
}

// 语言选择下拉:复用 Popover + Command 的搜索式选择,风格与「世界时间」一致。
function LangSelect({
  value,
  onChange,
  includeAuto,
}: {
  value: string
  onChange: (code: string) => void
  includeAuto?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="min-w-[140px] justify-between gap-2"
        >
          {langName(value)}
          <ChevronDown size={15} className="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandInput placeholder="搜索语言…" />
          <CommandList>
            <CommandEmpty>未找到语言</CommandEmpty>
            <CommandGroup>
              {includeAuto && (
                <CommandItem
                  value="自动检测 auto"
                  onSelect={() => {
                    onChange(AUTO)
                    setOpen(false)
                  }}
                  className="flex items-center justify-between"
                >
                  自动检测
                  {value === AUTO && (
                    <Check size={15} className="text-primary" />
                  )}
                </CommandItem>
              )}
              {LANGS.map((l) => (
                <CommandItem
                  key={l.code}
                  value={`${l.name} ${l.code}`}
                  onSelect={() => {
                    onChange(l.code)
                    setOpen(false)
                  }}
                  className="flex items-center justify-between"
                >
                  {l.name}
                  {value === l.code && (
                    <Check size={15} className="text-primary" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export default function LocalTranslator() {
  const [supported, setSupported] = useState<boolean | null>(null)
  const [source, setSource] = useState(AUTO)
  const [target, setTarget] = useState("en")
  const [input, setInput] = useState("")
  const [output, setOutput] = useState("")
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [detected, setDetected] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // 缓存已创建的 translator 实例,避免同一语言对反复创建/下载
  const cacheRef = useRef<Map<string, TranslatorInstance>>(new Map())
  const detectorRef = useRef<LanguageDetectorInstance | null>(null)

  // 检测浏览器是否支持内置翻译 API
  useEffect(() => {
    setSupported(
      typeof window !== "undefined" && "Translator" in self
    )
  }, [])

  const getDetector = useCallback(async () => {
    if (detectorRef.current) return detectorRef.current
    const LD = (self as any).LanguageDetector as
      | LanguageDetectorStatic
      | undefined
    if (!LD) return null
    const inst = await LD.create()
    detectorRef.current = inst
    return inst
  }, [])

  const getTranslator = useCallback(
    async (src: string, tgt: string) => {
      const key = `${src}->${tgt}`
      const cached = cacheRef.current.get(key)
      if (cached) return cached

      const T = (self as any).Translator as TranslatorStatic
      const status = await T.availability({
        sourceLanguage: src,
        targetLanguage: tgt,
      })
      if (status === "unavailable") {
        throw new Error(
          `暂不支持 ${langName(src)} → ${langName(tgt)} 的翻译`
        )
      }
      const inst = await T.create({
        sourceLanguage: src,
        targetLanguage: tgt,
        monitor(m) {
          m.addEventListener("downloadprogress", (e) => {
            setProgress(Math.round(e.loaded * 100))
          })
        },
      })
      setProgress(null)
      cacheRef.current.set(key, inst)
      return inst
    },
    []
  )

  const handleTranslate = useCallback(async () => {
    const text = input.trim()
    if (!text) {
      toast.error("请输入要翻译的文本")
      return
    }
    setLoading(true)
    setOutput("")
    setDetected(null)
    try {
      // 自动检测源语言
      let src = source
      if (src === AUTO) {
        const detector = await getDetector()
        if (detector) {
          const results = await detector.detect(text)
          const top = results?.[0]?.detectedLanguage
          src = top && top !== "und" ? top : "en"
          setDetected(src)
        } else {
          src = "en"
        }
      }

      if (src === target) {
        setOutput(text)
        toast.info("源语言与目标语言相同")
        return
      }

      const translator = await getTranslator(src, target)
      const result = await translator.translate(text)
      setOutput(result)
    } catch (err: any) {
      toast.error(err?.message || "翻译失败,请重试")
    } finally {
      setLoading(false)
      setProgress(null)
    }
  }, [input, source, target, getDetector, getTranslator])

  const swap = useCallback(() => {
    if (source === AUTO) {
      // 自动检测时若已检测出语言,用检测结果作为交换源
      const realSource = detected ?? "en"
      setSource(target)
      setTarget(realSource)
    } else {
      setSource(target)
      setTarget(source)
    }
    setInput(output)
    setOutput(input)
  }, [source, target, detected, input, output])

  const copyOutput = useCallback(async () => {
    if (!output) return
    try {
      await navigator.clipboard.writeText(output)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("复制失败")
    }
  }, [output])

  const disabled = useMemo(
    () => loading || supported === false,
    [loading, supported]
  )

  return (
    <div className="mx-auto p-6 py-8 px-4 max-w-4xl">
      <h1 className="text-3xl font-bold mb-2 text-center flex items-center justify-center gap-3">
        <Languages className="w-8 h-8" />
        本地翻译
      </h1>
      <p className="text-center text-sm text-muted-foreground mb-6">
        基于 Chrome 内置 AI(Gemini Nano)本地翻译 · 数据不出本机,完全离线
      </p>

      {supported === false && (
        <Card className="p-4 mb-6 border-amber-300 bg-amber-50 text-amber-800 text-sm dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800">
          当前浏览器不支持内置翻译 API。请使用 <b>Chrome 138+</b> 桌面版,
          并确保已启用内置 AI 功能(部分版本需在 chrome://flags 中开启
          「Translation API」)。
        </Card>
      )}

      {/* 语言选择栏 */}
      <div className="flex items-center justify-center gap-3 mb-4">
        <LangSelect value={source} onChange={setSource} includeAuto />
        <Button
          variant="ghost"
          size="icon"
          onClick={swap}
          aria-label="交换语言"
          className="shrink-0"
        >
          <ArrowRightLeft size={18} />
        </Button>
        <LangSelect value={target} onChange={setTarget} />
      </div>

      {/* 输入 / 输出 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="p-3 flex flex-col gap-2">
          <div className="text-xs text-muted-foreground px-1">
            原文
            {source === AUTO && detected && (
              <span className="ml-2">· 检测到:{langName(detected)}</span>
            )}
          </div>
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // 回车翻译,Shift+Enter 换行;翻译中忽略回车
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!loading) handleTranslate()
              }
            }}
            placeholder="输入要翻译的文本…（回车翻译，Shift+Enter 换行）"
            className="min-h-[220px] resize-none border-0 focus-visible:ring-0 shadow-none"
          />
        </Card>

        <Card className="p-3 flex flex-col gap-2 relative">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs text-muted-foreground">译文</span>
            {output && (
              <button
                onClick={copyOutput}
                className="text-muted-foreground hover:text-foreground transition-colors"
                aria-label="复制译文"
              >
                {copied ? (
                  <Check size={15} className="text-emerald-500" />
                ) : (
                  <Copy size={15} />
                )}
              </button>
            )}
          </div>
          <div className="min-h-[220px] whitespace-pre-wrap text-sm px-1 py-1">
            {loading ? (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Loader2 size={16} className="animate-spin" />
                {progress !== null
                  ? `正在下载模型… ${progress}%`
                  : "翻译中…"}
              </div>
            ) : (
              output || (
                <span className="text-muted-foreground/60">
                  译文将显示在这里
                </span>
              )
            )}
          </div>
        </Card>
      </div>

      <div className="flex justify-center mt-5">
        <Button
          onClick={handleTranslate}
          disabled={disabled}
          className="gap-2 px-8"
        >
          {loading ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Wand2 size={16} />
          )}
          翻译
        </Button>
      </div>
    </div>
  )
}
