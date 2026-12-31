import { PDFDict, type PDFObject, PDFRawStream, PDFRef } from "@cantoo/pdf-lib";
import type { Rect, SessionModel, StyleInfo } from "../protocol";
import { type DonorEmbeds, type DonorLib, type Face, fontObjects } from "./donor";
import type { Anchor, PageEdit } from "./edit";
import { type Mat, apply, intersect, inv, rectOf } from "./geom";
import type { PageModel } from "./interp";
import type { FontCache, PdfFont } from "./pdffont";
import type { RenderDoc } from "./pdfium";
import { N, deepClone, latin1 } from "./pdfobj";
import type { Block } from "./segment";
import type { Store } from "./store";
import {
  type Cell,
  type Env,
  type Frame,
  type Layout,
  type OrigLine,
  type Para,
  type Sink,
  type Style,
  emit,
  frameMat,
  layout,
  layoutBounds,
  loadFaces,
  mk,
  resolve,
} from "./text";

/** 编辑过程需要的全部环境 */
export interface Host {
  store: Store;
  fonts: FontCache;
  lib: DonorLib;
  embeds: DonorEmbeds;
  model(page: number): PageModel;
  open(chunks: Uint8Array[]): RenderDoc;
}
export const envOf = (h: Host): Env => ({ lib: h.lib, font: (k) => h.fonts.byKey(k) });

interface State {
  cells: Cell[];
  para: Para;
  frame: Frame;
  key: string;
}

export const infoOf = (st: Style): StyleInfo => ({
  font: st.font,
  size: st.size,
  bold: st.bold,
  italic: st.italic,
  underline: st.underline,
  strike: st.strike,
  color: st.color.rgb,
  letterSpacing: st.ls,
});

export const DEFAULT_STYLE: Style = mk({
  font: "donor:sans-sc",
  size: 14,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: { rgb: [0, 0, 0] },
  alpha: 1,
  hscale: 1,
  skew: 0,
  ls: 0,
  rise: 0,
  tr: 0,
  lw: 0,
});

/** 设计或字宽与原字体一致的供体字体族。中文字体没有真斜体，换斜体时只在西文里找（latin） */
function twin(f: PdfFont, lib: Env["lib"], latin = false): string | undefined {
  const n = f.baseName.replace(/[\s_]/g, "");
  const hit = lib.families.find((x) => x.twins?.test(n) && !(latin && x.cjk));
  return hit && `donor:${hit.id}`;
}

export function patchStyle(st: Style, p: Partial<StyleInfo>, env: Env): Style {
  const n: Style = { ...st };
  if (p.font && p.font !== st.font) {
    n.font = p.font;
    n.hscale = 1;
    n.skew = 0;
    n.tr = 0;
    n.stroke = undefined;
  }
  if (p.size) {
    const k = p.size / st.size;
    n.size = p.size;
    n.ls = st.ls * k;
    n.rise = st.rise * k;
    n.lw = st.lw * k;
  }
  if (p.color) n.color = { rgb: p.color };
  if (p.underline !== undefined) {
    n.underline = p.underline;
    if (!st.underline || !p.underline) n.ul = undefined;
  }
  if (p.strike !== undefined) {
    n.strike = p.strike;
    if (!st.strike || !p.strike) n.sl = undefined;
  }
  if (p.letterSpacing !== undefined) n.ls = p.letterSpacing;
  const pdf = n.font.startsWith("pdf:") ? env.font(n.font.slice(4)) : undefined;
  const donorOf = (f: PdfFont) => twin(f, env.lib) ?? `donor:${f.mono ? "cousine" : f.serif ? "tinos" : "arimo"}`;
  if (p.bold !== undefined) {
    // 原字体本身就是粗体时没法「减粗」，换成同风格的供体常规体。
    // 加粗时，有同款供体就用真粗体；没有才保留原字形、靠描边加粗
    if (pdf && p.bold !== pdf.bold) n.font = p.bold ? (twin(pdf, env.lib) ?? n.font) : donorOf(pdf);
    n.bold = p.bold;
  }
  if (p.italic !== undefined) {
    if (pdf && p.italic !== pdf.italic && n.font === st.font)
      n.font = p.italic ? (twin(pdf, env.lib, true) ?? n.font) : donorOf(pdf);
    if (!p.italic) n.skew = 0;
    n.italic = p.italic;
  }
  return mk(n);
}

