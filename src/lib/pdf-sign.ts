// PDF 手写签章：把签名 / 印章图片画到 PDF 页面上。全程浏览器本地完成，文件不上传。
//
// **这不是数字签名。** 本模块做的是「视觉签章」——把一张图画到页面上，
// 和你打印出来手签再扫描进去是同一性质的东西。它没有 PAdES / PKI 那套
// 不可抵赖性与防篡改校验，任何人都能用同样的方式再画一个。混淆这两者是
// 这类工具最严重的误导，所以 UI 上必须写清楚，这里也记一笔。
//
// 坐标换算（含页面 /Rotate）全部委托给 pdf-geometry，不在这里重复一份。

import { PDFDocument, degrees } from "pdf-lib"
import { placeOnPage, readPageGeometry, type NormalizedRect } from "./pdf-geometry"

export type SignatureSource = "draw" | "upload" | "text"

/** 一枚可重复使用的签章素材。三种来源最终都归一成透明底 PNG。 */
export interface SignatureAsset {
  id: string
  /** 透明底 PNG 字节 */
  bytes: Uint8Array
  /** 原始像素尺寸，用来保持宽高比 */
  width: number
  height: number
  source: SignatureSource
  label: string
}

/** 一次放置：哪个素材、放到哪一页的什么位置。坐标是归一化的视觉坐标。 */
export interface SignaturePlacement extends NormalizedRect {
  id: string
  assetId: string
  /** 0 基页码 */
  pageIndex: number
  /** 0~1 */
  opacity: number
  /** 用户额外旋转（度，逆时针）。绕矩形中心转，不是绕角。 */
  rotation: number
}

export interface PdfSignResult {
  bytes: Uint8Array
  pageCount: number
  placedCount: number
}

/** 逆时针旋转一个向量。角度用度。 */
function rotateVec(x: number, y: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return [x * cos - y * sin, x * sin + y * cos]
}

/**
 * 把签章写进 PDF。
 *
 * 用户的额外旋转要绕**矩形中心**转，但 pdf-lib 只能绕锚点 (x,y) 转，所以要反推锚点：
 *   C = 锚点₀ + Rot(R)·(w/2, h/2)        ← 只做页面补偿时图像中心落在哪
 *   锚点 = C − Rot(R+θ)·(w/2, h/2)        ← 想让中心仍落在 C，锚点该退到哪
 * 少了这一步，稍微转一点角度签章就会甩出原位置——在预览里对、导出后错。
 */
export async function applySignatures(
  source: ArrayBuffer,
  assets: SignatureAsset[],
  placements: SignaturePlacement[],
): Promise<PdfSignResult> {
  if (placements.length === 0) throw new Error("还没有放置任何签名或印章")
  const doc = await PDFDocument.load(source)
  const pages = doc.getPages()

  // 同一枚签章可能盖很多页，图片只嵌一次，否则文件会成倍变大
  const embedded = new Map<string, Awaited<ReturnType<typeof doc.embedPng>>>()
  for (const asset of assets) {
    if (!placements.some((it) => it.assetId === asset.id)) continue
    embedded.set(asset.id, await doc.embedPng(asset.bytes))
  }

  let placed = 0
  for (const placement of placements) {
    const page = pages[placement.pageIndex]
    const image = embedded.get(placement.assetId)
    if (!page || !image) continue
    const { box, rotation } = readPageGeometry(page)
    const rect = placeOnPage(box, rotation, placement)

    const halfW = rect.width / 2
    const halfH = rect.height / 2
    const [cx, cy] = rotateVec(halfW, halfH, rect.rotate)
    const centerX = rect.x + cx
    const centerY = rect.y + cy
    const total = rect.rotate + placement.rotation
    const [ax, ay] = rotateVec(halfW, halfH, total)

    page.drawImage(image, {
      x: centerX - ax,
      y: centerY - ay,
      width: rect.width,
      height: rect.height,
      rotate: degrees(total),
      opacity: Math.min(1, Math.max(0, placement.opacity)),
    })
    placed += 1
  }

  if (placed === 0) throw new Error("没有任何签章被写入，请检查页码是否有效")
  const bytes = await doc.save()
  return { bytes, pageCount: pages.length, placedCount: placed }
}

