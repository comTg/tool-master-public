// 图片打码 / 马赛克的纯逻辑。
//
// 安全前提：遮盖必须真正改写**像素数据**再重新编码导出。
// 只在画布上叠加一层图形（哪怕看起来一样）导出后可能被还原，那不是打码而是贴纸。
// 因此这里所有遮盖都作用在 ImageData 的字节上，导出时也从新 canvas 编码（顺带剥掉 EXIF）。
//
// 撤销栈保存的是「区域列表」而不是整幅 ImageData：一张 4000×3000 的图每步快照约 48MB，
// 存几步就会把内存吃满；区域列表只有几十字节，重放一遍即可得到相同结果。

export type MosaicType = "mosaic" | "blur" | "solid";

export interface MosaicTypeProfile {
  label: string;
  hint: string;
}

export const MOSAIC_TYPES: Record<MosaicType, MosaicTypeProfile> = {
  mosaic: { label: "马赛克", hint: "按块取平均色，块越大越不可辨" },
  blur: { label: "模糊", hint: "观感自然，但强度不足时仍可能被辨认" },
  solid: { label: "纯色遮盖", hint: "最彻底，信息完全丢失" },
};

export interface Point {
  x: number;
  y: number;
}

interface RegionBase {
  id: string;
  type: MosaicType;
  /** 马赛克块大小 / 模糊半径，单位为图片像素 */
  strength: number;
  /** 纯色遮盖用的颜色（#rrggbb） */
  color: string;
}

export interface RectRegion extends RegionBase {
  shape: "rect";
  /** 均为图片像素坐标 */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrushRegion extends RegionBase {
  shape: "brush";
  points: Point[];
  /** 笔刷半径，图片像素 */
  radius: number;
}

export type MosaicRegion = RectRegion | BrushRegion;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 区域的包围盒（已按图片边界裁剪），返回 null 表示完全在画面外或面积为 0。 */
export function regionBounds(region: MosaicRegion, imageWidth: number, imageHeight: number): Box | null {
  let left: number;
  let top: number;
  let right: number;
  let bottom: number;

  if (region.shape === "rect") {
    left = Math.min(region.x, region.x + region.width);
    top = Math.min(region.y, region.y + region.height);
    right = Math.max(region.x, region.x + region.width);
    bottom = Math.max(region.y, region.y + region.height);
  } else {
    if (region.points.length === 0) return null;
    left = Math.min(...region.points.map((point) => point.x)) - region.radius;
    top = Math.min(...region.points.map((point) => point.y)) - region.radius;
    right = Math.max(...region.points.map((point) => point.x)) + region.radius;
    bottom = Math.max(...region.points.map((point) => point.y)) + region.radius;
  }

  const x = Math.max(0, Math.floor(left));
  const y = Math.max(0, Math.floor(top));
  const width = Math.min(imageWidth, Math.ceil(right)) - x;
  const height = Math.min(imageHeight, Math.ceil(bottom)) - y;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/**
 * 生成区域的覆盖掩码（1 = 需要遮盖），坐标相对于 box 左上角。
 * 笔刷把相邻采样点之间按半径的一半插值补点，否则快速拖动会画成断续的圆点。
 */
function buildMask(region: MosaicRegion, box: Box): Uint8Array {
  const mask = new Uint8Array(box.width * box.height);
  if (region.shape === "rect") {
    mask.fill(1);
    return mask;
  }

  const radius = Math.max(1, region.radius);
  const stamp = (cx: number, cy: number) => {
    const minX = Math.max(0, Math.floor(cx - radius) - box.x);
    const maxX = Math.min(box.width - 1, Math.ceil(cx + radius) - box.x);
    const minY = Math.max(0, Math.floor(cy - radius) - box.y);
    const maxY = Math.min(box.height - 1, Math.ceil(cy + radius) - box.y);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x + box.x - cx;
        const dy = y + box.y - cy;
        if (dx * dx + dy * dy <= radius * radius) mask[y * box.width + x] = 1;
      }
    }
  };

  const points = region.points;
  stamp(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1];
    const to = points[index];
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(distance / (radius / 2)));
    for (let step = 1; step <= steps; step++) {
      stamp(from.x + ((to.x - from.x) * step) / steps, from.y + ((to.y - from.y) * step) / steps);
    }
  }
  return mask;
}