function restyle(c: Cell, p: Partial<StyleInfo>, env: Env): Cell {
  const st = patchStyle(c.st, p, env);
  if (st === c.st) return c;
  const n: Cell = { ...c, st };
  if (st.font !== c.st.font) {
    n.src = undefined;
    n.adv = undefined;
    n.mod = true;
    n.cont = false;
    return n;
  }
  if (st.size !== c.st.size) {
    n.adv = c.adv === undefined ? undefined : (c.adv * st.size) / c.st.size;
    n.mod = true;
  }
  if (p.letterSpacing !== undefined && st.ls !== c.st.ls) {
    n.adv = undefined;
    n.mod = true;
  }
  return n;
}

/** 切断连字后，残留部分改为逐字重新找字形。 */
function mendLigatures(cells: Cell[]): Cell[] {
  const out = cells.slice();
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    if (c.cont) {
      out[i] = { ...c, cont: false, src: undefined, adv: undefined, mod: true };
      continue;
    }
    const n = c.src?.n ?? 1;
    if (n < 2) continue;
    let k = 1;
    while (k < n && out[i + k]?.cont && out[i + k].st === c.st) k++;
    if (k === n) i += n - 1;
    else out[i] = { ...c, src: undefined, adv: undefined, mod: true };
  }
  return out;
}

export class Session {
  readonly sid: number;
  readonly page: number;
  readonly block: Block | null;
  private host: Host;
  private env: Env;
  private orig: OrigLine[];
  private cur: State;
  private undoStack: State[] = [];
  private redoStack: State[] = [];
  private initial: State;
  private lay!: Layout;
  /** lay 对应的状态；改动后必须先 relayout 才能预览或写回 */
  private laid: State | null = null;
  private previewCache: { key: string; objs: Map<PDFRef, PDFObject>; ref: PDFRef }[] = [];

  constructor(
    host: Host,
    sid: number,
    page: number,
    block: Block | null,
    init?: { x: number; y: number; width?: number; style?: Partial<StyleInfo> },
  ) {
    this.host = host;
    this.sid = sid;
    this.page = page;
    this.block = block;
    this.env = envOf(host);
    if (block) {
      this.orig = block.orig;
      this.cur = {
        cells: block.cells,
        para: { ...block.para },
        frame: { x: block.x, y: block.y, angle: block.angle },
        key: "",
      };
    } else {
      this.orig = [];
      const st = patchStyle(DEFAULT_STYLE, init?.style ?? {}, this.env);
      this.seed = st;
      this.cur = {
        cells: [],
        frame: { x: init!.x, y: init!.y, angle: 0 },
        key: "",
        para: { width: init?.width ?? 1, wrap: !!init?.width, align: "left", ratio: 1.4, reflow: false },
      };
    }
    this.initial = this.cur;
  }
  /** 空文本块没有单元可以携带样式，单独记着 */
  private seed: Style = DEFAULT_STYLE;

  get changed() {
    return this.cur !== this.initial;
  }
  get text() {
    return this.cur.cells.map((c) => c.ch).join("");
  }

  async relayout() {
    const { cells } = this.cur;
    resolve(cells, this.env);
    await loadFaces(cells, this.env);
    this.lay = layout(cells, this.cur.para, this.orig, this.env);
    this.laid = this.cur;
    if (!cells.length) {
      this.lay.lines[0].size = this.seed.size;
      this.lay.lines[0].y = 0.88 * this.seed.size;
      this.lay.height = 1.1 * this.seed.size;
    }
  }

  private index(u16: number): number {
    let at = 0;
    for (let i = 0; i < this.cur.cells.length; i++) {
      if (at >= u16) return i;
      at += this.cur.cells[i].ch.length;
    }
    return this.cur.cells.length;
  }

  private push(next: Partial<State>, key = "") {
    // 连续输入合并成一步撤销
    if (!key || key !== this.cur.key || !this.undoStack.length) this.undoStack.push(this.cur);
    this.redoStack = [];
    this.cur = { ...this.cur, ...next, key };
  }

  edit(start: number, end: number, insert: string, style?: Partial<StyleInfo>, group?: number) {
    const { cells } = this.cur;
    const a = this.index(start);
    const b = this.index(end);
    const left = cells[a - 1];
    const right = cells[b] ?? cells[a];
    // 整体替换时沿用被替换内容的样式，其余继承光标左侧
    const base =
      b > a
        ? cells[a].st
        : left && left.ch !== "\n"
          ? left.st
          : right && right.ch !== "\n"
            ? right.st
            : (left?.st ?? right?.st ?? this.seed);
    const st = style ? patchStyle(base, style, this.env) : base;
    const clean = insert
      .replace(/\r\n?/g, "\n")
      .replace(/\t/g, "    ")
      .replace(/[\u0000-\u0009\u000b-\u001f\ufeff]/g, "");
    const add: Cell[] = [...clean].map((ch) => ({ ch, st }));
    const next = mendLigatures([...cells.slice(0, a), ...add, ...cells.slice(b)]);
    if (!next.length) this.seed = st;
    this.push(
      { cells: next },
      group ? `group:${group}` : clean.length <= 2 && b - a <= 1 && !clean.includes("\n") ? "type" : "",
    );
  }

