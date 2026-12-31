import { PDFDict, type PDFObject, PDFRawStream, PDFRef, type PDFStream } from "@cantoo/pdf-lib";
import { ID, type Mat, type Rect, contains, det, fmt, inv, mul, rectOf } from "./geom";
import type { Container, GState, ImageItem, Item, PageModel, PathItem, TextItem } from "./interp";
import { Lexer, hexStr } from "./lexer";
import { N, concat, deepClone, latin1 } from "./pdfobj";
import type { Store } from "./store";
import { rectPath } from "./text";

/** at < 0 表示追加到页面内容末尾（默认图形状态） */
export interface Anchor {
  ci: number;
  at: number;
  ctm: Mat;
  fa: number;
  bm: string;
}
interface Splice {
  start: number;
  end: number;
  bytes: Uint8Array;
}

/** 对一页内容流的一组字节级修改。没被点名的操作符一个字节都不会变。 */
export class PageEdit {
  private splices = new Map<number, Splice[]>();
  private tail: string[] = [];
  readonly store: Store;
  readonly model: PageModel;
  constructor(store: Store, model: PageModel) {
    this.store = store;
    this.model = model;
  }

  replace(ci: number, start: number, end: number, text: string) {
    let l = this.splices.get(ci);
    if (!l) this.splices.set(ci, (l = []));
    l.push({ start, end, bytes: latin1(text) });
  }
  insert(ci: number, at: number, text: string) {
    this.replace(ci, at, at, text);
  }
  append(text: string) {
    this.tail.push(text);
  }

  container(ci: number) {
    return this.model.containers[ci];
  }

  /** 删除若干字形（不传则删整条），后续同行文字位置保持不变。 */
  removeGlyphs(it: TextItem, which?: Set<number>) {
    this.replace(it.ci, it.start, it.end, rewriteShow(this.container(it.ci), it, which));
  }

  removeItem(it: Item) {
    if (it.kind === "text") this.removeGlyphs(it);
    // 兼作裁剪路径时只能去掉上色，裁剪必须保留
    else if (it.kind === "path" && it.clipping)
      this.replace(it.ci, this.container(it.ci).ops[it.op].start, it.end, "n");
    else this.replace(it.ci, it.wrap?.[0] ?? it.start, it.wrap?.[1] ?? it.end, "");
  }

  /** 为新内容找插入点：尽量贴近原位置（保持层叠顺序），但不能被那里的裁剪框切掉。 */
  anchor(ci: number, op: number, box: Rect): Anchor {
    const c = this.container(ci);
    // 从 op 往后先遇到 ET，说明当前在文本对象里，要等它结束
    let i = op;
    for (let k = op; k < c.ops.length; k++) {
      if (c.ops[k].name === "BT") break;
      if (c.ops[k].name === "ET") {
        i = k;
        break;
      }
    }
    let depth = Number.POSITIVE_INFINITY;
    let best: Anchor | null = null;
    for (; i < c.ops.length; i++) {
      const p = c.post.get(i);
      const name = c.ops[i].name;
      if (!p || p.depth >= depth || !(depth === Number.POSITIVE_INFINITY || name === "Q")) continue;
      depth = p.depth;
      if (Math.abs(det(p.ctm)) < 1e-12) continue;
      best = { ci, at: c.ops[i].end, ctm: p.ctm, fa: p.fa, bm: p.bm };
      if (!p.clip || contains(p.clip, box, 1)) return best;
      if (depth === 0) break;
    }
    // 表单 XObject 自身的裁剪框放不下，改到页面末尾
    if (ci !== 0 || !best) return { ci: 0, at: -1, ctm: this.model.view, fa: 1, bm: "Normal" };
    return best;
  }
  put(a: Anchor, text: string) {
    if (a.at < 0) this.append(text);
    else this.insert(a.ci, a.at, text);
  }

