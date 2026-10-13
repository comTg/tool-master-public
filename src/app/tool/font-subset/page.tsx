"use client"
// 中文字体子集化：按实际用到的字裁掉多余字形，纯浏览器本地处理，字体不上传。
//
// 中文字体动辄十几 MB，整份挂到网页上等于让每个访客白下一本字典。
// 子集化之后通常只剩几 KB——这个工具的价值几乎全在这个数量级差上，
// 所以界面把「前后体积对比」和「用子集字体真实渲染一遍」摆在最显眼的位置：
// 后者是唯一能证明「该留的字都留下了」的方式。

import { useEffect, useMemo, useRef, useState } from "react"
import { saveAs } from "file-saver"
import { Check, Copy, Download, Info, Loader2, Upload } from "lucide-react"
import { toast } from "sonner"
import { FileDropOverlay } from "@/components/shared/FileDropOverlay"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useFileDrop } from "@/hooks/use-file-drop"
import {
  buildFontFaceSnippet,
  CHARSET_PRESETS,
  collectCodepoints,
  describeFont,
  formatFontSize,
  MAX_FONT_BYTES,
  subsetFont,
} from "@/lib/font-subset"
import { cn } from "@/lib/utils"

const SAMPLE = "这是一段用于子集化的示例文字，The quick brown fox 0123456789。"

