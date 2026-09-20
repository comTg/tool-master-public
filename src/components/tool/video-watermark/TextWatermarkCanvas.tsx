"use client"
// 文字水印渲染器：把一段文字画成透明底 PNG。
//
// **这一份 PNG 同时是预览层和 FFmpeg 的 overlay 输入**——所见即所得不是额外做的，
// 是这个设计自带的。之所以不用 FFmpeg 的 drawtext：wasm 文件系统里没有任何字体，
// 渲染中文得先塞一个几 MB 的 CJK 字体进去；而 canvas 直接就能用用户系统里的字体。
//
// 按视频的**原始分辨率**渲染，这样 overlay 时 1:1 贴上去，不需要再挂一道 scale 滤镜
// （scale 会再糊一层，字的边缘尤其明显）。

import { useEffect, useRef } from "react"

export interface TextWatermarkOptions {
  text: string
  /** CSS font-family 串，直接吃用户系统字体 */
  fontFamily: string
  /** 字号占视频高度的比例，这样换个分辨率的视频观感一致 */
  fontSizeRatio: number
  color: string
  strokeColor: string
  /** 描边宽度占字号的比例 */
  strokeRatio: number
  opacity: number
  /** 逆时针角度 */
  rotation: number
  shadow: boolean
}

export const DEFAULT_TEXT_WATERMARK: TextWatermarkOptions = {
  text: "样例水印",
  fontFamily: 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif',
  fontSizeRatio: 0.06,
  color: "#ffffff",
  strokeColor: "#000000",
  strokeRatio: 0.06,
  opacity: 0.85,
  rotation: 0,
  shadow: true,
}

export interface RenderedWatermark {
  blob: Blob
  width: number
  height: number
}

/** 同步把文字画到一个新建的 canvas 上并导出 PNG。旋转时画布按旋转后的包围盒放大。 */
export async function renderTextWatermark(
  options: TextWatermarkOptions,
  videoHeight: number,
): Promise<RenderedWatermark | null> {
  const text = options.text.trim()
  if (!text || videoHeight <= 0) return null

  const fontSize = Math.max(8, Math.round(videoHeight * options.fontSizeRatio))
  const stroke = Math.max(0, fontSize * options.strokeRatio)
  const font = `${fontSize}px ${options.fontFamily}`

  const measureCtx = document.createElement("canvas").getContext("2d")
  if (!measureCtx) return null
  measureCtx.font = font
  const metrics = measureCtx.measureText(text)
  // 用 actualBoundingBox 而不是 fontSize 估高度：中英文混排时这个准得多
  const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.8
  const descent = metrics.actualBoundingBoxDescent || fontSize * 0.25
  const pad = Math.ceil(stroke + (options.shadow ? fontSize * 0.12 : 0) + 2)
  const textW = Math.ceil(metrics.width) + pad * 2
  const textH = Math.ceil(ascent + descent) + pad * 2

  // 旋转后的包围盒
  const rad = (options.rotation * Math.PI) / 180
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  const width = Math.max(1, Math.ceil(textW * cos + textH * sin))
  const height = Math.max(1, Math.ceil(textW * sin + textH * cos))

  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) return null

  ctx.translate(width / 2, height / 2)
  ctx.rotate(-rad) // canvas 的正角是顺时针，这里取负以对齐「逆时针为正」的习惯
  ctx.font = font
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.globalAlpha = Math.min(1, Math.max(0, options.opacity))
  if (options.shadow) {
    ctx.shadowColor = "rgba(0,0,0,0.55)"
    ctx.shadowBlur = fontSize * 0.12
    ctx.shadowOffsetY = fontSize * 0.04
  }
  if (stroke > 0) {
    ctx.lineWidth = stroke
    ctx.lineJoin = "round"
    ctx.strokeStyle = options.strokeColor
    ctx.strokeText(text, 0, 0)
  }
  // 描边已经带过阴影了，填充时关掉，否则字心会发灰
  ctx.shadowColor = "transparent"
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0
  ctx.fillStyle = options.color
  ctx.fillText(text, 0, 0)

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), "image/png")
  })
  return blob ? { blob, width, height } : null
}

/**
 * 参数一变就重渲染，并把结果交给父组件。
 * 自身不渲染任何 DOM——预览用的是父组件拿到的 blob。
 */
export function TextWatermarkCanvas({
  options,
  videoHeight,
  onRender,
  debounceMs = 180,
}: {
  options: TextWatermarkOptions
  videoHeight: number
  onRender: (result: RenderedWatermark | null) => void
  debounceMs?: number
}) {
  const onRenderRef = useRef(onRender)
  onRenderRef.current = onRender

  useEffect(() => {
    let cancelled = false
    // 拖滑杆时每帧重绘没有意义，节流一下；停手后立刻出图
    const timer = setTimeout(() => {
      void renderTextWatermark(options, videoHeight).then((result) => {
        if (!cancelled) onRenderRef.current(result)
      })
    }, debounceMs)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [options, videoHeight, debounceMs])

  return null
}
