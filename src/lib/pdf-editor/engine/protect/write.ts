import {
  type PDFContext,
  type PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  type PDFRef,
  PDFStream,
} from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import { N, concat, latin1, nameOf, objBytes } from "../pdfobj";

export interface Written {
  ref: PDFRef;
  bytes: Uint8Array;
}

export interface Trailer {
  root: PDFRef;
  info?: PDFRef;
  /** 两个十六进制串 */
  id: [string, string];
  encrypt?: PDFRef;
}

const byNumber = (a: Written, b: Written) => a.ref.objectNumber - b.ref.objectNumber;

/** 旧文件的容器对象，内容已经展开，不能再写出 */
export function isContainer(ctx: PDFContext, ref: PDFRef): boolean {
  const o = ctx.lookup(ref);
  if (!(o instanceof PDFStream)) return false;
  const t = nameOf(o.dict.get(N("Type")));
  return t === "ObjStm" || t === "XRef";
}

/** 与 Store.export 一致：裸流顺手压缩 */
export function plainBytes(ctx: PDFContext, ref: PDFRef): Uint8Array {
  const o = ctx.lookup(ref)!;
  if (o instanceof PDFRawStream && !o.dict.has(N("Filter")) && o.contents.length > 128) {
    const d = o.dict.clone();
    d.set(N("Filter"), PDFName.of("FlateDecode"));
    return objBytes(ref, PDFRawStream.of(d as PDFDict, zlibSync(o.contents, { level: 6 })));
  }
  return objBytes(ref, o);
}

function subsections(list: { num: number }[]): [number, number][] {
  const out: [number, number][] = [];
  for (const { num } of list) {
    const last = out.at(-1);
    if (last && num === last[0] + last[1]) last[1]++;
    else out.push([num, 1]);
  }
  return out;
}

const trailerKeys = (t: Trailer) =>
  `/Root ${t.root}${t.info ? ` /Info ${t.info}` : ""} /ID [<${t.id[0]}> <${t.id[1]}>]${t.encrypt ? ` /Encrypt ${t.encrypt}` : ""}`;

const entry = (offset: number, gen: number) =>
  `${String(offset).padStart(10, "0")} ${String(gen).padStart(5, "0")} n \n`;

function table(rows: { num: number; offset: number; gen: number }[], free: boolean): string {
  let s = "xref\n";
  if (free) s += "0 1\n0000000000 65535 f \n";
  let i = 0;
  for (const [first, count] of subsections(rows)) {
    s += `${first} ${count}\n`;
    for (let k = 0; k < count; k++, i++) s += entry(rows[i].offset, rows[i].gen);
  }
  return s;
}

/** 排好版的文件与每个对象的起始偏移 */
export interface Output {
  bytes: Uint8Array;
  offsets: Map<PDFRef, number>;
}

export function writeFull(objects: Written[], trailer: Trailer): Output {
  const parts: Uint8Array[] = [latin1("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")];
  let at = parts[0].length;
  const offsets = new Map<PDFRef, number>();
  const rows: { num: number; offset: number; gen: number }[] = [];
  let size = 1;
  for (const o of [...objects].sort(byNumber)) {
    offsets.set(o.ref, at);
    rows.push({ num: o.ref.objectNumber, offset: at, gen: o.ref.generationNumber });
    size = Math.max(size, o.ref.objectNumber + 1);
    parts.push(o.bytes);
    at += o.bytes.length;
  }
  parts.push(
    latin1(`${table(rows, true)}trailer\n<< /Size ${size} ${trailerKeys(trailer)} >>\nstartxref\n${at}\n%%EOF\n`),
  );
  return { bytes: concat(parts), offsets };
}

/** 原文件最后一个交叉引用段的位置与形式；不可靠时返回 null（调用方改为整体重写） */
export function lastXref(source: Uint8Array): { offset: number; stream: boolean; size: number } | null {
  const text = new TextDecoder("latin1").decode(source);
  if (!text.startsWith("%PDF-")) return null;
  const at = text.lastIndexOf("startxref");
  const offset = Number(/^startxref\s+(\d+)/.exec(text.slice(at, at + 40))?.[1]);
  if (at < 0 || !(offset > 0 && offset < source.length)) return null;
  const head = text.slice(offset, offset + 32);
  const stream = /^\s*\d+\s+\d+\s+obj/.test(head);
  if (!stream && !/^\s*xref/.test(head)) return null;
  let size = 0;
  for (const m of text.matchAll(/\/Size\s+(\d+)/g)) size = Math.max(size, Number(m[1]));
  return { offset, stream, size };
}

/** 增量更新：原字节一个不动，只在后面追加。 */
export function writeIncremental(
  source: Uint8Array,
  prev: { offset: number; stream: boolean; size: number },
  objects: Written[],
  trailer: Trailer,
  xrefNumber: number,
): Output {
  const eol = source.at(-1) === 10 || source.at(-1) === 13 ? "" : "\n";
  const parts: Uint8Array[] = [source, latin1(eol)];
  let at = source.length + eol.length;
  const offsets = new Map<PDFRef, number>();
  const rows: { num: number; offset: number; gen: number }[] = [];
  for (const o of [...objects].sort(byNumber)) {
    offsets.set(o.ref, at);
    rows.push({ num: o.ref.objectNumber, offset: at, gen: o.ref.generationNumber });
    parts.push(o.bytes);
    at += o.bytes.length;
  }
  let size = Math.max(prev.size, ...rows.map((r) => r.num + 1));
  if (prev.stream) {
    // 原文件用交叉引用流时，续写也用流，部分阅读器不接受混用
    const num = Math.max(xrefNumber, size);
    rows.push({ num, offset: at, gen: 0 });
    size = num + 1;
    const data = new Uint8Array(rows.length * 7);
    const view = new DataView(data.buffer);
    rows.forEach((r, i) => {
      view.setUint8(i * 7, 1);
      view.setUint32(i * 7 + 1, r.offset);
      view.setUint16(i * 7 + 5, r.gen);
    });
    const index = subsections(rows).flat().join(" ");
    parts.push(
      latin1(
        `${num} 0 obj\n<< /Type /XRef /Size ${size} /W [1 4 2] /Index [${index}] /Prev ${prev.offset} ${trailerKeys(trailer)} /Length ${data.length} >>\nstream\n`,
      ),
    );
    parts.push(data, latin1(`\nendstream\nendobj\nstartxref\n${at}\n%%EOF\n`));
  } else {
    parts.push(
      latin1(
        `${table(rows, false)}trailer\n<< /Size ${size} /Prev ${prev.offset} ${trailerKeys(trailer)} >>\nstartxref\n${at}\n%%EOF\n`,
      ),
    );
  }
  return { bytes: concat(parts), offsets };
}

export const randomHex = (n = 16) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");

export { PDFNumber };
