// 高质量图像重采样：Lanczos3 / Mitchell / 双线性，纯计算，不依赖 DOM 之外的任何东西。
//
// 为什么要自己写而不是直接用 canvas 的 drawImage 缩放：
// 浏览器的 `imageSmoothingQuality: "high"` 在**放大**时给的是双线性/双三次的模糊结果，
// 各浏览器实现还不一致。Lanczos3 在放大时能保住边缘锐度，是超分模型之外最实用的基线；
// 而且很多场景（矢量感强的插画、纯色图标）传统重采样反而比 AI 放大更好——
// 所以这不是「兜底」，是要和 AI 并列给出的一档。
//
// 实现要点：
//   1. 分离式卷积，先横后竖，复杂度从 O(n²·k²) 降到 O(n²·k)；
//   2. 权重表按「输出像素」预计算一次，不在内层循环里反复算 sinc；
//   3. **必须做 alpha 预乘**。不预乘的话，透明区域里那些 RGB 为 0 的像素会被
//      当成黑色参与加权，放大后半透明边缘会出现一圈黑边。

export type ResampleFilter = "lanczos3" | "mitchell" | "bilinear"

export interface ResampleFilterInfo {
  id: ResampleFilter
  label: string
  hint: string
}

export const RESAMPLE_FILTERS: ResampleFilterInfo[] = [
  { id: "lanczos3", label: "Lanczos3", hint: "最锐利，照片与线稿通用；高对比边缘可能有轻微振铃" },
  { id: "mitchell", label: "Mitchell", hint: "锐度与平滑折中，振铃最少，适合噪点多的老照片" },
  { id: "bilinear", label: "双线性", hint: "最平滑也最糊，只在要刻意柔化时用" },
]

function sinc(x: number): number {
  if (x === 0) return 1
  const pix = Math.PI * x
  return Math.sin(pix) / pix
}

/** 各滤波核。返回值可能为负（这正是锐度的来源，也是振铃的来源）。 */
function kernel(filter: ResampleFilter, x: number): number {
  const t = Math.abs(x)
  switch (filter) {
    case "lanczos3":
      if (t >= 3) return 0
      return sinc(t) * sinc(t / 3)
    case "mitchell": {
      // Mitchell-Netravali，B = C = 1/3
      const B = 1 / 3
      const C = 1 / 3
      if (t < 1) {
        return (
          ((12 - 9 * B - 6 * C) * t ** 3 + (-18 + 12 * B + 6 * C) * t ** 2 + (6 - 2 * B)) / 6
        )
      }
      if (t < 2) {
        return (
          ((-B - 6 * C) * t ** 3 +
            (6 * B + 30 * C) * t ** 2 +
            (-12 * B - 48 * C) * t +
            (8 * B + 24 * C)) /
          6
        )
      }
      return 0
    }
    default:
      return t < 1 ? 1 - t : 0
  }
}

function filterRadius(filter: ResampleFilter): number {
  if (filter === "lanczos3") return 3
  if (filter === "mitchell") return 2
  return 1
}

interface WeightRow {
  start: number
  weights: Float32Array
}

/**
 * 为一维方向预计算权重表。
 * 缩小时核要跟着放大（support / scale），否则会丢掉采样点产生摩尔纹；
 * 放大时核保持原尺寸。
 */
function buildWeights(srcSize: number, dstSize: number, filter: ResampleFilter): WeightRow[] {
  const scale = dstSize / srcSize
  const support = filterRadius(filter) / Math.min(1, scale)
  const rows: WeightRow[] = []
  for (let i = 0; i < dstSize; i += 1) {
    // 输出像素中心映射回源坐标
    const center = (i + 0.5) / scale - 0.5
    const start = Math.max(0, Math.ceil(center - support))
    const end = Math.min(srcSize - 1, Math.floor(center + support))
    const count = Math.max(1, end - start + 1)
    const weights = new Float32Array(count)
    let sum = 0
    for (let j = 0; j < count; j += 1) {
      const w = kernel(filter, (start + j - center) * Math.min(1, scale))
      weights[j] = w
      sum += w
    }
    // 归一化，避免整体亮度漂移
    if (sum !== 0) {
      for (let j = 0; j < count; j += 1) weights[j] /= sum
    }
    rows.push({ start, weights })
  }
  return rows
}

