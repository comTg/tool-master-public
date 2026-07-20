import { Zip, ZipDeflate, ZipPassThrough, inflateSync } from "fflate";

// 通过重新编码 Office 文档（docx/xlsx/pptx，本质是 ZIP）内部的照片来压缩体积，
// 不改动文字、排版与文档结构，全程在浏览器本地完成、不上传。
//
// 为了能处理 1G 以上的文档而不撑爆内存，这里采用「流式」策略：
//   1. 只用 File.slice() 读取 ZIP 的尾部与中央目录，解析出条目清单；
//   2. 逐个条目按需读取（每次只把一张图读进内存），处理后立刻写入输出；
//   3. 输出用 fflate 的流式 Zip 边生成边收集分片。
// 峰值内存约等于「单张最大图片 + 已生成输出」，而非整份文档。

export interface DocxCompressOptions {
  /** 图片最长边的像素上限，超过则等比缩小 */
  maxEdge: number;
  /** JPEG 重编码质量，0~1 */
  jpegQuality: number;
}

export interface DocxCompressProgress {
  phase: "scanning" | "processing" | "packing";
  current: number;
  total: number;
  fileName?: string;
}

export interface DocxCompressResult {
  blob: Blob;
  originalSize: number;
  compressedSize: number;
  /** 命中的照片数量（jpg/png） */
  imagesFound: number;
  /** 实际被重编码变小的照片数量 */
  imagesShrunk: number;
}

interface ZipEntry {
  name: string;
  /** 压缩方式：0=存储，8=deflate */
  method: number;
  compSize: number;
  localOffset: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const ZIP64_SENTINEL = 0xffffffff;

async function sliceBytes(file: File, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

function makeDataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** 从 ZIP 尾部定位并解析中央目录，得到条目清单。 */
async function readCentralDirectory(file: File): Promise<ZipEntry[]> {
  const size = file.size;
  // EOCD 固定 22 字节，注释最长 65535 字节
  const tailLen = Math.min(size, 65557);
  const tail = await sliceBytes(file, size - tailLen, size);

  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("这不是有效的 Office 文档（未找到 ZIP 结构）");

  const dv = makeDataView(tail);
  if (dv.getUint32(eocd, true) !== SIG_EOCD) throw new Error("文档结构损坏");
  const totalEntries = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (cdOffset === ZIP64_SENTINEL || cdSize === ZIP64_SENTINEL || totalEntries === 0xffff) {
    throw new Error("文档使用了 ZIP64 结构（通常大于 4GB），暂不支持");
  }

  const cd = await sliceBytes(file, cdOffset, cdOffset + cdSize);
  const cddv = makeDataView(cd);
  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cddv.getUint32(p, true) !== SIG_CENTRAL) throw new Error("中央目录解析失败");
    const method = cddv.getUint16(p + 10, true);
    const compSize = cddv.getUint32(p + 20, true);
    const nameLen = cddv.getUint16(p + 28, true);
    const extraLen = cddv.getUint16(p + 30, true);
    const commentLen = cddv.getUint16(p + 32, true);
    const localOffset = cddv.getUint32(p + 42, true);
    if (compSize === ZIP64_SENTINEL || localOffset === ZIP64_SENTINEL) {
      throw new Error("文档使用了 ZIP64 结构（通常大于 4GB），暂不支持");
    }
    const name = decoder.decode(cd.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** 读取单个条目的原始（已解压）字节。 */
async function readEntryData(file: File, entry: ZipEntry): Promise<Uint8Array> {
  const header = await sliceBytes(file, entry.localOffset, entry.localOffset + 30);
  const dv = makeDataView(header);
  if (dv.getUint32(0, true) !== SIG_LOCAL) throw new Error(`条目「${entry.name}」的本地头无效`);
  const nameLen = dv.getUint16(26, true);
  const extraLen = dv.getUint16(28, true);
  const dataStart = entry.localOffset + 30 + nameLen + extraLen;
  const comp = await sliceBytes(file, dataStart, dataStart + entry.compSize);
  if (entry.method === 0) return comp;
  if (entry.method === 8) return inflateSync(comp);
  throw new Error(`条目「${entry.name}」使用了不支持的压缩方式 ${entry.method}`);
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function createCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasToBlob(canvas: AnyCanvas, type: string, quality?: number): Promise<Blob> {
  if (typeof OffscreenCanvas !== "undefined" && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type, quality });
  }
  return new Promise((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片导出失败"))),
      type,
      quality,
    );
  });
}

const JPEG_EXT = /\.jpe?g$/i;
const PNG_EXT = /\.png$/i;

function isPhoto(name: string): boolean {
  return JPEG_EXT.test(name) || PNG_EXT.test(name);
}

/**
 * 重新编码一张图片：超过最长边则等比缩小，JPEG 按质量重编码。
 * 返回处理后的字节；若无法解码或不划算则返回 null（调用方保留原图）。
 */
async function recompressImage(bytes: Uint8Array, name: string, opts: DocxCompressOptions): Promise<Uint8Array | null> {
  const isJpeg = JPEG_EXT.test(name);
  const isPng = PNG_EXT.test(name);
  if (!isJpeg && !isPng) return null;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes]), { imageOrientation: "from-image" });
  } catch {
    return null; // 浏览器无法解码（如 CMYK JPEG 等），原样保留
  }

  const { width, height } = bitmap;
  const longEdge = Math.max(width, height);
  const scale = longEdge > opts.maxEdge ? opts.maxEdge / longEdge : 1;

  // PNG 在不需要缩放时重编码通常不会更小，直接跳过以免浪费且避免变大
  if (isPng && scale === 1) {
    bitmap.close();
    return null;
  }

  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));
  const canvas = createCanvas(targetW, targetH);
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) {
    bitmap.close();
    return null;
  }
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  bitmap.close();

  const type = isJpeg ? "image/jpeg" : "image/png";
  const blob = await canvasToBlob(canvas, type, isJpeg ? opts.jpegQuality : undefined);
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 压缩 Office 文档内部的照片。逐条目流式处理并输出为新的 Blob。
 */
