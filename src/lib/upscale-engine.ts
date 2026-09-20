// 超分的分块与融合：纯计算，不碰 ORT 也不碰 DOM，便于单独推理和验证。
//
// 为什么必须分块：超分模型的显存/内存占用随输入像素数线性涨，整图直接喂进去
// 稍大一点就会把标签页打爆。而分块最典型的坑是**块边界的接缝**——
// 相邻块各自推理，边界处的结果对不上，拼起来会出现一条条棋盘格似的痕迹。
//
// 解法是「重叠 + 羽化加权」：块之间留 overlap 像素的重叠，每块的输出在靠近
// 重叠边的地方权重从 1 线性衰减到 0，所有块按权重累加后再除以权重和。
// 注意**图像最外侧的边不能羽化**——那一侧没有别的块来补，羽化了边缘就会发暗。
// （抠图工具的分块逻辑是整图一张 mask，没有这个问题，不能照搬。）

export interface UpscaleTile {
  /** 源图上的块位置与尺寸 */
  x: number
  y: number
  width: number
  height: number
  /** 这条边是否是整幅图的边界（true 表示不羽化） */
  edgeLeft: boolean
  edgeTop: boolean
  edgeRight: boolean
  edgeBottom: boolean
}

export interface UpscalePlan {
  tiles: UpscaleTile[]
  outWidth: number
  outHeight: number
  scale: number
  tileSize: number
  overlap: number
}

/**
 * 切块。块尺寸固定（图比块小时除外），最后一块通过把起点往回收来保证满尺寸，
 * 这样重叠只会变多不会变少，融合权重照常成立。
 */
export function planUpscale(
  width: number,
  height: number,
  scale: number,
  tileSize = 128,
  overlap = 32,
): UpscalePlan {
  if (width <= 0 || height <= 0) throw new Error("图像尺寸无效")
  const tile = Math.max(32, Math.min(tileSize, Math.max(width, height)))
  const ov = Math.max(0, Math.min(overlap, Math.floor(tile / 2) - 1))
  const step = Math.max(1, tile - ov)

  const starts = (total: number): number[] => {
    if (total <= tile) return [0]
    const list: number[] = []
    for (let p = 0; p < total; p += step) {
      const clamped = Math.min(p, total - tile)
      if (list[list.length - 1] !== clamped) list.push(clamped)
      if (clamped === total - tile) break
    }
    return list
  }

  const xs = starts(width)
  const ys = starts(height)
  const tiles: UpscaleTile[] = []
  for (const y of ys) {
    for (const x of xs) {
      const w = Math.min(tile, width - x)
      const h = Math.min(tile, height - y)
      tiles.push({
        x,
        y,
        width: w,
        height: h,
        edgeLeft: x === 0,
        edgeTop: y === 0,
        edgeRight: x + w >= width,
        edgeBottom: y + h >= height,
      })
    }
  }
  return {
    tiles,
    outWidth: Math.round(width * scale),
    outHeight: Math.round(height * scale),
    scale,
    tileSize: tile,
    overlap: ov,
  }
}

/** 从源图抠出一块，转成模型要的 CHW、0~1 float32。alpha 不参与推理。 */
export function extractTileCHW(source: ImageData, tile: UpscaleTile): Float32Array {
  const { width: sw, data } = source
  const { x, y, width: w, height: h } = tile
  const out = new Float32Array(3 * w * h)
  const plane = w * h
  for (let row = 0; row < h; row += 1) {
    for (let col = 0; col < w; col += 1) {
      const src = ((y + row) * sw + (x + col)) * 4
      const dst = row * w + col
      out[dst] = data[src] / 255
      out[plane + dst] = data[src + 1] / 255
      out[plane * 2 + dst] = data[src + 2] / 255
    }
  }
  return out
}

/** 融合用的累加缓冲。分开放是为了最后一次性归一化，避免逐块除法累积误差。 */
export interface UpscaleCanvasBuffers {
  rgb: Float32Array
  weight: Float32Array
}

export function createBuffers(outWidth: number, outHeight: number): UpscaleCanvasBuffers {
  return {
    rgb: new Float32Array(outWidth * outHeight * 3),
    weight: new Float32Array(outWidth * outHeight),
  }
}

/**
 * 把一块的推理结果按羽化权重累加进输出缓冲。
 * @param tileOut 模型输出，CHW、0~1
 */
