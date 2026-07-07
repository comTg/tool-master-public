import JSZip from "jszip";

export interface DetectedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectRegionsOptions {
  tolerance: number;
  minAreaRatio: number;
  padding: number;
}

export interface LoadedGridImage {
  image: HTMLImageElement;
  width: number;
  height: number;
}

interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface ComponentBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
}

const DEFAULT_OPTIONS: DetectRegionsOptions = {
  tolerance: 24,
  minAreaRatio: 0.005,
  padding: 0,
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function getPixel(data: Uint8ClampedArray, index: number): RGBA {
  const offset = index * 4;
  return { r: data[offset], g: data[offset + 1], b: data[offset + 2], a: data[offset + 3] };
}

function colorDistance(a: RGBA, b: RGBA) {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  const da = a.a - b.a;
  return Math.sqrt(dr * dr + dg * dg + db * db + da * da);
}

export function detectBackgroundColor(imageData: ImageData): RGBA {
  const { data, width, height } = imageData;
  const corners = [
    getPixel(data, 0),
    getPixel(data, width - 1),
    getPixel(data, (height - 1) * width),
    getPixel(data, (height - 1) * width + width - 1),
  ];

  if (corners.every((corner) => corner.a < 8)) {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  const referenceCorner = corners[0];
  const cornersAgree = corners.every((corner) => colorDistance(corner, referenceCorner) < 24);

  if (cornersAgree) {
    return referenceCorner;
  }

  const buckets = new Map<string, { color: RGBA; count: number }>();
  const totalPixels = width * height;
  const sampleStep = Math.max(1, Math.floor(totalPixels / 20000));

  for (let index = 0; index < totalPixels; index += sampleStep) {
    const pixel = getPixel(data, index);
    const key = `${pixel.r >> 4}-${pixel.g >> 4}-${pixel.b >> 4}-${pixel.a >> 4}`;
    const bucket = buckets.get(key);

    if (bucket) {
      bucket.count += 1;
    } else {
      buckets.set(key, { color: pixel, count: 1 });
    }
  }

  let best: { color: RGBA; count: number } | null = null;

  for (const bucket of buckets.values()) {
    if (!best || bucket.count > best.count) {
      best = bucket;
    }
  }

  return best?.color ?? referenceCorner;
}

function buildForegroundMask(imageData: ImageData, background: RGBA, tolerance: number): Uint8Array {
  const { data, width, height } = imageData;
  const mask = new Uint8Array(width * height);
  const threshold = 8 + (clamp(tolerance, 0, 100) / 100) * 240;

  for (let index = 0; index < width * height; index += 1) {
    const pixel = getPixel(data, index);
    mask[index] = colorDistance(pixel, background) > threshold ? 1 : 0;
  }

  return mask;
}

function findConnectedComponents(mask: Uint8Array, width: number, height: number): ComponentBounds[] {
  const visited = new Uint8Array(width * height);
  const components: ComponentBounds[] = [];
  const stack: number[] = [];

  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] === 0 || visited[start] === 1) {
      continue;
    }

    stack.push(start);
    visited[start] = 1;

    let minX = start % width;
    let maxX = minX;
    let minY = Math.floor(start / width);
    let maxY = minY;
    let area = 0;

    while (stack.length > 0) {
      const current = stack.pop() as number;
      const x = current % width;
      const y = Math.floor(current / width);

      area += 1;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);

      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) {
            continue;
          }

          const nx = x + dx;
          const ny = y + dy;

          if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
            continue;
          }

          const neighborIndex = ny * width + nx;

          if (mask[neighborIndex] === 1 && visited[neighborIndex] === 0) {
            visited[neighborIndex] = 1;
            stack.push(neighborIndex);
          }
        }
      }
    }

    components.push({ minX, minY, maxX, maxY, area });
  }

  return components;
}

function boundsToRegion(
  bounds: ComponentBounds,
  padding: number,
  width: number,
  height: number,
): DetectedRegion {
  const x = clamp(bounds.minX - padding, 0, width - 1);
  const y = clamp(bounds.minY - padding, 0, height - 1);
  const right = clamp(bounds.maxX + padding + 1, x + 1, width);
  const bottom = clamp(bounds.maxY + padding + 1, y + 1, height);

  return {
    x,
    y,
    width: right - x,
    height: bottom - y,
  };
}

