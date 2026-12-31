import { PDFArray, PDFDict, type PDFObject, PDFRef, PDFStream } from "@cantoo/pdf-lib";
import { type Mat, type Rect, apply, boundsOf, intersect, mul, rectOf } from "./geom";
import { Lexer, type Op, type Tok, tokNum, tokText } from "./lexer";
import type { FontCache, PdfFont } from "./pdffont";
import { N, concat, latin1, matOf, nameOf, numOf, numsOf, streamBytes } from "./pdfobj";
import type { Store } from "./store";

export type RGB = [number, number, number];
/** raw 保留原始操作符（专色、ICC 等），没改颜色时原样写回 */
export interface Color {
  rgb: RGB;
  raw?: string;
}

export interface GState {
  ctm: Mat;
  clip: Rect | null;
  font: PdfFont | null;
  fontName: string;
  fs: number;
  tc: number;
  tw: number;
  tz: number;
  tl: number;
  ts: number;
  tr: number;
  fill: Color;
  stroke: Color;
  fillCs: string;
  strokeCs: string;
  lw: number;
  line: string;
  fa: number;
  sa: number;
  bm: string;
}

export interface Glyph {
  code: number;
  len: number;
  ch: string;
  /** 字体宽度（em） */
  w: number;
  /** 基线原点与前进向量，页面视图坐标（pt，y 向下） */
  x: number;
  y: number;
  ax: number;
  ay: number;
}
interface ItemBase {
  id: number;
  ci: number;
  op: number;
  start: number;
  end: number;
  gs: GState;
  tag: number;
}
export interface TextItem extends ItemBase {
  kind: "text";
  show: string;
  glyphs: Glyph[];
  /** TJ 数组原始结构：字形下标或字距数 */
  elems: ({ g: number } | { n: number })[];
  /** em → 视图 的线性部分 */
  m: Mat;
  prefix: string;
}
/** `q <状态…> 对象 Q` 的整体区间与外层 CTM。反复变换时直接换掉外壳，不会层层嵌套。 */
export type Wrap = [start: number, end: number, outer: Mat];
export interface PathItem extends ItemBase {
  kind: "path";
  rect: Rect;
  paint: string;
  clipping: boolean;
  /** 路径第一条构造操作符的下标 */
  first: number;
  wrap: Wrap | null;
}
export interface ImageItem extends ItemBase {
  kind: "image";
  m: Mat;
  name: string;
  ref: PDFRef | null;
  wrap: Wrap | null;
}
export type Item = TextItem | PathItem | ImageItem;