  style(start: number, end: number, p: Partial<StyleInfo>) {
    const a = this.index(start);
    const b = this.index(end);
    if (!this.cur.cells.length) {
      this.seed = patchStyle(this.seed, p, this.env);
      return;
    }
    const cells = this.cur.cells.map((c, i) => (i >= a && i < b ? restyle(c, p, this.env) : c));
    this.push({ cells: mendLigatures(cells) }, `style:${Object.keys(p).join()}:${a}:${b}`);
  }

  para(p: {
    align?: Para["align"];
    lineHeight?: number;
    width?: number;
    wrap?: boolean;
    frame?: { x: number; y: number; angle?: number };
  }) {
    const para = { ...this.cur.para };
    const frame = { ...this.cur.frame };
    if (p.width !== undefined) {
      para.width = Math.max(8, p.width);
      para.reflow = true;
    }
    if (p.wrap !== undefined && p.wrap !== para.wrap) {
      para.wrap = p.wrap;
      para.reflow = true;
      if (p.wrap && p.width === undefined) para.width = this.lay?.width ?? para.width;
    }
    if (p.align && p.align !== para.align) {
      if (!para.wrap) para.width = this.lay?.width ?? para.width;
      para.align = p.align;
      para.reflow = true;
    }
    if (p.lineHeight !== undefined) {
      para.ratio = p.lineHeight;
      // 原始行距不再适用，但折行保持不变
      this.orig = this.orig.map((l) => ({ ...l, pitch: 0 }));
    }
    if (p.frame) {
      frame.x = p.frame.x;
      frame.y = p.frame.y;
      if (p.frame.angle !== undefined) frame.angle = p.frame.angle;
    }
    this.push({ para, frame }, `para:${Object.keys(p).join()}`);
  }

  undo() {
    const s = this.undoStack.pop();
    if (s) {
      this.redoStack.push(this.cur);
      this.cur = s;
    }
  }
  redo() {
    const s = this.redoStack.pop();
    if (s) {
      this.undoStack.push(this.cur);
      this.cur = s;
    }
  }

  get bounds(): Rect {
    return layoutBounds(this.lay, this.cur.frame);
  }

  private ambient(): { ci: number; res: PDFDict } {
    const m = this.host.model(this.page);
    const ci = this.block?.ci ?? 0;
    return { ci, res: m.containers[ci].res };
  }

