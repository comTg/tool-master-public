// 压缩优化：降采样超过目标 dpi 的位图、合并相同的流、用对象流写出。
// 改的是导出字节重新载入的副本，当前文档不动。
import {
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFDocument,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStreamWriter,
  ParseSpeeds,
} from "@cantoo/pdf-lib";
import { unzlibSync, zlibSync } from "fflate";
import type { Args, Bitmap, CompressReport } from "../protocol";
import type { OpHost } from "./ops/host";
import { N, latin1, nameOf, numOf, reachable } from "./pdfobj";

interface Use {
  w: number;
  h: number;
}

/** 每个图像对象在页面上出现过的最大尺寸（pt） */
function placements(e: OpHost): Map<PDFRef, Use> {
  const out = new Map<PDFRef, Use>();
  for (let i = 0; i < e.store.pageRefs.length; i++) {
    for (const it of e.model(i).items) {
      if (it.kind !== "image" || !it.ref) continue;
      const use = out.get(it.ref) ?? { w: 0, h: 0 };
      use.w = Math.max(use.w, Math.hypot(it.m[0], it.m[1]));
      use.h = Math.max(use.h, Math.hypot(it.m[2], it.m[3]));
      out.set(it.ref, use);
    }
  }
  return out;
}

/** 让渲染器把一个图像对象按 w×h 画出来；去掉蒙版，得到的是颜色本身 */
function decode(e: OpHost, image: PDFRawStream, w: number, h: number): Bitmap | null {
  const { store } = e;
  const { ctx } = store;
  const top = ctx.largestObjectNumber + 1000;
  const [img, content] = [PDFRef.of(top), PDFRef.of(top + 1)];
  const dict = ctx.obj({}) as PDFDict;
  for (const [k, v] of image.dict.entries()) if (k !== N("SMask") && k !== N("Mask")) dict.set(k, v);
  const page = ctx.obj({ MediaBox: [0, 0, w, h] }) as PDFDict;
  const res = ctx.obj({}) as PDFDict;
  const xo = ctx.obj({}) as PDFDict;
  xo.set(N("Im"), img);
  res.set(N("XObject"), xo);
  page.set(N("Resources"), res);
  page.set(N("Contents"), content);
  const extra = new Map<PDFRef, PDFObject>([
    [img, PDFRawStream.of(dict, image.contents)],
    [content, PDFRawStream.of(ctx.obj({}) as PDFDict, latin1(`q ${w} 0 0 ${h} 0 0 cm /Im Do Q`))],
  ]);
  const doc = e.open(store.mini(page, extra));
  try {
    return doc.render(0, 1, undefined, { annots: false });
  } catch {
    return null;
  } finally {
    doc.close();
  }
}

