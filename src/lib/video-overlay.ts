// 视频水印 / 硬字幕烧录的参数构造：纯函数，不碰 FFmpeg 运行时。
//
// 一个关键设计选择：**文字水印不走 `drawtext` 滤镜，走「canvas 渲染成透明 PNG + overlay」。**
// 理由是 wasm 的虚拟文件系统里没有任何字体，`drawtext` 要渲染中文就必须先把一个几 MB 的
// CJK 字体塞进 FS，既拖慢加载又与「大文件一律由 pnpm assets 生成、不进 git」的仓库约定冲突。
// 用 canvas 渲染则直接吃用户系统里的中文字体，描边/阴影/渐变随便做，而且同一份 PNG
// 既当预览层又当 overlay 输入——所见即所得是白送的。
//
// 硬字幕没法这么绕：几百条字幕逐句 overlay 会让滤镜链爆炸，必须用 `subtitles` 滤镜
// （libass）。字体问题因此绕不开，v1 让用户自选本地字体文件上传，配 fontsdir + force_style。
//
// 已实测该 core 带 --enable-libass --enable-libfreetype --enable-libfribidi，
// 不需要换 core（见 docs/tools-p4-plan.md §5.3）。

import { VIDEO_QUALITY_PROFILES, type VideoQuality } from "./media-video"

export type OverlayAnchor =
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "center"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right"

/** 水印在画面中的归一化位置（左上角，相对视频宽高，0~1）。 */
export interface OverlayPlacement {
  nx: number
  ny: number
}

export interface TimeRange {
  /** 秒 */
  start: number
  end: number
}

export interface SubtitleStyle {
  /** 字号，按 1080p 基准的磅值（libass 会按分辨率缩放） */
  fontSize: number
  /** #RRGGBB */
  primaryColor: string
  outlineColor: string
  outlineWidth: number
  /** 距底部的边距（像素） */
  marginV: number
  /** 字体名，需与上传字体文件内部的家族名一致；留空则用 fontsdir 里的第一个字体 */
  fontName?: string
  bold: boolean
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  fontSize: 28,
  primaryColor: "#ffffff",
  outlineColor: "#000000",
  outlineWidth: 2,
  marginV: 30,
  bold: false,
}

export interface BuildOverlayArgsInput {
  videoPath: string
  outputPath: string
  /** 水印 PNG 的路径；没有水印时省略 */
  overlayPath?: string
  placement?: OverlayPlacement
  /** 水印只在这段时间显示；省略表示全程 */
  visible?: TimeRange | null
  /** 字幕文件路径；没有硬字幕时省略 */
  subtitlePath?: string
  /** 字体所在目录（WORKERFS 的挂载点）；没有则用 libass 内置回退 */
  fontsDir?: string
  subtitleStyle?: SubtitleStyle
  quality: VideoQuality
}

/**
 * FFmpeg 滤镜参数值的转义。
 *
 * 滤镜串要过三层解析：滤镜图（`,;[]` 分隔）→ 滤镜参数（`:` 分隔、`'` 引用）→ 值本身。
 * 所以值里的反斜杠、单引号、冒号都得转义。本项目实际把字幕/字体都重命名成受控的
 * 安全文件名再挂载（见 video-watermark 页面），这个函数是第二道防线。
 */
export function escapeFilterValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/:/g, "\\:")
}

