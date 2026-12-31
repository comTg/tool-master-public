/** 批注各模块共用的读字段与几何小工具。 */
import { PDFArray, PDFDict, PDFHexString, type PDFObject, type PDFRef } from "@cantoo/pdf-lib";
import type { AnnotType, RGB, Scale } from "../protocol";
import { type Mat, type Rect, apply, boundsOf, fmt } from "./geom";
import { N, nameOf, numOf, numsOf, textOf } from "./pdfobj";
import type { Store } from "./store";

export type Pt = [number, number];
/** PDF 默认用户空间里的外接框 [x0 y0 x1 y1] */
export type Box = [number, number, number, number];
/** 四点顺序：左上、右上、左下、右下（相对文字方向，与 Acrobat / PDFium 一致） */
export type Quad = [Pt, Pt, Pt, Pt];

export interface Drawing {
  ops: string;
  box: Box;
  /** 外观流的 BBox；缺省与 box 相同 */
  bbox?: Box;
  alpha: number;
  blend?: string;
  xobjects?: Record<string, PDFObject>;
  fonts?: Record<string, PDFRef>;
  /** 带引线的标注：box 包住引线，inner 是文本框 */
  inner?: Box;
  /** 额外的 ExtGState，名字在 ops 里直接引用 */
  states?: Record<string, { ca?: number; CA?: number }>;
}

export const MARKUP = new Set<AnnotType>(["highlight", "underline", "strikeout", "squiggly", "redact"]);
/** 由一串顶点决定形状、Rect 可以比顶点多出余量的类型 */
export const PATHS = new Set<AnnotType>([
  "ink",
  "line",
  "arrow",
  "polygon",
  "polyline",
  "cloud",
  "distance",
  "perimeter",
  "area",
]);

export const f = (...v: number[]) => v.map(fmt).join(" ");
export const round = (v: number) => Math.round(v * 1e4) / 1e4;
export const boxOfPoints = (p: Pt[]): Box => {
  const r = boundsOf(p);
  return [r.x, r.y, r.x + r.w, r.y + r.h];
};
export const corners = ([x0, y0, x1, y1]: Box): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x0, y1],
  [x1, y1],
];
export const mapBox = (m: Mat, b: Box) => boxOfPoints(corners(b).map((p) => apply(m, ...p)));
export const grow = ([x0, y0, x1, y1]: Box, d: number): Box => [x0 - d, y0 - d, x1 + d, y1 + d];
export const unionBox = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];
export const viewRect = (view: Mat, b: Box): Rect => boundsOf(corners(b).map((p) => apply(view, ...p)));

export const nums = (store: Store, d: PDFDict, k: string) => numsOf(store.ctx, d.get(N(k)));
export const numAt = (store: Store, d: PDFDict, k: string) => numOf(store.ctx.lookup(d.get(N(k))));
export const nameAt = (store: Store, d: PDFDict, k: string) => nameOf(store.ctx.lookup(d.get(N(k))));
export const textAt = (store: Store, d: PDFDict, k: string) => textOf(store.ctx.lookup(d.get(N(k))));
export const dictAt = (store: Store, d: PDFDict, k: string): PDFDict | undefined => {
  const o = store.ctx.lookup(d.get(N(k)));
  return o instanceof PDFDict ? o : undefined;
};
export const arrayAt = (store: Store, d: PDFDict, k: string): PDFArray | undefined => {
  const o = store.ctx.lookup(d.get(N(k)));
  return o instanceof PDFArray ? o : undefined;
};
export const numArray = (store: Store, v: number[]) => store.ctx.obj(v.map(round)) as PDFArray;

export function rectBox(store: Store, d: PDFDict): Box {
  const r = nums(store, d, "Rect") ?? [0, 0, 0, 0];
  return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
}
/** Rect 去掉 RD（左 上 右 下）之后的本体框 */
export function innerBox(store: Store, d: PDFDict): Box {
  const b = rectBox(store, d);
  const rd = nums(store, d, "RD");
  return rd?.length === 4 ? [b[0] + rd[0], b[1] + rd[3], b[2] - rd[2], b[3] - rd[1]] : b;
}

export function colorOf(store: Store, d: PDFDict, k: string): RGB | undefined {
  const c = nums(store, d, k);
  if (!c) return undefined;
  if (c.length === 1) return [c[0], c[0], c[0]];
  if (c.length === 3) return [c[0], c[1], c[2]];
  if (c.length === 4) return [(1 - c[0]) * (1 - c[3]), (1 - c[1]) * (1 - c[3]), (1 - c[2]) * (1 - c[3])];
  return undefined;
}