/** 面积平均缩小 */
function shrink(b: Bitmap, w: number, h: number): Bitmap {
  if (b.width === w && b.height === h) return b;
  const data = new Uint8ClampedArray(w * h * 4);
  const sx = b.width / w;
  const sy = b.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0;
      let g = 0;
      let bl = 0;
      for (let v = y0; v < y1; v++)
        for (let u = x0; u < x1; u++) {
          const i = (v * b.width + u) * 4;
          r += b.data[i];
          g += b.data[i + 1];
          bl += b.data[i + 2];
        }
      const n = (y1 - y0) * (x1 - x0);
      data.set([r / n, g / n, bl / n, 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
}

async function downsample(
  e: OpHost,
  copy: PDFContext,
  ref: PDFRef,
  use: Use,
  dpi: number,
  quality: number,
): Promise<boolean> {
  const src = e.store.ctx.lookup(ref);
  if (!(src instanceof PDFRawStream) || !copy.lookup(ref)) return false;
  const d = src.dict;
  const num = (k: string) => numOf(d.lookup(N(k))) ?? 0;
  const W = num("Width");
  const H = num("Height");
  // 1 位黑白图和小图标不值得动；色键蒙版经不起有损压缩
  if (W * H < 10000 || String(d.lookup(N("ImageMask"))) === "true" || num("BitsPerComponent") === 1) return false;
  if (d.lookup(N("Mask")) instanceof PDFArray || num("SMaskInData") || use.w < 0.5 || use.h < 0.5) return false;
  const have = Math.min(W / (use.w / 72), H / (use.h / 72));
  if (have <= dpi * 1.15) return false;
  const k = dpi / have;
  const w = Math.max(1, Math.round(W * k));
  const h = Math.max(1, Math.round(H * k));

  const smaskRef = d.get(N("SMask"));
  const smask = e.store.ctx.lookup(smaskRef);
  if (smask instanceof PDFRawStream && smask.dict.has(N("Matte"))) return false;

  const big = decode(e, src, Math.min(W, w * 2), Math.min(H, h * 2));
  if (!big) return false;
  const jpeg = await e.encodeJpeg!(shrink(big, w, h), quality);

  let mask: PDFRawStream | null = null;
  if (smask instanceof PDFRawStream) {
    const mw = numOf(smask.dict.lookup(N("Width"))) ?? 0;
    const mh = numOf(smask.dict.lookup(N("Height"))) ?? 0;
    if (mw > w * 1.15 && mh > h * 1.15) {
      const full = decode(e, smask, Math.min(mw, w * 2), Math.min(mh, h * 2));
      if (full) {
        const small = shrink(full, w, h);
        const gray = new Uint8Array(w * h);
        for (let i = 0; i < gray.length; i++) gray[i] = small.data[i * 4];
        const packed = zlibSync(gray, { level: 9 });
        if (packed.length < smask.contents.length) {
          mask = PDFRawStream.of(
            copy.obj({
              Type: "XObject",
              Subtype: "Image",
              Width: w,
              Height: h,
              ColorSpace: "DeviceGray",
              BitsPerComponent: 8,
              Filter: "FlateDecode",
            }) as PDFDict,
            packed,
          );
        }
      }
    }
  }
  const before = src.contents.length + (smask instanceof PDFRawStream ? smask.contents.length : 0);
  const after = jpeg.length + (mask?.contents.length ?? (smask instanceof PDFRawStream ? smask.contents.length : 0));
  if (after >= before * 0.95) return false;

  const dict = copy.obj({
    Type: "XObject",
    Subtype: "Image",
    Width: w,
    Height: h,
    ColorSpace: "DeviceRGB",
    BitsPerComponent: 8,
    Filter: "DCTDecode",
  }) as PDFDict;
  const old = (copy.lookup(ref) as PDFRawStream).dict;
  for (const key of ["SMask", "Mask", "Interpolate", "Intent", "OC"]) {
    const v = old.get(N(key));
    if (v) dict.set(N(key), v);
  }
  if (mask) dict.set(N("SMask"), copy.register(mask));
  copy.assign(ref, PDFRawStream.of(dict, jpeg));
  return true;
}

/** 未压缩的流压上，压得松的 Flate 重压 */
function deflate(ctx: PDFContext) {
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if (!(o instanceof PDFRawStream) || o.contents.length < 64 || o.contents.length > 8e6) continue;
    const filter = o.dict.get(N("Filter"));
    // XMP 元数据按规范保持明文，方便外部工具读取
    if (nameOf(o.dict.get(N("Type"))) === "Metadata") continue;
    let packed: Uint8Array;
    if (!filter) packed = zlibSync(o.contents, { level: 9 });
    else if (nameOf(filter) === "FlateDecode" && !o.dict.has(N("DecodeParms"))) {
      try {
        packed = zlibSync(unzlibSync(o.contents), { level: 9 });
      } catch {
        continue;
      }
    } else continue;
    if (packed.length >= o.contents.length) continue;
    o.dict.set(N("Filter"), N("FlateDecode"));
    ctx.assign(ref, PDFRawStream.of(o.dict, packed));
  }
}

const hash = (b: Uint8Array) => {
  let h = 2166136261;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 16777619);
  return h >>> 0;
};
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** 合并字典和内容都一致的流；合并后引用它们的对象可能又变得一致，所以迭代到不动为止 */
function merge(ctx: PDFContext): number {
  let merged = 0;
  for (let round = 0; round < 5; round++) {
    const seen = new Map<string, [PDFRef, PDFRawStream][]>();
    const swap = new Map<PDFRef, PDFRef>();
    for (const [ref, o] of ctx.enumerateIndirectObjects()) {
      if (!(o instanceof PDFRawStream)) continue;
      const dict = [...o.dict.entries()]
        .filter(([k]) => k !== N("Length"))
        .map(([k, v]) => `${k} ${v}`)
        .sort()
        .join();
      const key = `${o.contents.length}|${hash(o.contents)}|${dict}`;
      const list = seen.get(key) ?? [];
      const twin = list.find(([, x]) => same(x.contents, o.contents));
      if (twin) swap.set(ref, twin[0]);
      else seen.set(key, [...list, [ref, o]]);
    }
    if (!swap.size) break;
    const walk = (o: PDFObject) => {
      if (o instanceof PDFRawStream) walk(o.dict);
      else if (o instanceof PDFDict) {
        for (const [k, v] of o.entries()) {
          const to = v instanceof PDFRef && swap.get(v);
          if (to) o.set(k, to);
          else walk(v);
        }
      } else if (o instanceof PDFArray) {
        for (let i = 0; i < o.size(); i++) {
          const v = o.get(i);
          const to = v instanceof PDFRef && swap.get(v);
          if (to) o.set(i, to);
          else walk(v);
        }
      }
    };
    for (const [ref, o] of ctx.enumerateIndirectObjects()) {
      if (swap.has(ref)) ctx.delete(ref);
      else walk(o);
    }
    merged += swap.size;
  }
  return merged;
}

export async function compress(e: OpHost, a: Args<"compress">): Promise<{ bytes: Uint8Array; report: CompressReport }> {
  if (!e.encodeJpeg) throw new Error("当前环境无法编码 JPEG，不能压缩图片");
  const dpi = Math.min(1200, Math.max(36, a.dpi || 150));
  // 画布编码器要 0–1；传百分数进来也认
  const quality = Math.min(1, Math.max(0.05, a.quality > 1 ? a.quality / 100 : a.quality || 0.75));
  const current = e.store.export();
  const uses = placements(e);
  const doc = await PDFDocument.load(current, { updateMetadata: false, parseSpeed: ParseSpeeds.Fastest });
  const ctx = doc.context;

  let recoded = 0;
  for (const [ref, use] of uses) if (await downsample(e, ctx, ref, use, dpi, quality)) recoded++;
  deflate(ctx);
  const merged = merge(ctx);

  const live = reachable(ctx, [ctx.trailerInfo.Root, ctx.trailerInfo.Info]);
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!live.has(ref)) ctx.delete(ref);
  const bytes = await PDFStreamWriter.forContext(ctx, Number.POSITIVE_INFINITY).serializeToBuffer();

  // 本来就很小的文件，对象流的开销可能比省下的多
  if (bytes.length >= current.length)
    return {
      bytes: current,
      report: { before: current.length, after: current.length, images: uses.size, recoded: 0, merged: 0 },
    };
  return { bytes, report: { before: current.length, after: bytes.length, images: uses.size, recoded, merged } };
}
