import { PDFDict, type PDFObject, PDFRawStream, PDFRef } from "@cantoo/pdf-lib";
import type {
  Args,
  Bitmap,
  DocState,
  FindHit,
  FontInfo,
  ObjectInfo,
  OpName,
  PageContent,
  Rect,
  Result,
} from "../protocol";
import { PASSWORD_REQUIRED } from "../protocol";
import * as annots from "./annots";
import { blockLayout, frameOf, transformBlock } from "./blocks";
import { type DonorDeps, DonorEmbeds, DonorLib } from "./donor";
import {
  type AlphaFn,
  PageEdit,
  fmt6,
  foreign,
  itemRect,
  ownClip,
  rewriteObject,
  rewriteShow,
  standalone,
} from "./edit";
import * as forms from "./forms";
import { type Mat, det, inv, mul, rectOf, union } from "./geom";
import { embedImage, imageSize } from "./images";
import { type ImageItem, type PageModel, type PathItem, type TextItem, interpret } from "./interp";
import { annotOps } from "./ops/annots";
import { documentOps } from "./ops/document";
import type { Handlers, OpHost } from "./ops/host";
import { protectOps } from "./ops/protect";
import * as pages from "./pages";
import { FontCache } from "./pdffont";
import { type PdfiumDeps, type RenderDoc, Renderer } from "./pdfium";
import { N, deepClone, latin1 } from "./pdfobj";
import { glyphBox, redactPage, scrubResidue } from "./redact";
import { type Block, segment } from "./segment";
import { Session, eraseBlock, rangeRects, toLocal } from "./session";
import { Store, type Tx } from "./store";
import { rgbOp } from "./text";

export type KernelDeps = PdfiumDeps & DonorDeps & Pick<OpHost, "encodeJpeg">;

interface Page {
  model: PageModel;
  blocks?: Block[];
  hidden?: Block[];
  deco?: Block[];
}

export class Engine implements OpHost {
  store!: Store;
  fonts!: FontCache;
  lib: DonorLib;
  embeds!: DonorEmbeds;
  private renderer: Renderer;
  private pageCache = new Map<number, Page>();
  private main: { version: number; doc: RenderDoc } | null = null;
  private variants = new Map<string, RenderDoc>();
  private sessions = new Map<number, Session>();
  private sid = 0;
  encodeJpeg?: OpHost["encodeJpeg"];
  source: Uint8Array | null = null;
  password?: string;
  private security: DocState["security"];

  private constructor(renderer: Renderer, lib: DonorLib) {
    this.renderer = renderer;
    this.lib = lib;
  }

  static async create(deps: KernelDeps) {
    const e = new Engine(await Renderer.create(deps), new DonorLib(deps));
    e.encodeJpeg = deps.encodeJpeg;
    return e;
  }

  open(chunks: Uint8Array[]) {
    return this.renderer.open(chunks);
  }

  private attach(store: Store): DocState {
    this.drop();
    this.store = store;
    this.fonts = new FontCache(store.ctx);
    this.embeds = new DonorEmbeds(store, (r) => this.fonts.drop(r));
    this.sessions.clear();
    // 尽早暴露渲染器打不开的文件
    this.doc();
    return this.state("all");
  }

  private drop() {
    this.main?.doc.close();
    this.main = null;
    for (const d of this.variants.values()) d.close();
    this.variants.clear();
    this.pageCache.clear();
  }

  private need() {
    if (!this.store) throw new Error("还没有打开文档");
  }

  /** 作者限制了修改、又没有权限密码时，拒绝修改以及任何会丢掉这层限制的导出 */
  private allow() {
    if (this.security?.locked) throw new Error("作者限制了修改这个文件，需要先输入权限密码");
  }

  private async load(bytes: Uint8Array, password?: string): Promise<DocState> {
    const store = await Store.open(bytes, password);
    // 加密状态与是否持有权限密码，以渲染器读原始文件的结果为准；它打不开的残缺文件按未加密处理
    let sec: ReturnType<Renderer["security"]> = null;
    try {
      sec = this.renderer.security(bytes, password);
    } catch {
      /* 见上 */
    }
    const security = sec ? { locked: !sec.modify } : undefined;
    this.source = bytes;
    this.password = password;
    this.security = security;
    return this.attach(store);
  }

  private doc(): RenderDoc {
    if (this.main?.version !== this.store.version) {
      this.main?.doc.close();
      this.main = null;
      for (const d of this.variants.values()) d.close();
      this.variants.clear();
      this.main = { version: this.store.version, doc: this.open(this.store.chunks()) };
    }
    return this.main!.doc;
  }

