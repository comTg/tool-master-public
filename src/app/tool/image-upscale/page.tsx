"use client"
// 图片放大 / 超分：纯浏览器本地处理，图片不上传。
//
// 两档并列，不是「主力 + 兜底」的关系：
//   - **AI 超分**（Real-ESRGAN ×4）：照片、被压缩过的图、老照片，能把细节「补」出来。
//     但它**必须有 WebGPU**——实测 WASM 单线程跑一个 128×128 的块要 17 秒，
//     一张 1000×1000 的图要切上百块，等于让人等半小时。没有 WebGPU 就直说，不硬撑。
//   - **传统重采样**（Lanczos3 等）：秒级、任何设备都能跑，而且矢量感强的插画、
//     纯色图标用它反而比 AI 更干净。
//
// 另一条硬规矩：**放大前必须先算内存**。4 倍放大 4000×3000 的图就是 4.8 亿像素，
// 不拦住会直接把标签页打爆。这里在按钮之前就给出预估并拦截。

import { useEffect, useMemo, useRef, useState } from "react"
import { saveAs } from "file-saver"
import { Cpu, Download, Info, Loader2, Sparkles, Square, Upload, Zap } from "lucide-react"
import { toast } from "sonner"
import { FileDropOverlay } from "@/components/shared/FileDropOverlay"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { useFileDrop } from "@/hooks/use-file-drop"
import {
  estimateOutput,
  formatPixels,
  RESAMPLE_FILTERS,
  resampleImageData,
  type ResampleFilter,
} from "@/lib/image-resample"
import {
  accumulateTile,
  clearUpscaleModelCache,
  createBuffers,
  extractTileCHW,
  fetchUpscaleModel,
  finalizeUpscale,
  isUpscaleModelCached,
  MODEL_SCALE,
  planUpscale,
  UPSCALE_MODEL,
} from "@/lib/upscale-engine"
import { hasWebGPU, toUpscaleRuntimeMessage, UpscaleRuntime } from "@/lib/upscale-runtime"
import { ORT_RUNTIME_URL, ORT_WASM_BASE } from "@/lib/bg-removal"
import { cn } from "@/lib/utils"

type Engine = "ai" | "classic"

/** 输出像素闸门。AI 档还要额外扛住融合缓冲（16 字节/像素），所以阈值更低。 */
const MAX_PIXELS_AI = 30_000_000
const MAX_PIXELS_CLASSIC = 80_000_000

const SCALES = [2, 3, 4] as const

