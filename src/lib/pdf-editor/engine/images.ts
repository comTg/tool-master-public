import {
  JpegEmbedder,
  type PDFDict,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PngEmbedder,
} from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import type { Bitmap } from "../protocol";
import { N } from "./pdfobj";
import type { Store } from "./store";

/** pdf-lib 的嵌入器直接写 context；这里把它新建的对象补登进事务，撤销才能带走它们。 */
export async function adopt<T>(store: Store, fn: () => Promise<T>): Promise<T> {
  const before = store.ctx.largestObjectNumber;
  const out = await fn();
  for (let n = before + 1; n <= store.ctx.largestObjectNumber; n++) {
    const ref = PDFRef.of(n);
    const o = store.ctx.lookup(ref);
    if (!o) continue;
    store.ctx.delete(ref);
    store.replace(ref, o);
  }
  return out;
}

/** JPEG 原样嵌入不重压，PNG 转为无损 Flate + 软蒙版。 */
export async function embedImage(
  store: Store,
  bytes: Uint8Array,
  mime: string,
): Promise<{ ref: PDFRef; w: number; h: number }> {
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  if (!jpeg && !png) throw new Error(`不支持的图片格式：${mime || "未知"}`);
  return adopt(store, async () => {
    const e = jpeg ? await JpegEmbedder.for(bytes) : await PngEmbedder.for(bytes);
    return { ref: await e.embedIntoContext(store.ctx), w: e.width, h: e.height };
  });
}

/** 把 RGBA 位图存成图像对象（涂黑后重写图片用）。 */
export function bitmapObject(store: Store, b: Bitmap): PDFRef {
  const n = b.width * b.height;
  const rgb = new Uint8Array(n * 3);
  const a = new Uint8Array(n);
  let opaque = true;
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = b.data[i * 4];
    rgb[i * 3 + 1] = b.data[i * 4 + 1];
    rgb[i * 3 + 2] = b.data[i * 4 + 2];
    a[i] = b.data[i * 4 + 3];
    if (a[i] !== 255) opaque = false;
  }
  const make = (data: Uint8Array, cs: string, extra: Record<string, PDFObject> = {}) =>
    PDFRawStream.of(
      store.ctx.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: b.width,
        Height: b.height,
        BitsPerComponent: 8,
        ColorSpace: cs,
        Filter: "FlateDecode",
        ...extra,
      }) as PDFDict,
      zlibSync(data, { level: 6 }),
    );
  return store.create(make(rgb, "DeviceRGB", opaque ? {} : { SMask: store.create(make(a, "DeviceGray")) }));
}

export function imageSize(store: Store, ref: PDFRef | null): { w: number; h: number } | null {
  const o = ref && store.ctx.lookup(ref);
  if (!(o instanceof PDFStream)) return null;
  const n = (k: string) => Number(o.dict.lookup(N(k))?.toString() ?? 0);
  return n("Width") && n("Height") ? { w: n("Width"), h: n("Height") } : null;
}