  /** 应用到文档，返回根容器的新内容（供预览变体使用）。 */
  commit() {
    const { store, model } = this;
    const pageRef = store.pageRefs[model.index];
    const rename = new Map<number, { start: number; end: number; bytes: Uint8Array }[]>();
    // 子容器编号总是大于父容器，倒序处理即可自底向上
    for (let ci = model.containers.length - 1; ci >= 0; ci--) {
      const own = [...(this.splices.get(ci) ?? []), ...(rename.get(ci) ?? [])];
      if (ci !== 0 && !own.length) continue;
      if (ci === 0 && !own.length && !this.tail.length) continue;
      const c = model.containers[ci];
      let bytes = applySplices(c.bytes, own);
      if (ci === 0 && this.tail.length) bytes = concat([bytes, latin1(this.tail.join("\n") + "\n")]);
      this.dropUnused(ci, bytes);
      if (ci === 0) {
        const page = store.ctx.lookup(pageRef, PDFDict);
        const cur = page.get(N("Contents"));
        const stream = PDFRawStream.of(store.ctx.obj({}) as PDFDict, bytes);
        if (cur instanceof PDFRef && store.owned.has(cur)) store.replace(cur, stream);
        else {
          const ref = store.create(stream);
          store.owned.add(ref);
          store.mutate<PDFDict>(pageRef).set(N("Contents"), ref);
        }
      } else {
        const old = store.ctx.lookup(c.ref ?? undefined) as PDFStream | undefined;
        if (!old) continue;
        const d = deepClone(old.dict);
        d.delete(N("Filter"));
        d.delete(N("DecodeParms"));
        const res = this.formRes.get(ci);
        if (res) d.set(N("Resources"), res);
        const stream = PDFRawStream.of(d, bytes);
        if (c.ref && store.owned.has(c.ref)) {
          store.replace(c.ref, stream);
          continue;
        }
        const ref = store.create(stream);
        store.owned.add(ref);
        const name = store.freshName("PeFm");
        this.addResource(c.parent, "XObject", name, ref);
        const l = rename.get(c.parent) ?? [];
        l.push({ start: c.at[0], end: c.at[1], bytes: latin1(`/${name} Do`) });
        rename.set(c.parent, l);
      }
    }
    store.touchPage(model.index);
  }

  /**
   * 内容里不再画的 XObject 要从资源字典摘掉。否则旧图片、旧表单对象仍然可达，
   * 会随导出文件一起写出去 —— 对涂黑来说就是泄露。
   */
  private dropUnused(ci: number, bytes: Uint8Array) {
    const { store, model } = this;
    const c = model.containers[ci];
    const gone = drawnNames(c.bytes);
    for (const n of drawnNames(bytes)) gone.delete(n);
    // 没有自己资源字典的子表单会借用父容器的名字
    const lend = (p: number) => {
      for (const k of model.containers)
        if (k.parent === p && !k.hasRes) {
          for (const n of drawnNames(k.bytes)) gone.delete(n);
          lend(k.index);
        }
    };
    lend(ci);
    if (!gone.size) return;
    let xo: PDFObject | undefined;
    if (ci === 0) {
      // 资源字典可能被多页共享，先复制成本页私有的
      const page = store.mutate<PDFDict>(store.pageRefs[model.index]);
      xo = privateSub(store, privateSub(store, page, "Resources"), "XObject");
    } else xo = this.privateRes(ci).get(N("XObject"));
    if (xo instanceof PDFDict) for (const n of gone) xo.delete(N(n));
  }

  private formRes = new Map<number, PDFDict>();
  private resCache = new Map<string, string>();

  /** 把资源登记到容器自己的资源字典，返回可用的名字；同一对象只登记一次。 */
  resource(ci: number, cat: string, prefix: string, obj: PDFObject): string {
    const c = this.container(ci);
    const dict = this.store.ctx.lookup(this.resDict(ci)?.get(N(cat)) ?? c.res.get(N(cat)));
    if (dict instanceof PDFDict && obj instanceof PDFRef) {
      for (const [k, v] of dict.entries()) if (v === obj) return k.decodeText();
    }
    const key = `${ci}|${cat}|${obj.toString()}`;
    const hit = this.resCache.get(key);
    if (hit) return hit;
    const name = this.store.freshName(prefix, dict instanceof PDFDict ? dict : undefined);
    this.addResource(ci, cat, name, obj);
    this.resCache.set(key, name);
    return name;
  }

  private resDict(ci: number) {
    return this.formRes.get(ci);
  }

  private addResource(ci: number, cat: string, name: string, obj: PDFObject) {
    const { store } = this;
    if (ci === 0) {
      const page = store.mutate<PDFDict>(store.pageRefs[this.model.index]);
      store.mutableSub(store.mutableSub(page, "Resources"), cat).set(N(name), obj);
      return;
    }
    const res = this.privateRes(ci);
    let d = res.get(N(cat));
    if (!(d instanceof PDFDict)) {
      d = store.ctx.obj({}) as PDFDict;
      res.set(N(cat), d);
    }
    (d as PDFDict).set(N(name), obj);
  }

