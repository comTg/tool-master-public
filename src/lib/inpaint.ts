// 图片涂抹去水印（本地 AI inpainting）的纯逻辑：模型登记、下载与缓存、蒙层 → 掩码、张量转换、导出。
//
// 模型是 MI-GAN pipeline v2：crop-around-mask（以涂抹区为中心裁上下文窗口，保证大图局部修复
// 不损清晰度）、512² 缩放、归一化、修复结果贴回原图并混合，全部编进了 ONNX 图内。
// 所以这里没有 bg-removal 那样的 inputSize / mean / std——喂 uint8 原图 + uint8 掩码两个张量，
// 拿回的就是原尺寸修复图。
//
// ORT 运行时与抠图工具共用同一份（/noprecache/ort/），常量从 bg-removal 导入避免升版时两处漂移；
// 模型缓存桶独立（互相「清理缓存」互不影响）。
// 全程在浏览器本地完成：图片不上传，只有模型权重会从本站下载一次并缓存。

import { type BgBackend, type DownloadProgress, maxSourceEdge } from "./bg-removal";

export { ORT_RUNTIME_URL, ORT_WASM_BASE, fitSourceSize, maxSourceEdge, supportsWebGpu } from "./bg-removal";
export type { DownloadProgress } from "./bg-removal";

export type InpaintBackend = BgBackend;

// ---------------------------------------------------------------- 模型登记

export interface InpaintModelSpec {
  url: string;
  /** 权重体积（字节），用于下载进度与「首次需下载多少」提示；与 scripts/fetch-bg-models.mjs 保持一致 */
  bytes: number;
  sizeLabel: string;
  /** 预期的输入张量名；运行时若对不上会按形状回退（[1,1,H,W] 的那个是 mask），见 inpaint-runtime.ts */
  inputNames: { image: string; mask: string };
  license: string;
  /** WASM 单线程后端的实测量级，用于给用户预期 */
  wasmHint: string;
}

export const INPAINT_MODEL: InpaintModelSpec = {
  url: "/noprecache/models/migan-pipeline-v2.onnx",
  bytes: 28079181,
  sizeLabel: "约 27 MB",
  inputNames: { image: "image", mask: "mask" },
  license: "MI-GAN（MIT，Picsart AI Research）",
  wasmHint: "WASM 后端约 2~5 秒/次",
};

// ---------------------------------------------------------------- 模型下载与缓存

/** 与抠图工具分桶：各自的「清理已缓存的模型」只清自己。 */
const MODEL_CACHE = "inpaint-models-v1";

/**
 * 取模型权重：优先 Cache Storage，未命中则下载并写入缓存。
 * 返回 ArrayBuffer（会被 transfer 给 Worker，所以每次都从缓存重新读一份，不做内存级缓存）。
 */
export async function fetchInpaintModel(
  onProgress?: (progress: DownloadProgress) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const spec = INPAINT_MODEL;
  const cache = typeof caches !== "undefined" ? await caches.open(MODEL_CACHE).catch(() => null) : null;
  const cached = await cache?.match(spec.url).catch(() => undefined);
  if (cached) {
    onProgress?.({ loaded: spec.bytes, total: spec.bytes });
    return cached.arrayBuffer();
  }

  const response = await fetch(spec.url, { signal });
  if (!response.ok) {
    throw new Error(
      response.status === 404
        ? "模型资源未就绪（部署时未成功下载模型权重），请联系站点维护者或稍后再试"
        : `模型下载失败：HTTP ${response.status}`,
    );
  }

  // 有 body 就流式读，才能报进度；没有就退回一次性读取。
  const total = Number(response.headers.get("content-length")) || spec.bytes;
  let bytes: Uint8Array;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.({ loaded, total });
    }
    bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    bytes = new Uint8Array(await response.arrayBuffer());
    onProgress?.({ loaded: bytes.byteLength, total });
  }

  // 写缓存失败（隐私模式 / 配额不足）不影响本次使用
  await cache?.put(spec.url, new Response(bytes.slice().buffer)).catch(() => undefined);
  return bytes.buffer as ArrayBuffer;
}

/** 模型是否已在 Cache Storage 里（用于界面上区分「首次需下载」与「已缓存」）。 */
export async function isInpaintModelCached(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  try {
    const cache = await caches.open(MODEL_CACHE);
    return Boolean(await cache.match(INPAINT_MODEL.url));
  } catch {
    return false;
  }
}

/** 清空已缓存的模型权重（界面上提供「清理缓存」入口）。 */
export async function clearInpaintModelCache(): Promise<void> {
  if (typeof caches === "undefined") return;
  await caches.delete(MODEL_CACHE).catch(() => undefined);
}

// ---------------------------------------------------------------- 笔迹与蒙层

export interface Point {
  x: number;
  y: number;
}

/** 一笔涂抹。坐标与半径都是图片像素尺度，蒙层重放与掩码生成共用这一份数据。 */
export interface InpaintStroke {
  id: string;
  points: Point[];
  radius: number;
}

