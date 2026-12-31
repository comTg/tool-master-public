// JPEG 的 EXIF 方向：读取与剔除。
//
// 手机竖拍的照片，像素往往是横着存的，另用 EXIF Orientation 标记「显示时要转多少度」。
// 浏览器会照着标记转正，PDF 阅读器则完全不看它。两边口径不同，照片进出 PDF 时就要自己换算。

/** EXIF 规定的方向值：1 为正常，2/4/5/7 带镜像，3/6/8 为纯旋转。 */
export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

interface Segment {
  start: number;
  end: number;
}

/** 找出图像数据之前的所有 Exif 段（APP1，且以 "Exif\0\0" 开头；同为 APP1 的 XMP 不算）。 */
function findExifSegments(bytes: Uint8Array): Segment[] {
  const segments: Segment[] = [];
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return segments;
  let i = 2;
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1];
    // 标记之间允许用 0xFF 填充
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    // SOS / EOI：后面是图像数据，不会再有元数据段
    if (marker === 0xda || marker === 0xd9) break;
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    const end = i + 2 + length;
    if (length < 2 || end > bytes.length) break;
    const isExif =
      marker === 0xe1 &&
      length >= 8 &&
      [0x45, 0x78, 0x69, 0x66, 0, 0].every((value, offset) => bytes[i + 4 + offset] === value);
    if (isExif) segments.push({ start: i, end });
    i = end;
  }
  return segments;
}

/** 读取方向标记；没有标记、格式异常或取值非法一律按 1（正常）处理。 */
export function readJpegOrientation(bytes: Uint8Array): ExifOrientation {
  const segment = findExifSegments(bytes)[0];
  if (!segment) return 1;
  // 段头 4 字节 + "Exif\0\0" 6 字节之后是 TIFF 结构，内部偏移都从这里算起
  const tiffStart = segment.start + 10;
  const view = new DataView(bytes.buffer, bytes.byteOffset + tiffStart, segment.end - tiffStart);
  if (view.byteLength < 8) return 1;
  const byteOrder = view.getUint16(0);
  if (byteOrder !== 0x4949 && byteOrder !== 0x4d4d) return 1;
  const littleEndian = byteOrder === 0x4949;
  const ifd = view.getUint32(4, littleEndian);
  if (ifd + 2 > view.byteLength) return 1;
  const count = view.getUint16(ifd, littleEndian);
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > view.byteLength) break;
    if (view.getUint16(entry, littleEndian) !== 0x0112) continue;
    const value = view.getUint16(entry + 8, littleEndian);
    return value >= 1 && value <= 8 ? (value as ExifOrientation) : 1;
  }
  return 1;
}

/**
 * 去掉 Exif 段，像素数据原样保留。解码前先去掉，浏览器就不会自动旋转。
 * 不能靠 createImageBitmap 的 `imageOrientation: "none"`：现行标准里它也会照 EXIF 旋转。
 */
export function stripJpegExif(bytes: Uint8Array): Uint8Array {
  const segments = findExifSegments(bytes);
  if (segments.length === 0) return bytes;
  const out = new Uint8Array(segments.reduce((size, { start, end }) => size - (end - start), bytes.length));
  let read = 0;
  let write = 0;
  for (const { start, end } of segments) {
    out.set(bytes.subarray(read, start), write);
    write += start - read;
    read = end;
  }
  out.set(bytes.subarray(read), write);
  return out;
}