  /** 表单 XObject：资源字典复制成私有的，随新流一起写入 */
  private privateRes(ci: number): PDFDict {
    let res = this.formRes.get(ci);
    if (!res) {
      res = deepClone(this.container(ci).res);
      for (const [k, v] of res.entries()) {
        const t = this.store.ctx.lookup(v);
        if (v instanceof PDFRef && t instanceof PDFDict) res.set(k, deepClone(t));
      }
      this.formRes.set(ci, res);
      if (!this.splices.has(ci)) this.splices.set(ci, [{ start: 0, end: 0, bytes: new Uint8Array(0) }]);
    }
    return res;
  }

  /** 透明度 / 混合模式资源 */
  alpha(ci: number, props: { ca: number; CA: number; BM: string }): string {
    return this.resource(ci, "ExtGState", "PeGs", this.store.ctx.obj({ Type: "ExtGState", ...props }));
  }
}

export function drawnNames(b: Uint8Array): Set<string> {
  const out = new Set<string>();
  for (const op of new Lexer(b).ops()) if (op.name === "Do" && op.args[0]?.t === "name") out.add(op.args[0].v);
  return out;
}

/** 取 owner 的子字典；若是间接引用（可能共享），换成私有副本。 */
export function privateSub(store: Store, owner: PDFDict, key: string): PDFDict {
  const v = owner.get(N(key));
  const t = store.ctx.lookup(v);
  const d = t instanceof PDFDict ? (v instanceof PDFRef ? deepClone(t) : t) : (store.ctx.obj({}) as PDFDict);
  owner.set(N(key), d);
  return d;
}

function applySplices(src: Uint8Array, list: Splice[]): Uint8Array {
  const l = list.map((s, i) => ({ ...s, i })).sort((a, b) => a.start - b.start || a.end - b.end || a.i - b.i);
  const out: Uint8Array[] = [];
  let at = 0;
  const nl = latin1("\n");
  for (const s of l) {
    if (s.start < at) {
      // 被更大的删除区间覆盖的子修改直接忽略；同点插入照常追加
      if (s.bytes.length && s.start === s.end) out.push(nl, s.bytes, nl);
      continue;
    }
    out.push(src.subarray(at, s.start));
    if (s.bytes.length) out.push(nl, s.bytes, nl);
    at = s.end;
  }
  out.push(src.subarray(at));
  return concat(out);
}

/** 重写一条显示操作符，去掉指定字形，用等宽位移顶替。 */
export function rewriteShow(c: Container, it: TextItem, which?: Set<number>): string {
  const all = !which || which.size >= it.glyphs.length;
  if (all) {
    // 后面紧跟重新定位时，连位移都不需要留
    let need = false;
    for (let i = it.op + 1; i < c.ops.length; i++) {
      const n = c.ops[i].name;
      if (n === "Tj" || n === "TJ") {
        need = true;
        break;
      }
      if (n === "Td" || n === "TD" || n === "Tm" || n === "T*" || n === "'" || n === '"' || n === "ET" || n === "BT")
        break;
    }
    if (!need) return it.prefix.trim();
  }
  const { fs, tc, tw } = it.gs;
  const parts: string[] = [];
  let run: number[] = [];
  let num = 0;
  const flushRun = () => {
    if (run.length) {
      parts.push(hexStr(run));
      run = [];
    }
  };
  const flushNum = () => {
    if (Math.abs(num) > 1e-4) parts.push(fmt(num));
    num = 0;
  };
  for (const e of it.elems) {
    if ("n" in e) {
      flushRun();
      num += e.n;
      continue;
    }
    const g = it.glyphs[e.g];
    if (all || which!.has(e.g)) {
      flushRun();
      if (fs) num -= ((g.w * fs + tc + (g.len === 1 && g.code === 32 ? tw : 0)) * 1000) / fs;
    } else {
      if (!run.length) flushNum();
      run.push(...it.gs.font!.bytes(g.code, g.len));
    }
  }
  flushRun();
  flushNum();
  return `${it.prefix}[${parts.join(" ")}] TJ`;
}

export type AlphaFn = (props: { ca: number; CA: number; BM: string }) => string;
export interface StateOver {
  fill?: string;
  stroke?: string;
  lw?: number;
  fa?: number;
  sa?: number;
}

/** 在默认图形状态下重建一个对象外观所需的操作符。 */
export function stateOps(alpha: AlphaFn, gs: GState, over: StateOver = {}): string {
  const s: string[] = [];
  const fa = over.fa ?? gs.fa;
  const sa = over.sa ?? gs.sa;
  s.push(`/${alpha({ ca: fa, CA: sa, BM: gs.bm })} gs`);
  s.push(over.fill ?? gs.fill.raw ?? "0 g", over.stroke ?? gs.stroke.raw ?? "0 G", `${fmt(over.lw ?? gs.lw)} w`);
  if (gs.line) s.push(gs.line.trim());
  return s.join(" ");
}

