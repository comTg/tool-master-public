"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { saveAs } from "file-saver"
import JSZip from "jszip"
import { toast } from "sonner"
import {
  FileUp,
  Loader2,
  Images,
  FileText,
  ArrowUp,
  ArrowDown,
  X,
  Download,
} from "lucide-react"
import { FileDropOverlay } from "@/components/shared/FileDropOverlay"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useFileDrop } from "@/hooks/use-file-drop"
import { readPdfMeta } from "@/lib/pdf-merge"
import {
  renderPdfToImages,
  imagesToPdf,
  type ImageFormat,
  type PageSizeMode,
} from "@/lib/pdf-image"
import { formatFileSize, cn } from "@/lib/utils"

const DPI_OPTIONS = [72, 150, 300]

function Dropzone({
  accept,
  multiple,
  hint,
  dragging,
  onFiles,
}: {
  accept: string
  multiple?: boolean
  hint: string
  dragging: boolean
  onFiles: (files: File[]) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div
      onClick={() => ref.current?.click()}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 sm:p-10 cursor-pointer transition-colors",
        dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
      )}
    >
      <FileUp className="size-8 text-muted-foreground" />
      <p className="text-sm text-muted-foreground text-center">点击选择，或拖拽到此处</p>
      <p className="text-xs text-muted-foreground text-center">{hint}</p>
      <input
        ref={ref}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || [])
          if (files.length) onFiles(files)
          e.target.value = ""
        }}
      />
    </div>
  )
}

function PdfToImages() {
  const [file, setFile] = useState<File | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [format, setFormat] = useState<ImageFormat>("png")
  const [dpi, setDpi] = useState(150)
  const [quality, setQuality] = useState(0.92)
  const [working, setWorking] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  const onFile = useCallback(async (f: File) => {
    if (!/pdf$/i.test(f.type) && !/\.pdf$/i.test(f.name)) {
      toast.error("请选择 PDF 文件")
      return
    }
    setFile(f)
    setPageCount(0)
    try {
      const meta = await readPdfMeta(await f.arrayBuffer())
      setPageCount(meta.pageCount)
      if (meta.encrypted) toast.warning("该 PDF 已加密，可能无法正常转换")
    } catch {
      toast.error("无法解析该 PDF")
      setFile(null)
    }
  }, [])

  const { dragging, dropTarget } = useFileDrop(
    (files) => {
      if (files.length) onFile(files[0])
    },
    { busy: working },
  )

  const convert = async () => {
    if (!file) return
    setWorking(true)
    setProgress({ done: 0, total: pageCount })
    try {
      const buffer = await file.arrayBuffer()
      const pages = await renderPdfToImages(buffer, {
        format,
        dpi,
        quality,
        onProgress: (done, total) => setProgress({ done, total }),
      })
      const base = file.name.replace(/\.pdf$/i, "")
      if (pages.length === 1) {
        saveAs(pages[0].blob, `${base}.${format === "jpeg" ? "jpg" : "png"}`)
      } else {
        const zip = new JSZip()
        pages.forEach((p) => zip.file(p.name, p.blob))
        const blob = await zip.generateAsync({ type: "blob" })
        saveAs(blob, `${base}-图片.zip`)
      }
      toast.success(`已导出 ${pages.length} 张图片`)
    } catch (e) {
      toast.error((e as Error).message || "转换失败")
    } finally {
      setWorking(false)
      setProgress(null)
    }
  }

  if (!file) {
    return (
      <>
        <Dropzone
          accept="application/pdf,.pdf"
          hint="选择要转换为图片的 PDF"
          dragging={dragging}
          onFiles={(f) => onFile(f[0])}
        />
        <FileDropOverlay show={dragging} target={dropTarget} busy={working}>
          松开即可打开 PDF
        </FileDropOverlay>
      </>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4 sm:p-5 gap-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-medium truncate" title={file.name}>
              {file.name}
            </div>
            <div className="text-xs text-muted-foreground">
              {pageCount ? `${pageCount} 页` : "解析中…"} · {formatFileSize(file.size)}
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => setFile(null)} disabled={working}>
            重新选择
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          <Label className="text-muted-foreground">输出格式</Label>
          <Tabs value={format} onValueChange={(v) => setFormat(v as ImageFormat)}>
            <TabsList className="grid w-full max-w-xs grid-cols-2">
              <TabsTrigger value="png">PNG（无损）</TabsTrigger>
              <TabsTrigger value="jpeg">JPEG（体积小）</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="flex flex-col gap-2">
          <Label className="text-muted-foreground">清晰度（DPI）</Label>
          <div className="flex flex-wrap gap-1.5">
            {DPI_OPTIONS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDpi(d)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-sm transition-colors",
                  dpi === d
                    ? "bg-primary/15 border-primary/40 text-primary"
                    : "hover:bg-muted text-muted-foreground",
                )}
              >
                {d} DPI
                <span className="ml-1 text-[11px] opacity-70">
                  {d === 72 ? "屏幕" : d === 150 ? "常用" : "打印"}
                </span>
              </button>
            ))}
          </div>
        </div>

        {format === "jpeg" && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <Label className="text-muted-foreground">JPEG 质量</Label>
              <span className="text-sm font-mono tabular-nums">{Math.round(quality * 100)}%</span>
            </div>
            <Slider
              min={0.5}
              max={1}
              step={0.01}
              value={[quality]}
              onValueChange={(v) => setQuality(v[0])}
            />
          </div>
        )}

        <Button onClick={convert} disabled={working || !pageCount} className="gap-1.5">
          {working ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          {working && progress
            ? `转换中 ${progress.done}/${progress.total}`
            : "转换并下载"}
        </Button>
      </Card>
      <FileDropOverlay show={dragging} target={dropTarget} busy={working}>
        松开即可打开 PDF
      </FileDropOverlay>
    </div>
  )
}