function sortRegionsInReadingOrder(regions: DetectedRegion[]): DetectedRegion[] {
  if (regions.length === 0) {
    return regions;
  }

  const averageHeight = regions.reduce((sum, region) => sum + region.height, 0) / regions.length;
  const rowThreshold = averageHeight / 2;
  const sortedByY = [...regions].sort((a, b) => a.y - b.y);
  const rows: DetectedRegion[][] = [];

  for (const region of sortedByY) {
    const centerY = region.y + region.height / 2;
    const row = rows.find((candidateRow) => {
      const rowCenterY =
        candidateRow.reduce((sum, item) => sum + item.y + item.height / 2, 0) / candidateRow.length;
      return Math.abs(rowCenterY - centerY) <= rowThreshold;
    });

    if (row) {
      row.push(region);
    } else {
      rows.push([region]);
    }
  }

  rows.sort((a, b) => {
    const centerA = a.reduce((sum, item) => sum + item.y + item.height / 2, 0) / a.length;
    const centerB = b.reduce((sum, item) => sum + item.y + item.height / 2, 0) / b.length;
    return centerA - centerB;
  });

  return rows.flatMap((row) => [...row].sort((a, b) => a.x - b.x));
}

export function detectRegions(
  imageData: ImageData,
  options: Partial<DetectRegionsOptions> = {},
): DetectedRegion[] {
  const resolvedOptions = { ...DEFAULT_OPTIONS, ...options };
  const { width, height } = imageData;
  const background = detectBackgroundColor(imageData);
  const mask = buildForegroundMask(imageData, background, resolvedOptions.tolerance);
  const components = findConnectedComponents(mask, width, height);
  const totalArea = width * height;
  const minArea = totalArea * clamp(resolvedOptions.minAreaRatio, 0, 1);

  const regions = components
    .filter((component) => component.area >= minArea)
    .map((component) => boundsToRegion(component, resolvedOptions.padding, width, height));

  return sortRegionsInReadingOrder(regions);
}

export async function loadGridImage(file: File): Promise<LoadedGridImage> {
  const objectUrl = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("图片加载失败，当前浏览器可能不支持该格式"));
      element.src = objectUrl;
    });

    return { image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function createCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });

  if (!context) {
    throw new Error("当前浏览器不支持 Canvas 处理");
  }

  return { canvas, context };
}

export function getImageData(image: HTMLImageElement, width: number, height: number): ImageData {
  const { context } = createCanvas(width, height);
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("图片导出失败，请重试"));
        return;
      }

      resolve(blob);
    }, mimeType);
  });
}

export function resolveOutputMimeType(sourceMimeType: string) {
  if (sourceMimeType === "image/jpeg" || sourceMimeType === "image/webp") {
    return sourceMimeType;
  }

  return "image/png";
}

export async function cropRegions(
  image: HTMLImageElement,
  regions: DetectedRegion[],
  outputMimeType: string,
): Promise<Blob[]> {
  return Promise.all(
    regions.map(async (region) => {
      const { canvas, context } = createCanvas(region.width, region.height);
      context.drawImage(
        image,
        region.x,
        region.y,
        region.width,
        region.height,
        0,
        0,
        region.width,
        region.height,
      );
      return canvasToBlob(canvas, outputMimeType);
    }),
  );
}

function getExtensionFromMimeType(mimeType: string) {
  switch (mimeType) {
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    default:
      return "png";
  }
}

export async function packageRegionsAsZip(
  blobs: Blob[],
  mimeType: string,
  baseName: string,
): Promise<Blob> {
  const zip = new JSZip();
  const extension = getExtensionFromMimeType(mimeType);

  blobs.forEach((blob, index) => {
    const sliceNumber = String(index + 1).padStart(2, "0");
    zip.file(`${baseName}-slice-${sliceNumber}.${extension}`, blob);
  });

  return zip.generateAsync({ type: "blob" });
}