  private page(i: number): Page {
    let p = this.pageCache.get(i);
    if (!p) {
      p = { model: interpret(this.store, this.fonts, i) };
      this.pageCache.set(i, p);
      // 大文档只留最近用过的若干页
      if (this.pageCache.size > 60) this.pageCache.delete(this.pageCache.keys().next().value!);
    }
    return p;
  }
  model(i: number) {
    return this.page(i).model;
  }
  blocks(i: number): Block[] {
    const p = this.page(i);
    return (p.blocks ??= segment(p.model));
  }
  /** 不可见文字切出来的块，只用于查找、选取和涂黑 */
  private hidden(i: number): Block[] {
    const p = this.page(i);
    return (p.hidden ??= segment(p.model, "hidden"));
  }
  /** 水印、页眉页脚这些装饰文字，只用于查找和涂黑：拖选正文时不该被斜跨整页的水印带偏 */
  private deco(i: number): Block[] {
    const p = this.page(i);
    return (p.deco ??= segment(p.model, "deco"));
  }
  private block(page: number, id: number): Block {
    const b = this.blocks(page)[id];
    if (!b) throw new Error("文本块已失效，请重新选择");
    return b;
  }
  private object(page: number, id: number): PathItem | ImageItem {
    const it = this.model(page).items[id];
    if (!it || it.kind === "text") throw new Error("对象已失效，请重新选择");
    return it;
  }

  state(dirty: number[] | "all"): DocState {
    return {
      version: this.store.version,
      pages: pages.pageInfos(this.store),
      history: this.store.history(),
      dirty,
      ...(this.security && { security: this.security }),
    };
  }

  private settle(tx: Tx | null): DocState {
    if (!tx) return this.state([]);
    if (tx.pages === "all") this.pageCache.clear();
    else for (const i of tx.pages) this.pageCache.delete(i);
    return this.state(tx.pages === "all" ? "all" : [...tx.pages]);
  }

  /** 所有修改的唯一入口：出错整体回滚。 */
  async commit<T>(label: string, fn: () => T | Promise<T>): Promise<{ state: DocState; value: T }> {
    this.need();
    this.allow();
    this.store.begin(label);
    let value: T;
    try {
      value = await fn();
    } catch (e) {
      this.store.abort();
      this.pageCache.clear();
      throw e;
    }
    return { state: this.settle(this.store.end()), value };
  }

  // ---------------------------------------------------------------- 内容

