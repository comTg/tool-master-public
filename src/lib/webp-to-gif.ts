// WebP → GIF，全程在浏览器本地完成（动图保留全部帧与每帧时长）。
//
// 浏览器没有现成的「逐帧读 WebP 动图」通用接口：<img> / createImageBitmap 只给第一帧，
// ImageDecoder 又不是所有浏览器都有。所以这里自己拆容器：把每个 ANMF 帧重新包成一张
// 独立的静态 WebP 交给浏览器解码，再按动图规则合成整幅画面，最后逐帧编码成 GIF。
//
// 容器格式见 https://developers.google.com/speed/webp/docs/riff_container
import { GIFEncoder, applyPalette, quantize } from "gifenc";

/** 一帧动画：image 是可以单独解码的静态 WebP，其余是它在画布上的摆放与合成方式 */
export interface WebpFrame {
  image: Uint8Array;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 显示时长（毫秒） */
  duration: number;
  /** true：与下方画面按透明度混合；false：直接覆盖这块矩形 */
  blend: boolean;
  /** 显示完后是否把这块矩形清成透明 */
  clearAfter: boolean;
}

export interface WebpAnimation {
  width: number;
  height: number;
  frames: WebpFrame[];
}

/** GIF 只有「透明 / 不透明」两档，低于这个透明度的像素算透明 */
const ALPHA_THRESHOLD = 128;
/** 画布像素总量（宽 × 高 × 帧数）上限，再大转换要好几分钟，GIF 也大到没法用 */
const MAX_TOTAL_PIXELS = 600_000_000;

const readUint24 = (data: Uint8Array, offset: number) =>
  data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16);

const readUint32 = (data: Uint8Array, offset: number) => (readUint24(data, offset) | (data[offset + 3] << 24)) >>> 0;

const readFourCC = (data: Uint8Array, offset: number) =>
  String.fromCharCode(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]);

interface RiffChunk {
  id: string;
  /** 数据区（不含 8 字节块头） */
  data: Uint8Array;
}

/** 依次读出 RIFF 块；块数据按偶数字节对齐，末块被截断时取剩余部分 */
function readChunks(data: Uint8Array, start: number): RiffChunk[] {
  const chunks: RiffChunk[] = [];
  let offset = start;
  while (offset + 8 <= data.length) {
    const size = readUint32(data, offset + 4);
    chunks.push({ id: readFourCC(data, offset), data: data.subarray(offset + 8, offset + 8 + size) });
    offset += 8 + size + (size & 1);
  }
  return chunks;
}

function writeChunk(target: Uint8Array, offset: number, id: string, data: Uint8Array): number {
  for (let i = 0; i < 4; i++) target[offset + i] = id.charCodeAt(i);
  new DataView(target.buffer).setUint32(offset + 4, data.length, true);
  target.set(data, offset + 8);
  return offset + 8 + data.length + (data.length & 1);
}

/** 把一帧的图像块（可能带独立的 ALPH 透明通道）包成完整的静态 WebP 文件 */
function wrapStillWebp(chunks: RiffChunk[], width: number, height: number): Uint8Array {
  const parts = [...chunks];
  if (chunks.some((chunk) => chunk.id === "ALPH")) {
    // 有 ALPH 块时必须用扩展格式：VP8X 头里置 alpha 标志位，并写明画布尺寸
    const header = new Uint8Array(10);
    header[0] = 0x10;
    for (let i = 0; i < 3; i++) {
      header[4 + i] = ((width - 1) >> (8 * i)) & 0xff;
      header[7 + i] = ((height - 1) >> (8 * i)) & 0xff;
    }
    parts.unshift({ id: "VP8X", data: header });
  }

  const bodySize = parts.reduce((total, { data }) => total + 8 + data.length + (data.length & 1), 4);
  const file = new Uint8Array(8 + bodySize);
  file.set([0x52, 0x49, 0x46, 0x46]); // "RIFF"
  new DataView(file.buffer).setUint32(4, bodySize, true);
  file.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"
  let offset = 12;
  for (const { id, data } of parts) offset = writeChunk(file, offset, id, data);
  return file;
}

/** 解析 WebP 动图；静态图返回 null，不是 WebP 则抛错 */
export function parseWebpAnimation(data: Uint8Array): WebpAnimation | null {
  if (data.length < 12 || readFourCC(data, 0) !== "RIFF" || readFourCC(data, 8) !== "WEBP") {
    throw new Error("不是有效的 WebP 文件");
  }

  const chunks = readChunks(data, 12);
  const header = chunks.find((chunk) => chunk.id === "VP8X");
  const frameChunks = chunks.filter((chunk) => chunk.id === "ANMF" && chunk.data.length > 16);
  if (!header || header.data.length < 10 || frameChunks.length === 0) return null;

  const frames = frameChunks.map(({ data: frame }): WebpFrame => {
    const width = readUint24(frame, 6) + 1;
    const height = readUint24(frame, 9) + 1;
    const flags = frame[15];
    const images = readChunks(frame, 16).filter(({ id }) => id === "ALPH" || id === "VP8 " || id === "VP8L");
    return {
      image: wrapStillWebp(images, width, height),
      // 偏移量按 2 像素为单位存储
      x: readUint24(frame, 0) * 2,
      y: readUint24(frame, 3) * 2,
      width,
      height,
      duration: readUint24(frame, 12),
      blend: (flags & 0b10) === 0,
      clearAfter: (flags & 0b01) !== 0,
    };
  });

  return { width: readUint24(header.data, 4) + 1, height: readUint24(header.data, 7) + 1, frames };
}