function hexToRgb(hex: string): [number, number, number] {
  const match = /^#?([\da-f]{6})$/i.exec(hex.trim());
  if (!match) return [0, 0, 0];
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** 对 box 区域做块平均（马赛克）。块网格以图片原点对齐，保证多次涂抹的块边界一致。 */
function mosaicBox(data: Uint8ClampedArray, imageWidth: number, box: Box, blockSize: number): Uint8ClampedArray {
  const size = Math.max(2, Math.round(blockSize));
  const output = new Uint8ClampedArray(box.width * box.height * 4);

  const startBlockX = Math.floor(box.x / size) * size;
  const startBlockY = Math.floor(box.y / size) * size;

  for (let blockY = startBlockY; blockY < box.y + box.height; blockY += size) {
    for (let blockX = startBlockX; blockX < box.x + box.width; blockX += size) {
      // 先在整图坐标下求块内平均色，再写回落在 box 内的部分
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      const maxY = Math.min(blockY + size, box.y + box.height);
      const maxX = Math.min(blockX + size, box.x + box.width);
      const minY = Math.max(blockY, box.y);
      const minX = Math.max(blockX, box.x);
      for (let y = minY; y < maxY; y++) {
        for (let x = minX; x < maxX; x++) {
          const index = (y * imageWidth + x) * 4;
          r += data[index];
          g += data[index + 1];
          b += data[index + 2];
          a += data[index + 3];
          count += 1;
        }
      }
      if (count === 0) continue;
      const average = [r / count, g / count, b / count, a / count];
      for (let y = minY; y < maxY; y++) {
        for (let x = minX; x < maxX; x++) {
          const target = ((y - box.y) * box.width + (x - box.x)) * 4;
          output[target] = average[0];
          output[target + 1] = average[1];
          output[target + 2] = average[2];
          output[target + 3] = average[3];
        }
      }
    }
  }
  return output;
}

/** 对 box 区域做两趟盒式模糊（水平 + 垂直），近似高斯，复杂度与半径无关。 */
function blurBox(data: Uint8ClampedArray, imageWidth: number, box: Box, radius: number): Uint8ClampedArray {
  const size = Math.max(1, Math.round(radius));
  const width = box.width;
  const height = box.height;
  const source = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = ((y + box.y) * imageWidth + (x + box.x)) * 4;
      const to = (y * width + x) * 4;
      source[to] = data[from];
      source[to + 1] = data[from + 1];
      source[to + 2] = data[from + 2];
      source[to + 3] = data[from + 3];
    }
  }

  const horizontal = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let offset = -size; offset <= size; offset++) {
        const sampleX = Math.min(width - 1, Math.max(0, x + offset));
        const index = (y * width + sampleX) * 4;
        r += source[index];
        g += source[index + 1];
        b += source[index + 2];
        a += source[index + 3];
        count += 1;
      }
      const target = (y * width + x) * 4;
      horizontal[target] = r / count;
      horizontal[target + 1] = g / count;
      horizontal[target + 2] = b / count;
      horizontal[target + 3] = a / count;
    }
  }

  const output = new Uint8ClampedArray(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let offset = -size; offset <= size; offset++) {
        const sampleY = Math.min(height - 1, Math.max(0, y + offset));
        const index = (sampleY * width + x) * 4;
        r += horizontal[index];
        g += horizontal[index + 1];
        b += horizontal[index + 2];
        a += horizontal[index + 3];
        count += 1;
      }
      const target = (y * width + x) * 4;
      output[target] = r / count;
      output[target + 1] = g / count;
      output[target + 2] = b / count;
      output[target + 3] = a / count;
    }
  }
  return output;
}

/**
 * 按顺序把所有区域应用到图像上，返回新的 ImageData（不修改入参）。
 * 每个区域自带遮盖方式与强度，因此重放区域列表一定能得到同样的结果——撤销/重做就靠这个性质。
 */
export function applyMosaic(image: ImageData, regions: MosaicRegion[]): ImageData {
  const output = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
  const data = output.data;

  for (const region of regions) {
    const box = regionBounds(region, image.width, image.height);
    if (!box) continue;
    const mask = buildMask(region, box);

    let patch: Uint8ClampedArray;
    if (region.type === "mosaic") {
      patch = mosaicBox(data, image.width, box, region.strength);
    } else if (region.type === "blur") {
      patch = blurBox(data, image.width, box, region.strength);
    } else {
      const [r, g, b] = hexToRgb(region.color);
      patch = new Uint8ClampedArray(box.width * box.height * 4);
      for (let index = 0; index < patch.length; index += 4) {
        patch[index] = r;
        patch[index + 1] = g;
        patch[index + 2] = b;
        patch[index + 3] = 255;
      }
    }

    for (let y = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++) {
        if (!mask[y * box.width + x]) continue;
        const from = (y * box.width + x) * 4;
        const to = ((y + box.y) * image.width + (x + box.x)) * 4;
        data[to] = patch[from];
        data[to + 1] = patch[from + 1];
        data[to + 2] = patch[from + 2];
        data[to + 3] = patch[from + 3];
      }
    }
  }

  return output;
}

/** 按图片尺寸给一个合理的默认强度：小图别糊成一团，大图别看得出人脸。 */
export function defaultStrength(width: number, height: number): number {
  return Math.max(6, Math.round(Math.min(width, height) / 40));
}

export type ExportFormat = "png" | "jpeg";

/**
 * 把处理后的 ImageData 编码成 Blob。
 * 重新绘制到新 canvas 再编码，原图的 EXIF / GPS 等元数据天然不会被带出去。
 */
export async function encodeImageData(image: ImageData, format: ExportFormat, quality = 0.92): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建绘图上下文");
  if (format === "jpeg") {
    // JPEG 无透明通道，先铺白底，避免透明区域变黑
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.putImageData(image, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片编码失败"))),
      format === "jpeg" ? "image/jpeg" : "image/png",
      format === "jpeg" ? quality : undefined,
    );
  });
}

export function createOutputName(inputName: string, format: ExportFormat): string {
  const base = inputName.replace(/\.[^.]+$/, "") || "图片";
  return `${base}-已打码.${format === "jpeg" ? "jpg" : "png"}`;
}
