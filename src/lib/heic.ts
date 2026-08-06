// iPhone HEIC / HEIF → JPEG / PNG / WebP 的纯逻辑。
//
// 三个关键决策：
//
// 1. **解码器从 /noprecache/ 运行时加载，不进 webpack 包**。
//    heic-to 把 libheif 的 WASM 内联进了一个约 3MB 的 JS 文件；若用 `import("heic-to")`
//    会生成一个 3MB chunk 并被 next-pwa 写进 Service Worker 预缓存，
//    等于让所有访客白下 3MB。因此改为 <script> 按需加载 IIFE 构建（见 scripts/copy-heic-assets.mjs）。
//
// 2. **解码到 ImageBitmap 后直接用 canvas 编码，不走 browser-image-transformer**。
//    那个模块的入口是 File，内部用 <img> 解码——而浏览器根本不认 HEIC，
//    要复用就得先编码成 PNG 再喂回去，一张 1200 万像素的照片会多出几十 MB 的中间产物。
//
// 3. **EXIF 默认剥离，可选重新写入**。canvas 重绘天然丢掉所有元数据（对隐私是好事），
//    但「转换后照片没有拍摄时间」在相册里很难用，所以用 exifr 读出关键信息后，
//    自己拼一个最小的 Exif APP1 段插回 JPEG（仅 JPEG 支持，PNG/WebP 无此段）。
//
// 全程在浏览器本地完成，照片不上传。

export const HEIC_RUNTIME_VERSION = "1.5.2";
const HEIC_SCRIPT_URL = `/noprecache/heic-to/${HEIC_RUNTIME_VERSION}/heic-to.js`;

/** 首次使用需要下载的解码器体积，界面上要如实告知。 */
export const HEIC_RUNTIME_SIZE_HINT = "约 3 MB";

type HeicToApi = ((args: {
  blob: Blob;
  type: "bitmap";
  options?: ImageBitmapOptions;
}) => Promise<ImageBitmap>) & {
  isHeic: (file: File) => Promise<boolean>;
};

let runtimePromise: Promise<HeicToApi> | null = null;

/** 加载解码器（幂等）。失败时清掉缓存的 Promise，让用户可以重试。 */
export function loadHeicRuntime(): Promise<HeicToApi> {
  runtimePromise ??= new Promise<HeicToApi>((resolve, reject) => {
    const existing = (window as unknown as { HeicTo?: HeicToApi }).HeicTo;
    if (existing) {
      resolve(existing);
      return;
    }
    const script = document.createElement("script");
    script.src = HEIC_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const api = (window as unknown as { HeicTo?: HeicToApi }).HeicTo;
      if (api) resolve(api);
      else reject(new Error("HEIC 解码器加载异常，请刷新页面重试"));
    };
    script.onerror = () => reject(new Error("HEIC 解码器下载失败，请检查网络后重试"));
    document.head.appendChild(script);
  }).catch((error) => {
    runtimePromise = null;
    throw error;
  });
  return runtimePromise;
}

/** 文件名后缀判断（免去为了判断而加载 3MB 解码器）。 */
export function looksLikeHeic(file: File): boolean {
  return /\.(heic|heif|hif)$/i.test(file.name) || /image\/hei[cf]/i.test(file.type);
}

// ---------------------------------------------------------------- EXIF 读取

export interface HeicExif {
  /** EXIF 日期格式 `YYYY:MM:DD HH:mm:ss` */
  dateTimeOriginal?: string;
  make?: string;
  model?: string;
  lensModel?: string;
  fNumber?: number;
  exposureTime?: number;
  iso?: number;
  focalLength?: number;
  latitude?: number;
  longitude?: number;
  altitude?: number;
}

function toExifDate(value: unknown): string | undefined {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return undefined;
  const pad = (input: number) => String(input).padStart(2, "0");
  return `${date.getFullYear()}:${pad(date.getMonth() + 1)}:${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`;
}

function toFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function toTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/** 用 exifr 读 HEIC 的元数据（exifr 原生支持 HEIC 容器）。读不到返回 null，不视为错误。 */
export async function readHeicExif(file: File): Promise<HeicExif | null> {
  try {
    const exifr = await import("exifr");
    const parse = (exifr as unknown as { parse: (input: File, options?: unknown) => Promise<unknown> }).parse;
    const raw = (await parse(file, { tiff: true, exif: true, gps: true })) as Record<string, unknown> | undefined;
    if (!raw) return null;
    return {
      dateTimeOriginal: toExifDate(raw.DateTimeOriginal ?? raw.CreateDate ?? raw.ModifyDate),
      make: toTrimmedString(raw.Make),
      model: toTrimmedString(raw.Model),
      lensModel: toTrimmedString(raw.LensModel),
      fNumber: toFiniteNumber(raw.FNumber),
      exposureTime: toFiniteNumber(raw.ExposureTime),
      iso: toFiniteNumber(raw.ISO),
      focalLength: toFiniteNumber(raw.FocalLength),
      latitude: toFiniteNumber(raw.latitude),
      longitude: toFiniteNumber(raw.longitude),
      altitude: toFiniteNumber(raw.GPSAltitude),
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 最小 Exif APP1 写入

type ExifValue =
  | { kind: "ascii"; text: string }
  | { kind: "short"; numbers: number[] }
  | { kind: "long"; numbers: number[] }
  | { kind: "rational"; pairs: [number, number][] }
  | { kind: "undefined"; bytes: number[] };

interface ExifEntry {
  tag: number;
  value: ExifValue;
}

const TYPE_CODE: Record<ExifValue["kind"], number> = { ascii: 2, short: 3, long: 4, rational: 5, undefined: 7 };

function encodeValue(value: ExifValue): { code: number; count: number; bytes: Uint8Array } {
  switch (value.kind) {
    case "ascii": {
      // ASCII 类型必须以 NUL 结尾，count 含结尾的 NUL
      const encoded = new TextEncoder().encode(`${value.text}\0`);
      return { code: TYPE_CODE.ascii, count: encoded.length, bytes: encoded };
    }
    case "short": {
      const bytes = new Uint8Array(value.numbers.length * 2);
      const view = new DataView(bytes.buffer);
      value.numbers.forEach((number, index) => view.setUint16(index * 2, number & 0xffff));
      return { code: TYPE_CODE.short, count: value.numbers.length, bytes };
    }
    case "long": {
      const bytes = new Uint8Array(value.numbers.length * 4);
      const view = new DataView(bytes.buffer);
      value.numbers.forEach((number, index) => view.setUint32(index * 4, number >>> 0));
      return { code: TYPE_CODE.long, count: value.numbers.length, bytes };
    }
    case "rational": {
      const bytes = new Uint8Array(value.pairs.length * 8);
      const view = new DataView(bytes.buffer);
      value.pairs.forEach(([numerator, denominator], index) => {
        view.setUint32(index * 8, Math.max(0, Math.round(numerator)) >>> 0);
        view.setUint32(index * 8 + 4, Math.max(1, Math.round(denominator)) >>> 0);
      });
      return { code: TYPE_CODE.rational, count: value.pairs.length, bytes };
    }
    case "undefined": {
      const bytes = new Uint8Array(value.bytes);
      return { code: TYPE_CODE.undefined, count: bytes.length, bytes };
    }
  }
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

/**
 * 编码一个 IFD。
 * 超过 4 字节的值放到 IFD 之后的数据区，条目里存相对 TIFF 头的偏移；
 * 条目必须按 tag 升序排列（Exif 规范要求，部分解析器依赖这一点）。
 */
function encodeIfd(entries: ExifEntry[], ifdOffset: number): { ifd: Uint8Array; data: Uint8Array } {
  const sorted = [...entries].sort((left, right) => left.tag - right.tag);
  const ifd = new Uint8Array(2 + sorted.length * 12 + 4);
  const view = new DataView(ifd.buffer);
  view.setUint16(0, sorted.length);

  const dataChunks: Uint8Array[] = [];
  let dataOffset = ifdOffset + ifd.length;

  sorted.forEach((entry, index) => {
    const base = 2 + index * 12;
    const { code, count, bytes } = encodeValue(entry.value);
    view.setUint16(base, entry.tag);
    view.setUint16(base + 2, code);
    view.setUint32(base + 4, count);
    if (bytes.length <= 4) {
      ifd.set(bytes, base + 8);
      return;
    }
    view.setUint32(base + 8, dataOffset);
    dataChunks.push(bytes);
    // 数据区按偶数字节对齐
    if (bytes.length % 2 === 1) dataChunks.push(new Uint8Array(1));
    dataOffset += bytes.length + (bytes.length % 2);
  });

  view.setUint32(2 + sorted.length * 12, 0); // 无下一个 IFD（不写缩略图）
  return { ifd, data: concatBytes(dataChunks) };
}

/** 浮点转分数：小于 1 的按 1/n（快门速度），其余按 n/1000。 */
function toRational(value: number): [number, number] {
  if (!Number.isFinite(value) || value <= 0) return [0, 1];
  if (Number.isInteger(value)) return [value, 1];
  if (value < 1) return [1, Math.round(1 / value)];
  return [Math.round(value * 1000), 1000];
}

/** 十进制度 → 度/分/秒三个分数。 */
function toDms(value: number): [number, number][] {
  const absolute = Math.abs(value);
  const degrees = Math.floor(absolute);
  const minutesFloat = (absolute - degrees) * 60;
  const minutes = Math.floor(minutesFloat);
  const seconds = (minutesFloat - minutes) * 60;
  return [
    [degrees, 1],
    [minutes, 1],
    [Math.round(seconds * 1000), 1000],
  ];
}

const EXIF_TAG = {
  make: 0x010f,
  model: 0x0110,
  orientation: 0x0112,
  software: 0x0131,
  dateTime: 0x0132,
  exifPointer: 0x8769,
  gpsPointer: 0x8825,
} as const;

const EXIF_SUB_TAG = {
  exposureTime: 0x829a,
  fNumber: 0x829d,
  exifVersion: 0x9000,
  dateTimeOriginal: 0x9003,
  dateTimeDigitized: 0x9004,
  iso: 0x8827,
  focalLength: 0x920a,
  pixelXDimension: 0xa002,
  pixelYDimension: 0xa003,
  lensModel: 0xa434,
} as const;

const GPS_TAG = {
  versionId: 0x0000,
  latitudeRef: 0x0001,
  latitude: 0x0002,
  longitudeRef: 0x0003,
  longitude: 0x0004,
  altitudeRef: 0x0005,
  altitude: 0x0006,
} as const;

export interface ExifWriteOptions {
  width: number;
  height: number;
  /** 是否写入 GPS 定位（默认不写，定位比拍摄时间敏感得多） */
  includeGps: boolean;
}

/**
 * 用读到的 EXIF 拼一个最小的 Exif APP1 段（TIFF 大端 + IFD0 + Exif IFD + 可选 GPS IFD）。
 * 返回 null 表示没有值得写入的信息。
 */
export function buildExifApp1(exif: HeicExif, options: ExifWriteOptions): Uint8Array | null {
  const ifd0: ExifEntry[] = [];
  if (exif.make) ifd0.push({ tag: EXIF_TAG.make, value: { kind: "ascii", text: exif.make } });
  if (exif.model) ifd0.push({ tag: EXIF_TAG.model, value: { kind: "ascii", text: exif.model } });
  if (exif.dateTimeOriginal) {
    ifd0.push({ tag: EXIF_TAG.dateTime, value: { kind: "ascii", text: exif.dateTimeOriginal } });
  }
  // 方向已在解码阶段烘进像素，这里固定写 1，避免看图软件二次旋转
  ifd0.push({ tag: EXIF_TAG.orientation, value: { kind: "short", numbers: [1] } });
  ifd0.push({ tag: EXIF_TAG.software, value: { kind: "ascii", text: "tool-master HEIC converter" } });

  const exifIfd: ExifEntry[] = [
    { tag: EXIF_SUB_TAG.exifVersion, value: { kind: "undefined", bytes: [0x30, 0x32, 0x33, 0x32] } },
    { tag: EXIF_SUB_TAG.pixelXDimension, value: { kind: "long", numbers: [options.width] } },
    { tag: EXIF_SUB_TAG.pixelYDimension, value: { kind: "long", numbers: [options.height] } },
  ];
  if (exif.dateTimeOriginal) {
    exifIfd.push({ tag: EXIF_SUB_TAG.dateTimeOriginal, value: { kind: "ascii", text: exif.dateTimeOriginal } });
    exifIfd.push({ tag: EXIF_SUB_TAG.dateTimeDigitized, value: { kind: "ascii", text: exif.dateTimeOriginal } });
  }
  if (exif.exposureTime) {
    exifIfd.push({
      tag: EXIF_SUB_TAG.exposureTime,
      value: { kind: "rational", pairs: [toRational(exif.exposureTime)] },
    });
  }
  if (exif.fNumber) {
    exifIfd.push({ tag: EXIF_SUB_TAG.fNumber, value: { kind: "rational", pairs: [toRational(exif.fNumber)] } });
  }
  if (exif.iso) exifIfd.push({ tag: EXIF_SUB_TAG.iso, value: { kind: "short", numbers: [exif.iso] } });
  if (exif.focalLength) {
    exifIfd.push({ tag: EXIF_SUB_TAG.focalLength, value: { kind: "rational", pairs: [toRational(exif.focalLength)] } });
  }
  if (exif.lensModel) exifIfd.push({ tag: EXIF_SUB_TAG.lensModel, value: { kind: "ascii", text: exif.lensModel } });

  const hasGps = options.includeGps && typeof exif.latitude === "number" && typeof exif.longitude === "number";
  const gpsIfd: ExifEntry[] = [];
  if (hasGps && exif.latitude !== undefined && exif.longitude !== undefined) {
    gpsIfd.push({ tag: GPS_TAG.versionId, value: { kind: "undefined", bytes: [2, 3, 0, 0] } });
    gpsIfd.push({ tag: GPS_TAG.latitudeRef, value: { kind: "ascii", text: exif.latitude >= 0 ? "N" : "S" } });
    gpsIfd.push({ tag: GPS_TAG.latitude, value: { kind: "rational", pairs: toDms(exif.latitude) } });
    gpsIfd.push({ tag: GPS_TAG.longitudeRef, value: { kind: "ascii", text: exif.longitude >= 0 ? "E" : "W" } });
    gpsIfd.push({ tag: GPS_TAG.longitude, value: { kind: "rational", pairs: toDms(exif.longitude) } });
    if (typeof exif.altitude === "number") {
      gpsIfd.push({ tag: GPS_TAG.altitudeRef, value: { kind: "undefined", bytes: [exif.altitude < 0 ? 1 : 0] } });
      gpsIfd.push({ tag: GPS_TAG.altitude, value: { kind: "rational", pairs: [toRational(Math.abs(exif.altitude))] } });
    }
  }

  if (ifd0.length <= 2 && exifIfd.length <= 3 && gpsIfd.length === 0) return null;

  // 指针条目占固定 4 字节，先用 0 占位算出各 IFD 的长度，再回填真实偏移后重新编码。
  const withPointers = (exifOffset: number, gpsOffset: number): ExifEntry[] => {
    const entries = [...ifd0, { tag: EXIF_TAG.exifPointer, value: { kind: "long" as const, numbers: [exifOffset] } }];
    if (gpsIfd.length > 0) {
      entries.push({ tag: EXIF_TAG.gpsPointer, value: { kind: "long" as const, numbers: [gpsOffset] } });
    }
    return entries;
  };

  const probe = encodeIfd(withPointers(0, 0), 8);
  const exifOffset = 8 + probe.ifd.length + probe.data.length;
  const encodedExif = encodeIfd(exifIfd, exifOffset);
  const gpsOffset = exifOffset + encodedExif.ifd.length + encodedExif.data.length;
  const encodedGps = gpsIfd.length > 0 ? encodeIfd(gpsIfd, gpsOffset) : null;
  const encodedIfd0 = encodeIfd(withPointers(exifOffset, gpsOffset), 8);

  const header = new Uint8Array(8);
  const headerView = new DataView(header.buffer);
  headerView.setUint16(0, 0x4d4d); // "MM"：大端
  headerView.setUint16(2, 0x002a);
  headerView.setUint32(4, 8); // IFD0 紧跟在头后面

  const tiff = concatBytes([
    header,
    encodedIfd0.ifd,
    encodedIfd0.data,
    encodedExif.ifd,
    encodedExif.data,
    ...(encodedGps ? [encodedGps.ifd, encodedGps.data] : []),
  ]);

  const identifier = new TextEncoder().encode("Exif\0\0");
  const segmentLength = 2 + identifier.length + tiff.length;
  // APP1 段长度字段只有 16 位，超了就放弃写入而不是产出一个坏 JPEG
  if (segmentLength > 0xffff) return null;

  const marker = new Uint8Array(4);
  const markerView = new DataView(marker.buffer);
  markerView.setUint16(0, 0xffe1);
  markerView.setUint16(2, segmentLength);

  return concatBytes([marker, identifier, tiff]);
}

/** 把 APP1 段插到 JPEG 的 SOI（FF D8）之后。 */
async function insertExif(jpeg: Blob, app1: Uint8Array): Promise<Blob> {
  const bytes = new Uint8Array(await jpeg.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return jpeg;
  const merged = concatBytes([bytes.subarray(0, 2), app1, bytes.subarray(2)]);
  return new Blob([merged], { type: "image/jpeg" });
}

// ---------------------------------------------------------------- 转换

export type HeicOutputFormat = "image/jpeg" | "image/png" | "image/webp";

export interface HeicConvertOptions {
  format: HeicOutputFormat;
  /** JPEG / WebP 的质量，0.5~1 */
  quality: number;
  /** 限制最长边（px）；null 表示保持原尺寸 */
  maxEdge: number | null;
  /** 是否把拍摄时间等 EXIF 写回（仅 JPEG 有效） */
  keepExif: boolean;
  /** 写回 EXIF 时是否包含 GPS 定位 */
  keepGps: boolean;
}

export const DEFAULT_HEIC_OPTIONS: HeicConvertOptions = {
  format: "image/jpeg",
  quality: 0.92,
  maxEdge: null,
  keepExif: true,
  keepGps: false,
};

export const HEIC_FORMAT_LABELS: Record<HeicOutputFormat, { label: string; extension: string; hint: string }> = {
  "image/jpeg": { label: "JPEG", extension: "jpg", hint: "兼容性最好，可保留 EXIF 拍摄信息" },
  "image/png": { label: "PNG", extension: "png", hint: "无损但体积大，照片一般不需要" },
  "image/webp": { label: "WebP", extension: "webp", hint: "同画质下体积最小，现代浏览器与系统均支持" },
};

export interface HeicConvertResult {
  name: string;
  blob: Blob;
  width: number;
  height: number;
  originalSize: number;
  /** 是否实际写入了 EXIF */
  exifWritten: boolean;
  /** 是否因为限制最长边而缩放过 */
  resized: boolean;
}

/** 输出文件名：把 .heic 换成目标格式后缀。 */
export function heicOutputName(fileName: string, format: HeicOutputFormat): string {
  const base = fileName.replace(/\.(heic|heif|hif)$/i, "").replace(/[\\/:*?"<>|]/g, "-") || "image";
  return `${base}.${HEIC_FORMAT_LABELS[format].extension}`;
}

function targetSize(width: number, height: number, maxEdge: number | null) {
  if (!maxEdge || maxEdge <= 0) return { width, height, resized: false };
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height, resized: false };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

/**
 * 转换单张 HEIC。
 * 失败会抛出带原因的错误——批量场景里应逐张 catch 后继续，而不是整批失败：
 * HEIF 序列、10bit HDR 等变体确实存在解不出来的可能。
 */
export async function convertHeicFile(file: File, options: HeicConvertOptions): Promise<HeicConvertResult> {
  const heicTo = await loadHeicRuntime();

  let bitmap: ImageBitmap;
  try {
    bitmap = await heicTo({ blob: file, type: "bitmap" });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`解码失败（可能是 HEIF 序列、10bit HDR 等暂不支持的变体）：${detail}`);
  }

  try {
    const size = targetSize(bitmap.width, bitmap.height, options.maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器不支持 Canvas 处理");
    // JPEG 没有透明通道，先铺白底，否则透明区域会变黑
    if (options.format === "image/jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, size.width, size.height);
    }
    context.drawImage(bitmap, 0, 0, size.width, size.height);

    const encoded = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(
        resolve,
        options.format,
        options.format === "image/png" ? undefined : Math.min(1, Math.max(0.1, options.quality)),
      ),
    );
    if (!encoded) throw new Error("编码失败，请尝试其他输出格式");

    let output = encoded;
    let exifWritten = false;
    if (options.keepExif && options.format === "image/jpeg") {
      const exif = await readHeicExif(file);
      if (exif) {
        const app1 = buildExifApp1(exif, { width: size.width, height: size.height, includeGps: options.keepGps });
        if (app1) {
          output = await insertExif(encoded, app1);
          exifWritten = true;
        }
      }
    }

    return {
      name: heicOutputName(file.name, options.format),
      blob: output,
      width: size.width,
      height: size.height,
      originalSize: file.size,
      exifWritten,
      resized: size.resized,
    };
  } finally {
    // ImageBitmap 占的是解码后的原始像素，一张 4800 万像素照片接近 200MB，必须显式释放
    bitmap.close();
  }
}