function createContext(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("当前浏览器不支持 Canvas 处理");
  return context;
}

/** 当前像素不透明，且与底图同一位置的颜色完全一样 */
function isUnchanged(pixels: Uint8ClampedArray, base: Uint8ClampedArray, offset: number): boolean {
  return (
    base[offset + 3] >= ALPHA_THRESHOLD &&
    pixels[offset] === base[offset] &&
    pixels[offset + 1] === base[offset + 1] &&
    pixels[offset + 2] === base[offset + 2]
  );
}

/** 是否有像素从不透明变成透明：GIF 新一帧盖不掉旧像素，只能让上一帧显示完先清空 */
function needsClear(shown: Uint8ClampedArray, next: Uint8ClampedArray): boolean {
  for (let i = 3; i < shown.length; i += 4) {
    if (shown[i] >= ALPHA_THRESHOLD && next[i] < ALPHA_THRESHOLD) return true;
  }
  return false;
}

/**
 * 把一帧转成索引色：调色板最后一位固定留给透明色。
 * base 是这一帧之前屏幕上已有的画面，与它相同的像素写成透明（沿用旧画面），能大幅减小体积。
 */
function indexFrame(pixels: Uint8ClampedArray, base: Uint8ClampedArray | null) {
  const count = pixels.length / 4;
  const positions = new Uint32Array(count);
  const compact = new Uint8Array(pixels.length);
  let used = 0;
  for (let i = 0; i < count; i++) {
    const offset = i * 4;
    if (pixels[offset + 3] < ALPHA_THRESHOLD || (base && isUnchanged(pixels, base, offset))) continue;
    positions[used] = i;
    compact[used * 4] = pixels[offset];
    compact[used * 4 + 1] = pixels[offset + 1];
    compact[used * 4 + 2] = pixels[offset + 2];
    compact[used * 4 + 3] = 255;
    used++;
  }

  // gifenc 直接读底层 buffer，必须传恰好这么长的独立副本
  const visible = compact.slice(0, used * 4);
  const palette = used > 0 ? quantize(visible, 255, { format: "rgb565" }) : [];
  const transparentIndex = palette.length;
  const index = new Uint8Array(count).fill(transparentIndex);
  if (used > 0) {
    const colors = applyPalette(visible, palette, "rgb565");
    for (let i = 0; i < used; i++) index[positions[i]] = colors[i];
  }
  return { index, palette: [...palette, [0, 0, 0]], transparentIndex };
}

/** 让出主线程，转换长动图时页面不会失去响应 */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** 逐帧编码。帧用异步迭代器提供，同一时刻只有两帧画面留在内存里 */
async function encodeGif(
  frames: AsyncIterable<{ pixels: Uint8ClampedArray; duration: number }>,
  width: number,
  height: number,
  animated: boolean,
): Promise<Blob> {
  const gif = GIFEncoder();
  let base: Uint8ClampedArray | null = null;
  let pending: { pixels: Uint8ClampedArray; duration: number } | null = null;

  const writePending = (next: Uint8ClampedArray | null) => {
    if (!pending) return;
    const { index, palette, transparentIndex } = indexFrame(pending.pixels, base);
    // 末帧之后会从头循环，按「清空」处理，避免残影叠到第一帧上
    const clear = next ? needsClear(pending.pixels, next) : true;
    gif.writeFrame(index, width, height, {
      palette,
      transparent: true,
      transparentIndex,
      delay: pending.duration,
      dispose: animated ? (clear ? 2 : 1) : 0,
      repeat: animated ? 0 : -1,
    });
    base = clear ? null : pending.pixels;
  };

  for await (const frame of frames) {
    writePending(frame.pixels);
    pending = frame;
    await nextTask();
  }
  writePending(null);
  gif.finish();
  return new Blob([gif.bytes()], { type: "image/gif" });
}

/** 按 WebP 的混合与清除规则逐帧合成整幅画面 */
async function* composeFrames({ width, height, frames }: WebpAnimation) {
  const context = createContext(width, height);
  for (const frame of frames) {
    const bitmap = await createImageBitmap(new Blob([frame.image], { type: "image/webp" }));
    if (!frame.blend) context.clearRect(frame.x, frame.y, frame.width, frame.height);
    context.drawImage(bitmap, frame.x, frame.y);
    bitmap.close();
    yield { pixels: context.getImageData(0, 0, width, height).data, duration: frame.duration };
    if (frame.clearAfter) context.clearRect(frame.x, frame.y, frame.width, frame.height);
  }
}

async function* stillFrame(bitmap: ImageBitmap) {
  const context = createContext(bitmap.width, bitmap.height);
  context.drawImage(bitmap, 0, 0);
  yield { pixels: context.getImageData(0, 0, bitmap.width, bitmap.height).data, duration: 0 };
}

/** WebP 转 GIF：动图保留全部帧并无限循环，静态图得到单帧 GIF */
export async function convertWebpToGif(file: Blob): Promise<Blob> {
  const animation = parseWebpAnimation(new Uint8Array(await file.arrayBuffer()));

  if (!animation) {
    const bitmap = await createImageBitmap(file);
    try {
      return await encodeGif(stillFrame(bitmap), bitmap.width, bitmap.height, false);
    } finally {
      bitmap.close();
    }
  }

  const { width, height, frames } = animation;
  if (width * height * frames.length > MAX_TOTAL_PIXELS) {
    throw new Error(`动图过大（${width}×${height}，${frames.length} 帧），请先缩小尺寸或减少帧数`);
  }
  return encodeGif(composeFrames(animation), width, height, true);
}