export async function compressOfficeImages(
  file: File,
  opts: DocxCompressOptions,
  onProgress?: (progress: DocxCompressProgress) => void,
): Promise<DocxCompressResult> {
  onProgress?.({ phase: "scanning", current: 0, total: 0 });
  const entries = await readCentralDirectory(file);
  const total = entries.length;

  const chunks: Uint8Array[] = [];
  let zipError: Error | null = null;
  const zip = new Zip((err, data) => {
    if (err) zipError = err;
    else if (data) chunks.push(data);
  });

  let imagesFound = 0;
  let imagesShrunk = 0;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    onProgress?.({ phase: "processing", current: i + 1, total, fileName: entry.name });

    // 目录条目：原样写入空条目
    if (entry.name.endsWith("/")) {
      const dir = new ZipPassThrough(entry.name);
      zip.add(dir);
      dir.push(new Uint8Array(0), true);
      continue;
    }

    const data = await readEntryData(file, entry);
    let outData = data;
    let store = entry.method === 0;

    if (isPhoto(entry.name)) {
      imagesFound += 1;
      const recompressed = await recompressImage(data, entry.name, opts);
      if (recompressed && recompressed.length < data.length) {
        outData = recompressed;
        imagesShrunk += 1;
      }
      // 图片本身已是压缩格式，输出统一用「存储」避免二次 deflate 浪费
      store = true;
      // 让出事件循环，保证进度 UI 能刷新
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    const stream = store ? new ZipPassThrough(entry.name) : new ZipDeflate(entry.name, { level: 6 });
    zip.add(stream);
    stream.push(outData, true);

    if (zipError) throw zipError;
  }

  onProgress?.({ phase: "packing", current: total, total });
  zip.end();
  if (zipError) throw zipError;

  const blob = new Blob(chunks as BlobPart[], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  return {
    blob,
    originalSize: file.size,
    compressedSize: blob.size,
    imagesFound,
    imagesShrunk,
  };
}