  /** 预览与提交走同一个 emit，画面即成品。 */
  preview(scale: number): SessionModel["preview"] {
    const { cells, para, frame } = this.cur;
    if (!cells.some((c) => c.ch.trim())) return null;
    const { store } = this.host;
    const m = this.host.model(this.page);
    const ctx = store.ctx;
    const extra = new Map<PDFRef, PDFObject>();
    let next = ctx.largestObjectNumber + 1000;
    const tmp = (o: PDFObject) => {
      const r = PDFRef.of(next++);
      extra.set(r, o);
      return r;
    };
    const res = deepClone(this.ambient().res);
    const sub = (k: string) => {
      const d = ctx.obj({}) as PDFDict;
      const o = ctx.lookup(res.get(N(k)));
      if (o instanceof PDFDict) for (const [a, b] of o.entries()) d.set(a, b);
      res.set(N(k), d);
      return d;
    };
    const fd = ctx.obj({}) as PDFDict;
    const gd = sub("ExtGState");
    res.set(N("Font"), fd);
    res.delete(N("XObject"));
    res.delete(N("Properties"));
    const names = new Map<string, string>();
    const used: typeof this.previewCache = [];
    const sink: Sink = {
      sameContainer: true,
      pdfFont: (f) => {
        let n = names.get(f.key);
        if (!n) {
          names.set(f.key, (n = `F${names.size}`));
          fd.set(N(n), f.obj);
        }
        return n;
      },
      donorFont: (face, gids) => {
        const key = `${face.id}|${[...gids.keys()].sort((a, b) => a - b).join()}`;
        let hit = this.previewCache.find((c) => c.key === key);
        if (!hit) {
          const refs = Array.from({ length: 5 }, () => PDFRef.of(next++));
          const objs = new Map<PDFRef, PDFObject>();
          fontObjects(ctx, face, gids, refs, false).forEach((o, i) => objs.set(refs[i], o));
          hit = { key, objs, ref: refs[0] };
        }
        // 缓存的临时编号可能和这次新分配的撞上，统一重排
        const map = new Map<PDFRef, PDFRef>();
        for (const r of hit.objs.keys()) map.set(r, PDFRef.of(next++));
        for (const [r, o] of hit.objs) extra.set(map.get(r)!, relink(o, map));
        used.push(hit);
        const n = `D${names.size}`;
        names.set(key, n);
        fd.set(N(n), map.get(hit.ref)!);
        return n;
      },
      alpha: (a) => {
        const n = `Ga${Math.round(a * 1000)}`;
        gd.set(N(n), ctx.obj({ Type: "ExtGState", ca: a, CA: a }));
        return n;
      },
    };
    const body = emit(cells, this.lay, para, frame, m.view, 1, sink);
    this.previewCache = used;
    const page = ctx.obj({}) as PDFDict;
    const src = store.page(this.page);
    for (const k of ["MediaBox", "CropBox", "Rotate"]) {
      const v = src.get(N(k));
      if (v) page.set(N(k), v);
    }
    page.set(N("Resources"), res);
    page.set(N("Contents"), tmp(PDFRawStream.of(ctx.obj({}) as PDFDict, latin1(body))));
    const b = this.bounds;
    const pad = 0.35 * Math.max(...this.lay.lines.map((l) => l.size));
    const x0 = Math.max(0, b.x - pad);
    const y0 = Math.max(0, b.y - pad);
    const rect = { x: x0, y: y0, w: Math.min(m.w, b.x + b.w + pad) - x0, h: Math.min(m.h, b.y + b.h + pad) - y0 };
    if (rect.w <= 0 || rect.h <= 0) return null;
    // 对齐到设备像素，叠加层才不会与底图错开半个像素
    const s = scale;
    const snap = { x: Math.floor(rect.x * s) / s, y: Math.floor(rect.y * s) / s, w: 0, h: 0 };
    snap.w = Math.ceil((rect.x + rect.w - snap.x) * s) / s;
    snap.h = Math.ceil((rect.y + rect.h - snap.y) * s) / s;
    const doc = this.host.open(store.mini(page, extra));
    try {
      return { rect: snap, bitmap: doc.render(0, s, snap, { transparent: true, annots: false }) };
    } finally {
      doc.close();
    }
  }

  model(scale: number): SessionModel {
    const { cells, para, frame } = this.cur;
    const off: number[] = [0];
    for (const c of cells) off.push(off.at(-1)! + c.ch.length);
    const lines = this.lay.lines.map((l) => {
      const xs: number[] = [];
      for (let i = l.from; i < l.to; i++) {
        const a = l.xs[i - l.from];
        const b = l.xs[i - l.from + 1];
        xs.push(a);
        if (cells[i].ch.length === 2) xs.push(b);
      }
      xs.push(l.xs.at(-1) ?? l.x);
      return { start: off[l.from] ?? 0, end: off[l.to] ?? 0, x: l.x, y: l.y, size: l.size, xs };
    });
    const runs: SessionModel["runs"] = [];
    let prev: Style | null = null;
    cells.forEach((c, i) => {
      if (c.st === prev) runs.at(-1)!.end = off[i + 1];
      else {
        runs.push({ start: off[i], end: off[i + 1], style: infoOf(c.st) });
        prev = c.st;
      }
    });
    if (!runs.length) runs.push({ start: 0, end: 0, style: infoOf(this.seed) });
    return {
      sid: this.sid,
      page: this.page,
      block: this.block?.id ?? null,
      frame: { ...frame },
      width: this.lay.width,
      height: this.lay.height,
      wrap: para.wrap,
      align: para.align,
      lineHeight: Math.round(para.ratio * 100) / 100,
      text: this.text,
      lines,
      runs,
      missing: this.lay.missing,
      changed: this.changed,
      preview: this.preview(scale),
    };
  }

  /** 在调用方的事务里写回。 */
  write(edit: PageEdit) {
    if (this.laid !== this.cur) throw new Error("会话改动后需要先 relayout");
    writeBlock(this.host, edit, this.block, this.cur.cells, this.lay, this.cur.para, this.cur.frame);
  }
}

