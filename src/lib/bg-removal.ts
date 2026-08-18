// 图片去背景（本地 AI 抠图）的纯逻辑：模型登记、下载与缓存、预处理 / 推理 / 后处理 / 合成导出。
//
// 关键决策：
//
// 1. **onnxruntime-web 与模型都从 /noprecache/ 运行时加载**，不进 webpack 包。
//    ORT 的 WebGPU 运行时约 21MB、模型 6~42MB，若被打进 .next/static 会被 next-pwa
//    写进 Service Worker 预缓存清单，等于让所有访客白下几十 MB（与 ffmpeg / heic-to 同理）。
//    见 scripts/copy-ort-assets.mjs 与 scripts/fetch-bg-models.mjs。
//
// 2. **推理放 Web Worker**。WASM 后端跑 1024² 模型要好几秒，且 ORT 的 wasm run 是同步的，
//    放主线程会把整个页面冻住（进度条都不转）。Worker 创建失败时回退主线程并如实提示。
//
// 3. **后端优先 WebGPU，回退 WASM 单线程**。站点没有开启 COOP/COEP（开了会影响工作台 iframe
//    与外链嵌入），所以拿不到 SharedArrayBuffer，WASM 只能单线程——这是回退路径慢的原因。
//
// 4. **mask 用 canvas 放大回原图尺寸**。模型输出的是固定边长的小图（512/1024），
//    交给 canvas 的双线性缩放比自己写插值更快也更平滑，边缘再按需羽化 / 收缩。
//
// 全程在浏览器本地完成：图片不上传，只有模型权重会从本站下载一次并缓存。

export const ORT_VERSION = "1.22.0";

/** ORT 运行时（WebGPU bundle，内联了 wasm 胶水 JS）的地址，见 scripts/copy-ort-assets.mjs。 */
export const ORT_RUNTIME_URL = `/noprecache/ort/${ORT_VERSION}/ort.webgpu.bundle.min.mjs`;
/** ORT 的 .wasm 目录；bundle 版只会再取这一个二进制。 */
export const ORT_WASM_BASE = `/noprecache/ort/${ORT_VERSION}/`;

export type BgModelId = "rmbg" | "modnet";

export interface BgModelSpec {
  id: BgModelId;
  label: string;
  /** 适用场景说明 */
  hint: string;
  url: string;
  /** 权重体积（字节），用于下载进度与「首次需下载多少」提示 */
  bytes: number;
  sizeLabel: string;
  /** 模型固定输入边长（正方形，直接拉伸，不保持长宽比——两个模型都是这么训练的） */
  inputSize: number;
  mean: [number, number, number];
  std: [number, number, number];
  /**
   * 输出是否需要 min-max 归一化。
   * RMBG 输出的是显著性 logits 经 sigmoid 后的相对值，官方后处理会做归一化；
   * MODNet 输出的本身就是 0~1 的 alpha matte，再归一化反而会破坏半透明过渡。
   */
  normalizeMask: boolean;
  license: string;
  /** WASM 单线程后端的实测量级，用于给用户预期 */
  wasmHint: string;
}

export const BG_MODELS: Record<BgModelId, BgModelSpec> = {
  rmbg: {
    id: "rmbg",
    label: "通用 · 高精度",
    hint: "商品、物体、动物、人像都适用，边缘最干净",
    url: "/noprecache/models/rmbg-1.4-int8.onnx",
    bytes: 44403226,
    sizeLabel: "约 42 MB",
    inputSize: 1024,
    mean: [0.5, 0.5, 0.5],
    std: [1, 1, 1],
    normalizeMask: true,
    license: "BRIA RMBG-1.4（仅限非商业用途）",
    wasmHint: "WASM 后端约 8~15 秒/张",
  },
  modnet: {
    id: "modnet",
    label: "人像 · 轻量快速",
    hint: "只针对人像，发丝边缘最细腻，模型小、速度快",
    url: "/noprecache/models/modnet-int8.onnx",
    bytes: 6632188,
    sizeLabel: "约 6 MB",
    inputSize: 512,
    mean: [0.5, 0.5, 0.5],
    std: [0.5, 0.5, 0.5],
    normalizeMask: false,
    license: "MODNet（Apache-2.0）",
    wasmHint: "WASM 后端约 1~2 秒/张",
  },
};