/** 按图片尺寸给默认笔刷半径：小图给细笔、大图给粗笔，落在 Slider 的 4~160 范围内。 */
export function defaultBrushRadius(width: number, height: number): number {
  const suggested = Math.round(Math.min(width, height) / 50);
  return Math.max(12, Math.min(160, suggested));
}

/**
 * 蒙层像素 → 模型掩码张量 [1,1,H,W]。
 * MI-GAN 的掩码语义与涂抹直觉相反：255 = 保留，0 = 要修复——翻转只发生在这一层，
 * UI 与笔迹数据全程只认「涂了 = 要修」。
 * 蒙层笔迹是不透明色（半透明靠 canvas 元素的 opacity），alpha ≥ 128 视为涂过，
 * 顺带把描边边缘 1px 的抗锯齿半透明带二值化掉。
 * 同时返回被涂像素数，供页面拦截「笔迹全在图外 / 蒙层为空」的空跑。
 */
export function overlayToMaskTensor(overlay: ImageData): { mask: Uint8Array; repaired: number } {
  const pixels = overlay.width * overlay.height;
  const mask = new Uint8Array(pixels);
  const data = overlay.data;
  let repaired = 0;
  for (let i = 0; i < pixels; i += 1) {
    if (data[i * 4 + 3] >= 128) {
      mask[i] = 0;
      repaired += 1;
    } else {
      mask[i] = 255;
    }
  }
  return { mask, repaired };
}

// ---------------------------------------------------------------- 张量转换

/** ImageData → [1,3,H,W] uint8 CHW 张量。RGB 原值直传（预处理在模型图内），alpha 丢弃。 */
export function imageToTensor(image: ImageData): Uint8Array {
  const pixels = image.width * image.height;
  const data = image.data;
  const tensor = new Uint8Array(3 * pixels);
  for (let i = 0; i < pixels; i += 1) {
    const base = i * 4;
    tensor[i] = data[base];
    tensor[pixels + i] = data[base + 1];
    tensor[pixels * 2 + i] = data[base + 2];
  }
  return tensor;
}

/**
 * 模型输出 [1,3,H,W] uint8 CHW → ImageData（HWC）。
 * 传入源图时逐像素沿用源 alpha（透明 PNG 修复后不被铺成不透明），否则填 255。
 */
export function tensorToImageData(data: Uint8Array, width: number, height: number, alphaSource?: ImageData): ImageData {
  const pixels = width * height;
  const out = new ImageData(width, height);
  const sameSize = alphaSource && alphaSource.width === width && alphaSource.height === height;
  for (let i = 0; i < pixels; i += 1) {
    const base = i * 4;
    out.data[base] = data[i];
    out.data[base + 1] = data[pixels + i];
    out.data[base + 2] = data[pixels * 2 + i];
    out.data[base + 3] = sameSize ? alphaSource.data[base + 3] : 255;
  }
  return out;
}

// ---------------------------------------------------------------- 历史快照

/**
 * 跨修复快照栈的深度上限。快照是 PNG Blob，大图单张可达 10~30MB；
 * 桌面浏览器会把大 Blob 落盘，移动端（尤其 iOS Safari）更倾向驻内存，
 * 叠加 WASM 推理峰值容易被系统杀页，所以移动端收紧。
 */
export function maxHistoryDepth(): number {
  return maxSourceEdge() >= 4096 ? 10 : 4;
}

// ---------------------------------------------------------------- 导出

export type InpaintExportFormat = "png" | "jpeg";

export const INPAINT_FORMAT_LABELS: Record<InpaintExportFormat, { label: string; extension: string; mime: string }> = {
  png: { label: "PNG", extension: "png", mime: "image/png" },
  jpeg: { label: "JPEG", extension: "jpg", mime: "image/jpeg" },
};

/** 从底图 canvas 编码导出。JPEG 不支持透明，先铺白底再画，避免透明区变黑。 */
export function exportCanvas(canvas: HTMLCanvasElement, format: InpaintExportFormat, quality = 0.92): Promise<Blob> {
  let target = canvas;
  if (format === "jpeg") {
    const white = document.createElement("canvas");
    white.width = canvas.width;
    white.height = canvas.height;
    const context = white.getContext("2d");
    if (!context) throw new Error("当前浏览器不支持 Canvas 处理");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, white.width, white.height);
    context.drawImage(canvas, 0, 0);
    target = white;
  }
  const { mime } = INPAINT_FORMAT_LABELS[format];
  return new Promise((resolve, reject) => {
    target.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("编码失败，请尝试其他输出格式"))),
      mime,
      format === "png" ? undefined : quality,
    );
  });
}

/** 输出文件名：原名去掉后缀 + `-已去水印` + 目标格式后缀。 */
export function outputFileName(fileName: string, format: InpaintExportFormat): string {
  const base = fileName.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "-") || "image";
  return `${base}-已去水印.${INPAINT_FORMAT_LABELS[format].extension}`;
}