function formatMB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(0)} MB`
}

export default function ImageUpscale() {
  const [file, setFile] = useState<File | null>(null)
  const [source, setSource] = useState<{ image: ImageData; url: string } | null>(null)
  const [engine, setEngine] = useState<Engine>("classic")
  const [filter, setFilter] = useState<ResampleFilter>("lanczos3")
  const [scale, setScale] = useState<number>(2)
  const [webgpu, setWebgpu] = useState(false)
  const [modelCached, setModelCached] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState("")
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<{ url: string; blob: Blob; width: number; height: number } | null>(null)
  const [compare, setCompare] = useState(50)
  const [backendUsed, setBackendUsed] = useState<string | null>(null)
  const { dragging, dropTarget } = useFileDrop((files) => {
    const dropped = files[0]
    if (dropped) void acceptFile(dropped)
  })

  const inputRef = useRef<HTMLInputElement | null>(null)
  const runtimeRef = useRef<UpscaleRuntime | null>(null)
  const cancelRef = useRef(false)

  useEffect(() => {
    const ok = hasWebGPU()
    setWebgpu(ok)
    if (ok) setEngine("ai")
    void isUpscaleModelCached().then(setModelCached)
  }, [])

  useEffect(() => {
    return () => {
      if (source) URL.revokeObjectURL(source.url)
      if (result) URL.revokeObjectURL(result.url)
      runtimeRef.current?.dispose()
    }
  }, [source, result])

  const acceptFile = async (next: File) => {
    if (!next.type.startsWith("image/")) return toast.error("请选择图片文件")
    const bitmap = await createImageBitmap(next).catch(() => null)
    if (!bitmap) return toast.error("这张图片读不出来")
    const canvas = document.createElement("canvas")
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx) return toast.error("无法创建绘图上下文")
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
    setSource((prev) => {
      if (prev) URL.revokeObjectURL(prev.url)
      return { image, url: URL.createObjectURL(next) }
    })
    setResult((prev) => {
      if (prev) URL.revokeObjectURL(prev.url)
      return null
    })
    setFile(next)
  }

  const estimate = useMemo(() => {
    if (!source) return null
    return estimateOutput(source.image.width, source.image.height, scale)
  }, [source, scale])

  const limit = engine === "ai" ? MAX_PIXELS_AI : MAX_PIXELS_CLASSIC
  const overLimit = !!estimate && estimate.pixels > limit

  const toBlob = async (image: ImageData): Promise<{ blob: Blob; url: string }> => {
    const canvas = document.createElement("canvas")
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("无法创建绘图上下文")
    ctx.putImageData(image, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/png"))
    if (!blob) throw new Error("图片编码失败")
    return { blob, url: URL.createObjectURL(blob) }
  }

  const runClassic = async (): Promise<ImageData> => {
    if (!source) throw new Error("请先选择图片")
    const { outWidth, outHeight } = estimateOutput(source.image.width, source.image.height, scale)
    setStage(`${RESAMPLE_FILTERS.find((f) => f.id === filter)?.label} 重采样`)
    // 这是个纯 CPU 的同步循环，先让出一帧，否则按钮的 loading 态根本来不及渲染
    await new Promise((r) => setTimeout(r, 16))
    return resampleImageData(source.image, outWidth, outHeight, filter, (ratio) => setProgress(ratio))
  }

  const runAi = async (): Promise<ImageData> => {
    if (!source) throw new Error("请先选择图片")
    if (!runtimeRef.current) runtimeRef.current = new UpscaleRuntime()
    const runtime = runtimeRef.current

    if (!runtime.ready) {
      setStage(modelCached ? "读取本地模型缓存" : `下载模型（${formatMB(UPSCALE_MODEL.size)}，只需一次）`)
      const model = await fetchUpscaleModel(UPSCALE_MODEL, ({ loaded, total }) =>
        setProgress(total > 0 ? (loaded / total) * 0.35 : 0),
      )
      setModelCached(true)
      setStage("初始化推理会话")
      const backend = await runtime.init(ORT_RUNTIME_URL, ORT_WASM_BASE, "webgpu", model)
      setBackendUsed(backend)
      if (backend !== "webgpu") {
        throw new Error("这台设备拿不到 WebGPU，AI 放大会慢到不可用，请改用「传统重采样」")
      }
    }

    const plan = planUpscale(source.image.width, source.image.height, MODEL_SCALE, 128, 32)
    const buffers = createBuffers(plan.outWidth, plan.outHeight)
    for (const [index, tile] of plan.tiles.entries()) {
      if (cancelRef.current) throw new Error("已取消")
      setStage(`AI 推理 第 ${index + 1}/${plan.tiles.length} 块`)
      const chw = extractTileCHW(source.image, tile)
      const out = await runtime.runTile(chw, tile.width, tile.height)
      accumulateTile(
        buffers,
        plan.outWidth,
        plan.outHeight,
        tile,
        out.data,
        out.width,
        out.height,
        MODEL_SCALE,
        plan.overlap,
      )
      setProgress(0.35 + ((index + 1) / plan.tiles.length) * 0.6)
      // 让出主线程，否则整页会卡死、取消按钮也点不动
      await new Promise((r) => setTimeout(r, 0))
    }

    // 模型只吃 RGB，alpha 用传统重采样单独放大，再拼回去
    setStage("合成结果")
    const alphaScaled = resampleImageData(source.image, plan.outWidth, plan.outHeight, "bilinear")
    const alpha = new Uint8ClampedArray(plan.outWidth * plan.outHeight)
    for (let i = 0; i < alpha.length; i += 1) alpha[i] = alphaScaled.data[i * 4 + 3]

    let image = finalizeUpscale(buffers, plan.outWidth, plan.outHeight, alpha)
    // 模型固定 4 倍；想要 2×/3× 就在它之后再高质量缩一次，比直接让模型出低倍率更清晰
    if (scale !== MODEL_SCALE) {
      const { outWidth, outHeight } = estimateOutput(source.image.width, source.image.height, scale)
      setStage("缩放到目标倍率")
      image = resampleImageData(image, outWidth, outHeight, "lanczos3")
    }
    setProgress(1)
    return image
  }

  const run = async () => {
    if (!source) return toast.error("请先选择图片")
    if (overLimit) return toast.error("输出尺寸过大，请先把图片裁小一点或降低倍率")
    setBusy(true)
    cancelRef.current = false
    setProgress(0)
    setResult((prev) => {
      if (prev) URL.revokeObjectURL(prev.url)
      return null
    })
    try {
      const image = engine === "ai" ? await runAi() : await runClassic()
      const { blob, url } = await toBlob(image)
      setResult({ blob, url, width: image.width, height: image.height })
      setCompare(50)
      toast.success(`已放大到 ${image.width}×${image.height}`)
    } catch (error) {
      toast.error(toUpscaleRuntimeMessage(error))
    } finally {
      setBusy(false)
      setStage("")
    }
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl p-2 sm:p-4 md:p-6">
        <header className="mb-3">
          <h1 className="text-xl font-bold sm:text-2xl">图片放大 / 超分</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            把小图放大而不糊。
            <span className="hidden md:inline">模型在你的设备上跑，图片不上传。</span>
          </p>
        </header>

        <Card
          className="mb-4 flex cursor-pointer items-center justify-center gap-2 border-2 border-dashed p-4 text-center text-sm sm:p-6"
          onClick={() => inputRef.current?.click()}
        >
          <Upload className="size-4 text-muted-foreground" />
          {file && source ? (
            <span className="font-medium">
              {file.name} · {source.image.width}×{source.image.height}
            </span>
          ) : (
            <span>把图片拖到这里，或点击选择</span>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0]
              if (picked) void acceptFile(picked)
              e.target.value = ""
            }}
          />
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,340px)_1fr]">
          <div className="flex flex-col gap-4">
            {/* 引擎选择 */}
            <Card className="p-3">
              <Label className="mb-2 block text-sm">放大方式</Label>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => setEngine("ai")}
                  disabled={!webgpu}
                  className={cn(
                    "rounded-lg border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60",
                    engine === "ai" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border",
                  )}
                >
                  <div className="mb-1 flex items-center gap-2 text-sm font-medium">
                    <Sparkles className="size-4 shrink-0 text-violet-600" />
                    AI 超分（Real-ESRGAN ×4）
                    {!webgpu && <span className="text-xs font-normal text-amber-600">需要 WebGPU</span>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {UPSCALE_MODEL.hint}。首次需下载 {formatMB(UPSCALE_MODEL.size)} 模型
                    {modelCached ? "（已缓存到本地）" : ""}。
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setEngine("classic")}
                  className={cn(
                    "rounded-lg border p-3 text-left transition",
                    engine === "classic" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border",
                  )}
                >
                  <div className="mb-1 flex items-center gap-2 text-sm font-medium">
                    <Zap className="size-4 shrink-0 text-emerald-600" />
                    传统重采样
                  </div>
                  <p className="text-xs text-muted-foreground">
                    秒级完成，不需要模型。插画、图标、线稿常常比 AI 更干净。
                  </p>
                </button>
              </div>

              {!webgpu && (
                <p className="mt-2 flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  这台设备/浏览器没有 WebGPU。AI 超分只能退到 WASM 单线程，实测一个
                  128×128 的小块就要十几秒，整图要等几十分钟——所以这里直接关掉了它。
                </p>
              )}
              {backendUsed && (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Cpu className="size-3.5" />
                  实际使用的后端：{backendUsed}
                </p>
              )}
            </Card>

            {engine === "classic" && (
              <Card className="p-3">
                <Label className="mb-2 block text-sm">重采样算法</Label>
                <div className="flex flex-col gap-1">
                  {RESAMPLE_FILTERS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id)}
                      className={cn(
                        "rounded border p-2 text-left text-xs transition",
                        filter === item.id ? "border-primary bg-primary/10" : "border-border",
                      )}
                    >
                      <span className="font-medium">{item.label}</span>
                      <span className="ml-1 text-muted-foreground">{item.hint}</span>
                    </button>
                  ))}
                </div>
              </Card>
            )}

            {/* 倍率与闸门 */}
            <Card className="p-3">
              <Label className="mb-2 block text-sm">放大倍率</Label>
              <div className="mb-3 flex flex-wrap gap-2">
                {SCALES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setScale(value)}
                    className={cn(
                      "rounded border px-3 py-1.5 text-sm transition",
                      scale === value ? "border-primary bg-primary/10" : "border-border",
                    )}
                  >
                    {value}×
                  </button>
                ))}
              </div>
              {estimate && (
                <div className="text-xs text-muted-foreground">
                  输出 {estimate.outWidth}×{estimate.outHeight}（{formatPixels(estimate.pixels)}），
                  处理过程约占 {formatMB(estimate.bytes)} 内存
                  {engine === "ai" && scale !== MODEL_SCALE && (
                    <>，模型固定 4 倍，之后会再用 Lanczos3 缩到 {scale}×</>
                  )}
                </div>
              )}
              {overLimit && (
                <p className="mt-2 flex gap-1.5 rounded bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  超过 {formatPixels(limit)} 的输出会有很大概率把标签页压垮，已拦下。
                  建议先裁剪，或降低倍率。
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button onClick={run} disabled={busy || !source || overLimit}>
                  {busy ? <Loader2 className="mr-1 size-4 animate-spin" /> : null}
                  {busy ? "处理中…" : "开始放大"}
                </Button>
                {busy && engine === "ai" && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      cancelRef.current = true
                    }}
                  >
                    <Square className="mr-1 size-4" />
                    取消
                  </Button>
                )}
              </div>
              {busy && (
                <div className="mt-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${Math.round(progress * 100)}%` }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {stage}（{Math.round(progress * 100)}%）
                  </p>
                </div>
              )}
              {modelCached && (
                <button
                  type="button"
                  onClick={async () => {
                    await clearUpscaleModelCache()
                    setModelCached(false)
                    toast.success("已清理本地模型缓存")
                  }}
                  className="mt-2 text-xs text-muted-foreground underline underline-offset-2"
                >
                  清理本地模型缓存（{formatMB(UPSCALE_MODEL.size)}）
                </button>
              )}
            </Card>
          </div>

          {/* 右栏：前后对比 */}
          <Card className="p-3">
            {!source ? (
              <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
                选择图片后在这里对比放大前后
              </div>
            ) : result ? (
              <>
                <div className="relative overflow-hidden rounded border bg-[repeating-conic-gradient(#f3f4f6_0_25%,#fff_0_50%)] bg-[length:16px_16px]">
                  {/* 放大后的结果在底层 */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={result.url} alt="放大后" className="block w-full" />
                  {/* 原图拉伸到同样显示尺寸盖在上面，用 clip-path 按滑块裁切 */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={source.url}
                    alt="放大前"
                    className="absolute inset-0 h-full w-full"
                    style={{ clipPath: `inset(0 ${100 - compare}% 0 0)`, imageRendering: "pixelated" }}
                  />
                  <div
                    className="pointer-events-none absolute inset-y-0 w-0.5 bg-primary"
                    style={{ left: `${compare}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={compare}
                  onChange={(e) => setCompare(Number(e.target.value))}
                  aria-label="对比滑块"
                  className="mt-2 w-full"
                />
                <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                  <span>
                    原图 {source.image.width}×{source.image.height}
                  </span>
                  <span>
                    放大后 {result.width}×{result.height}
                  </span>
                </div>
                <Button
                  className="mt-3"
                  onClick={() =>
                    saveAs(result.blob, `${(file?.name ?? "image").replace(/\.[^.]+$/, "")}-${scale}x.png`)
                  }
                >
                  <Download className="mr-1 size-4" />
                  下载 PNG
                </Button>
              </>
            ) : (
              <div className="overflow-hidden rounded border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={source.url} alt="原图" className="block w-full" />
              </div>
            )}
          </Card>
        </div>
      </div>
      <FileDropOverlay show={dragging} target={dropTarget}>
        松开即可打开图片
      </FileDropOverlay>
    </div>
  )
}