export const itemRect = (it: PathItem | ImageItem): Rect => (it.kind === "image" ? rectOf(it.m) : it.rect);

/** 对象自带的裁剪（裁切过的图片等）：确实切到了对象才需要带走。 */
export function ownClip(it: PathItem | ImageItem): Rect | null {
  const c = it.gs.clip;
  return c && it.kind === "image" && !contains(c, itemRect(it), 0.75) ? c : null;
}

/** 自包含地重画一个对象。target 是落点处的 CTM，delta 是视图坐标里的附加变换。 */
export function standalone(
  alpha: AlphaFn,
  c: Container,
  it: PathItem | ImageItem,
  target: Mat,
  delta: Mat = ID,
  over?: StateOver & { body?: string },
): string {
  const back = inv(target);
  const body = over?.body ?? new TextDecoder("latin1").decode(c.bytes.subarray(it.start, it.end));
  const clip = ownClip(it);
  const cm = mul(mul(it.gs.ctm, delta), back);
  return `q ${clip ? `${rectPath(mul(delta, back), clip.x, clip.y, clip.w, clip.h)} W n ` : ""}${cm.map(fmt6).join(" ")} cm ${stateOps(alpha, it.gs, over)} ${body} Q`;
}

/** 变换 / 改样式。落点仍在当前裁剪区内就原地换壳，否则移到裁剪之外的最近位置。 */
export function rewriteObject(
  edit: PageEdit,
  it: PathItem | ImageItem,
  delta: Mat = ID,
  over?: StateOver & { body?: string },
) {
  const c = edit.container(it.ci);
  const r = itemRect(it);
  const to = rectOf(delta, r.x, r.y, r.w, r.h);
  const outer = it.wrap?.[2] ?? it.gs.ctm;
  const clip = it.gs.clip;
  const inPlace = Math.abs(det(outer)) > 1e-12 && (!clip || contains(clip, to, 0.75));
  if (inPlace) {
    const alpha: AlphaFn = (p) => edit.alpha(it.ci, p);
    edit.replace(it.ci, it.wrap?.[0] ?? it.start, it.wrap?.[1] ?? it.end, standalone(alpha, c, it, outer, delta, over));
    return;
  }
  edit.removeItem(it);
  const a = edit.anchor(it.ci, it.op, to);
  if (a.ci !== it.ci) {
    edit.put(a, foreign(edit, it, a.ctm, delta, over));
    return;
  }
  edit.put(
    a,
    standalone((p) => edit.alpha(a.ci, p), c, it, a.ctm, delta, over),
  );
}

/** 跨容器搬运：对象引用的资源在原容器里，包成一个表单 XObject 带过去。 */
export function foreign(
  edit: PageEdit,
  it: PathItem | ImageItem,
  target: Mat,
  delta?: Mat,
  over?: StateOver & { body?: string },
): string {
  const { store } = edit;
  const c = edit.container(it.ci);
  const res = deepClone(c.res);
  const gsDict = deepClone(
    (store.ctx.lookup(res.get(N("ExtGState"))) as PDFDict | undefined) ?? (store.ctx.obj({}) as PDFDict),
  );
  const alpha: AlphaFn = (p) => {
    const n = store.freshName("PeGs", gsDict);
    gsDict.set(N(n), store.ctx.obj({ Type: "ExtGState", ...p }));
    return n;
  };
  const body = standalone(alpha, c, it, edit.model.view, delta, over);
  res.set(N("ExtGState"), gsDict);
  const r = itemRect(it);
  const to = delta ? rectOf(delta, r.x, r.y, r.w, r.h) : r;
  const u = rectOf(inv(edit.model.view), to.x - 2, to.y - 2, to.w + 4, to.h + 4);
  const d = store.ctx.obj({ Type: "XObject", Subtype: "Form", BBox: [u.x, u.y, u.x + u.w, u.y + u.h] }) as PDFDict;
  d.set(N("Resources"), res);
  const name = edit.resource(0, "XObject", "PeFm", store.create(PDFRawStream.of(d, latin1(body))));
  return `q ${mul(edit.model.view, inv(target)).map(fmt6).join(" ")} cm /${name} Do Q`;
}

export const fmt6 = (v: number) => {
  const s = v.toFixed(6).replace(/\.?0+$/, "");
  return s === "-0" || s === "" ? "0" : s;
};
