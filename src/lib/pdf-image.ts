// PDF ↔ 图片互转：与框架无关的纯逻辑。
// PDF→图片用 pdfjs-dist 渲染每页到 canvas 导出 PNG/JPEG；图片→PDF 用 pdf-lib 逐张嵌入。
// 全程在浏览器本地完成，文件不上传。

import { PDFDocument } from "pdf-lib"
import { getPdfjs } from "./pdf-thumbnail"

export type ImageFormat = "png" | "jpeg"

// 单边最大像素，防止超大页面 * 高 DPI 撑爆内存导致标签页崩溃。
const MAX_DIMENSION = 5000

export interface RenderedPage {
  name: string
  blob: Blob
  width: number
  height: number
}

export interface RenderOptions {
  format: ImageFormat
  dpi: number // 72 / 150 / 300
  quality?: number // JPEG 质量 0-1
  pageNumbers?: number[] // 只渲染指定的 1 基页码；省略表示全部页面
  onProgress?: (done: number, total: number) => void
}

/** 将 PDF 每页渲染为图片。注意：getDocument 会转移传入的 ArrayBuffer，调用方应传独立副本。 */
export async function renderPdfToImages(
  bytes: ArrayBuffer,
  { format, dpi, quality = 0.92, pageNumbers, onProgress }: RenderOptions,
): Promise<RenderedPage[]> {
  const pdfjs = await getPdfjs()
  const loadingTask = pdfjs.getDocument({ data: bytes })
  const doc = await loadingTask.promise
  const pages: RenderedPage[] = []
  const pad = String(doc.numPages).length
  // 默认整本渲染；传了 pageNumbers 就只渲染这几页（例如只对扫描页做 OCR，不必整本重绘）
  const targets =
    pageNumbers && pageNumbers.length > 0
      ? pageNumbers.filter((page) => page >= 1 && page <= doc.numPages)
      : Array.from({ length: doc.numPages }, (_, index) => index + 1)

  try {
    for (const [order, i] of targets.entries()) {
      const page = await doc.getPage(i)
      try {
        const base = page.getViewport({ scale: 1 })
        let scale = dpi / 72
        // 按最大边像素上限收敛缩放系数
        const longest = Math.max(base.width, base.height) * scale
        if (longest > MAX_DIMENSION) scale *= MAX_DIMENSION / longest
        const viewport = page.getViewport({ scale })

        const canvas = document.createElement("canvas")
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const ctx = canvas.getContext("2d")
        if (!ctx) throw new Error("无法创建绘图上下文")
        // JPEG 无透明通道，先铺白底避免透明区域变黑
        if (format === "jpeg") {
          ctx.fillStyle = "#ffffff"
          ctx.fillRect(0, 0, canvas.width, canvas.height)
        }

        await page.render({ canvas, viewport }).promise

        const mime = format === "jpeg" ? "image/jpeg" : "image/png"
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error("图片编码失败"))),
            mime,
            format === "jpeg" ? quality : undefined,
          )
        })

        const ext = format === "jpeg" ? "jpg" : "png"
        pages.push({
          name: `page-${String(i).padStart(pad, "0")}.${ext}`,
          blob,
          width: canvas.width,
          height: canvas.height,
        })
      } finally {
        page.cleanup()
      }
      onProgress?.(order + 1, targets.length)
    }
  } finally {
    void doc.cleanup()
    await loadingTask.destroy()
  }

  return pages
}

export type PageSizeMode = "original" | "a4"

const A4 = { width: 595.28, height: 841.89 } // pt
const A4_MARGIN = 24

// 将任意图片文件转为 pdf-lib 可直接嵌入的 jpg/png 字节。
async function toEmbeddable(
  file: File,
): Promise<{ kind: "jpg" | "png"; bytes: ArrayBuffer }> {
  if (/jpe?g/i.test(file.type) || /\.jpe?g$/i.test(file.name)) {
    return { kind: "jpg", bytes: await file.arrayBuffer() }
  }
  if (/png/i.test(file.type) || /\.png$/i.test(file.name)) {
    return { kind: "png", bytes: await file.arrayBuffer() }
  }
  // 其他格式（webp/avif 等）经 canvas 重编码为 png
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement("canvas")
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("无法创建绘图上下文")
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("图片编码失败"))), "image/png")
  })
  return { kind: "png", bytes: await blob.arrayBuffer() }
}

export interface ImagesToPdfOptions {
  pageSize: PageSizeMode
  onProgress?: (done: number, total: number) => void
}

/** 将多张图片按顺序合成为 PDF，每张一页。 */
export async function imagesToPdf(
  files: File[],
  { pageSize, onProgress }: ImagesToPdfOptions,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()

  for (let i = 0; i < files.length; i++) {
    const { kind, bytes } = await toEmbeddable(files[i])
    const image = kind === "jpg" ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes)

    if (pageSize === "original") {
      const page = pdf.addPage([image.width, image.height])
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height })
    } else {
      const page = pdf.addPage([A4.width, A4.height])
      const maxW = A4.width - A4_MARGIN * 2
      const maxH = A4.height - A4_MARGIN * 2
      const scale = Math.min(maxW / image.width, maxH / image.height, 1)
      const w = image.width * scale
      const h = image.height * scale
      page.drawImage(image, {
        x: (A4.width - w) / 2,
        y: (A4.height - h) / 2,
        width: w,
        height: h,
      })
    }
    onProgress?.(i + 1, files.length)
  }

  return pdf.save()
}
