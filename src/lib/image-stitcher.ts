export type StitchLayout = "vertical" | "horizontal" | "grid";
export type StitchOutputFormat = "image/jpeg" | "image/png" | "image/webp";

export interface ImageStitchOptions {
  layout: StitchLayout;
  gap: number;
  backgroundColor: string;
  gridColumns: number;
  outputFormat: StitchOutputFormat;
  quality: number;
}

export interface ImageStitchResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: StitchOutputFormat;
  fileName: string;
}

interface LoadedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

interface Placement {
  image: LoadedImage;
  x: number;
  y: number;
}

const MAX_CANVAS_SIDE = 32_767;
const MAX_CANVAS_PIXELS = 100_000_000;

async function loadImage(file: File): Promise<LoadedImage> {
  try {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  } catch {
    return new Promise<LoadedImage>((resolve, reject) => {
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

function getOutputExtension(mimeType: StitchOutputFormat): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

function buildLayout(
  images: LoadedImage[],
  options: ImageStitchOptions,
): { width: number; height: number; placements: Placement[] } {
  const gap = Math.max(0, Math.round(options.gap));
  if (options.layout === "horizontal") {
    const width = images.reduce((total, image) => total + image.width, 0) + gap * (images.length - 1);
    const height = Math.max(...images.map((image) => image.height));
    let offset = 0;
    return {
      width,
      height,
      placements: images.map((image) => {
        const placement = { image, x: offset, y: Math.round((height - image.height) / 2) };
        offset += image.width + gap;
        return placement;
      }),
    };
  }

  if (options.layout === "vertical") {
    const width = Math.max(...images.map((image) => image.width));
    const height = images.reduce((total, image) => total + image.height, 0) + gap * (images.length - 1);
    let offset = 0;
    return {
      width,
      height,
      placements: images.map((image) => {
        const placement = { image, x: Math.round((width - image.width) / 2), y: offset };
        offset += image.height + gap;
        return placement;
      }),
    };
  }

  const columns = Math.max(1, Math.min(images.length, Math.round(options.gridColumns)));
  const rows = Math.ceil(images.length / columns);
  const cellWidth = Math.max(...images.map((image) => image.width));
  const cellHeight = Math.max(...images.map((image) => image.height));
  const width = cellWidth * columns + gap * (columns - 1);
  const height = cellHeight * rows + gap * (rows - 1);
  return {
    width,
    height,
    placements: images.map((image, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const cellX = column * (cellWidth + gap);
      const cellY = row * (cellHeight + gap);
      return {
        image,
        x: cellX + Math.round((cellWidth - image.width) / 2),
        y: cellY + Math.round((cellHeight - image.height) / 2),
      };
    }),
  };
}

function toBlob(canvas: HTMLCanvasElement, mimeType: StitchOutputFormat, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片导出失败，请降低拼接数量或分辨率后重试"))),
      mimeType,
      mimeType === "image/png" ? undefined : Math.min(1, Math.max(0.4, quality)),
    );
  });
}

/**
 * 保持原始像素尺寸拼接多张本地图片。网格模式用最大的图片作为单元格尺寸，
 * 小图会居中留白，避免为了对齐而二次拉伸内容。
 */
export async function stitchImages(files: File[], options: ImageStitchOptions): Promise<ImageStitchResult> {
  if (files.length < 2) throw new Error("请至少选择两张图片");

  const images = await Promise.all(files.map((file) => loadImage(file)));
  try {
    const layout = buildLayout(images, options);
    if (
      layout.width > MAX_CANVAS_SIDE ||
      layout.height > MAX_CANVAS_SIDE ||
      layout.width * layout.height > MAX_CANVAS_PIXELS
    ) {
      throw new Error("拼接后的画布过大，请减少图片数量、间距或图片分辨率");
    }

    const canvas = document.createElement("canvas");
    canvas.width = layout.width;
    canvas.height = layout.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器不支持 Canvas 图片处理");
    context.fillStyle = options.backgroundColor;
    context.fillRect(0, 0, layout.width, layout.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    layout.placements.forEach(({ image, x, y }) => context.drawImage(image.source, x, y));

    const blob = await toBlob(canvas, options.outputFormat, options.quality);
    return {
      blob,
      width: layout.width,
      height: layout.height,
      mimeType: options.outputFormat,
      fileName: `图片拼接.${getOutputExtension(options.outputFormat)}`,
    };
  } finally {
    images.forEach((image) => image.release());
  }
}