  content(i: number): PageContent {
    const { model } = this.page(i);
    const blocks = this.blocks(i);
    const decor = new Set(blocks.flatMap((b) => b.decor.map((d) => d.id)));
    const objects: ObjectInfo[] = [];
    for (const it of model.items) {
      if (it.kind === "text" || it.tag >= 0 || decor.has(it.id)) continue;
      if (it.kind === "path" && it.clipping) continue;
      const full = itemRect(it);
      const rect = it.gs.clip && it.kind === "image" ? clipTo(full, it.gs.clip) : full;
      if (rect.w < 0.05 && rect.h < 0.05) continue;
      if (rect.x > model.w || rect.y > model.h || rect.x + rect.w < 0 || rect.y + rect.h < 0) continue;
      // 铺满整页的底色不参与选取，否则到处都会点中它
      if (it.kind === "path" && rect.w > 0.97 * model.w && rect.h > 0.97 * model.h) continue;
      const m: Mat = it.kind === "image" ? it.m : [rect.w, 0, 0, rect.h, rect.x, rect.y];
      objects.push({
        id: it.id,
        kind: it.kind,
        m,
        rect,
        opacity: it.kind === "path" && it.paint === "s" ? it.gs.sa : it.gs.fa,
        ...(it.kind === "path"
          ? {
              fill: it.paint.includes("f") ? it.gs.fill.rgb : undefined,
              stroke: it.paint.includes("s") ? it.gs.stroke.rgb : undefined,
              lineWidth: it.paint.includes("s") ? it.gs.lw * Math.sqrt(Math.abs(det(it.gs.ctm))) : undefined,
            }
          : {}),
      });
    }
    // 地图、CAD 之类有成千上万条路径，只开放较大的那些
    const few =
      objects.length > 2500
        ? objects
            .sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h)
            .slice(0, 2500)
            .sort((a, b) => a.id - b.id)
        : objects;
    return {
      index: i,
      version: this.store.version,
      objects: few,
      blocks: blocks.map((b) => ({
        id: b.id,
        x: b.x,
        y: b.y,
        w: b.width,
        h: b.height,
        angle: b.angle,
        text: b.text,
        editable: b.editable,
      })),
      annots: annots.listAnnots(this.store, i),
      widgets: forms.listWidgets(this.store, i),
    };
  }

  // ---------------------------------------------------------------- 渲染

  render(a: Args<"render">): Bitmap {
    this.need();
    const { hide } = a;
    const any = hide && (hide.blocks?.length || hide.objects?.length || hide.annots?.length);
    if (!any) return this.doc().render(a.page, a.scale, a.clip);
    this.doc();
    const key = `${a.page}|${JSON.stringify(hide)}`;
    let d = this.variants.get(key);
    if (!d) {
      const model = this.model(a.page);
      const bl = (hide.blocks ?? []).map((b) => this.block(a.page, b));
      const ob = (hide.objects ?? []).map((o) => this.object(a.page, o));
      const chunks = this.store.variant(() => {
        const edit = new PageEdit(this.store, model);
        for (const b of bl) eraseBlock(edit, b);
        for (const o of ob) edit.removeItem(o);
        edit.commit();
        if (hide.annots?.length) annots.removeAnnots(this.store, a.page, hide.annots);
      });
      d = this.open(chunks);
      this.variants.set(key, d);
      if (this.variants.size > 3) {
        const k = this.variants.keys().next().value!;
        this.variants.get(k)!.close();
        this.variants.delete(k);
      }
    }
    return d.render(a.page, a.scale, a.clip);
  }

  /** 选中对象单独画在透明底上。每个来源容器各包一个表单 XObject，资源名互不干扰。 */
  lift(a: Args<"lift">): Result<"lift"> {
    this.need();
    const { store } = this;
    const { ctx } = store;
    const model = this.model(a.page);
    const extra = new Map<PDFRef, PDFObject>();
    let next = ctx.largestObjectNumber + 1000;
    const tmp = (o: PDFObject) => {
      const r = PDFRef.of(next++);
      extra.set(r, o);
      return r;
    };
    const xo = ctx.obj({}) as PDFDict;
    const draw: string[] = [];
    let rect: Rect | null = null;
    const grow = (r: Rect) => {
      rect = rect ? union(rect, r) : r;
    };
    const user = inv(model.view);
    const page0 = rectOf(user, 0, 0, model.w, model.h);
    const form = (res: PDFDict, body: string) => {
      const d = ctx.obj({
        Type: "XObject",
        Subtype: "Form",
        BBox: [page0.x - 2000, page0.y - 2000, page0.x + page0.w + 2000, page0.y + page0.h + 2000],
      }) as PDFDict;
      d.set(N("Resources"), res);
      const n = `X${draw.length}`;
      xo.set(N(n), tmp(PDFRawStream.of(d, latin1(body))));
      draw.push(`/${n} Do`);
    };
    for (const id of a.objects ?? []) {
      const it = this.object(a.page, id);
      const c = model.containers[it.ci];
      const res = deepClone(c.res);
      const gsd = ctx.obj({}) as PDFDict;
      const old = ctx.lookup(res.get(N("ExtGState")));
      if (old instanceof PDFDict) for (const [k, v] of old.entries()) gsd.set(k, v);
      res.set(N("ExtGState"), gsd);
      let n = 0;
      const alpha: AlphaFn = (p) => {
        const k = `PeLift${n++}`;
        gsd.set(N(k), ctx.obj({ Type: "ExtGState", ...p }));
        return k;
      };
      form(res, standalone(alpha, c, it, model.view));
      const r = itemRect(it);
      const clip = ownClip(it);
      grow(clip ? clipTo(r, clip) : r);
    }
    for (const id of a.blocks ?? []) {
      const b = this.block(a.page, id);
      // 抬起整块：在原容器内容里只保留这一块的文字
      const items = [...b.source].map(([i, set]) => ({ it: model.items[i], set }));
      for (const { it, set } of items) {
        if (it.kind !== "text") continue;
        const { gs } = it;
        const base = inv([gs.fs * gs.tz, 0, 0, gs.fs, 0, gs.ts]);
        const c = model.containers[it.ci];
        const keep = new Set(it.glyphs.keys());
        for (const g of set) keep.delete(g);
        const show = rewriteShow(c, { ...it, prefix: "" }, keep);
        form(
          c.res,
          `q ${gs.fill.raw ?? "0 g"} ${gs.stroke.raw ?? "0 G"} ${fmt6(gs.lw)} w BT /${gs.fontName} ${fmt6(gs.fs)} Tf ${fmt6(gs.tc)} Tc ${fmt6(gs.tw)} Tw ${fmt6(gs.tz * 100)} Tz ${fmt6(gs.ts)} Ts ${gs.tr} Tr ${mul(mul(base, it.m), user).map(fmt6).join(" ")} Tm ${show} ET Q`,
        );
      }
      for (const d of b.decor)
        form(
          model.containers[d.ci].res,
          standalone(() => "PeNone", model.containers[d.ci], d, model.view).replace("/PeNone gs ", ""),
        );
      grow(
        rectOf(
          [Math.cos(b.angle), Math.sin(b.angle), -Math.sin(b.angle), Math.cos(b.angle), b.x, b.y],
          0,
          0,
          b.width,
          b.height,
        ),
      );
    }
    if (a.annots?.length) {
      for (const ap of annots.annotAppearances(store, a.page, a.annots)) {
        const n = `A${draw.length}`;
        xo.set(N(n), ap.ref);
        draw.push(`q ${ap.m.map(fmt6).join(" ")} cm /${n} Do Q`);
      }
      for (const i of annots.listAnnots(store, a.page)) if (a.annots.includes(i.id)) grow(i.rect);
      for (const i of forms.listWidgets(store, a.page)) if (a.annots.includes(i.id)) grow(i.rect);
    }
    const pg = ctx.obj({}) as PDFDict;
    const src = store.page(a.page);
    for (const k of ["MediaBox", "CropBox", "Rotate"]) {
      const v = src.get(N(k));
      if (v) pg.set(N(k), v);
    }
    const res = ctx.obj({}) as PDFDict;
    res.set(N("XObject"), xo);
    pg.set(N("Resources"), res);
    pg.set(N("Contents"), tmp(PDFRawStream.of(ctx.obj({}) as PDFDict, latin1(draw.join("\n")))));
    const r: Rect = rect ?? { x: 0, y: 0, w: 1, h: 1 };
    const s = a.scale;
    const pad = 3;
    const x = Math.floor((r.x - pad) * s) / s;
    const y = Math.floor((r.y - pad) * s) / s;
    const snap = { x, y, w: Math.ceil((r.x + r.w + pad - x) * s) / s, h: Math.ceil((r.y + r.h + pad - y) * s) / s };
    const doc = this.open(store.mini(pg, extra));
    try {
      return { rect: snap, bitmap: doc.render(0, s, snap, { transparent: true, annots: false }) };
    } finally {
      doc.close();
    }
  }

  /** 借渲染器解码任意格式的图像对象（JPX、JBIG2、CMYK、蒙版……）。 */
  pixels(model: PageModel, it: ImageItem, max = 6000): Bitmap | null {
    const { store } = this;
    const { ctx } = store;
    const c = model.containers[it.ci];
    const size = imageSize(store, it.ref) ?? {
      w: Math.max(1, Math.round(Math.hypot(it.m[0], it.m[1]) * 3)),
      h: Math.max(1, Math.round(Math.hypot(it.m[2], it.m[3]) * 3)),
    };
    const k = Math.min(1, max / Math.max(size.w, size.h));
    const w = Math.max(1, Math.round(size.w * k));
    const h = Math.max(1, Math.round(size.h * k));
    const body = new TextDecoder("latin1").decode(c.bytes.subarray(it.start, it.end));
    const pg = ctx.obj({ MediaBox: [0, 0, w, h] }) as PDFDict;
    pg.set(N("Resources"), c.res);
    const r = PDFRef.of(ctx.largestObjectNumber + 1000);
    pg.set(N("Contents"), r);
    const doc = this.open(
      store.mini(
        pg,
        new Map([
          [
            r,
            PDFRawStream.of(
              ctx.obj({}) as PDFDict,
              latin1(`${it.gs.fill.raw ?? "0 g"} q ${w} 0 0 ${h} 0 0 cm ${body} Q`),
            ),
          ],
        ]),
      ),
    );
    try {
      return doc.render(0, 1, undefined, { transparent: true, annots: false });
    } catch {
      return null;
    } finally {
      doc.close();
    }
  }

  // ---------------------------------------------------------------- 文字查找与选取

  private lines(page: number) {
    return [...this.blocks(page), ...this.hidden(page)]
      .filter((b) => b.editable)
      .flatMap((b) => {
        const lay = blockLayout(this, b);
        return lay.lines.filter((l) => l.to > l.from).map((line) => ({ b, lay, line }));
      });
  }

  selectText(a: Args<"selectText">): Result<"selectText"> {
    const lines = this.lines(a.page);
    const locate = ([x, y]: [number, number]) => {
      let best: { li: number; at: number } | null = null;
      let score = Number.POSITIVE_INFINITY;
      lines.forEach(({ b, line }, li) => {
        const [u, v] = toLocal(frameOf(b), x, y);
        const top = line.y - 0.88 * line.size;
        const bot = line.y + 0.25 * line.size;
        const dv = v < top ? top - v : v > bot ? v - bot : 0;
        const x0 = line.xs[0];
        const x1 = line.xs.at(-1)!;
        const du = u < x0 ? x0 - u : u > x1 ? u - x1 : 0;
        const s = dv * 3 + du;
        if (s >= score) return;
        score = s;
        let k = 0;
        while (k < line.xs.length - 1 && (line.xs[k] + line.xs[k + 1]) / 2 < u) k++;
        best = { li, at: line.from + k };
      });
      return best as { li: number; at: number } | null;
    };
    let p = locate(a.from);
    let q = locate(a.to);
    if (!p || !q) return { text: "", rects: [] };
    if (q.li < p.li || (q.li === p.li && q.at < p.at)) [p, q] = [q, p];
    const rects: Rect[] = [];
    let text = "";
    for (let li = p.li; li <= q.li; li++) {
      const { b, lay, line } = lines[li];
      const from = li === p.li ? p.at : line.from;
      let to = li === q.li ? q.at : line.to;
      while (li !== q.li && to > from && b.cells[to - 1].ch === " ") to--;
      rects.push(...rangeRects(lay, frameOf(b), from, to));
      text +=
        b.cells
          .slice(from, to)
          .map((c) => c.ch)
          .join("") + (li < q.li ? "\n" : "");
    }
    return { text, rects };
  }

  find(a: Args<"find">): FindHit[] {
    this.need();
    const out: FindHit[] = [];
    const norm = (s: string) => (a.matchCase ? s : s.toLowerCase());
    const q = norm(a.query);
    if (!q) return out;
    let re: RegExp | null = null;
    if (a.regex)
      try {
        re = new RegExp(a.query, a.matchCase ? "gu" : "giu");
      } catch {
        throw new Error("正则表达式有误");
      }
    const spans = (text: string): [number, number][] => {
      if (re) return [...text.matchAll(re)].filter((m) => m[0]).map((m) => [m.index, m.index + m[0].length]);
      const hay = norm(text);
      const r: [number, number][] = [];
      // 大小写折叠偶尔会改变长度，下标就对不上了
      if (hay.length !== text.length) return r;
      for (let i = hay.indexOf(q); i >= 0; i = hay.indexOf(q, i + q.length)) r.push([i, i + q.length]);
      return r;
    };
    for (let page = 0; page < this.store.pageRefs.length && out.length < 2000; page++) {
      const { model } = this.page(page);
      const around = (text: string, i: number, end: number) => ({
        start: i,
        end,
        before: text.slice(Math.max(0, i - 24), i).replace(/\n/g, " "),
        match: text.slice(i, end),
        after: text.slice(end, end + 32).replace(/\n/g, " "),
      });
      const visible = this.blocks(page);
      const unseen = [...this.hidden(page), ...this.deco(page)];
      for (const [b, id] of [...visible.map((x) => [x, x.id] as const), ...unseen.map((x) => [x, -1] as const)]) {
        if (!b.editable) continue;
        let lay: ReturnType<typeof blockLayout> | null = null;
        for (const [i, end] of spans(b.text)) {
          lay ??= blockLayout(this, b);
          out.push({
            page,
            block: id,
            rects: rangeRects(lay, frameOf(b), cellAt(b, i), cellAt(b, end)),
            ...around(b.text, i, end),
          });
        }
      }
      // 竖排、镜像文字常常一个字一条指令，按绘制顺序连起来再搜，否则词都被拆散了
      const at: { it: TextItem; g: number }[] = [];
      let run = "";
      for (const b of [...visible, ...unseen]) {
        if (b.editable) continue;
        const it = model.items[b.source.keys().next().value!] as TextItem;
        it.glyphs.forEach((q, g) => {
          const t = q.ch || "\ufffd";
          run += t;
          for (let k = 0; k < t.length; k++) at.push({ it, g });
        });
      }
      for (const [i, end] of spans(run)) {
        const by = new Map<TextItem, Rect>();
        for (const { it, g } of at.slice(i, end)) {
          const r = glyphBox(it, g);
          const o = by.get(it);
          by.set(it, o ? union(o, r) : r);
        }
        out.push({ page, block: -1, rects: [...by.values()], ...around(run, i, end) });
      }
    }
    return out;
  }

  private async replaceAll(a: Args<"replace">): Promise<Result<"replace">> {
    const by = new Map<number, Map<number, typeof a.hits>>();
    for (const h of a.hits) {
      if (h.block < 0) continue;
      if (!by.has(h.page)) by.set(h.page, new Map());
      const m = by.get(h.page)!;
      m.set(h.block, [...(m.get(h.block) ?? []), h]);
    }
    let replaced = 0;
    const { state } = await this.commit("替换文字", async () => {
      for (const [page, bl] of by) {
        const edit = new PageEdit(this.store, this.model(page));
        for (const [id, hits] of bl) {
          const s = new Session(this, 0, page, this.block(page, id));
          // 从后往前改，前面的下标不受影响
          for (const h of [...hits].sort((x, y) => y.start - x.start)) {
            s.edit(h.start, h.end, a.text);
            replaced++;
          }
          await s.relayout();
          s.write(edit);
        }
        edit.commit();
      }
    });
    return { ...state, replaced };
  }

  // ---------------------------------------------------------------- 会话

  private session(sid: number): Session {
    const s = this.sessions.get(sid);
    if (!s) throw new Error("编辑会话已结束");
    return s;
  }
  private async view(s: Session, scale: number) {
    await s.relayout();
    return s.model(scale);
  }

  private async textCommit(sid: number): Promise<DocState> {
    const s = this.session(sid);
    this.sessions.delete(sid);
    if (!s.changed || (!s.block && !s.text.trim())) return this.state([]);
    await s.relayout();
    const label = !s.block ? "添加文字" : s.text.trim() ? "编辑文字" : "删除文字";
    return (
      await this.commit(label, () => {
        const edit = new PageEdit(this.store, this.model(s.page));
        s.write(edit);
        edit.commit();
      })
    ).state;
  }

  // ---------------------------------------------------------------- 分发

  private readonly ops: Handlers<OpName> = {
    ...annotOps(this),
    ...documentOps(this),
    ...protectOps(this),
    open: (a) => this.load(a.bytes, a.password),
    unlock: async (a) => {
      if (!this.source) throw new Error("文件没有加密");
      let sec: ReturnType<Renderer["security"]>;
      try {
        sec = this.renderer.security(this.source, a.password);
      } catch {
        throw new Error(PASSWORD_REQUIRED);
      }
      if (sec && !sec.owner) throw new Error(PASSWORD_REQUIRED);
      return this.load(this.source, a.password);
    },
    blank: async () => {
      const store = await Store.blank();
      this.source = null;
      this.password = undefined;
      this.security = undefined;
      return this.attach(store);
    },
    export: () => (this.security?.locked ? this.source!.slice() : this.store.export()),
    undo: () => {
      this.sessions.clear();
      this.fonts.reset();
      return this.settle(this.store.undo());
    },
    redo: () => {
      this.sessions.clear();
      this.fonts.reset();
      return this.settle(this.store.redo());
    },
    fonts: () => this.fontList(),
    addLocalFont: (a) => {
      const f = this.lib.addLocal(a.label, a.bytes, a.postscript);
      return { id: `donor:${f.id}`, label: f.label, kind: "local", cjk: f.cjk };
    },
    render: (a) => this.render(a),
    content: (a) => {
      this.need();
      return this.content(a.page);
    },
    lift: (a) => this.lift(a),
    selectText: (a) => this.selectText(a),
    find: (a) => this.find(a),
    replace: (a) => this.replaceAll(a),

    textOpen: (a) => {
      const b = this.block(a.page, a.block);
      if (!b.editable) throw new Error("竖排或镜像文字暂不支持改字，可以移动或删除");
      const s = new Session(this, ++this.sid, a.page, b);
      this.sessions.set(s.sid, s);
      return this.view(s, a.scale);
    },
    textCreate: (a) => {
      this.need();
      const s = new Session(this, ++this.sid, a.page, null, a);
      this.sessions.set(s.sid, s);
      return this.view(s, a.scale);
    },
    textEdit: (a) => {
      const s = this.session(a.sid);
      s.edit(a.start, a.end, a.insert, a.style, a.group);
      return this.view(s, a.scale);
    },
    textStyle: (a) => {
      const s = this.session(a.sid);
      s.style(a.start, a.end, a.patch);
      return this.view(s, a.scale);
    },
    textPara: (a) => {
      const s = this.session(a.sid);
      s.para(a);
      return this.view(s, a.scale);
    },
    textUndo: (a) => {
      const s = this.session(a.sid);
      s.undo();
      return this.view(s, a.scale);
    },
    textRedo: (a) => {
      const s = this.session(a.sid);
      s.redo();
      return this.view(s, a.scale);
    },
    textCommit: (a) => this.textCommit(a.sid),
    textCancel: (a) => {
      this.sessions.delete(a.sid);
      return null;
    },

    transform: async (a) =>
      (
        await this.commit("变换", async () => {
          const edit = new PageEdit(this.store, this.model(a.page));
          for (const id of a.blocks ?? []) transformBlock(this, edit, this.block(a.page, id), a.delta);
          for (const id of a.objects ?? []) rewriteObject(edit, this.object(a.page, id), a.delta);
          if (a.blocks?.length || a.objects?.length) edit.commit();
          if (a.annots?.length) await annots.transformAnnots(this.store, a.page, a.annots, a.delta);
        })
      ).state,
    remove: async (a) =>
      (
        await this.commit("删除", () => {
          const edit = new PageEdit(this.store, this.model(a.page));
          for (const id of a.blocks ?? []) eraseBlock(edit, this.block(a.page, id));
          for (const id of a.objects ?? []) edit.removeItem(this.object(a.page, id));
          if (a.blocks?.length || a.objects?.length) edit.commit();
          if (a.annots?.length) annots.removeAnnots(this.store, a.page, a.annots);
        })
      ).state,
    objectStyle: async (a) =>
      (
        await this.commit("修改外观", () => {
          const edit = new PageEdit(this.store, this.model(a.page));
          for (const id of a.objects) {
            const it = this.object(a.page, id);
            const p = a.patch;
            const k = Math.sqrt(Math.abs(det(it.gs.ctm))) || 1;
            rewriteObject(edit, it, undefined, {
              fill: p.fill && rgbOp(p.fill),
              stroke: p.stroke && rgbOp(p.stroke, true),
              lw: p.lineWidth === undefined ? undefined : p.lineWidth / k,
              fa: p.opacity,
              sa: p.opacity,
            });
          }
          edit.commit();
        })
      ).state,
    objectOrder: async (a) =>
      (
        await this.commit(a.to === "front" ? "置于顶层" : "置于底层", () => {
          const model = this.model(a.page);
          const edit = new PageEdit(this.store, model);
          const list = a.objects.map((id) => this.object(a.page, id)).sort((x, y) => x.id - y.id);
          const out: string[] = [];
          for (const it of list) {
            out.push(
              it.ci === 0
                ? standalone((p) => edit.alpha(0, p), model.containers[0], it, model.view)
                : foreign(edit, it, model.view),
            );
            edit.removeItem(it);
          }
          if (a.to === "front") edit.append(out.join("\n"));
          else edit.insert(0, 0, out.join("\n"));
          edit.commit();
        })
      ).state,
    addImage: async (a) =>
      (
        await this.commit("插入图片", async () => {
          const model = this.model(a.page);
          const img = await embedImage(this.store, a.bytes, a.mime);
          const k = Math.min((model.w * 0.6) / img.w, (model.h * 0.6) / img.h, 0.75);
          const r = a.rect ?? {
            x: (model.w - img.w * k) / 2,
            y: (model.h - img.h * k) / 2,
            w: img.w * k,
            h: img.h * k,
          };
          this.drawImage(a.page, img.ref, [r.w, 0, 0, -r.h, r.x, r.y + r.h]);
        })
      ).state,
    replaceImage: async (a) =>
      (
        await this.commit("替换图片", async () => {
          const it = this.object(a.page, a.object);
          if (it.kind !== "image") throw new Error("选中的不是图片");
          const img = await embedImage(this.store, a.bytes, a.mime);
          const w = Math.hypot(it.m[0], it.m[1]);
          const h = Math.hypot(it.m[2], it.m[3]);
          // 保持中心与新图比例，整体不超出原来的框
          const s = Math.min(w / img.w, h / img.h);
          const kx = (img.w * s) / w;
          const ky = (img.h * s) / h;
          const local: Mat = [kx, 0, 0, ky, (1 - kx) / 2, (1 - ky) / 2];
          const delta = mul(mul(inv(it.m), local), it.m);
          const edit = new PageEdit(this.store, this.model(a.page));
          const name = edit.resource(it.ci, "XObject", "PeIm", img.ref);
          rewriteObject(edit, it, delta, { body: `/${name} Do` });
          edit.commit();
        })
      ).state,
    extractImage: (a) => {
      const it = this.object(a.page, a.object);
      if (it.kind !== "image") throw new Error("选中的不是图片");
      const b = this.pixels(this.model(a.page), it);
      if (!b) throw new Error("无法解码这张图片");
      return b;
    },

    annotAdd: async (a) => {
      const { state, value } = await this.commit("添加批注", () => annots.addAnnot(this.store, a.page, a.init));
      return { ...state, id: value };
    },
    annotUpdate: async (a) =>
      (await this.commit("修改批注", () => annots.updateAnnot(this.store, a.page, a.id, a.patch))).state,
    comments: () => {
      this.need();
      return this.store.pageRefs
        .map((_, page) => ({ page, annots: annots.listAnnots(this.store, page) }))
        .filter((p) => p.annots.length > 0);
    },
    redactApply: async () => {
      const report = { glyphs: 0, images: 0, paths: 0, annots: 0, partialPaths: 0 };
      const { state } = await this.commit("应用涂黑", () => {
        const removed = new Set<PDFRef>();
        const hit: number[] = [];
        for (let i = 0; i < this.store.pageRefs.length; i++) {
          const list = annots.listAnnots(this.store, i);
          const marks = list.filter((x) => x.type === "redact");
          if (!marks.length) continue;
          const rects = marks.flatMap((m) => (m.rects?.length ? m.rects : [m.rect]));
          const model = this.model(i);
          const r = redactPage(this, model, rects, (it) => this.pixels(model, it), removed);
          hit.push(i);
          report.glyphs += r.glyphs;
          report.images += r.images;
          report.paths += r.paths;
          report.partialPaths += r.partialPaths;
          const under = list.filter((x) => x.type !== "redact" && rects.some((q) => overlap(q, x.rect)));
          const fields = forms.listWidgets(this.store, i).filter((x) => rects.some((q) => overlap(q, x.rect)));
          report.annots += under.length + fields.length;
          annots.removeAnnots(
            this.store,
            i,
            [...marks, ...under, ...fields].map((x) => x.id),
          );
        }
        if (hit.length) scrubResidue(this.store, hit, removed);
      });
      return { ...state, report };
    },

    widgetSet: async (a) =>
      (
        await this.commit("填写表单", async () => {
          for (const p of await forms.setWidget(this.store, this.lib, this.embeds, a.page, a.id, a.value))
            this.store.touchPage(p);
        })
      ).state,
    widgetAdd: async (a) => {
      const { state, value } = await this.commit("添加表单域", () => forms.addWidget(this.store, a.page, a));
      return { ...state, id: value };
    },

    pageRotate: async (a) => (await this.commit("旋转页面", () => pages.rotatePages(this.store, a.pages, a.by))).state,
    pageDelete: async (a) => (await this.commit("删除页面", () => pages.deletePages(this.store, a.pages))).state,
    pageInsert: async (a) =>
      (await this.commit("插入空白页", () => pages.insertPage(this.store, a.at, a.w, a.h))).state,
    pageDuplicate: async (a) => (await this.commit("复制页面", () => pages.duplicatePage(this.store, a.page))).state,
    pageMove: async (a) => (await this.commit("移动页面", () => pages.movePages(this.store, a.pages, a.to))).state,
    pageMerge: async (a) => {
      const other = await Store.open(a.bytes, a.password);
      return (await this.commit("合并文档", () => pages.mergePages(this.store, other, a.at))).state;
    },
    pageExtract: (a) => pages.extractPages(this.store, a.pages),

    inspect: (a) => {
      const m = this.model(a.page);
      const s = this.store.stats();
      return {
        content: new TextDecoder("latin1").decode(m.containers[0].bytes),
        stats: {
          对象总数: s.original,
          已改对象: s.changed,
          基准字节: s.base,
          操作符: m.containers.reduce((n, c) => n + c.ops.length, 0),
          文字项: m.items.filter((i) => i.kind === "text").length,
          路径: m.items.filter((i) => i.kind === "path").length,
          图像: m.items.filter((i) => i.kind === "image").length,
          文本块: this.blocks(a.page).length,
        },
      };
    },
  };

  private drawImage(page: number, ref: PDFRef, m: Mat) {
    const model = this.model(page);
    const edit = new PageEdit(this.store, model);
    const name = edit.resource(0, "XObject", "PeIm", ref);
    edit.append(`q ${mul(m, inv(model.view)).map(fmt6).join(" ")} cm /${name} Do Q`);
    edit.commit();
  }

  private fontList(): FontInfo[] {
    const lib: FontInfo[] = this.lib.families.map((f) => ({
      id: `donor:${f.id}`,
      label: f.label,
      kind: f.local ? "local" : "library",
      cjk: f.cjk,
    }));
    const seen = new Map<string, FontInfo>();
    const doc: FontInfo[] = [];
    for (const f of this.fonts?.all() ?? []) {
      const id = `pdf:${f.key}`;
      const known = seen.get(f.label);
      if (known) {
        (known.aliases ??= []).push(id);
        continue;
      }
      const info: FontInfo = { id, label: f.label, kind: "document", cjk: f.composite && !!f.encode("的") };
      seen.set(f.label, info);
      doc.push(info);
    }
    return [...doc, ...lib];
  }

  async run<K extends OpName>(op: K, args: Args<K>): Promise<Result<K>> {
    const fn = this.ops[op];
    if (!fn) throw new Error(`未知操作 ${op}`);
    const seen = (args as { version?: number }).version;
    if (seen !== undefined && this.store && seen !== this.store.version) return { stale: true } as Result<K>;
    if (GUARDED.has(op)) this.allow();
    return fn(args);
  }
}

/** 不经过 commit、但同样要受只读约束的操作 */
const GUARDED = new Set<OpName>([
  "textOpen",
  "textCreate",
  "pageExtract",
  "compress",
  "exportEncrypted",
  "exportSigned",
]);

const clipTo = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
};
const overlap = (a: Rect, b: Rect) => {
  const r = clipTo(a, b);
  return r.w > 0.5 && r.h > 0.5;
};
function cellAt(b: Block, u16: number): number {
  let at = 0;
  for (let i = 0; i < b.cells.length; i++) {
    if (at >= u16) return i;
    at += b.cells[i].ch.length;
  }
  return b.cells.length;
}
