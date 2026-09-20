// PDF 页面几何：视觉坐标 ↔ 用户空间坐标的换算，含 /Rotate 处理。
//
// **这是往 PDF 上放东西时最容易出错的地方**，所以单独抽成纯函数并写清推导：
//
//   - PDF 用户空间：原点在页面**左下角**，y 轴**向上**。
//   - 预览画布（pdfjs 渲染结果、或任何 canvas/img）：原点在**左上角**，y 轴**向下**。
//   - 页面还可能带 `/Rotate 90|180|270`，表示「显示时把页面顺时针转这么多度」。
//     pdfjs 的 viewport 已经替我们转好了，所以预览图永远是「正」的，
//     但 pdf-lib 写入时拿到的仍是未旋转的用户空间——两边必须换算，否则
//     预览里放对了位置、导出后却跑到别处，而且只在旋转过的页面上出错。
//
// 约定：调用方给的是**归一化视觉坐标**（相对预览图的比例，原点左上），
// 这样预览图用多大分辨率渲染都不影响结果。

import type { PDFPage } from "pdf-lib"

export type PageRotation = 0 | 90 | 180 | 270

/** PDF 里的 /Rotate 允许任意 90 的倍数，包括负数，统一折算到 0/90/180/270。 */
export function normalizeRotation(degrees: number): PageRotation {
  const value = ((Math.round(degrees / 90) * 90) % 360 + 360) % 360
  return value as PageRotation
}

/** 页面在用户空间里的矩形。注意 CropBox 的原点未必是 (0,0)。 */
export interface PageBox {
  x: number
  y: number
  width: number
  height: number
}

/** 归一化的放置矩形：原点左上、y 向下，取值 0~1，相对**视觉**页面尺寸。 */
export interface NormalizedRect {
  nx: number
  ny: number
  nw: number
  nh: number
}

/** 可直接传给 pdf-lib `page.drawImage` 的参数。 */
export interface PdfDrawRect {
  x: number
  y: number
  width: number
  height: number
  /** 逆时针角度，pdf-lib 的 degrees() 语义 */
  rotate: PageRotation
}

/**
 * 页面在**视觉**上的尺寸：旋转 90/270 时宽高互换。
 * 预览图的宽高比必须按这个算，否则拖放定位从一开始就是错的。
 */
export function visualPageSize(box: PageBox, rotation: PageRotation) {
  return rotation === 90 || rotation === 270
    ? { width: box.height, height: box.width }
    : { width: box.width, height: box.height }
}

/**
 * 把归一化的视觉矩形换算成 pdf-lib 的绘制参数。
 *
 * 推导（W/H 为未旋转的用户空间宽高，(vx,vy) 为视觉左上角，vw/vh 为视觉宽高）：
 *
 * 图像本身也要转：页面显示时整体顺时针转 R，要让图像看起来是正的，
 * 它在用户空间里就得先逆时针转 R，两者抵消。pdf-lib 的 rotate 正是逆时针，
 * 且绕锚点 (x,y) 旋转，所以每种 R 的锚点落在矩形的不同角上：
 *
 *   R=0   锚点 = 左下角： x = vx,            y = H - vy - vh
 *   R=90  锚点 = 右下角： x = vy + vh,       y = vx
 *   R=180 锚点 = 右上角： x = W - vx,        y = vy + vh
 *   R=270 锚点 = 左上角： x = W - vy - vh,   y = H - vx
 *
 * 反例（写错时的典型表现）：把 R=90 也按 R=0 算，签章会跑到相邻边、
 * 并且躺倒 90°——预览里完全正常，只有导出后才看得见。
 */
export function placeOnPage(box: PageBox, rotation: PageRotation, rect: NormalizedRect): PdfDrawRect {
  const visual = visualPageSize(box, rotation)
  const vx = rect.nx * visual.width
  const vy = rect.ny * visual.height
  const vw = rect.nw * visual.width
  const vh = rect.nh * visual.height
  const W = box.width
  const H = box.height

  let x: number
  let y: number
  switch (rotation) {
    case 90:
      x = vy + vh
      y = vx
      break
    case 180:
      x = W - vx
      y = vy + vh
      break
    case 270:
      x = W - vy - vh
      y = H - vx
      break
    default:
      x = vx
      y = H - vy - vh
  }

  // CropBox 原点未必在 (0,0)：裁切过的页面（常见于扫描件、拼版稿）会有偏移，
  // 不加这一步会整体平移一段距离。
  return { x: x + box.x, y: y + box.y, width: vw, height: vh, rotate: rotation }
}

/** 从 pdf-lib 的页面对象取出几何信息。优先 CropBox——显示与打印都按它裁。 */
export function readPageGeometry(page: PDFPage): { box: PageBox; rotation: PageRotation } {
  const crop = page.getCropBox()
  const media = page.getMediaBox()
  const box = crop && crop.width > 0 && crop.height > 0 ? crop : media
  return {
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    rotation: normalizeRotation(page.getRotation().angle),
  }
}

export type MarkPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right"

/**
 * 九宫格 → 归一化视觉矩形。margin 用页面较短边的比例表示，
 * 这样 A4 竖版和横版的观感边距一致。
 */
export function positionToRect(
  position: MarkPosition,
  nw: number,
  nh: number,
  margin = 0.05,
): NormalizedRect {
  const nx = position.endsWith("left")
    ? margin
    : position.endsWith("right")
      ? 1 - margin - nw
      : (1 - nw) / 2
  const ny = position.startsWith("top")
    ? margin
    : position.startsWith("bottom")
      ? 1 - margin - nh
      : (1 - nh) / 2
  return { nx: clamp01(nx), ny: clamp01(ny), nw, nh }
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}
