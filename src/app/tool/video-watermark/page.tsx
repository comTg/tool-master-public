"use client"
// 视频水印 / 字幕烧录：纯浏览器本地处理，文件不上传。
//
// 两个必须让用户提前知道的事实，都写在界面上而不是藏在文档里：
//   1. overlay / subtitles 都必须重编码，WASM 单线程下长视频很慢——开跑前给出耗时预估，
//      并且全程可取消。
//   2. 硬字幕烧进去就取不下来了；外挂字幕能关，硬字幕不能。

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { saveAs } from "file-saver"
import {
  Captions,
  Download,
  Image as ImageIcon,
  Info,
  Loader2,
  Play,
  Square,
  Type,
  Upload,
} from "lucide-react"
import { toast } from "sonner"
import { FileDropOverlay } from "@/components/shared/FileDropOverlay"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  DEFAULT_TEXT_WATERMARK,
  TextWatermarkCanvas,
  type RenderedWatermark,
  type TextWatermarkOptions,
} from "@/components/tool/video-watermark/TextWatermarkCanvas"
import { useFileDrop } from "@/hooks/use-file-drop"
import {
  FFMPEG_CORE_SIZE_HINT,
  FFmpegTaskCancelledError,
  FFmpegTaskRuntime,
  type FFmpegTaskPhase,
} from "@/lib/ffmpeg-task-runtime"
import { VIDEO_QUALITY_PROFILES, type VideoQuality } from "@/lib/media-video"
import {
  anchorToPlacement,
  buildOverlayCommand,
  DEFAULT_SUBTITLE_STYLE,
  estimateEncodeSeconds,
  formatDuration,
  type OverlayAnchor,
  type OverlayPlacement,
  type SubtitleStyle,
} from "@/lib/video-overlay"
import { readFontFamilyName } from "@/lib/font-name"
import { cn } from "@/lib/utils"

const PHASE_TEXT: Record<FFmpegTaskPhase, string> = {
  loading: `正在加载本地处理引擎（首次${FFMPEG_CORE_SIZE_HINT}）`,
  probing: "正在读取视频信息",
  running: "正在烧录，画面需要逐帧重编码",
  reading: "正在生成输出文件",
}

const ANCHORS: { id: OverlayAnchor; label: string }[] = [
  { id: "top-left", label: "↖" },
  { id: "top-center", label: "↑" },
  { id: "top-right", label: "↗" },
  { id: "middle-left", label: "←" },
  { id: "center", label: "•" },
  { id: "middle-right", label: "→" },
  { id: "bottom-left", label: "↙" },
  { id: "bottom-center", label: "↓" },
  { id: "bottom-right", label: "↘" },
]