export function accumulateTile(
  buffers: UpscaleCanvasBuffers,
  outWidth: number,
  outHeight: number,
  tile: UpscaleTile,
  tileOut: Float32Array,
  tileOutWidth: number,
  tileOutHeight: number,
  scale: number,
  overlap: number,
): void {
  const featherPx = Math.max(1, Math.round(overlap * scale))
  const plane = tileOutWidth * tileOutHeight
  const baseX = Math.round(tile.x * scale)
  const baseY = Math.round(tile.y * scale)

  // 一维羽化系数：靠近「与别的块重叠的那条边」时从 1 衰减到 0；图像边界不衰减
  const fade = (pos: number, size: number, startEdge: boolean, endEdge: boolean): number => {
    let f = 1
    if (!startEdge && pos < featherPx) f = Math.min(f, (pos + 0.5) / featherPx)
    if (!endEdge && pos >= size - featherPx) f = Math.min(f, (size - pos - 0.5) / featherPx)
    return Math.max(0.001, f)
  }

  for (let row = 0; row < tileOutHeight; row += 1) {
    const oy = baseY + row
    if (oy < 0 || oy >= outHeight) continue
    const fy = fade(row, tileOutHeight, tile.edgeTop, tile.edgeBottom)
    for (let col = 0; col < tileOutWidth; col += 1) {
      const ox = baseX + col
      if (ox < 0 || ox >= outWidth) continue
      const w = fy * fade(col, tileOutWidth, tile.edgeLeft, tile.edgeRight)
      const srcIdx = row * tileOutWidth + col
      const dstIdx = oy * outWidth + ox
      buffers.rgb[dstIdx * 3] += tileOut[srcIdx] * w
      buffers.rgb[dstIdx * 3 + 1] += tileOut[plane + srcIdx] * w
      buffers.rgb[dstIdx * 3 + 2] += tileOut[plane * 2 + srcIdx] * w
      buffers.weight[dstIdx] += w
    }
  }
}

/**
 * 归一化累加结果成 ImageData。
 * @param alpha 放大后的 alpha 通道（模型不处理 alpha，由调用方用传统重采样单独放大）
 */
export function finalizeUpscale(
  buffers: UpscaleCanvasBuffers,
  outWidth: number,
  outHeight: number,
  alpha?: Uint8ClampedArray | null,
): ImageData {
  const image = new ImageData(outWidth, outHeight)
  const out = image.data
  for (let i = 0; i < outWidth * outHeight; i += 1) {
    const w = buffers.weight[i] || 1
    out[i * 4] = clampByte((buffers.rgb[i * 3] / w) * 255)
    out[i * 4 + 1] = clampByte((buffers.rgb[i * 3 + 1] / w) * 255)
    out[i * 4 + 2] = clampByte((buffers.rgb[i * 3 + 2] / w) * 255)
    out[i * 4 + 3] = alpha ? alpha[i] : 255
  }
  return image
}

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value)
}

/** 模型固定 4 倍放大，想要别的倍率就在它之后再做一次高质量重采样。 */
export const MODEL_SCALE = 4

export interface UpscaleModelSpec {
  id: string
  label: string
  url: string
  /** 字节数，用于下载校验与界面提示 */
  size: number
  scale: number
  hint: string
}

export const UPSCALE_MODEL: UpscaleModelSpec = {
  id: "realesrgan-x4",
  label: "Real-ESRGAN ×4",
  url: "/noprecache/models/realesrgan-x4.onnx",
  size: 69539503,
  scale: MODEL_SCALE,
  hint: "通用照片超分，对压缩过的图和老照片效果明显",
}

// ---------------------------------------------------------------- 模型加载

const MODEL_CACHE = "upscale-models-v1"

export interface DownloadProgress {
  loaded: number
  total: number
}

/**
 * 取模型权重。命中 Cache Storage 就不再走网络——66MB 每次重下太浪费。
 * 与抠图工具各用各的 cache 名，清理互不影响。
 */
export async function fetchUpscaleModel(
  spec: UpscaleModelSpec = UPSCALE_MODEL,
  onProgress?: (progress: DownloadProgress) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const cache = typeof caches !== "undefined" ? await caches.open(MODEL_CACHE).catch(() => null) : null
  const cached = await cache?.match(spec.url).catch(() => undefined)
  if (cached) {
    onProgress?.({ loaded: spec.size, total: spec.size })
    return cached.arrayBuffer()
  }

  const response = await fetch(spec.url, { signal })
  if (!response.ok) {
    throw new Error(
      response.status === 404
        ? "模型资源未就绪（部署时未成功下载模型权重），可先用「传统重采样」"
        : `模型下载失败：HTTP ${response.status}`,
    )
  }

  // 有 body 就边下边报进度：66MB 在慢网下要等很久，没有进度条会被当成卡死
  const total = Number(response.headers.get("content-length")) || spec.size
  if (!response.body) {
    const buffer = await response.arrayBuffer()
    onProgress?.({ loaded: buffer.byteLength, total })
    await cache?.put(spec.url, new Response(buffer.slice(0))).catch(() => undefined)
    return buffer
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      loaded += value.byteLength
      onProgress?.({ loaded, total })
    }
  }
  const buffer = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    buffer.set(chunk, offset)
    offset += chunk.byteLength
  }
  await cache?.put(spec.url, new Response(buffer.slice().buffer)).catch(() => undefined)
  return buffer.buffer
}

export async function isUpscaleModelCached(spec: UpscaleModelSpec = UPSCALE_MODEL): Promise<boolean> {
  if (typeof caches === "undefined") return false
  try {
    const cache = await caches.open(MODEL_CACHE)
    return Boolean(await cache.match(spec.url))
  } catch {
    return false
  }
}

export async function clearUpscaleModelCache(): Promise<void> {
  if (typeof caches === "undefined") return
  await caches.delete(MODEL_CACHE).catch(() => undefined)
}