export const DEFAULT_MODEL: BgModelId = "rmbg";

export type BgBackend = "webgpu" | "wasm";

/** 浏览器是否可能支持 WebGPU（真正可用与否要等 ORT 建会话时才知道）。 */
export function supportsWebGpu(): boolean {
  return typeof navigator !== "undefined" && "gpu" in navigator;
}

/**
 * 处理前的最长边上限。移动端内存受限，1024² 模型的中间张量在低端机上很容易 OOM，
 * 因此原图先缩到这个尺寸再合成（mask 本身分辨率由模型决定，与这里无关）。
 */
export function maxSourceEdge(): number {
  const mobile = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  return mobile ? 2048 : 4096;
}

// ---------------------------------------------------------------- 模型下载与缓存

const MODEL_CACHE = "bg-removal-models-v1";

export interface DownloadProgress {
  loaded: number;
  total: number;
}

/**
 * 取模型权重：优先 Cache Storage，未命中则下载并写入缓存。
 * 返回 ArrayBuffer（会被 transfer 给 Worker，所以每次都从缓存重新读一份，不做内存级缓存）。
 */
export async function fetchModel(
  spec: BgModelSpec,
  onProgress?: (progress: DownloadProgress) => void,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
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
export async function isModelCached(spec: BgModelSpec): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  try {
    const cache = await caches.open(MODEL_CACHE);
    return Boolean(await cache.match(spec.url));
  } catch {
    return false;
  }
}

/** 清空已缓存的模型权重（界面上提供「清理缓存」入口，几十 MB 值得让用户能收回）。 */
export async function clearModelCache(): Promise<void> {
  if (typeof caches === "undefined") return;
  await caches.delete(MODEL_CACHE).catch(() => undefined);
}

// ---------------------------------------------------------------- 预处理 / 后处理

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("当前浏览器不支持 Canvas 处理");
  return context;
}

/** 把图片拉伸到模型输入尺寸并归一化成 NCHW float32 张量。 */
export function toInputTensor(source: ImageBitmap, spec: BgModelSpec): Float32Array {
  const size = spec.inputSize;
  const canvas = createCanvas(size, size);
  const context = context2d(canvas);
  context.drawImage(source, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);

  const pixels = size * size;
  const tensor = new Float32Array(3 * pixels);
  for (let i = 0; i < pixels; i += 1) {
    const base = i * 4;
    tensor[i] = (data[base] / 255 - spec.mean[0]) / spec.std[0];
    tensor[pixels + i] = (data[base + 1] / 255 - spec.mean[1]) / spec.std[1];
    tensor[pixels * 2 + i] = (data[base + 2] / 255 - spec.mean[2]) / spec.std[2];
  }
  return tensor;
}

export interface EdgeOptions {
  /** 羽化半径（px，作用在原图尺度上），0 表示不羽化 */
  feather: number;
  /**
   * 边缘微调：> 0 收缩（去掉背景色残留的一圈），< 0 扩张（找回被切掉的发丝）。
   * 取值 -0.4 ~ 0.4。
   */
  edgeShift: number;
}

export const DEFAULT_EDGE_OPTIONS: EdgeOptions = { feather: 0, edgeShift: 0 };

/**
 * 模型输出的小 mask → 原图尺寸的 alpha 通道（0~255）。
 * 放大用 canvas 的双线性缩放；羽化用 canvas filter 的高斯模糊；
 * 收缩 / 扩张用一条 alpha 曲线，比形态学腐蚀便宜得多，效果对抠图边缘足够。
 */