function relink(o: PDFObject, map: Map<PDFRef, PDFRef>): PDFObject {
  const c = deepClone(o);
  const walk = (d: PDFObject) => {
    if (d instanceof PDFRawStream) walk(d.dict);
    else if (d instanceof PDFDict)
      for (const [k, v] of d.entries()) {
        if (v instanceof PDFRef) {
          const t = map.get(v);
          if (t) d.set(k, t);
        } else walk(v);
      }
    else if ("asArray" in d) {
      const a = d as unknown as { size(): number; get(i: number): PDFObject; set(i: number, v: PDFObject): void };
      for (let i = 0; i < a.size(); i++) {
        const v = a.get(i);
        if (v instanceof PDFRef) {
          const t = map.get(v);
          if (t) a.set(i, t);
        } else walk(v);
      }
    }
  };
  walk(c);
  return c;
}

/** 从内容流里摘掉一个块的全部来源。 */
export function eraseBlock(edit: PageEdit, b: Block) {
  if (b.tag && b.tag.end > 0) {
    edit.replace(b.tag.ci, b.tag.start, b.tag.end, "");
    return;
  }
  for (const [id, set] of b.source) {
    const it = edit.model.items[id];
    if (it.kind === "text") edit.removeGlyphs(it, set);
  }
  for (const d of b.decor) edit.removeItem(d);
}

/** 原文字是否真的被裁剪框切到。只看字身中段，避免把贴边但完整的文字误判进来。 */
function cutBy(edit: PageEdit, b: Block): Rect | null {
  for (const [id, set] of b.source) {
    const it = edit.model.items[id];
    if (it.kind !== "text" || !it.gs.clip) continue;
    const c = it.gs.clip;
    const [, , ux, uy] = it.m;
    const tol = 0.12 * Math.hypot(ux, uy);
    const out = (x: number, y: number) => x < c.x - tol || y < c.y - tol || x > c.x + c.w + tol || y > c.y + c.h + tol;
    for (const i of set) {
      const g = it.glyphs[i];
      if (g.ch.trim() && (out(g.x, g.y) || out(g.x + g.ax, g.y + g.ay) || out(g.x + 0.5 * ux, g.y + 0.5 * uy)))
        return c;
    }
  }
  return null;
}

export function blockAnchor(edit: PageEdit, b: Block | null, box: Rect, intact: boolean): Anchor {
  if (!b) return edit.anchor(0, Number.POSITIVE_INFINITY, box);
  let op = b.lastOp;
  if (b.tag) op = edit.container(b.tag.ci).ops.findIndex((o) => o.end === b.tag!.end);
  // 内容和位置都没变（只改样式等）：原来被裁掉的部分继续藏着。
  // 改过字就完整显示，与编辑时的预览一致，否则刚输入的字会凭空消失
  const clip = intact ? cutBy(edit, b) : null;
  const seen = clip && intersect(box, clip);
  return edit.anchor(b.ci, op, seen && seen.w > 0 && seen.h > 0 ? seen : box);
}

export function writeBlock(
  host: Host,
  edit: PageEdit,
  b: Block | null,
  cells: Cell[],
  lay: Layout,
  para: Para,
  frame: Frame,
) {
  if (b) eraseBlock(edit, b);
  if (!cells.some((c) => c.ch.trim())) return;
  const intact =
    !!b &&
    Math.hypot(frame.x - b.x, frame.y - b.y) < 0.5 &&
    Math.abs(frame.angle - b.angle) < 1e-3 &&
    cells.length === b.cells.length &&
    cells.every((c, i) => c.ch === b.cells[i].ch);
  const a = blockAnchor(edit, b, layoutBounds(lay, frame), intact);
  const sink: Sink = {
    sameContainer: !b || a.ci === b.ci,
    pdfFont: (f) => edit.resource(a.ci, "Font", "PeF", f.obj),
    donorFont: (face: Face, gids) => edit.resource(a.ci, "Font", "PeF", host.embeds.use(face, gids)),
    alpha: (v) => edit.alpha(a.ci, { ca: v, CA: v, BM: "Normal" }),
  };
  edit.put(a, emit(cells, lay, para, frame, a.ctm, a.fa, sink));
}

/** 字符区间 → 视图坐标里的矩形（每行一个），供查找高亮、文字批注使用。 */
export function rangeRects(lay: Layout, frame: Frame, from: number, to: number): Rect[] {
  const m: Mat = frameMat(frame);
  const out: Rect[] = [];
  for (const l of lay.lines) {
    const a = Math.max(from, l.from);
    const b = Math.min(to, l.to);
    if (a >= b) continue;
    const x0 = l.xs[a - l.from];
    const x1 = l.xs[b - l.from];
    if (x1 - x0 < 0.01) continue;
    out.push(rectOf(m, x0, l.y - 0.86 * l.size, x1 - x0, 1.08 * l.size));
  }
  return out;
}
export const toLocal = (f: Frame, x: number, y: number) => apply(inv(frameMat(f)), x, y);