export function pairs(v: number[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < v.length; i += 2) out.push([v[i], v[i + 1]]);
  return out;
}
export function quadsOf(store: Store, d: PDFDict): Quad[] {
  const v = nums(store, d, "QuadPoints") ?? [];
  const out: Quad[] = [];
  for (let i = 0; i + 7 < v.length; i += 8) {
    out.push([
      [v[i], v[i + 1]],
      [v[i + 2], v[i + 3]],
      [v[i + 4], v[i + 5]],
      [v[i + 6], v[i + 7]],
    ]);
  }
  return out;
}
export function inkOf(store: Store, d: PDFDict): Pt[][] {
  return (arrayAt(store, d, "InkList")?.asArray() ?? []).map((s) => pairs(numsOf(store.ctx, s) ?? []));
}
export const verticesOf = (store: Store, d: PDFDict): Pt[] => pairs(nums(store, d, "Vertices") ?? []);

export function borderWidth(store: Store, d: PDFDict): number {
  const bs = dictAt(store, d, "BS");
  if (bs) return numAt(store, bs, "W") ?? 1;
  return nums(store, d, "Border")?.[2] ?? 1;
}
export function dashOf(store: Store, d: PDFDict): number[] | undefined {
  const bs = dictAt(store, d, "BS");
  if (bs) return nameAt(store, bs, "S") === "D" ? (nums(store, bs, "D") ?? [3]) : undefined;
  const b = arrayAt(store, d, "Border");
  return b && b.size() > 3 ? numsOf(store.ctx, b.get(3)) : undefined;
}

export function lineEnds(store: Store, d: PDFDict): [string, string] {
  const le = arrayAt(store, d, "LE");
  return [nameOf(le && store.ctx.lookup(le.get(0))) ?? "None", nameOf(le && store.ctx.lookup(le.get(1))) ?? "None"];
}

/** /DA 里的文字颜色与字号 */
export function textStyleOf(store: Store, d: PDFDict): { size: number; color: RGB } {
  const t = (textAt(store, d, "DA") ?? "").split(/\s+/);
  let size = 0;
  let color: RGB = [0, 0, 0];
  t.forEach((op, i) => {
    const arg = (n: number) => t.slice(i - n, i).map(Number);
    if (op === "Tf") size = Math.abs(arg(1)[0] || 0);
    else if (op === "rg") color = arg(3) as RGB;
    else if (op === "g") color = [arg(1)[0], arg(1)[0], arg(1)[0]];
  });
  return { size, color };
}

// ---------------------------------------------------------------- 测量

export function scaleOf(store: Store, d: PDFDict): Scale | undefined {
  const m = dictAt(store, d, "Measure");
  const x = m && arrayAt(store, m, "X");
  const fmtDict = x && store.ctx.lookup(x.get(0));
  if (!(fmtDict instanceof PDFDict)) return undefined;
  const perPt = numAt(store, fmtDict, "C");
  if (!perPt) return undefined;
  return {
    perPt,
    unit: textAt(store, fmtDict, "U") ?? "",
    digits: Math.max(0, Math.round(Math.log10(numAt(store, fmtDict, "D") ?? 100))),
  };
}

export function measureDict(store: Store, s: Scale): PDFDict {
  const { ctx } = store;
  const format = (unit: string, c: number) => {
    const n = ctx.obj({ Type: "NumberFormat", C: c, D: 10 ** s.digits }) as PDFDict;
    n.set(N("U"), PDFHexString.fromText(unit));
    return ctx.obj([n]);
  };
  const m = ctx.obj({ Type: "Measure", Subtype: "RL" }) as PDFDict;
  m.set(N("R"), PDFHexString.fromText(`1 pt = ${+s.perPt.toPrecision(6)} ${s.unit}`));
  m.set(N("X"), format(s.unit, s.perPt));
  m.set(N("D"), format(s.unit, 1));
  m.set(N("A"), format(`${s.unit}²`, 1));
  return m;
}

export const pathLength = (p: Pt[]) =>
  p.reduce((n, q, i) => (i ? n + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
export const signedArea = (p: Pt[]) =>
  p.reduce((n, a, i) => {
    const b = p[(i + 1) % p.length];
    return n + a[0] * b[1] - b[0] * a[1];
  }, 0) / 2;

/** 几何（用户空间）按比例尺换算成标签文字 */
export function measureLabel(type: AnnotType, points: Pt[], s: Scale): string {
  const digits = Math.max(0, Math.min(8, s.digits));
  if (type === "area") return `${(Math.abs(signedArea(points)) * s.perPt ** 2).toFixed(digits)} ${s.unit}²`;
  return `${(pathLength(points) * s.perPt).toFixed(digits)} ${s.unit}`;
}