export function maskToAlpha(
  mask: Float32Array,
  maskSize: number,
  width: number,
  height: number,
  edge: EdgeOptions,
  normalize: boolean,
): Uint8ClampedArray {
  let min = 0;
  let max = 1;
  if (normalize) {
    min = Number.POSITIVE_INFINITY;
    max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < mask.length; i += 1) {
      const value = mask[i];
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  const range = max - min || 1;

  const small = createCanvas(maskSize, maskSize);
  const smallContext = context2d(small);
  const image = smallContext.createImageData(maskSize, maskSize);
  for (let i = 0; i < maskSize * maskSize; i += 1) {
    const normalized = Math.max(0, Math.min(1, (mask[i] - min) / range));
    const value = Math.round(normalized * 255);
    const base = i * 4;
    image.data[base] = value;
    image.data[base + 1] = value;
    image.data[base + 2] = value;
    image.data[base + 3] = 255;
  }
  smallContext.putImageData(image, 0, 0);

  const large = createCanvas(width, height);
  const largeContext = context2d(large);
  if (edge.feather > 0) largeContext.filter = `blur(${edge.feather}px)`;
  largeContext.drawImage(small, 0, 0, width, height);
  largeContext.filter = "none";

  const scaled = largeContext.getImageData(0, 0, width, height).data;
  const alpha = new Uint8ClampedArray(width * height);
  const shift = Math.max(-0.4, Math.min(0.4, edge.edgeShift));
  for (let i = 0; i < alpha.length; i += 1) {
    let value = scaled[i * 4] / 255;
    if (shift > 0) value = (value - shift) / (1 - shift);
    else if (shift < 0) value = value / (1 + shift);
    alpha[i] = Math.round(Math.max(0, Math.min(1, value)) * 255);
  }
  return alpha;
}

// ---------------------------------------------------------------- 合成与导出

export type BgFill = { kind: "transparent" } | { kind: "color"; color: string } | { kind: "image"; image: ImageBitmap };

export type BgOutputFormat = "image/png" | "image/webp";

export const BG_FORMAT_LABELS: Record<BgOutputFormat, { label: string; extension: string; hint: string }> = {
  "image/png": { label: "PNG", extension: "png", hint: "无损、透明通道兼容性最好（默认）" },
  "image/webp": { label: "WebP", extension: "webp", hint: "同样支持透明，体积通常小很多" },
};

/** 把 alpha 应用到原图上，按需铺背景，返回可直接预览 / 导出的 canvas。 */
export function composeCutout(
  source: ImageBitmap,
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  background: BgFill,
): HTMLCanvasElement {
  const cutout = createCanvas(width, height);
  const cutoutContext = context2d(cutout);
  cutoutContext.drawImage(source, 0, 0, width, height);
  const image = cutoutContext.getImageData(0, 0, width, height);
  for (let i = 0; i < alpha.length; i += 1) {
    // 原图本身可能已带透明通道，两者相乘而不是直接覆盖
    image.data[i * 4 + 3] = Math.round((image.data[i * 4 + 3] * alpha[i]) / 255);
  }
  cutoutContext.putImageData(image, 0, 0);

  if (background.kind === "transparent") return cutout;

  const output = createCanvas(width, height);
  const outputContext = context2d(output);
  if (background.kind === "color") {
    outputContext.fillStyle = background.color;
    outputContext.fillRect(0, 0, width, height);
  } else {
    // 背景图按 cover 裁切填满，避免拉伸变形
    const scale = Math.max(width / background.image.width, height / background.image.height);
    const drawWidth = background.image.width * scale;
    const drawHeight = background.image.height * scale;
    outputContext.drawImage(
      background.image,
      (width - drawWidth) / 2,
      (height - drawHeight) / 2,
      drawWidth,
      drawHeight,
    );
  }
  outputContext.drawImage(cutout, 0, 0);
  return output;
}

export function canvasToBlob(canvas: HTMLCanvasElement, format: BgOutputFormat, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("编码失败，请尝试其他输出格式"))),
      format,
      format === "image/png" ? undefined : quality,
    );
  });
}

/** 输出文件名：原名去掉后缀 + `-无背景` + 目标格式后缀。 */
export function outputFileName(fileName: string, format: BgOutputFormat): string {
  const base = fileName.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "-") || "image";
  return `${base}-无背景.${BG_FORMAT_LABELS[format].extension}`;
}

/** 缩到最长边上限之内；未超限返回原尺寸。 */
export function fitSourceSize(width: number, height: number, maxEdge = maxSourceEdge()) {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height, scaled: false };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scaled: true,
  };
}
