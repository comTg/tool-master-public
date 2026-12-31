import {
  PDFArray,
  PDFBool,
  type PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
} from "@cantoo/pdf-lib";
import type { Mat } from "./geom";

export const N = (s: string) => PDFName.of(s);

export const nameOf = (o: PDFObject | undefined): string | undefined =>
  o instanceof PDFName ? o.decodeText() : undefined;
export const numOf = (o: PDFObject | undefined): number | undefined =>
  o instanceof PDFNumber ? o.asNumber() : undefined;
export const boolOf = (o: PDFObject | undefined): boolean | undefined =>
  o instanceof PDFBool ? o.asBoolean() : undefined;
export function textOf(o: PDFObject | undefined): string | undefined {
  if (o instanceof PDFString || o instanceof PDFHexString) return o.decodeText();
  return undefined;
}
export const dictOf = (o: PDFObject | undefined): PDFDict | undefined =>
  o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined;

export function numsOf(ctx: PDFContext, o: PDFObject | undefined): number[] | undefined {
  const a = ctx.lookup(o);
  if (!(a instanceof PDFArray)) return undefined;
  return a.asArray().map((v) => numOf(ctx.lookup(v)) ?? 0);
}
export function matOf(ctx: PDFContext, o: PDFObject | undefined): Mat | undefined {
  const a = numsOf(ctx, o);
  return a?.length === 6 ? (a as Mat) : undefined;
}

/** 复制直接子对象，间接引用保持原样；流内容共享不拷贝。旧版本因此可以留作撤销快照。 */
export function deepClone<T extends PDFObject>(src: T): T {
  const o: PDFObject = src;
  if (o instanceof PDFRawStream) {
    return PDFRawStream.of(deepClone(o.dict), o.contents) as unknown as T;
  }
  if (o instanceof PDFDict) {
    const c = o.clone();
    for (const [k, v] of c.entries()) if (v instanceof PDFDict || v instanceof PDFArray) c.set(k, deepClone(v));
    return c as unknown as T;
  }
  if (o instanceof PDFArray) {
    const c = o.clone();
    for (let i = 0; i < c.size(); i++) {
      const v = c.get(i);
      if (v instanceof PDFDict || v instanceof PDFArray) c.set(i, deepClone(v));
    }
    return c as unknown as T;
  }
  return src;
}

const decoded = new WeakMap<PDFObject, Uint8Array>();
export function streamBytes(s: PDFObject | undefined): Uint8Array {
  if (!(s instanceof PDFStream)) return new Uint8Array(0);
  const hit = decoded.get(s);
  if (hit) return hit;
  let out: Uint8Array;
  try {
    out =
      s instanceof PDFRawStream
        ? s.dict.has(N("Filter"))
          ? decodePDFRawStream(s).decode()
          : s.contents
        : s.getContents();
  } catch {
    out = new Uint8Array(0);
  }
  decoded.set(s, out);
  return out;
}

/** 从一个对象出发收集可达的间接引用（迭代实现，深层页面树不会爆栈）。 */
export function reachable(
  ctx: PDFContext,
  roots: (PDFObject | undefined)[],
  stop?: (r: PDFRef) => boolean,
  get: (r: PDFRef) => PDFObject | undefined = (r) => ctx.lookup(r),
): Set<PDFRef> {
  const seen = new Set<PDFRef>();
  const stack: PDFObject[] = roots.filter((r): r is PDFObject => !!r);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      if (seen.has(o) || stop?.(o)) continue;
      const t = get(o);
      if (!t) continue;
      seen.add(o);
      stack.push(t);
    } else if (o instanceof PDFStream) stack.push(o.dict);
    else if (o instanceof PDFDict) for (const v of o.values()) stack.push(v);
    else if (o instanceof PDFArray) for (const v of o.asArray()) stack.push(v);
  }
  return seen;
}

export const latin1 = (s: string): Uint8Array => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
};
export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function objBytes(ref: PDFRef, o: PDFObject): Uint8Array {
  const head = latin1(`${ref.objectNumber} ${ref.generationNumber} obj\n`);
  const tail = latin1("\nendobj\n");
  if (o instanceof PDFRawStream) {
    // 逐字节拷贝在大图片上很慢，流内容直接 set
    o.dict.set(N("Length"), PDFNumber.of(o.contents.length));
    const d = new Uint8Array(o.dict.sizeInBytes());
    o.dict.copyBytesInto(d, 0);
    return concat([head, d, latin1("\nstream\n"), o.contents, latin1("\nendstream"), tail]);
  }
  const body = new Uint8Array(o.sizeInBytes());
  o.copyBytesInto(body, 0);
  return concat([head, body, tail]);
}