/**
 * 把画板/上传来的图片归一成透明底 PNG，并顺便裁掉四周的空白。
 * 裁白边很关键：手写画板通常比签名本身大一圈，不裁的话用户放置时
 * 看到的框和实际墨迹对不上，位置怎么调都别扭。
 */
export async function normalizeSignatureImage(
  blob: Blob,
  { trim = true, maxSize = 1200 }: { trim?: boolean; maxSize?: number } = {},
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement("canvas")
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx) throw new Error("无法创建绘图上下文")
    ctx.drawImage(bitmap, 0, 0)

    let sx = 0
    let sy = 0
    let sw = bitmap.width
    let sh = bitmap.height
    if (trim) {
      const box = findOpaqueBounds(ctx.getImageData(0, 0, canvas.width, canvas.height))
      if (!box) throw new Error("这张图片是全透明的，没有可用的签名内容")
      // 留 2px 余量，避免把笔画最外侧的抗锯齿像素切掉
      sx = Math.max(0, box.x0 - 2)
      sy = Math.max(0, box.y0 - 2)
      sw = Math.min(bitmap.width - sx, box.x1 - box.x0 + 5)
      sh = Math.min(bitmap.height - sy, box.y1 - box.y0 + 5)
    }

    const scale = Math.min(1, maxSize / Math.max(sw, sh))
    const outW = Math.max(1, Math.round(sw * scale))
    const outH = Math.max(1, Math.round(sh * scale))
    const out = document.createElement("canvas")
    out.width = outW
    out.height = outH
    const outCtx = out.getContext("2d")
    if (!outCtx) throw new Error("无法创建绘图上下文")
    outCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, outW, outH)

    const png = await new Promise<Blob | null>((resolve) => {
      out.toBlob((b) => resolve(b), "image/png")
    })
    if (!png) throw new Error("签名图片编码失败")
    return { bytes: new Uint8Array(await png.arrayBuffer()), width: outW, height: outH }
  } finally {
    bitmap.close()
  }
}

/** 找出非透明像素的包围盒。alpha 阈值取 8，挡掉几乎看不见的杂点。 */
function findOpaqueBounds(data: ImageData): { x0: number; y0: number; x1: number; y1: number } | null {
  const { width, height, data: px } = data
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (px[(y * width + x) * 4 + 3] <= 8) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 }
}

/** 常见的手写体候选。用系统已装字体渲染，不额外下载几 MB 的字体文件。 */
export const HANDWRITING_FONTS = [
  { label: "楷体", css: '"Kaiti SC", "STKaiti", KaiTi, "楷体", serif' },
  { label: "行楷", css: '"Xingkai SC", "STXingkai", "华文行楷", cursive' },
  { label: "手写英文", css: '"Snell Roundhand", "Brush Script MT", "Segoe Script", cursive' },
  { label: "宋体", css: '"Songti SC", "STSong", SimSun, "宋体", serif' },
  { label: "系统默认", css: "system-ui, sans-serif" },
] as const

/** 把一段文字渲染成透明底 PNG（吃用户系统里的字体，不带任何字体文件）。 */
export async function renderTextSignature(
  text: string,
  { fontCss, color = "#0b1f3a", fontSize = 120 }: { fontCss: string; color?: string; fontSize?: number },
): Promise<Blob> {
  const value = text.trim()
  if (!value) throw new Error("请输入签名文字")
  const measure = document.createElement("canvas").getContext("2d")
  if (!measure) throw new Error("无法创建绘图上下文")
  measure.font = `${fontSize}px ${fontCss}`
  const metrics = measure.measureText(value)
  const pad = Math.round(fontSize * 0.25)
  const width = Math.ceil(metrics.width) + pad * 2
  const height = Math.ceil(fontSize * 1.5) + pad * 2

  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("无法创建绘图上下文")
  ctx.font = `${fontSize}px ${fontCss}`
  ctx.fillStyle = color
  ctx.textBaseline = "middle"
  ctx.fillText(value, pad, height / 2)

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), "image/png")
  })
  if (!blob) throw new Error("签名渲染失败")
  return blob
}
