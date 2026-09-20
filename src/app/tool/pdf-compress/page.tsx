"use client"
// PDF 压缩：纯浏览器本地处理，文件不上传。
// 这一页最重要的信息设计：**永远把「走了哪条路线、文本层还在不在」摆在最显眼的位置**。
// 压完发现不能搜索了，是这类工具最常见的差评来源——先说清楚就不是问题。

import { useCallback, useEffect, useRef, useState } from "react"
import { saveAs } from "file-saver"
import {
  AlertTriangle,
  CheckCircle2,
  FileDown,
  FileSearch,
  ImageOff,
  Loader2,
  Upload,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import {
  compressPdf,
  DEFAULT_COMPRESS_OPTIONS,
  formatBytes,
  isEncryptedPdf,
  type PdfCompressResult,
  type PdfCompressRoute,
} from "@/lib/pdf-compress"
import { renderFirstPageThumbnail } from "@/lib/pdf-thumbnail"
import { cn } from "@/lib/utils"

const ROUTES: { id: PdfCompressRoute; title: string; good: string; cost: string }[] = [
  {
    id: "image",
    title: "图像重压（推荐）",
    good: "保留文本层：压完仍可搜索、选中、复制；矢量图形不失真",
    cost: "只对内嵌 JPEG 有效。体积来自矢量或文字的 PDF 压不动",
  },
  {
    id: "rasterize",
    title: "整页光栅化",
    good: "任何 PDF 都能压下去，压缩率随 DPI 可控",
    cost: "文本层全部丢失：每页变成一张图片，不能再搜索或复制文字",
  },
]

export default function PdfCompress() {
  const [file, setFile] = useState<File | null>(null)
  const [route, setRoute] = useState<PdfCompressRoute>(DEFAULT_COMPRESS_OPTIONS.route)
  const [quality, setQuality] = useState(DEFAULT_COMPRESS_OPTIONS.quality)
  const [maxImageSize, setMaxImageSize] = useState(DEFAULT_COMPRESS_OPTIONS.maxImageSize)
  const [rasterDpi, setRasterDpi] = useState(DEFAULT_COMPRESS_OPTIONS.rasterDpi)
  const [grayscale, setGrayscale] = useState(false)
  const [stripMetadata, setStripMetadata] = useState(true)
  const [working, setWorking] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0, label: "" })
  const [result, setResult] = useState<PdfCompressResult | null>(null)
  const [beforeUrl, setBeforeUrl] = useState<string | null>(null)
  const [afterUrl, setAfterUrl] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  // 原始字节只读一次留着复用：pdfjs 会把传进去的 ArrayBuffer 转移掉，每次用都得给独立副本
  const sourceRef = useRef<ArrayBuffer | null>(null)

  // 预览图是 object URL，换文件/卸载时必须回收，否则一直占着内存
  useEffect(() => {
    return () => {
      if (beforeUrl) URL.revokeObjectURL(beforeUrl)
      if (afterUrl) URL.revokeObjectURL(afterUrl)
    }
  }, [beforeUrl, afterUrl])

  const acceptFile = useCallback(async (next: File) => {
    if (!next.name.toLowerCase().endsWith(".pdf")) {
      toast.error("请选择 PDF 文件")
      return
    }
    const buffer = await next.arrayBuffer()
    if (await isEncryptedPdf(buffer)) {
      toast.error("这个 PDF 带口令保护，当前版本无法处理，请先用原工具去掉口令")
      return
    }
    sourceRef.current = buffer
    setFile(next)
    setResult(null)
    setAfterUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
    try {
      const thumb = await renderFirstPageThumbnail(buffer.slice(0), 320)
      setBeforeUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev)
        return URL.createObjectURL(thumb.blob)
      })
    } catch {
      setBeforeUrl(null)
      toast.error("这个 PDF 无法预览，可能已损坏")
    }
  }, [])

  const run = async () => {
    const source = sourceRef.current
    if (!file || !source) return toast.error("请先选择 PDF 文件")
    setWorking(true)
    setResult(null)
    setProgress({ done: 0, total: 1, label: "读取文件" })
    try {
      const next = await compressPdf(source.slice(0), {
        route,
        quality,
        maxImageSize,
        rasterDpi,
        grayscale,
        stripMetadata,
        onProgress: (done, total, label) => setProgress({ done, total, label }),
      })
      setResult(next)
      try {
        const thumb = await renderFirstPageThumbnail(next.bytes.slice().buffer as ArrayBuffer, 320)
        setAfterUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev)
          return URL.createObjectURL(thumb.blob)
        })
      } catch {
        setAfterUrl(null)
      }
      const ratio = 1 - next.compressedSize / next.originalSize
      if (ratio <= 0.005) toast.warning("几乎没压下来，看下面的说明换个路线试试")
      else toast.success(`压缩完成，省了 ${(ratio * 100).toFixed(1)}%`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "压缩失败")
    } finally {
      setWorking(false)
    }
  }

  const download = () => {
    if (!result || !file) return
    const name = file.name.replace(/\.pdf$/i, "")
    saveAs(
      new Blob([result.bytes.slice() as unknown as BlobPart], { type: "application/pdf" }),
      `${name}-compressed.pdf`,
    )
  }

  const ratio = result ? 1 - result.compressedSize / result.originalSize : 0
  const skipped = result?.images.filter((it) => it.skipped) ?? []
  const handled = result?.images.filter((it) => !it.skipped) ?? []

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl p-2 sm:p-4 md:p-6">
        <header className="mb-4 sm:mb-6">
          <h1 className="text-xl font-bold sm:text-2xl">PDF 压缩</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            把扫描件、带高清插图的 PDF 压到能发出去的大小。
            <span className="hidden md:inline">整个过程在你的浏览器里完成，文件不上传。</span>
          </p>
        </header>

        {/* 上传 */}
        <Card
          className={cn(
            "mb-4 flex cursor-pointer flex-col items-center justify-center gap-2 border-2 border-dashed p-6 text-center transition sm:p-8",
            dragging ? "border-primary bg-primary/5" : "border-border",
          )}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            const dropped = e.dataTransfer.files?.[0]
            if (dropped) void acceptFile(dropped)
          }}
        >
          <Upload className="size-6 text-muted-foreground" />
          <div className="text-sm">
            {file ? (
              <span className="font-medium">
                {file.name} · {formatBytes(file.size)}
              </span>
            ) : (
              <span>把 PDF 拖到这里，或点击选择</span>
            )}
          </div>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0]
              if (picked) void acceptFile(picked)
              e.target.value = ""
            }}
          />
        </Card>

        {/* 路线选择：两张卡片各自把「好处」和「代价」写全 */}
        <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {ROUTES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setRoute(item.id)}
              className={cn(
                "rounded-lg border p-3 text-left transition sm:p-4",
                route === item.id
                  ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                  : "border-border hover:border-foreground/30",
              )}
            >
              <div className="mb-2 flex items-center gap-2 font-medium">
                {item.id === "image" ? (
                  <FileSearch className="size-4 shrink-0 text-emerald-600" />
                ) : (
                  <ImageOff className="size-4 shrink-0 text-amber-600" />
                )}
                {item.title}
              </div>
              <p className="flex gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
                {item.good}
              </p>
              <p className="mt-1 flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                {item.cost}
              </p>
            </button>
          ))}
        </div>

        {/* 参数 */}
        <Card className="mb-4 p-3 sm:p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label className="mb-2 flex items-center justify-between text-sm">
                <span>图像质量</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {Math.round(quality * 100)}
                </span>
              </Label>
              <Slider
                value={[quality]}
                min={0.3}
                max={0.95}
                step={0.05}
                onValueChange={([v]) => setQuality(v)}
              />
              <p className="mt-1 text-xs text-muted-foreground">越低越小，70 左右肉眼基本看不出</p>
            </div>

            {route === "image" ? (
              <div>
                <Label className="mb-2 flex items-center justify-between text-sm">
                  <span>图像最长边上限</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {maxImageSize === 0 ? "不限制" : `${maxImageSize}px`}
                  </span>
                </Label>
                <Slider
                  value={[maxImageSize]}
                  min={0}
                  max={3000}
                  step={200}
                  onValueChange={([v]) => setMaxImageSize(v)}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  扫描件降到 1600px 通常仍清晰，体积能少一大半
                </p>
              </div>
            ) : (
              <div>
                <Label className="mb-2 flex items-center justify-between text-sm">
                  <span>光栅化 DPI</span>
                  <span className="font-mono text-xs text-muted-foreground">{rasterDpi}</span>
                </Label>
                <Slider
                  value={[rasterDpi]}
                  min={72}
                  max={300}
                  step={12}
                  onValueChange={([v]) => setRasterDpi(v)}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  屏幕阅读 144 够用；要打印至少 200
                </p>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <div>
                <Label className="text-sm">转为灰度</Label>
                <p className="text-xs text-muted-foreground">黑白扫描件很有效，彩色原稿会丢颜色</p>
              </div>
              <Switch checked={grayscale} onCheckedChange={setGrayscale} />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <Label className="text-sm">清除元数据</Label>
                <p className="text-xs text-muted-foreground">删掉标题、作者、生产工具等信息</p>
              </div>
              <Switch checked={stripMetadata} onCheckedChange={setStripMetadata} />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button onClick={run} disabled={!file || working} className="min-w-32">
              {working ? <Loader2 className="mr-1 size-4 animate-spin" /> : null}
              {working ? "压缩中…" : "开始压缩"}
            </Button>
            {result && (
              <Button variant="outline" onClick={download}>
                <FileDown className="mr-1 size-4" />
                下载结果
              </Button>
            )}
            {working && progress.total > 0 && (
              <span className="text-xs text-muted-foreground">
                {progress.label}（{progress.done}/{progress.total}）
              </span>
            )}
          </div>
        </Card>

        {/* 首页预览：上传后立刻能确认选对了文件；压完再并排给出前后对比 */}
        {beforeUrl && (
          <Card className="mb-4 p-3 sm:p-4">
            <div className={cn("grid gap-3", afterUrl ? "grid-cols-2" : "grid-cols-1 max-w-[320px]")}>
              <figure className="min-w-0">
                <figcaption className="mb-1 text-xs text-muted-foreground">
                  {afterUrl ? "压缩前" : "首页预览"}
                </figcaption>
                {/* 预览是本地 object URL，不走 next/image 的优化管线 */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={beforeUrl} alt="压缩前首页" className="w-full rounded border" />
              </figure>
              {afterUrl && (
                <figure className="min-w-0">
                  <figcaption className="mb-1 text-xs text-muted-foreground">压缩后</figcaption>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={afterUrl} alt="压缩后首页" className="w-full rounded border" />
                </figure>
              )}
            </div>
          </Card>
        )}

        {/* 结果 */}
        {result && (
          <Card className="p-3 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="text-sm">
                <span className="text-muted-foreground">{formatBytes(result.originalSize)}</span>
                <span className="mx-2">→</span>
                <span className="font-semibold">{formatBytes(result.compressedSize)}</span>
              </div>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-medium",
                  ratio > 0.005
                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                    : "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
                )}
              >
                {ratio > 0 ? `省 ${(ratio * 100).toFixed(1)}%` : `大了 ${(-ratio * 100).toFixed(1)}%`}
              </span>
              {/* 这一条是本工具最该被看见的信息 */}
              <span
                className={cn(
                  "flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
                  result.textLayerPreserved
                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                    : "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
                )}
              >
                {result.textLayerPreserved ? (
                  <CheckCircle2 className="size-3.5" />
                ) : (
                  <AlertTriangle className="size-3.5" />
                )}
                文本层：{result.textLayerPreserved ? "保留" : "已丢失"}
              </span>
              <span className="text-xs text-muted-foreground">{result.pageCount} 页</span>
            </div>

            {result.notes.map((note) => (
              <p
                key={note}
                className="mb-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground"
              >
                {note}
              </p>
            ))}

            {/* 图像明细：压了哪些、跳过哪些、为什么跳过 */}
            {result.route === "image" && result.images.length > 0 && (
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">
                  图像处理明细（已处理 {handled.length} 张，跳过 {skipped.length} 张）
                </summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="py-1 pr-3 font-normal">#</th>
                        <th className="py-1 pr-3 font-normal">尺寸</th>
                        <th className="py-1 pr-3 font-normal">体积</th>
                        <th className="py-1 font-normal">结果</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.images.map((item) => (
                        <tr key={item.index} className="border-t border-border/60">
                          <td className="py-1 pr-3">{item.index}</td>
                          <td className="py-1 pr-3 font-mono">
                            {item.width}×{item.height}
                            {!item.skipped && (item.newWidth !== item.width || item.newHeight !== item.height)
                              ? ` → ${item.newWidth}×${item.newHeight}`
                              : ""}
                          </td>
                          <td className="py-1 pr-3 font-mono">
                            {formatBytes(item.beforeBytes)}
                            {!item.skipped ? ` → ${formatBytes(item.afterBytes)}` : ""}
                          </td>
                          <td className="py-1 text-muted-foreground">{item.skipped ?? "已重压"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </Card>
        )}
      </div>
    </div>
  )
}
