export type WatermarkKind = "text" | "image";
export type WatermarkPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";
export type WatermarkOutputFormat = "original" | "image/jpeg" | "image/png" | "image/webp";

export interface WatermarkOptions {
  kind: WatermarkKind;
  text: string;
  imageFile?: File | null;
  position: WatermarkPosition;
  opacity: number;
  /** 以 1000px 边长图片为基准的字号，实际会随原图同比例缩放。 */
  fontSize: number;
  /** 图片水印宽度占原图宽度的比例。 */
  imageScale: number;
  color: string;
  margin: number;
  rotation: number;
  outputFormat: WatermarkOutputFormat;
  quality: number;
}

export interface WatermarkResult {
  blob: Blob;
  fileName: string;
  width: number;
  height: number;
  mimeType: string;
}

export interface CanvasSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

function getBaseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "") || "image";
}

function getOutputMime(file: File, format: WatermarkOutputFormat): string {
  if (format !== "original") return format;
  if (file.type === "image/jpeg" || file.type === "image/png" || file.type === "image/webp") {
    return file.type;
  }
  // Canvas 无法可靠地保留 GIF/AVIF 等格式及其动画，安全回退为 PNG。
  return "image/png";
}

function getExtension(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

/** 解码成可绘制的位图（自动按 EXIF 方向摆正）；createImageBitmap 不支持的格式回退 <img>。用完务必 release。 */
export async function loadCanvasSource(file: Blob): Promise<CanvasSource> {
  try {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  } catch {
    return new Promise<CanvasSource>((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        resolve({
          source: image,
          width: image.naturalWidth,
          height: image.naturalHeight,
          release: () => URL.revokeObjectURL(url),
        });
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("图片解码失败，请改用 JPEG、PNG 或 WebP 格式"));
      };
      image.src = url;
    });
  }
}

function getPosition(
  position: WatermarkPosition,
  canvasWidth: number,
  canvasHeight: number,
  contentWidth: number,
  contentHeight: number,
  margin: number,
): { x: number; y: number } {
  const horizontal = position.endsWith("left")
    ? margin
    : position.endsWith("right")
      ? canvasWidth - contentWidth - margin
      : (canvasWidth - contentWidth) / 2;
  const vertical = position.startsWith("top")
    ? margin
    : position.startsWith("bottom")
      ? canvasHeight - contentHeight - margin
      : (canvasHeight - contentHeight) / 2;
  return { x: horizontal, y: vertical };
}

function toBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片导出失败，请降低图片分辨率后重试"))),
      mimeType,
      mimeType === "image/png" ? undefined : quality,
    );
  });
}

/**
 * 在 Canvas 中给单张图片叠加文字或图片水印。
 * 只读取用户本地 File，结果以 Blob 返回，调用方可批量打包下载。
 */
export async function addWatermark(file: File, options: WatermarkOptions): Promise<WatermarkResult> {
  if (options.kind === "text" && !options.text.trim()) {
    throw new Error("请输入水印文字");
  }
  if (options.kind === "image" && !options.imageFile) {
    throw new Error("请选择水印图片");
  }

  const source = await loadCanvasSource(file);
  let watermark: CanvasSource | null = null;

  try {
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器不支持 Canvas 图像处理");

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(source.source, 0, 0, source.width, source.height);
    context.save();
    context.globalAlpha = Math.min(1, Math.max(0, options.opacity));

    const ratio = Math.min(4, Math.max(0.45, Math.max(source.width, source.height) / 1000));
    const margin = Math.max(0, options.margin * ratio);

    if (options.kind === "text") {
      const fontSize = Math.max(8, options.fontSize * ratio);
      context.font = `600 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif`;
      context.fillStyle = options.color;
      context.textBaseline = "top";
      const text = options.text.trim();
      const textWidth = context.measureText(text).width;
      const textHeight = fontSize * 1.25;
      const point = getPosition(options.position, source.width, source.height, textWidth, textHeight, margin);
      context.translate(point.x + textWidth / 2, point.y + textHeight / 2);
      context.rotate((options.rotation * Math.PI) / 180);
      context.fillText(text, -textWidth / 2, -textHeight / 2);
    } else {
      const imageFile = options.imageFile;
      if (!imageFile) throw new Error("请选择水印图片");
      watermark = await loadCanvasSource(imageFile);
      const width = Math.min(source.width, Math.max(16, source.width * options.imageScale));
      const height = width * (watermark.height / watermark.width);
      const point = getPosition(options.position, source.width, source.height, width, height, margin);
      context.translate(point.x + width / 2, point.y + height / 2);
      context.rotate((options.rotation * Math.PI) / 180);
      context.drawImage(watermark.source, -width / 2, -height / 2, width, height);
    }

    context.restore();
    const mimeType = getOutputMime(file, options.outputFormat);
    const blob = await toBlob(canvas, mimeType, Math.min(1, Math.max(0.1, options.quality)));
    return {
      blob,
      fileName: `${getBaseName(file.name)}-水印.${getExtension(mimeType)}`,
      width: source.width,
      height: source.height,
      mimeType,
    };
  } finally {
    source.release();
    watermark?.release();
  }
}
