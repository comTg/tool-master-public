export type BatchImageOutputFormat = "image/jpeg" | "image/png" | "image/webp";

export interface BatchImageConvertOptions {
  outputFormat: BatchImageOutputFormat;
  /** 最大边长；留空时保留原始像素尺寸。 */
  maxEdge?: number;
  /** JPEG / WebP 质量，范围 0-1。 */
  quality: number;
  /** 图片含透明通道却导出 JPEG 时使用的底色。 */
  jpegBackground: string;
}

export interface ConvertedImage {
  blob: Blob;
  width: number;
  height: number;
  extension: "jpg" | "png" | "webp";
}

function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("图片加载失败，浏览器可能不支持该格式"));
    };
    image.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, format: BatchImageOutputFormat, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片导出失败，请重试"))),
      format,
      format === "image/png" ? undefined : quality,
    );
  });
}

function extensionFor(format: BatchImageOutputFormat): ConvertedImage["extension"] {
  if (format === "image/jpeg") return "jpg";
  if (format === "image/webp") return "webp";
  return "png";
}

export function getConvertedFileName(name: string, format: BatchImageOutputFormat): string {
  const bareName = name.replace(/\.[^.]+$/, "") || "image";
  return `${bareName}.${extensionFor(format)}`;
}

/**
 * 以 Canvas 转换单张图片。浏览器一次需解码一张原图，调用方应串行处理大批量文件，
 * 以避免大图同时占用过多内存。
 */
export async function convertImageFile(file: File, options: BatchImageConvertOptions): Promise<ConvertedImage> {
  if (options.maxEdge !== undefined && (!Number.isFinite(options.maxEdge) || options.maxEdge < 1)) {
    throw new Error("最大边长必须是正整数");
  }
  const image = await loadImage(file);
  const originalWidth = image.naturalWidth;
  const originalHeight = image.naturalHeight;
  const scale = options.maxEdge ? Math.min(1, options.maxEdge / Math.max(originalWidth, originalHeight)) : 1;
  const width = Math.max(1, Math.round(originalWidth * scale));
  const height = Math.max(1, Math.round(originalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器不支持 Canvas 图片处理");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  if (options.outputFormat === "image/jpeg") {
    context.fillStyle = options.jpegBackground;
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(image, 0, 0, width, height);
  return {
    blob: await canvasToBlob(canvas, options.outputFormat, Math.min(1, Math.max(0, options.quality))),
    width,
    height,
    extension: extensionFor(options.outputFormat),
  };
}