type WatermarkMode = "none" | "text" | "image"

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function VideoWatermark() {
  const [file, setFile] = useState<File | null>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [meta, setMeta] = useState<{ width: number; height: number; duration: number } | null>(null)

  const [mode, setMode] = useState<WatermarkMode>("text")
  const [textOptions, setTextOptions] = useState<TextWatermarkOptions>(DEFAULT_TEXT_WATERMARK)
  const [textMark, setTextMark] = useState<RenderedWatermark | null>(null)
  const [imageMark, setImageMark] = useState<{ file: File; width: number; height: number } | null>(null)
  const [imageScale, setImageScale] = useState(0.2)
  const [markUrl, setMarkUrl] = useState<string | null>(null)
  const [placement, setPlacement] = useState<OverlayPlacement>({ nx: 0.72, ny: 0.84 })

  const [limitTime, setLimitTime] = useState(false)
  const [range, setRange] = useState<{ start: number; end: number }>({ start: 0, end: 5 })

  const [subtitleFile, setSubtitleFile] = useState<File | null>(null)
  const [fontFile, setFontFile] = useState<File | null>(null)
  const [subStyle, setSubStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE)

  const [quality, setQuality] = useState<VideoQuality>("balanced")
  const [working, setWorking] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [phase, setPhase] = useState<FFmpegTaskPhase>("loading")
  const [progress, setProgress] = useState(0)
  const [output, setOutput] = useState<{ blob: Blob; url: string; name: string } | null>(null)
  // FFmpeg 的最后若干行日志。字幕/字体出问题时几乎只有这里能看出原因，
  // 所以直接摆在界面上，不要让用户去开控制台。
  const [logs, setLogs] = useState<string[]>([])

  const runtimeRef = useRef<FFmpegTaskRuntime | null>(null)
  if (!runtimeRef.current) runtimeRef.current = new FFmpegTaskRuntime()
  const stageRef = useRef<HTMLDivElement | null>(null)
  // 实际用到的滤镜串。出问题时它比任何提示都有用，所以一并展示给用户。
  const filterRef = useRef<string>("")
  const videoInputRef = useRef<HTMLInputElement | null>(null)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const subInputRef = useRef<HTMLInputElement | null>(null)
  const fontInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl)
      if (markUrl) URL.revokeObjectURL(markUrl)
      if (output) URL.revokeObjectURL(output.url)
    }
  }, [videoUrl, markUrl, output])

  /** 当前生效的水印位图（文字或图片），以及它相对视频的尺寸比例。 */
  const activeMark = useMemo(() => {
    if (mode === "text" && textMark && meta) {
      return {
        width: textMark.width,
        height: textMark.height,
        ratio: { width: textMark.width / meta.width, height: textMark.height / meta.height },
      }
    }
    if (mode === "image" && imageMark && meta) {
      // 图片水印按「占视频宽度的比例」缩放，比让用户填像素好用得多
      const width = Math.round(meta.width * imageScale)
      const height = Math.round((width * imageMark.height) / imageMark.width)
      return { width, height, ratio: { width: imageScale, height: height / meta.height } }
    }
    return null
  }, [mode, textMark, imageMark, imageScale, meta])

  const acceptVideo = async (next: File) => {
    if (!next.type.startsWith("video/") && !/\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(next.name)) {
      return toast.error("请选择视频文件")
    }
    const url = URL.createObjectURL(next)
    setVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return url
    })
    setFile(next)
    setOutput(null)
    setMeta(null)
  }

  const { dragging, dropTarget } = useFileDrop((files) => {
    const dropped = files[0]
    if (dropped) void acceptVideo(dropped)
  })

  const onVideoLoaded = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget
    if (!el.videoWidth) return
    setMeta({ width: el.videoWidth, height: el.videoHeight, duration: el.duration || 0 })
    setRange((prev) => ({ start: 0, end: Math.min(prev.end || 5, el.duration || 5) }))
  }

  const onMarkRendered = useCallback((result: RenderedWatermark | null) => {
    setTextMark(result)
    setMarkUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return result ? URL.createObjectURL(result.blob) : null
    })
  }, [])

  const acceptImageMark = async (next: File) => {
    const bitmap = await createImageBitmap(next).catch(() => null)
    if (!bitmap) return toast.error("这张图片读不出来")
    setImageMark({ file: next, width: bitmap.width, height: bitmap.height })
    bitmap.close()
    setMarkUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return URL.createObjectURL(next)
    })
    setMode("image")
  }

  /** 在预览画面上拖动水印 */
  const startDrag = (e: React.PointerEvent) => {
    if (!activeMark || !meta) return
    e.preventDefault()
    const stage = stageRef.current?.getBoundingClientRect()
    if (!stage) return
    const startX = e.clientX
    const startY = e.clientY
    const origin = { ...placement }
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / stage.width
      const dy = (ev.clientY - startY) / stage.height
      setPlacement({
        nx: Math.min(1 - activeMark.ratio.width, Math.max(0, origin.nx + dx)),
        ny: Math.min(1 - activeMark.ratio.height, Math.max(0, origin.ny + dy)),
      })
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  const estimate = useMemo(() => {
    if (!meta) return null
    return estimateEncodeSeconds(meta.width, meta.height, meta.duration)
  }, [meta])

  const run = async () => {
    if (!file || !meta) return toast.error("请先选择视频")
    const hasWatermark = mode !== "none" && !!activeMark
    if (!hasWatermark && !subtitleFile) return toast.error("请至少设置一种水印，或选择要烧录的字幕")
    // 没有字体就烧字幕，出来的是一整段空白——与其让用户跑完几分钟才发现，不如先拦住
    if (subtitleFile && !fontFile) {
      return toast.error("烧录字幕必须先选一个字体文件，否则字幕不会显示")
    }

    setWorking(true)
    setCancelling(false)
    setProgress(0)
    setOutput(null)
    setLogs([])
    try {
      const runtime = runtimeRef.current
      if (!runtime) throw new Error("本地处理引擎初始化失败")

      // 挂载进 FFmpeg 的辅助文件一律重命名成受控的安全文件名：
      // 原始文件名里的引号、冒号、逗号会把滤镜串解析坏，而滤镜串里必须写出这些路径。
      const extra: File[] = []
      let overlayFile: File | null = null
      if (hasWatermark && activeMark) {
        if (mode === "text" && textMark) {
          overlayFile = new File([textMark.blob], "overlay.png", { type: "image/png" })
        } else if (mode === "image" && imageMark) {
          // 图片水印先在 canvas 里缩到目标像素，省掉一道 scale 滤镜
          const bitmap = await createImageBitmap(imageMark.file)
          const canvas = document.createElement("canvas")
          canvas.width = activeMark.width
          canvas.height = activeMark.height
          const ctx = canvas.getContext("2d")
          if (!ctx) throw new Error("无法创建绘图上下文")
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
          bitmap.close()
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/png"))
          if (!blob) throw new Error("水印图片处理失败")
          overlayFile = new File([blob], "overlay.png", { type: "image/png" })
        }
      }
      if (overlayFile) extra.push(overlayFile)

      let subFile: File | null = null
      if (subtitleFile) {
        // 扩展名必须保留：libass 按它判断是 SRT 还是 ASS
        const ext = (subtitleFile.name.match(/\.(srt|ass|ssa|vtt)$/i)?.[1] ?? "srt").toLowerCase()
        subFile = new File([subtitleFile], `subtitle.${ext}`, { type: "text/plain" })
        extra.push(subFile)
      }
      let fnt: File | null = null
      if (fontFile) {
        const ext = (fontFile.name.match(/\.(ttf|otf|ttc)$/i)?.[1] ?? "ttf").toLowerCase()
        fnt = new File([fontFile], `font.${ext}`, { type: "font/ttf" })
        extra.push(fnt)
      }

      const result = await runtime.run(
        [file, ...extra],
        (inputPaths, workDir) => {
          let cursor = 1
          const overlayPath = overlayFile ? inputPaths[cursor++] : undefined
          const subtitlePath = subFile ? inputPaths[cursor++] : undefined
          const fontPath = fnt ? inputPaths[cursor++] : undefined
          // fontsdir 要的是目录；WORKERFS 的挂载点正好就是那个目录
          const fontsDir = fontPath ? fontPath.slice(0, fontPath.lastIndexOf("/")) : undefined
          const outputPath = `${workDir}/output.mp4`
          const built = buildOverlayCommand({
            videoPath: inputPaths[0],
            outputPath,
            overlayPath,
            placement,
            visible: limitTime ? range : null,
            subtitlePath,
            fontsDir,
            subtitleStyle: subStyle,
            quality,
          })
          filterRef.current = built.filterComplex
          return {
            passes: [{ args: built.args, label: "烧录到画面" }],
            outputPath,
            mimeType: "video/mp4",
          }
        },
        {
          onPhase: (next) => {
            setPhase(next)
            setProgress((cur) => Math.max(cur, next === "loading" ? 0.02 : 0.05))
          },
          onProgress: (value) => setProgress((cur) => Math.max(cur, value)),
        },
      )
      setLogs([`滤镜链：${filterRef.current}`, "", ...result.logs])
      const name = file.name.replace(/\.[^.]+$/, "")
      setOutput({
        blob: result.blob,
        url: URL.createObjectURL(result.blob),
        name: `${name}-watermarked.mp4`,
      })
      toast.success(`已完成，${formatSize(result.blob.size)}`)
    } catch (error) {
      if (error instanceof FFmpegTaskCancelledError) toast.info("已取消")
      else toast.error(error instanceof Error ? error.message : "处理失败，请重试")
    } finally {
      setWorking(false)
      setCancelling(false)
    }
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl p-2 sm:p-4 md:p-6">
        <header className="mb-3">
          <h1 className="text-xl font-bold sm:text-2xl">视频水印 / 字幕烧录</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            给视频打 logo、文字水印，或把字幕硬烧进画面。
            <span className="hidden md:inline">视频不上传，全部在你的浏览器里处理。</span>
          </p>
        </header>

        {/* 上传 */}
        <Card
          className="mb-4 flex cursor-pointer items-center justify-center gap-2 border-2 border-dashed p-4 text-center text-sm sm:p-6"
          onClick={() => videoInputRef.current?.click()}
        >
          <Upload className="size-4 text-muted-foreground" />
          {file ? (
            <span className="font-medium">
              {file.name} · {formatSize(file.size)}
              {meta ? ` · ${meta.width}×${meta.height} · ${formatDuration(meta.duration)}` : ""}
            </span>
          ) : (
            <span>把视频拖到这里，或点击选择</span>
          )}
          <input
            ref={videoInputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0]
              if (picked) void acceptVideo(picked)
              e.target.value = ""
            }}
          />
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,360px)_1fr]">
          {/* 左栏：设置 */}
          <div className="flex flex-col gap-4">
            <Card className="p-3">
              <Tabs value={mode} onValueChange={(v) => setMode(v as WatermarkMode)}>
                <TabsList className="mb-3 h-auto w-full flex-wrap">
                  <TabsTrigger value="text" className="flex-1">
                    <Type className="mr-1 size-3.5" />
                    文字
                  </TabsTrigger>
                  <TabsTrigger value="image" className="flex-1">
                    <ImageIcon className="mr-1 size-3.5" />
                    图片
                  </TabsTrigger>
                  <TabsTrigger value="none" className="flex-1">
                    不加水印
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="text" className="space-y-3">
                  <Input
                    value={textOptions.text}
                    onChange={(e) => setTextOptions((p) => ({ ...p, text: e.target.value }))}
                    placeholder="水印文字"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="mb-1 block text-xs">文字颜色</Label>
                      <input
                        type="color"
                        value={textOptions.color}
                        onChange={(e) => setTextOptions((p) => ({ ...p, color: e.target.value }))}
                        className="h-8 w-full cursor-pointer rounded border border-border bg-transparent"
                        aria-label="文字颜色"
                      />
                    </div>
                    <div>
                      <Label className="mb-1 block text-xs">描边颜色</Label>
                      <input
                        type="color"
                        value={textOptions.strokeColor}
                        onChange={(e) => setTextOptions((p) => ({ ...p, strokeColor: e.target.value }))}
                        className="h-8 w-full cursor-pointer rounded border border-border bg-transparent"
                        aria-label="描边颜色"
                      />
                    </div>
                  </div>
                  <div>
                    <Label className="mb-1 flex justify-between text-xs">
                      <span>字号</span>
                      <span className="font-mono">{Math.round(textOptions.fontSizeRatio * 100)}% 画面高</span>
                    </Label>
                    <Slider
                      value={[textOptions.fontSizeRatio]}
                      min={0.02}
                      max={0.2}
                      step={0.005}
                      onValueChange={([v]) => setTextOptions((p) => ({ ...p, fontSizeRatio: v }))}
                    />
                  </div>
                  <div>
                    <Label className="mb-1 flex justify-between text-xs">
                      <span>不透明度</span>
                      <span className="font-mono">{Math.round(textOptions.opacity * 100)}%</span>
                    </Label>
                    <Slider
                      value={[textOptions.opacity]}
                      min={0.1}
                      max={1}
                      step={0.05}
                      onValueChange={([v]) => setTextOptions((p) => ({ ...p, opacity: v }))}
                    />
                  </div>
                  <div>
                    <Label className="mb-1 flex justify-between text-xs">
                      <span>倾斜</span>
                      <span className="font-mono">{textOptions.rotation}°</span>
                    </Label>
                    <Slider
                      value={[textOptions.rotation]}
                      min={-45}
                      max={45}
                      step={1}
                      onValueChange={([v]) => setTextOptions((p) => ({ ...p, rotation: v }))}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    用你系统里的字体渲染成透明图片再合成，中文不会变方块
                  </p>
                </TabsContent>

                <TabsContent value="image" className="space-y-3">
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => imageInputRef.current?.click()}
                  >
                    <Upload className="mr-1 size-3.5" />
                    {imageMark ? imageMark.file.name.slice(0, 20) : "选择 logo（建议透明 PNG）"}
                  </Button>
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const picked = e.target.files?.[0]
                      e.target.value = ""
                      if (picked) void acceptImageMark(picked)
                    }}
                  />
                  <div>
                    <Label className="mb-1 flex justify-between text-xs">
                      <span>大小</span>
                      <span className="font-mono">{Math.round(imageScale * 100)}% 画面宽</span>
                    </Label>
                    <Slider
                      value={[imageScale]}
                      min={0.05}
                      max={0.6}
                      step={0.01}
                      onValueChange={([v]) => setImageScale(v)}
                    />
                  </div>
                </TabsContent>

                <TabsContent value="none">
                  <p className="text-xs text-muted-foreground">只烧录字幕，不加水印。</p>
                </TabsContent>
              </Tabs>
            </Card>

            {/* 位置与时间段 */}
            {mode !== "none" && (
              <Card className="p-3">
                <Label className="mb-2 block text-sm">位置</Label>
                <div className="mb-3 grid w-32 grid-cols-3 gap-1">
                  {ANCHORS.map((anchor) => (
                    <button
                      key={anchor.id}
                      type="button"
                      onClick={() =>
                        activeMark && setPlacement(anchorToPlacement(anchor.id, activeMark.ratio))
                      }
                      disabled={!activeMark}
                      className="aspect-square rounded border border-border text-xs hover:bg-muted disabled:opacity-40"
                      aria-label={anchor.id}
                    >
                      {anchor.label}
                    </button>
                  ))}
                </div>
                <p className="mb-3 text-xs text-muted-foreground">也可以直接在右侧画面上拖动</p>

                <div className="flex items-center justify-between gap-2">
                  <div>
                    <Label className="text-sm">只在某段时间显示</Label>
                    <p className="text-xs text-muted-foreground">比如片头露 5 秒</p>
                  </div>
                  <Switch checked={limitTime} onCheckedChange={setLimitTime} />
                </div>
                {limitTime && meta && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div>
                      <Label className="mb-1 block text-xs">起（秒）</Label>
                      <Input
                        type="number"
                        inputMode="decimal"
                        value={range.start}
                        min={0}
                        max={meta.duration}
                        onChange={(e) => setRange((p) => ({ ...p, start: Number(e.target.value) }))}
                      />
                    </div>
                    <div>
                      <Label className="mb-1 block text-xs">止（秒）</Label>
                      <Input
                        type="number"
                        inputMode="decimal"
                        value={range.end}
                        min={0}
                        max={meta.duration}
                        onChange={(e) => setRange((p) => ({ ...p, end: Number(e.target.value) }))}
                      />
                    </div>
                  </div>
                )}
              </Card>
            )}

            {/* 硬字幕 */}
            <Card className="p-3">
              <div className="mb-2 flex items-center gap-2">
                <Captions className="size-4 text-muted-foreground" />
                <Label className="text-sm">硬字幕（可选）</Label>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mb-2 w-full"
                onClick={() => subInputRef.current?.click()}
              >
                {subtitleFile ? subtitleFile.name.slice(0, 24) : "选择 SRT / ASS 字幕"}
              </Button>
              <input
                ref={subInputRef}
                type="file"
                accept=".srt,.ass,.ssa,.vtt"
                className="hidden"
                onChange={(e) => {
                  const picked = e.target.files?.[0]
                  e.target.value = ""
                  if (picked) setSubtitleFile(picked)
                }}
              />
              {subtitleFile && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mb-2 w-full"
                    onClick={() => fontInputRef.current?.click()}
                  >
                    {fontFile ? fontFile.name.slice(0, 24) : "选择中文字体文件（.ttf/.otf）"}
                  </Button>
                  <input
                    ref={fontInputRef}
                    type="file"
                    accept=".ttf,.otf,.ttc"
                    className="hidden"
                    onChange={async (e) => {
                      const picked = e.target.files?.[0]
                      e.target.value = ""
                      if (!picked) return
                      setFontFile(picked)
                      // 必须把字体的真实家族名写进 force_style：处理引擎没有 fontconfig，
                      // libass 只能按家族名在已加载的字体里匹配，匹配不上就一个字都不渲染。
                      const family = await readFontFamilyName(picked).catch(() => null)
                      if (family) {
                        setSubStyle((p) => ({ ...p, fontName: family }))
                      } else {
                        setSubStyle((p) => ({ ...p, fontName: undefined }))
                        toast.warning("没能读出这个字体的名称，字幕可能不显示，建议换一个 ttf/otf")
                      }
                    }}
                  />
                  {fontFile ? (
                    <div className="mb-2">
                      <Label className="mb-1 block text-xs">字体名（自动从文件里读出，可改）</Label>
                      <Input
                        value={subStyle.fontName ?? ""}
                        onChange={(e) => setSubStyle((p) => ({ ...p, fontName: e.target.value }))}
                        placeholder="例如 Heiti TC"
                        className="h-8"
                      />
                    </div>
                  ) : (
                    <p className="mb-2 flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                      <Info className="mt-0.5 size-3.5 shrink-0" />
                      处理引擎里不含任何字体，<b>必须自带字体文件</b>，否则字幕一个字都不会显示。
                      macOS 的字体在 /System/Library/Fonts，Windows 在 C:\Windows\Fonts。
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="mb-1 flex justify-between text-xs">
                        <span>字号</span>
                        <span className="font-mono">{subStyle.fontSize}</span>
                      </Label>
                      <Slider
                        value={[subStyle.fontSize]}
                        min={12}
                        max={60}
                        step={1}
                        onValueChange={([v]) => setSubStyle((p) => ({ ...p, fontSize: v }))}
                      />
                    </div>
                    <div>
                      <Label className="mb-1 flex justify-between text-xs">
                        <span>底边距</span>
                        <span className="font-mono">{subStyle.marginV}</span>
                      </Label>
                      <Slider
                        value={[subStyle.marginV]}
                        min={0}
                        max={160}
                        step={5}
                        onValueChange={([v]) => setSubStyle((p) => ({ ...p, marginV: v }))}
                      />
                    </div>
                    <div>
                      <Label className="mb-1 block text-xs">字幕颜色</Label>
                      <input
                        type="color"
                        value={subStyle.primaryColor}
                        onChange={(e) => setSubStyle((p) => ({ ...p, primaryColor: e.target.value }))}
                        className="h-8 w-full cursor-pointer rounded border border-border bg-transparent"
                        aria-label="字幕颜色"
                      />
                    </div>
                    <div>
                      <Label className="mb-1 block text-xs">描边颜色</Label>
                      <input
                        type="color"
                        value={subStyle.outlineColor}
                        onChange={(e) => setSubStyle((p) => ({ ...p, outlineColor: e.target.value }))}
                        className="h-8 w-full cursor-pointer rounded border border-border bg-transparent"
                        aria-label="字幕描边颜色"
                      />
                    </div>
                  </div>
                  <p className="mt-2 flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <Info className="mt-0.5 size-3.5 shrink-0" />
                    硬字幕烧进画面后就取不下来了，样式以导出结果为准（预览里不显示）。
                  </p>
                </>
              )}
            </Card>

            {/* 画质与执行 */}
            <Card className="p-3">
              <Label className="mb-2 block text-sm">画质</Label>
              <div className="mb-3 flex flex-wrap gap-2">
                {(Object.keys(VIDEO_QUALITY_PROFILES) as VideoQuality[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setQuality(key)}
                    className={cn(
                      "rounded border px-2 py-1 text-xs transition",
                      quality === key ? "border-primary bg-primary/10" : "border-border",
                    )}
                    title={VIDEO_QUALITY_PROFILES[key].hint}
                  >
                    {VIDEO_QUALITY_PROFILES[key].label}
                  </button>
                ))}
              </div>
              {estimate !== null && (
                <p className="mb-2 text-xs text-muted-foreground">
                  水印和字幕都必须逐帧重编码。这段视频预计需要 <b>{formatDuration(estimate)}</b> 左右，
                  过程中可以随时取消。
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={run} disabled={working || !file}>
                  {working ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Play className="mr-1 size-4" />}
                  {working ? "处理中…" : "开始烧录"}
                </Button>
                {working && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setCancelling(true)
                      runtimeRef.current?.cancel()
                    }}
                    disabled={cancelling}
                  >
                    {cancelling ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Square className="mr-1 size-4" />}
                    {cancelling ? "取消中…" : "取消"}
                  </Button>
                )}
              </div>
              {working && (
                <div className="mt-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${Math.round(progress * 100)}%` }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {cancelling ? "正在取消…" : PHASE_TEXT[phase]}（{Math.round(progress * 100)}%）
                  </p>
                </div>
              )}
            </Card>
          </div>

          {/* 右栏：预览 */}
          <Card className="p-3">
            {!videoUrl ? (
              <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
                选择视频后在这里预览与定位水印
              </div>
            ) : (
              <>
                <div ref={stageRef} className="relative overflow-hidden rounded bg-black">
                  {/* biome-ignore lint/a11y/useMediaCaption: 用户本地视频没有可挂载的字幕轨 */}
                  <video
                    src={videoUrl}
                    controls
                    playsInline
                    onLoadedMetadata={onVideoLoaded}
                    className="block max-h-[60vh] w-full"
                  />
                  {mode !== "none" && markUrl && activeMark && (
                    <div
                      onPointerDown={startDrag}
                      className="absolute cursor-move touch-none outline outline-1 outline-dashed outline-white/60"
                      style={{
                        left: `${placement.nx * 100}%`,
                        top: `${placement.ny * 100}%`,
                        width: `${activeMark.ratio.width * 100}%`,
                        height: `${activeMark.ratio.height * 100}%`,
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={markUrl}
                        alt="水印预览"
                        className="pointer-events-none h-full w-full object-fill"
                        draggable={false}
                      />
                    </div>
                  )}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  预览里的水印位置与导出结果一致（同一张图片，同一套坐标）。
                </p>

                {logs.length > 0 && (
                  <details className="mt-3 text-xs">
                    <summary className="cursor-pointer text-muted-foreground">
                      处理日志（字幕或字体没生效时看这里）
                    </summary>
                    <pre className="mt-2 max-h-48 overflow-auto rounded bg-muted p-2 text-[11px] leading-4">
                      {logs.join("\n")}
                    </pre>
                  </details>
                )}

                {output && (
                  <div className="mt-3 border-t border-border pt-3">
                    <Label className="mb-2 block text-sm">处理结果 · {formatSize(output.blob.size)}</Label>
                    {/* biome-ignore lint/a11y/useMediaCaption: 输出是用户自己的视频，无字幕轨 */}
                    <video src={output.url} controls playsInline className="mb-2 block max-h-[40vh] w-full rounded" />
                    <Button onClick={() => saveAs(output.blob, output.name)}>
                      <Download className="mr-1 size-4" />
                      下载
                    </Button>
                  </div>
                )}
              </>
            )}
          </Card>
        </div>

        {/* 文字水印渲染器：不渲染 DOM，只在参数变化时产出 PNG */}
        {meta && mode === "text" && (
          <TextWatermarkCanvas options={textOptions} videoHeight={meta.height} onRender={onMarkRendered} />
        )}
      </div>
      <FileDropOverlay show={dragging} target={dropTarget}>
        松开即可打开视频
      </FileDropOverlay>
    </div>
  )
}