export interface Post {
  ctm: Mat;
  clip: Rect | null;
  depth: number;
  fa: number;
  bm: string;
}
export interface Container {
  index: number;
  parent: number;
  /** 在父容器里的 Do 操作符区间 */
  at: [number, number];
  name: string;
  ref: PDFRef | null;
  bytes: Uint8Array;
  res: PDFDict;
  hasRes: boolean;
  ops: { name: string; start: number; end: number }[];
  post: Map<number, Post>;
}
export interface Tag {
  id: number;
  name: string;
  ci: number;
  start: number;
  end: number;
  props: Map<string, Tok>;
  open: number;
}
export interface Rule {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface PageModel {
  index: number;
  view: Mat;
  w: number;
  h: number;
  rotate: number;
  items: Item[];
  containers: Container[];
  tags: Tag[];
  rules: Rule[];
}

export const BLOCK_TAG = "PeBlock";
/** 水印、背景、页眉页脚、贝茨页码：由各自的对话框管理，不作为正文参与选取和切分 */
export const DECO_TAG = "PeDeco";

export function pageView(
  store: Store,
  page: PDFDict,
): { view: Mat; w: number; h: number; rotate: number; box: [number, number, number, number] } {
  const norm = (a?: number[]) =>
    a?.length === 4
      ? [Math.min(a[0], a[2]), Math.min(a[1], a[3]), Math.max(a[0], a[2]), Math.max(a[1], a[3])]
      : undefined;
  const mb = norm(numsOf(store.ctx, page.get(N("MediaBox")))) ?? [0, 0, 612, 792];
  let [x0, y0, x1, y1] = norm(numsOf(store.ctx, page.get(N("CropBox")))) ?? mb;
  x0 = Math.max(x0, mb[0]);
  y0 = Math.max(y0, mb[1]);
  x1 = Math.min(x1, mb[2]);
  y1 = Math.min(y1, mb[3]);
  if (x1 - x0 < 1 || y1 - y0 < 1) [x0, y0, x1, y1] = mb;
  const rotate = (((numOf(page.lookup(N("Rotate"))) ?? 0) % 360) + 360) % 360;
  const w = x1 - x0;
  const h = y1 - y0;
  const view: Mat =
    rotate === 90
      ? [0, 1, 1, 0, -y0, -x0]
      : rotate === 180
        ? [-1, 0, 0, 1, x1, -y0]
        : rotate === 270
          ? [0, -1, -1, 0, y1, x1]
          : [1, 0, 0, -1, -x0, y1];
  return { view, w: rotate % 180 ? h : w, h: rotate % 180 ? w : h, rotate, box: [x0, y0, x1, y1] };
}

/** 页面内容合并成单一字节串；首次编辑前先用 q/Q 包一层，保证尾部追加的内容处在默认图形状态。 */
export function pageContent(store: Store, page: PDFDict): { bytes: Uint8Array; owned: boolean } {
  const c = page.get(N("Contents"));
  if (c instanceof PDFRef && store.owned.has(c)) return { bytes: streamBytes(store.ctx.lookup(c)), owned: true };
  const o = store.ctx.lookup(c);
  const parts: Uint8Array[] = [latin1("q\n")];
  const list = o instanceof PDFArray ? o.asArray() : o ? [o] : [];
  for (const s of list) {
    parts.push(streamBytes(store.ctx.lookup(s)));
    parts.push(latin1("\n"));
  }
  return { bytes: concat(parts), owned: false };
}

const BLACK: Color = { rgb: [0, 0, 0], raw: "0 g" };
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const cmyk = (c: number, m: number, y: number, k: number): RGB => [
  clamp((1 - c) * (1 - k)),
  clamp((1 - m) * (1 - k)),
  clamp((1 - y) * (1 - k)),
];

function csToRgb(store: Store, cs: PDFObject | undefined, v: number[]): RGB {
  const o = store.ctx.lookup(cs);
  const byCount = (): RGB =>
    v.length >= 4
      ? cmyk(v[0], v[1], v[2], v[3])
      : v.length === 3
        ? [clamp(v[0]), clamp(v[1]), clamp(v[2])]
        : v.length
          ? [clamp(v[0]), clamp(v[0]), clamp(v[0])]
          : [0, 0, 0];
  if (!(o instanceof PDFArray)) return byCount();
  const kind = nameOf(store.ctx.lookup(o.get(0)));
  if (kind === "Separation" || kind === "DeviceN") {
    // 只实现最常见的指数插值；其余按「浓度越高越深」近似，仅用于色板显示
    const fn = store.ctx.lookup(o.get(3));
    const d = fn instanceof PDFDict ? fn : fn instanceof PDFStream ? fn.dict : undefined;
    if (d && numOf(d.lookup(N("FunctionType"))) === 2) {
      const c0 = numsOf(store.ctx, d.get(N("C0"))) ?? [0];
      const c1 = numsOf(store.ctx, d.get(N("C1"))) ?? [1];
      const e = numOf(d.lookup(N("N"))) ?? 1;
      const t = Math.pow(v[0] ?? 0, e);
      return csToRgb(
        store,
        o.get(2),
        c0.map((a, i) => a + t * ((c1[i] ?? 0) - a)),
      );
    }
    const g = clamp(1 - (v[0] ?? 0));
    return [g, g, g];
  }
  if (kind === "Lab") {
    const l = clamp((v[0] ?? 0) / 100);
    return [l, l, l];
  }
  if (kind === "Indexed") {
    const base = store.ctx.lookup(o.get(1));
    const tab = store.ctx.lookup(o.get(3));
    const n = nameOf(base) === "DeviceCMYK" ? 4 : nameOf(base) === "DeviceGray" ? 1 : 3;
    const b =
      tab instanceof PDFStream
        ? streamBytes(tab)
        : tab && "asBytes" in tab
          ? (tab as { asBytes(): Uint8Array }).asBytes()
          : undefined;
    const i = (v[0] ?? 0) * n;
    if (b)
      return csToRgb(
        store,
        base,
        Array.from(b.subarray(i, i + n), (x) => x / 255),
      );
  }
  return byCount();
}

export function interpret(store: Store, fonts: FontCache, index: number): PageModel {
  const page = store.page(index);
  const { view, w, h, rotate } = pageView(store, page);
  const model: PageModel = { index, view, w, h, rotate, items: [], containers: [], tags: [], rules: [] };
  const res = store.ctx.lookup(page.get(N("Resources")));
  const { bytes, owned } = pageContent(store, page);
  const gs: GState = {
    ctm: view,
    clip: null,
    font: null,
    fontName: "",
    fs: 0,
    tc: 0,
    tw: 0,
    tz: 1,
    tl: 0,
    ts: 0,
    tr: 0,
    fill: BLACK,
    stroke: { rgb: [0, 0, 0], raw: "0 G" },
    fillCs: "",
    strokeCs: "",
    lw: 1,
    line: "",
    fa: 1,
    sa: 1,
    bm: "Normal",
  };
  const root: Container = {
    index: 0,
    parent: -1,
    at: [0, 0],
    name: "",
    ref: null,
    bytes,
    hasRes: true,
    res: res instanceof PDFDict ? res : (store.ctx.obj({}) as PDFDict),
    ops: [],
    post: new Map(),
  };
  model.containers.push(root);
  const depth = run(store, fonts, model, root, gs, new Set(), 0, -1, !owned);
  if (!owned) root.bytes = concat([bytes, latin1("Q\n".repeat(Math.max(1, depth)))]);
  return model;
}

function run(
  store: Store,
  fonts: FontCache,
  model: PageModel,
  c: Container,
  gs0: GState,
  active: Set<PDFRef>,
  level: number,
  outerTag: number,
  wrapped = false,
): number {
  const { ctx } = store;
  const sub = (cat: string, name: string): PDFObject | undefined => {
    const d = ctx.lookup(c.res.get(N(cat)));
    return d instanceof PDFDict ? d.get(N(name)) : undefined;
  };
  let gs: GState = { ...gs0 };
  const stack: GState[] = [];
  /** q 的位置，用于识别 `q cm Do Q` 外壳 */
  const qOps: number[] = [];
  let tm: Mat = [1, 0, 0, 1, 0, 0];
  let tlm: Mat = tm;
  let pts: [number, number][] = [];
  let cur: [number, number] = [0, 0];
  let first: [number, number] = [0, 0];
  let pathFrom = -1;
  let pathOp = -1;
  let pendingClip = false;
  let edges: Rule[] = [];
  let boxes: Rect[] = [];
  const tagStack: (Tag | null)[] = [];
  const curTag = () => {
    for (let i = tagStack.length - 1; i >= 0; i--) if (tagStack[i]) return tagStack[i]!.id;
    return outerTag;
  };
  const inDeco = () => {
    const t = curTag();
    return t >= 0 && model.tags[t].name === DECO_TAG;
  };
  const inlineCs = (n: string) =>
    /^(G|DeviceGray|RGB|DeviceRGB|CMYK|DeviceCMYK)$/.test(n) ? undefined : sub("ColorSpace", n);

  const show = (op: Op, elemsTok: Tok[], prefix: string) => {
    const f = gs.font;
    const E = mul([gs.fs * gs.tz, 0, 0, gs.fs, 0, gs.ts], mul(tm, gs.ctm));
    const item: TextItem = {
      kind: "text",
      id: model.items.length,
      ci: c.index,
      op: c.ops.length,
      start: op.start,
      end: op.end,
      gs: { ...gs },
      tag: curTag(),
      show: op.name,
      glyphs: [],
      elems: [],
      m: E,
      prefix,
    };
    const lin = mul(tm, gs.ctm);
    const move = (t: number) => {
      tm = f?.vertical ? mul([1, 0, 0, 1, 0, t], tm) : mul([1, 0, 0, 1, t, 0], tm);
    };
    for (const t of elemsTok) {
      if (t.t === "num") {
        item.elems.push({ n: t.v });
        move((-t.v / 1000) * gs.fs * (f?.vertical ? 1 : gs.tz));
      } else if (t.t === "str" && f) {
        for (const { code, len } of f.codes(t.v)) {
          const w0 = f.width(code, len);
          const sp = len === 1 && code === 32 ? gs.tw : 0;
          const now = mul(tm, gs.ctm);
          const org = f.vertical ? apply(now, (-w0 / 2) * gs.fs, -0.88 * gs.fs + gs.ts) : apply(now, 0, gs.ts);
          const adv = f.vertical ? -gs.fs + gs.tc + sp : (w0 * gs.fs + gs.tc + sp) * gs.tz;
          item.elems.push({ g: item.glyphs.length });
          item.glyphs.push({
            code,
            len,
            ch: f.text(code, len),
            w: w0,
            x: org[0],
            y: org[1],
            ax: f.vertical ? adv * lin[2] : adv * lin[0],
            ay: f.vertical ? adv * lin[3] : adv * lin[1],
          });
          f.seen.add(code);
          move(adv);
        }
      }
    }
    if (item.glyphs.length) model.items.push(item);
  };

  const paint = (op: Op, kind: string) => {
    if (pts.length) {
      const pad = kind.includes("s")
        ? (gs.lw * Math.sqrt(Math.abs(gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2]))) / 2
        : 0;
      const b = boundsOf(pts);
      const r = { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
      if (kind) {
        model.items.push({
          kind: "path",
          id: model.items.length,
          ci: c.index,
          op: c.ops.length,
          start: pathFrom,
          end: op.end,
          gs: { ...gs },
          tag: curTag(),
          rect: gs.clip ? intersect(r, gs.clip) : r,
          paint: kind,
          clipping: pendingClip,
          first: pathOp,
          wrap: null,
        });
        if (kind.includes("s") && !inDeco()) model.rules.push(...edges);
        for (const q of inDeco() ? [] : boxes) {
          const [x0, y0, x1, y1] = [q.x, q.y, q.x + q.w, q.y + q.h];
          if (q.h < 3 && q.w > 6) model.rules.push({ x0, y0: y0 + q.h / 2, x1, y1: y0 + q.h / 2 });
          else if (q.w < 3 && q.h > 6) model.rules.push({ x0: x0 + q.w / 2, y0, x1: x0 + q.w / 2, y1 });
          else
            model.rules.push(
              { x0, y0, x1, y1: y0 },
              { x0, y0: y1, x1, y1 },
              { x0, y0, x1: x0, y1 },
              { x0: x1, y0, x1, y1 },
            );
        }
      }
      if (pendingClip) gs.clip = gs.clip ? intersect(gs.clip, b) : b;
    }
    pts = [];
    edges = [];
    boxes = [];
    pathFrom = -1;
    pendingClip = false;
  };
  const line = (p: [number, number]) => {
    const a = apply(gs.ctm, ...cur);
    const b = apply(gs.ctm, ...p);
    if (Math.abs(a[0] - b[0]) < 0.5 || Math.abs(a[1] - b[1]) < 0.5) {
      edges.push({
        x0: Math.min(a[0], b[0]),
        y0: Math.min(a[1], b[1]),
        x1: Math.max(a[0], b[0]),
        y1: Math.max(a[1], b[1]),
      });
    }
    pts.push(b);
    cur = p;
  };

  for (const op of new Lexer(c.bytes).ops()) {
    const a = op.args;
    const n = (i: number) => tokNum(a[i]);
    const nm = (i: number) => (a[i]?.t === "name" ? (a[i] as { v: string }).v : "");
    let post = false;
    if (pathFrom < 0 && (op.name === "m" || op.name === "re")) {
      pathFrom = op.start;
      pathOp = c.ops.length;
    }
    switch (op.name) {
      case "q":
        stack.push({ ...gs });
        qOps.push(c.ops.length);
        break;
      case "Q": {
        // 阅读器会忽略多余的 Q；但我们在开头加了一层 q，它就会弹掉这层，让后面的内容错位。
        // 原地抹成空格，既保持原来的效果，也不改变字节偏移
        if (wrapped && stack.length <= 1) {
          c.bytes.fill(32, op.end - 1, op.end);
          post = true;
          break;
        }
        const s = stack.pop();
        if (s) {
          gs = s;
          collapseWrap(model, c, qOps.pop()!, op, gs.ctm);
        }
        post = true;
        break;
      }
      case "cm":
        gs.ctm = mul([n(0), n(1), n(2), n(3), n(4), n(5)], gs.ctm);
        break;
      case "w":
        gs.lw = n(0);
        break;
      case "J":
      case "j":
      case "M":
      case "d":
      case "i":
      case "ri":
        gs.line += tokens(op, c.bytes) + " ";
        break;
      case "gs": {
        const d = ctx.lookup(sub("ExtGState", nm(0)));
        if (d instanceof PDFDict) {
          gs.fa = numOf(d.lookup(N("ca"))) ?? gs.fa;
          gs.sa = numOf(d.lookup(N("CA"))) ?? gs.sa;
          gs.lw = numOf(d.lookup(N("LW"))) ?? gs.lw;
          const bm = d.lookup(N("BM"));
          gs.bm = nameOf(bm instanceof PDFArray ? ctx.lookup(bm.get(0)) : bm) ?? gs.bm;
          const f = d.lookup(N("Font"));
          if (f instanceof PDFArray) {
            gs.font = fonts.get(f.get(0));
            gs.fs = numOf(ctx.lookup(f.get(1))) ?? gs.fs;
          }
        }
        break;
      }
      // ---- 颜色 ----
      case "g":
        gs.fill = { rgb: [clamp(n(0)), clamp(n(0)), clamp(n(0))], raw: tokens(op, c.bytes) };
        gs.fillCs = "";
        break;
      case "G":
        gs.stroke = { rgb: [clamp(n(0)), clamp(n(0)), clamp(n(0))], raw: tokens(op, c.bytes) };
        gs.strokeCs = "";
        break;
      case "rg":
        gs.fill = { rgb: [clamp(n(0)), clamp(n(1)), clamp(n(2))], raw: tokens(op, c.bytes) };
        gs.fillCs = "";
        break;
      case "RG":
        gs.stroke = { rgb: [clamp(n(0)), clamp(n(1)), clamp(n(2))], raw: tokens(op, c.bytes) };
        gs.strokeCs = "";
        break;
      case "k":
        gs.fill = { rgb: cmyk(n(0), n(1), n(2), n(3)), raw: tokens(op, c.bytes) };
        gs.fillCs = "";
        break;
      case "K":
        gs.stroke = { rgb: cmyk(n(0), n(1), n(2), n(3)), raw: tokens(op, c.bytes) };
        gs.strokeCs = "";
        break;
      case "cs":
        gs.fillCs = nm(0);
        gs.fill = { rgb: [0, 0, 0], raw: tokens(op, c.bytes) };
        break;
      case "CS":
        gs.strokeCs = nm(0);
        gs.stroke = { rgb: [0, 0, 0], raw: tokens(op, c.bytes) };
        break;
      case "sc":
      case "scn":
      case "SC":
      case "SCN": {
        const fill = op.name[0] === "s";
        const cs = fill ? gs.fillCs : gs.strokeCs;
        const v = a.filter((t) => t.t === "num").map((t) => (t as { v: number }).v);
        const col: Color = {
          rgb: csToRgb(store, inlineCs(cs), v),
          raw: `${cs ? `${tokText({ t: "name", v: cs })} ${fill ? "cs" : "CS"} ` : ""}${tokens(op, c.bytes)}`,
        };
        if (fill) gs.fill = col;
        else gs.stroke = col;
        break;
      }
      // ---- 路径 ----
      case "m":
        cur = first = [n(0), n(1)];
        pts.push(apply(gs.ctm, ...cur));
        break;
      case "l":
        line([n(0), n(1)]);
        break;
      case "c":
        pts.push(apply(gs.ctm, n(0), n(1)), apply(gs.ctm, n(2), n(3)), apply(gs.ctm, n(4), n(5)));
        cur = [n(4), n(5)];
        break;
      case "v":
      case "y":
        pts.push(apply(gs.ctm, n(0), n(1)), apply(gs.ctm, n(2), n(3)));
        cur = [n(2), n(3)];
        break;
      case "h":
        line(first);
        break;
      case "re": {
        const r = rectOf(gs.ctm, n(0), n(1), n(2), n(3));
        boxes.push(r);
        pts.push([r.x, r.y], [r.x + r.w, r.y + r.h]);
        cur = first = [n(0), n(1)];
        break;
      }
      case "W":
      case "W*":
        pendingClip = true;
        break;
      case "n":
        paint(op, "");
        post = true;
        break;
      case "f":
      case "F":
      case "f*":
        paint(op, "f");
        post = true;
        break;
      case "S":
      case "s":
        paint(op, "s");
        post = true;
        break;
      case "B":
      case "B*":
      case "b":
      case "b*":
        paint(op, "fs");
        post = true;
        break;
      // ---- 文本 ----
      case "BT":
        tm = tlm = [1, 0, 0, 1, 0, 0];
        break;
      case "ET":
        post = true;
        break;
      case "Tc":
        gs.tc = n(0);
        break;
      case "Tw":
        gs.tw = n(0);
        break;
      case "Tz":
        gs.tz = n(0) / 100;
        break;
      case "TL":
        gs.tl = n(0);
        break;
      case "Ts":
        gs.ts = n(0);
        break;
      case "Tr":
        gs.tr = n(0);
        break;
      case "Tf":
        gs.fontName = nm(0);
        gs.font = fonts.get(sub("Font", nm(0)));
        gs.fs = n(1);
        break;
      case "Td":
        tlm = mul([1, 0, 0, 1, n(0), n(1)], tlm);
        tm = tlm;
        break;
      case "TD":
        gs.tl = -n(1);
        tlm = mul([1, 0, 0, 1, n(0), n(1)], tlm);
        tm = tlm;
        break;
      case "Tm":
        tlm = [n(0), n(1), n(2), n(3), n(4), n(5)];
        tm = tlm;
        break;
      case "T*":
        tlm = mul([1, 0, 0, 1, 0, -gs.tl], tlm);
        tm = tlm;
        break;
      case "Tj":
        show(op, a.slice(-1), "");
        break;
      case "TJ":
        show(op, a.at(-1)?.t === "arr" ? (a.at(-1) as { v: Tok[] }).v : [], "");
        break;
      case "'":
        tlm = mul([1, 0, 0, 1, 0, -gs.tl], tlm);
        tm = tlm;
        show(op, a.slice(-1), "T* ");
        break;
      case '"':
        gs.tw = n(0);
        gs.tc = n(1);
        tlm = mul([1, 0, 0, 1, 0, -gs.tl], tlm);
        tm = tlm;
        show(op, a.slice(-1), `${tokText(a[0])} Tw ${tokText(a[1])} Tc T* `);
        break;
      // ---- 标记内容 ----
      case "BMC":
        tagStack.push(null);
        break;
      case "BDC": {
        if ((nm(0) === BLOCK_TAG || nm(0) === DECO_TAG) && a[1]?.t === "dict") {
          const tag: Tag = {
            id: model.tags.length,
            name: nm(0),
            ci: c.index,
            start: op.start,
            end: -1,
            props: a[1].v,
            open: c.ops.length,
          };
          model.tags.push(tag);
          tagStack.push(tag);
        } else tagStack.push(null);
        break;
      }
      case "EMC": {
        const t = tagStack.pop();
        if (t) t.end = op.end;
        post = true;
        break;
      }
      // ---- 外部对象 ----
      case "BI":
        image(op, "", null);
        post = true;
        break;
      case "Do": {
        const ref = sub("XObject", nm(0));
        const x = ctx.lookup(ref);
        if (x instanceof PDFStream) {
          const st = nameOf(x.dict.lookup(N("Subtype")));
          if (st === "Image") image(op, nm(0), ref instanceof PDFRef ? ref : null);
          else if (st === "Form" && level < 8 && !(ref instanceof PDFRef && active.has(ref))) form(op, nm(0), ref, x);
        }
        post = true;
        break;
      }
    }
    if (post) c.post.set(c.ops.length, { ctm: gs.ctm, clip: gs.clip, depth: stack.length, fa: gs.fa, bm: gs.bm });
    c.ops.push({ name: op.name, start: op.start, end: op.end });
  }
  return stack.length;

  function image(op: Op, name: string, ref: PDFRef | null) {
    model.items.push({
      kind: "image",
      id: model.items.length,
      ci: c.index,
      op: c.ops.length,
      start: op.start,
      end: op.end,
      gs: { ...gs },
      tag: curTag(),
      m: gs.ctm,
      name,
      ref,
      wrap: null,
    });
  }

  function form(op: Op, name: string, ref: PDFObject | undefined, x: PDFStream) {
    const m = matOf(ctx, x.dict.get(N("Matrix"))) ?? [1, 0, 0, 1, 0, 0];
    const ctm = mul(m, gs.ctm);
    const bb = numsOf(ctx, x.dict.get(N("BBox")));
    const box = bb?.length === 4 ? rectOf(ctm, bb[0], bb[1], bb[2] - bb[0], bb[3] - bb[1]) : null;
    const res = ctx.lookup(x.dict.get(N("Resources")));
    const child: Container = {
      index: model.containers.length,
      parent: c.index,
      at: [op.start, op.end],
      name,
      ref: ref instanceof PDFRef ? ref : null,
      bytes: streamBytes(x),
      res: res instanceof PDFDict ? res : c.res,
      hasRes: res instanceof PDFDict,
      ops: [],
      post: new Map(),
    };
    model.containers.push(child);
    const next = new Set(active);
    if (ref instanceof PDFRef) next.add(ref);
    run(
      store,
      fonts,
      model,
      child,
      { ...gs, ctm, clip: box && gs.clip ? intersect(box, gs.clip) : (box ?? gs.clip) },
      next,
      level + 1,
      curTag(),
    );
  }
}

const dec = new TextDecoder("latin1");
const tokens = (op: Op, b: Uint8Array) => dec.decode(b.subarray(op.start, op.end)).replace(/\s+/g, " ");

const WRAP_OK = new Set([
  "cm",
  "gs",
  "g",
  "G",
  "rg",
  "RG",
  "k",
  "K",
  "cs",
  "CS",
  "sc",
  "scn",
  "SC",
  "SCN",
  "w",
  "J",
  "j",
  "M",
  "d",
  "i",
  "ri",
]);

function collapseWrap(model: PageModel, c: Container, qAt: number, Q: Op, outer: Mat) {
  const it = model.items.at(-1);
  if (!it || it.kind === "text" || it.ci !== c.index || it.op !== c.ops.length - 1) return;
  const first = it.kind === "path" ? it.first : it.op;
  for (let i = qAt + 1; i < first; i++) if (!WRAP_OK.has(c.ops[i].name)) return;
  it.wrap = [c.ops[qAt].start, Q.end, outer];
}