export default function FontSubset() {
  const [file, setFile] = useState<File | null>(null)
  const [info, setInfo] = useState<{ family: string | null; faces: number } | null>(null)
  const [faceIndex, setFaceIndex] = useState(0)
  const [text, setText] = useState(SAMPLE)
  const [presets, setPresets] = useState<string[]>(["ascii", "cn-punct"])
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{
    bytes: Uint8Array
    kept: number
    elapsedMs: number
    originalBytes: number
    fontFamily: string
    fileName: string
  } | null>(null)
  const [copied, setCopied] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  // 预览用的 FontFace 必须在换结果 / 卸载时移除，否则 document.fonts 会越堆越多
  const faceRef = useRef<FontFace | null>(null)

  useEffect(() => {
    return () => {
      if (faceRef.current) document.fonts.delete(faceRef.current)
    }
  }, [])

  const charset = useMemo(() => {
    const extraText = CHARSET_PRESETS.filter((p) => presets.includes(p.id))
      .map((p) => p.chars)
      .join("")
    return collectCodepoints(text + extraText)
  }, [text, presets])

  const accept = async (next: File) => {
    if (!/\.(ttf|otf|ttc)$/i.test(next.name)) {
      return toast.error("请选择 .ttf / .otf / .ttc 字体文件（woff2 需先解开）")
    }
    if (next.size > MAX_FONT_BYTES) {
      return toast.error(
        `这个字体 ${formatFontSize(next.size)}，超过子集化引擎 ${formatFontSize(MAX_FONT_BYTES)} 的内存上限`,
      )
    }
    setFile(next)
    setResult(null)
    setFaceIndex(0)
    setInfo(await describeFont(next).catch(() => ({ family: null, faces: 1 })))
  }

  const { dragging, dropTarget } = useFileDrop((files) => {
    const dropped = files[0]
    if (dropped) void accept(dropped)
  })

  const run = async () => {
    if (!file) return toast.error("请先选择字体文件")
    if (charset.size === 0) return toast.error("请先输入要保留的文字")
    setBusy(true)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const out = await subsetFont(bytes, { codepoints: charset, faceIndex })
      const baseName = file.name.replace(/\.(ttf|otf|ttc)$/i, "")
      const fileName = `${baseName}-subset.ttf`

      // 换上新的预览字体。字体家族名带上时间戳，避免浏览器拿旧的缓存字形
      if (faceRef.current) document.fonts.delete(faceRef.current)
      const previewFamily = `subset-preview-${Date.now()}`
      const face = new FontFace(previewFamily, out.bytes.slice().buffer as ArrayBuffer)
      await face.load()
      document.fonts.add(face)
      faceRef.current = face

      setResult({
        bytes: out.bytes,
        kept: out.keptCodepoints,
        elapsedMs: out.elapsedMs,
        originalBytes: out.originalBytes,
        fontFamily: previewFamily,
        fileName,
      })
      toast.success(
        `${formatFontSize(out.originalBytes)} → ${formatFontSize(out.bytes.byteLength)}，` +
          `省 ${(100 - (out.bytes.byteLength / out.originalBytes) * 100).toFixed(2)}%`,
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "子集化失败")
    } finally {
      setBusy(false)
    }
  }

  const snippet = result
    ? buildFontFaceSnippet(info?.family ?? file?.name.replace(/\.[^.]+$/, "") ?? "MySubset", result.fileName, "truetype")
    : ""

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl p-2 sm:p-4 md:p-6">
        <header className="mb-3">
          <h1 className="text-xl font-bold sm:text-2xl">字体子集化</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            只保留用到的字，把十几 MB 的中文字体压到几 KB。
            <span className="hidden md:inline">字体文件不上传，裁剪在你的浏览器里完成。</span>
          </p>
        </header>

        <Card
          className="mb-4 flex cursor-pointer flex-col items-center justify-center gap-1 border-2 border-dashed p-4 text-center text-sm sm:p-6"
          onClick={() => inputRef.current?.click()}
        >
          <Upload className="size-4 text-muted-foreground" />
          {file ? (
            <span className="font-medium">
              {file.name} · {formatFontSize(file.size)}
              {info?.family ? ` · ${info.family}` : ""}
              {info && info.faces > 1 ? ` · 含 ${info.faces} 个字体` : ""}
            </span>
          ) : (
            <span>把 .ttf / .otf / .ttc 拖到这里，或点击选择</span>
          )}
          <span className="text-xs text-muted-foreground">
            单个文件上限 {formatFontSize(MAX_FONT_BYTES)}
          </span>
          <input
            ref={inputRef}
            type="file"
            accept=".ttf,.otf,.ttc"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0]
              if (picked) void accept(picked)
              e.target.value = ""
            }}
          />
        </Card>

        {info && info.faces > 1 && (
          <Card className="mb-4 p-3">
            <Label className="mb-2 block text-sm">这是个字体集合，选择要裁剪的那个</Label>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: info.faces }, (_, i) => i).map((idx) => (
                <button
                  key={`face-${idx}`}
                  type="button"
                  onClick={() => setFaceIndex(idx)}
                  className={cn(
                    "rounded border px-3 py-1 text-sm transition",
                    faceIndex === idx ? "border-primary bg-primary/10" : "border-border",
                  )}
                >
                  #{idx}
                </button>
              ))}
            </div>
          </Card>
        )}

        <Card className="mb-4 p-3">
          <Label className="mb-2 block text-sm">
            要保留的文字（把网页 / 海报上会出现的文案整段粘进来即可，自动去重）
          </Label>
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            placeholder="粘贴需要显示的文字…"
            className="mb-2 font-mono text-sm"
          />
          <div className="mb-2 flex flex-wrap gap-2">
            {CHARSET_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  setPresets((prev) =>
                    prev.includes(preset.id) ? prev.filter((id) => id !== preset.id) : [...prev, preset.id],
                  )
                }
                className={cn(
                  "rounded border px-2 py-1 text-xs transition",
                  presets.includes(preset.id) ? "border-primary bg-primary/10" : "border-border",
                )}
                title={preset.hint}
              >
                {presets.includes(preset.id) ? "✓ " : "+ "}
                {preset.label}
              </button>
            ))}
            <span className="self-center text-xs text-muted-foreground">
              去重后共 {charset.size} 个字符
            </span>
          </div>
          <Button onClick={run} disabled={busy || !file}>
            {busy ? <Loader2 className="mr-1 size-4 animate-spin" /> : null}
            {busy ? "裁剪中…" : "开始子集化"}
          </Button>
        </Card>

        {result && (
          <Card className="p-3 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <span>
                <span className="text-muted-foreground">{formatFontSize(result.originalBytes)}</span>
                <span className="mx-2">→</span>
                <span className="font-semibold">{formatFontSize(result.bytes.byteLength)}</span>
              </span>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                省 {(100 - (result.bytes.byteLength / result.originalBytes) * 100).toFixed(2)}%
              </span>
              <span className="text-xs text-muted-foreground">
                保留 {result.kept} 个字符 · 耗时 {Math.round(result.elapsedMs)} ms
              </span>
            </div>

            {/* 用子集结果真实渲染一遍：这是唯一能证明「该留的字都在」的办法 */}
            <Label className="mb-1 block text-sm">用裁剪后的字体渲染（缺字会显示成方块或回退字体）</Label>
            <div
              className="mb-3 max-h-48 overflow-auto rounded border bg-card p-3 text-lg leading-relaxed"
              style={{ fontFamily: `"${result.fontFamily}", ui-monospace, monospace` }}
            >
              {text || "（没有输入文字）"}
            </div>

            <div className="mb-3 flex flex-wrap gap-2">
              <Button
                onClick={() =>
                  saveAs(
                    new Blob([result.bytes.slice() as unknown as BlobPart], { type: "font/ttf" }),
                    result.fileName,
                  )
                }
              >
                <Download className="mr-1 size-4" />
                下载 {result.fileName}
              </Button>
              <Button
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(snippet)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                }}
              >
                {copied ? <Check className="mr-1 size-4" /> : <Copy className="mr-1 size-4" />}
                复制 @font-face
              </Button>
            </div>
            <pre className="overflow-x-auto rounded bg-muted p-3 text-xs leading-5">{snippet}</pre>

            <p className="mt-3 flex gap-1.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              输出为 TTF。子集化之后体积已是 KB 级，再转 woff2 通常只再省几 KB，
              而 TTF 在所有现代浏览器里都能直接作为网页字体使用。
            </p>
          </Card>
        )}
      </div>
      <FileDropOverlay show={dragging} target={dropTarget}>
        松开即可打开字体
      </FileDropOverlay>
    </div>
  )
}