/** #RRGGBB → ASS 的 &HBBGGRR（注意 ASS 是 BGR 顺序，写成 RGB 会得到互补色）。 */
export function hexToAssColor(hex: string): string {
  const normalized = hex.trim().replace(/^#/, "")
  const expanded =
    normalized.length === 3
      ? normalized
          .split("")
          .map((ch) => ch.repeat(2))
          .join("")
      : normalized
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return "&H00FFFFFF"
  const r = expanded.slice(0, 2)
  const g = expanded.slice(2, 4)
  const b = expanded.slice(4, 6)
  return `&H00${b}${g}${r}`.toUpperCase()
}

/** 九宫格 → 归一化左上角坐标。需要水印与视频的尺寸比例才能把右/下对齐算准。 */
export function anchorToPlacement(
  anchor: OverlayAnchor,
  overlayRatio: { width: number; height: number },
  margin = 0.03,
): OverlayPlacement {
  const nx = anchor.endsWith("left")
    ? margin
    : anchor.endsWith("right")
      ? 1 - margin - overlayRatio.width
      : (1 - overlayRatio.width) / 2
  const ny = anchor.startsWith("top")
    ? margin
    : anchor.startsWith("bottom")
      ? 1 - margin - overlayRatio.height
      : (1 - overlayRatio.height) / 2
  return { nx: clamp01(nx), ny: clamp01(ny) }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/** 归一化坐标 → overlay 的 x:y 表达式。W/H 是主画面尺寸，由 FFmpeg 在运行时代入。 */
export function placementToExpr(placement: OverlayPlacement): { x: string; y: string } {
  return {
    x: `W*${placement.nx.toFixed(5)}`,
    y: `H*${placement.ny.toFixed(5)}`,
  }
}

/** 时间段 → overlay 的 enable 表达式。成本几乎为零，但「只在片头露 5 秒」很常用。 */
export function timeRangeToEnable(range: TimeRange | null | undefined): string | null {
  if (!range) return null
  const start = Math.max(0, range.start)
  const end = Math.max(start + 0.05, range.end)
  return `between(t,${start.toFixed(2)},${end.toFixed(2)})`
}

/** 拼 subtitles 滤镜。force_style 内部用逗号分隔，所以整体必须用单引号包住。 */
export function buildSubtitlesFilter(
  subtitlePath: string,
  style: SubtitleStyle,
  fontsDir?: string,
): string {
  const parts = [`filename='${escapeFilterValue(subtitlePath)}'`]
  if (fontsDir) parts.push(`fontsdir='${escapeFilterValue(fontsDir)}'`)
  const styles = [
    `FontSize=${Math.round(style.fontSize)}`,
    `PrimaryColour=${hexToAssColor(style.primaryColor)}`,
    `OutlineColour=${hexToAssColor(style.outlineColor)}`,
    "BorderStyle=1",
    `Outline=${style.outlineWidth}`,
    "Shadow=0",
    "Alignment=2",
    `MarginV=${Math.round(style.marginV)}`,
    `Bold=${style.bold ? -1 : 0}`,
  ]
  if (style.fontName?.trim()) styles.unshift(`FontName=${style.fontName.trim()}`)
  parts.push(`force_style='${styles.join(",")}'`)
  return `subtitles=${parts.join(":")}`
}

export interface BuiltOverlayCommand {
  args: string[]
  /** 给 UI 展示的滤镜串，出问题时用户能自己看出是哪一步 */
  filterComplex: string
}

/**
 * 构造一条完整的烧录命令。
 * 输出固定为 H.264 + AAC 的 MP4——overlay / subtitles 都必须重编码，没有无损路径。
 */
export function buildOverlayCommand(input: BuildOverlayArgsInput): BuiltOverlayCommand {
  const {
    videoPath,
    outputPath,
    overlayPath,
    placement,
    visible,
    subtitlePath,
    fontsDir,
    subtitleStyle = DEFAULT_SUBTITLE_STYLE,
    quality,
  } = input
  if (!overlayPath && !subtitlePath) throw new Error("请至少选择一种水印或字幕")

  const chain: string[] = []
  let current = "[0:v]"

  if (overlayPath) {
    const expr = placementToExpr(placement ?? { nx: 0.03, ny: 0.03 })
    const enable = timeRangeToEnable(visible)
    // format=auto 保住 overlay 的 alpha；不写的话某些源会把透明区渲染成黑块
    const overlayArgs = [`x=${expr.x}`, `y=${expr.y}`, "format=auto"]
    if (enable) overlayArgs.push(`enable='${enable}'`)
    chain.push(`${current}[1:v]overlay=${overlayArgs.join(":")}[vwm]`)
    current = "[vwm]"
  }

  if (subtitlePath) {
    chain.push(`${current}${buildSubtitlesFilter(subtitlePath, subtitleStyle, fontsDir)}[vsub]`)
    current = "[vsub]"
  }

  // 末端统一命名成 [vout]，-map 才好写
  const filterComplex = `${chain.join(";")};${current}null[vout]`
  const profile = VIDEO_QUALITY_PROFILES[quality]

  const args = ["-i", videoPath]
  if (overlayPath) args.push("-i", overlayPath)
  args.push(
    "-filter_complex",
    filterComplex,
    "-map",
    "[vout]",
    // 有些源没有音轨，末尾的 ? 让它不报错
    "-map",
    "0:a:0?",
    "-map_metadata",
    "-1",
    "-c:v",
    "libx264",
    // WASM 单线程，编码速度是唯一瓶颈，固定用最快预设
    "-preset",
    "ultrafast",
    "-crf",
    String(profile.crf),
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-sn",
    "-dn",
    "-movflags",
    "+faststart",
    outputPath,
  )
  return { args, filterComplex }
}

/**
 * 粗略估计 WASM 单线程 libx264 的耗时，用来在开跑前给用户一个心理预期。
 * 经验系数：ultrafast 下大约「每百万像素每秒画面 ≈ 0.9 秒」，长视频务必提示可取消。
 */
export function estimateEncodeSeconds(width: number, height: number, durationSec: number): number {
  const megaPixels = (width * height) / 1_000_000
  return Math.max(3, Math.round(durationSec * megaPixels * 0.9))
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const m = Math.floor(total / 60)
  const s = total % 60
  if (m < 60) return `${m}:${String(s).padStart(2, "0")}`
  const h = Math.floor(m / 60)
  return `${h}:${String(m % 60).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}
