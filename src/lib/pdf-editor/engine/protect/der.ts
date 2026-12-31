import { concat } from "../pdfobj";

// ---------------------------------------------------------------- 编码

export function tlv(tag: number, ...content: Uint8Array[]): Uint8Array {
  const n = content.reduce((s, c) => s + c.length, 0);
  const len: number[] = [];
  if (n < 128) len.push(n);
  else {
    for (let v = n; v; v = Math.floor(v / 256)) len.unshift(v % 256);
    len.unshift(0x80 | len.length);
  }
  return concat([Uint8Array.of(tag, ...len), ...content]);
}

export const seq = (...c: Uint8Array[]) => tlv(0x30, ...c);
/** DER 的 SET OF 要求按编码字节序排列 */
export const set = (...c: Uint8Array[]) => tlv(0x31, ...[...c].sort(compare));
export const octets = (b: Uint8Array) => tlv(0x04, b);
export const utf8 = (s: string) => tlv(0x0c, new TextEncoder().encode(s));
export const nil = () => Uint8Array.of(5, 0);
export const bool = (v: boolean) => Uint8Array.of(1, 1, v ? 0xff : 0);
export const bits = (b: Uint8Array, unused = 0) => tlv(0x03, Uint8Array.of(unused), b);

/** 无符号大整数 */
export function int(b: Uint8Array | number): Uint8Array {
  let v = typeof b === "number" ? Uint8Array.of(b) : b;
  let i = 0;
  while (i < v.length - 1 && v[i] === 0) i++;
  v = v.subarray(i);
  return tlv(0x02, v[0] & 0x80 ? concat([Uint8Array.of(0), v]) : v);
}

export function oid(dotted: string): Uint8Array {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const out: number[] = [];
  for (const n of [a * 40 + b, ...rest]) {
    const part = [n % 128];
    for (let v = Math.floor(n / 128); v; v = Math.floor(v / 128)) part.unshift(0x80 | (v % 128));
    out.push(...part);
  }
  return tlv(0x06, Uint8Array.from(out));
}

/** RFC 5280：2050 年之前用 UTCTime */
export function time(d: Date): Uint8Array {
  const s = d.toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z";
  const y = d.getUTCFullYear();
  return tlv(y < 2050 ? 0x17 : 0x18, new TextEncoder().encode(y < 2050 ? s.slice(2) : s));
}

function compare(a: Uint8Array, b: Uint8Array) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

// ---------------------------------------------------------------- 解码

export interface Node {
  tag: number;
  /** 含标签与长度的原始编码，验签要用原字节 */
  raw: Uint8Array;
  body: Uint8Array;
  kids: Node[];
}

/** 读一个 TLV；兼容 BER 的不定长（不少签名软件会输出） */
export function parse(b: Uint8Array, at = 0, depth = 0): Node {
  const tag = b[at];
  let p = at + 1;
  let len = b[p++];
  if (tag === undefined || len === undefined || depth > 40) throw new Error("DER 数据损坏");
  const kids: Node[] = [];
  if (len === 0x80) {
    const start = p;
    while (p < b.length && !(b[p] === 0 && b[p + 1] === 0)) {
      const k = parse(b, p, depth + 1);
      kids.push(k);
      p += k.raw.length;
    }
    return { tag, raw: b.subarray(at, p + 2), body: b.subarray(start, p), kids };
  }
  if (len & 0x80) {
    let n = len & 0x7f;
    for (len = 0; n; n--) len = len * 256 + b[p++];
  }
  const end = p + len;
  if (end > b.length) throw new Error("DER 数据不完整");
  const body = b.subarray(p, end);
  if (tag & 0x20) {
    for (let q = 0; q < body.length; ) {
      const k = parse(body, q, depth + 1);
      kids.push(k);
      q += k.raw.length;
    }
  }
  return { tag, raw: b.subarray(at, end), body, kids };
}

/** OCTET STRING 在 BER 里可能分段 */
export const stringBytes = (n: Node): Uint8Array => (n.tag & 0x20 ? concat(n.kids.map(stringBytes)) : n.body);

export function oidOf(n: Node): string {
  const out: number[] = [];
  let v = 0;
  for (const x of n.body) {
    v = v * 128 + (x & 0x7f);
    if (x & 0x80) continue;
    if (out.length === 0) {
      const a = Math.min(2, Math.floor(v / 40));
      out.push(a, v - a * 40);
    } else out.push(v);
    v = 0;
  }
  return out.join(".");
}

export const intOfNode = (n: Node) => n.body.reduce((s, x) => s * 256 + x, 0);

export function textOfNode(n: Node): string {
  if (n.tag === 0x1e) return new TextDecoder("utf-16be").decode(n.body);
  if (n.tag === 0x0c) return new TextDecoder().decode(n.body);
  return String.fromCharCode(...n.body);
}

export function timeOf(n: Node): Date | undefined {
  let s = String.fromCharCode(...n.body);
  if (n.tag === 0x17) s = (Number(s.slice(0, 2)) < 50 ? "20" : "19") + s;
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\.\d+)?(Z|[+-]\d{4})?$/.exec(s);
  if (!m) return undefined;
  const zone = !m[7] || m[7] === "Z" ? "Z" : `${m[7].slice(0, 3)}:${m[7].slice(3)}`;
  return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? "00"}${zone}`);
}