/**
 * 重采样一张 ImageData 到指定尺寸。
 * @param onProgress 0~1，长边几千像素时这个循环要跑几百毫秒，UI 需要能显示进度
 */
export function resampleImageData(
  source: ImageData,
  dstWidth: number,
  dstHeight: number,
  filter: ResampleFilter = "lanczos3",
  onProgress?: (ratio: number) => void,
): ImageData {
  const { width: sw, height: sh, data: src } = source
  if (dstWidth <= 0 || dstHeight <= 0) throw new Error("目标尺寸无效")

  // 先预乘 alpha，并转成 float 便于卷积
  const premultiplied = new Float32Array(sw * sh * 4)
  for (let i = 0; i < sw * sh; i += 1) {
    const a = src[i * 4 + 3] / 255
    premultiplied[i * 4] = src[i * 4] * a
    premultiplied[i * 4 + 1] = src[i * 4 + 1] * a
    premultiplied[i * 4 + 2] = src[i * 4 + 2] * a
    premultiplied[i * 4 + 3] = src[i * 4 + 3]
  }

  // 第一趟：水平方向 sw → dstWidth
  const horizontal = new Float32Array(dstWidth * sh * 4)
  const xWeights = buildWeights(sw, dstWidth, filter)
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < dstWidth; x += 1) {
      const { start, weights } = xWeights[x]
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let k = 0; k < weights.length; k += 1) {
        const w = weights[k]
        const idx = (y * sw + start + k) * 4
        r += premultiplied[idx] * w
        g += premultiplied[idx + 1] * w
        b += premultiplied[idx + 2] * w
        a += premultiplied[idx + 3] * w
      }
      const o = (y * dstWidth + x) * 4
      horizontal[o] = r
      horizontal[o + 1] = g
      horizontal[o + 2] = b
      horizontal[o + 3] = a
    }
    if (onProgress && y % 64 === 0) onProgress((y / sh) * 0.5)
  }

  // 第二趟：垂直方向 sh → dstHeight
  const out = new ImageData(dstWidth, dstHeight)
  const dst = out.data
  const yWeights = buildWeights(sh, dstHeight, filter)
  for (let y = 0; y < dstHeight; y += 1) {
    const { start, weights } = yWeights[y]
    for (let x = 0; x < dstWidth; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let k = 0; k < weights.length; k += 1) {
        const w = weights[k]
        const idx = ((start + k) * dstWidth + x) * 4
        r += horizontal[idx] * w
        g += horizontal[idx + 1] * w
        b += horizontal[idx + 2] * w
        a += horizontal[idx + 3] * w
      }
      const o = (y * dstWidth + x) * 4
      const alpha = clampByte(a)
      // 反预乘回来；alpha 为 0 时直接归零，避免除零放大出脏色
      const inv = alpha === 0 ? 0 : 255 / alpha
      dst[o] = clampByte(r * inv)
      dst[o + 1] = clampByte(g * inv)
      dst[o + 2] = clampByte(b * inv)
      dst[o + 3] = alpha
    }
    if (onProgress && y % 64 === 0) onProgress(0.5 + (y / dstHeight) * 0.5)
  }
  onProgress?.(1)
  return out
}

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value)
}

/** 放大后的像素数与大致内存占用，用于界面上的闸门提示。 */
export function estimateOutput(width: number, height: number, scale: number) {
  const outWidth = Math.round(width * scale)
  const outHeight = Math.round(height * scale)
  const pixels = outWidth * outHeight
  // 一份 ImageData（4 字节/像素）+ 中间浮点缓冲（16 字节/像素），再留一倍余量
  const bytes = pixels * 4 + pixels * 16
  return { outWidth, outHeight, pixels, bytes }
}

export function formatPixels(pixels: number): string {
  if (pixels < 1_000_000) return `${(pixels / 1000).toFixed(0)} 千像素`
  return `${(pixels / 1_000_000).toFixed(1)} 百万像素`
}