interface ImgItem {
  id: string
  file: File
  url: string
}

function ImagesToPdf() {
  const [items, setItems] = useState<ImgItem[]>([])
  const [pageSize, setPageSize] = useState<PageSizeMode>("original")
  const [working, setWorking] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const counter = useRef(0)

  useEffect(() => {
    return () => items.forEach((it) => URL.revokeObjectURL(it.url))
    // 仅在卸载时统一释放
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const addFiles = (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(f.name))
    if (imgs.length === 0) {
      toast.error("请选择图片文件")
      return
    }
    setItems((prev) => [
      ...prev,
      ...imgs.map((file) => ({
        id: `${counter.current++}`,
        file,
        url: URL.createObjectURL(file),
      })),
    ])
  }

  const { dragging, dropTarget } = useFileDrop((files) => {
    if (files.length) addFiles(files)
  })

  const remove = (id: string) => {
    setItems((prev) => {
      const target = prev.find((it) => it.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return prev.filter((it) => it.id !== id)
    })
  }

  const move = (index: number, dir: -1 | 1) => {
    setItems((prev) => {
      const next = [...prev]
      const j = index + dir
      if (j < 0 || j >= next.length) return prev
      ;[next[index], next[j]] = [next[j], next[index]]
      return next
    })
  }

  const generate = async () => {
    if (items.length === 0) return
    setWorking(true)
    setProgress({ done: 0, total: items.length })
    try {
      const bytes = await imagesToPdf(
        items.map((it) => it.file),
        { pageSize, onProgress: (done, total) => setProgress({ done, total }) },
      )
      saveAs(new Blob([bytes], { type: "application/pdf" }), "合成图片.pdf")
      toast.success(`已生成 ${items.length} 页 PDF`)
    } catch (e) {
      toast.error((e as Error).message || "生成失败")
    } finally {
      setWorking(false)
      setProgress(null)
    }
  }

  if (items.length === 0) {
    return (
      <>
        <Dropzone
          accept="image/*"
          multiple
          hint="选择多张图片，可拖拽多选；生成后每张一页"
          dragging={dragging}
          onFiles={addFiles}
        />
        <FileDropOverlay show={dragging} target={dropTarget}>
          松开即可添加图片
        </FileDropOverlay>
      </>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4 sm:p-5 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label className="text-muted-foreground">已选 {items.length} 张（按顺序生成页面）</Label>
          <div className="flex gap-2">
            <label className="inline-flex">
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || [])
                  if (files.length) addFiles(files)
                  e.target.value = ""
                }}
              />
              <span className="cursor-pointer rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
                继续添加
              </span>
            </label>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                items.forEach((it) => URL.revokeObjectURL(it.url))
                setItems([])
              }}
              disabled={working}
            >
              清空
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {items.map((it, i) => (
            <div key={it.id} className="rounded-lg border overflow-hidden bg-muted/20">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.url} alt="" className="w-full h-28 object-contain bg-muted/30" />
              <div className="flex items-center justify-between px-1.5 py-1">
                <span className="text-xs text-muted-foreground tabular-nums">{i + 1}</span>
                <div className="flex items-center">
                  <button
                    type="button"
                    onClick={() => move(i, -1)}
                    disabled={i === 0}
                    aria-label="上移"
                    className="p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                  >
                    <ArrowUp className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(i, 1)}
                    disabled={i === items.length - 1}
                    aria-label="下移"
                    className="p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                  >
                    <ArrowDown className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(it.id)}
                    aria-label="移除"
                    className="p-1 text-muted-foreground hover:text-destructive"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2">
          <Label className="text-muted-foreground">页面尺寸</Label>
          <Tabs value={pageSize} onValueChange={(v) => setPageSize(v as PageSizeMode)}>
            <TabsList className="grid w-full max-w-xs grid-cols-2">
              <TabsTrigger value="original">原图尺寸</TabsTrigger>
              <TabsTrigger value="a4">A4 适应</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <Button onClick={generate} disabled={working} className="gap-1.5">
          {working ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
          {working && progress ? `生成中 ${progress.done}/${progress.total}` : "生成 PDF"}
        </Button>
      </Card>
      <FileDropOverlay show={dragging} target={dropTarget}>
        松开即可添加图片
      </FileDropOverlay>
    </div>
  )
}

export default function PdfImagePage() {
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="flex flex-col p-2 sm:p-4 md:p-6 gap-3 sm:gap-4 max-w-4xl mx-auto w-full">
        <div className="shrink-0 flex items-center justify-center gap-2">
          <Images className="w-5 h-5 sm:w-6 sm:h-6" />
          <h1 className="text-lg sm:text-2xl font-bold">PDF ↔ 图片互转</h1>
          <span className="hidden md:inline text-xs text-muted-foreground font-normal ml-1">
            PDF 按页导出图片，或多张图片合成 PDF，纯浏览器本地处理不上传
          </span>
        </div>

        <Tabs defaultValue="pdf2img" className="w-full">
          <TabsList className="grid w-full grid-cols-2 max-w-sm mx-auto">
            <TabsTrigger value="pdf2img">PDF 转图片</TabsTrigger>
            <TabsTrigger value="img2pdf">图片转 PDF</TabsTrigger>
          </TabsList>
          <TabsContent value="pdf2img" className="mt-4">
            <PdfToImages />
          </TabsContent>
          <TabsContent value="img2pdf" className="mt-4">
            <ImagesToPdf />
          </TabsContent>
        </Tabs>

        <p className="shrink-0 text-center text-xs text-muted-foreground">
          提示：高 DPI 会显著增加内存与时间开销；多页导出会自动打包为 ZIP。
        </p>
      </div>
    </div>
  )
}
