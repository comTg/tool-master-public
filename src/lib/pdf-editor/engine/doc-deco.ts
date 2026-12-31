// 页面装饰：水印、背景、页眉页脚、贝茨页码。
// 每份装饰在页面内容里是一段 `/PeDeco <</K /种类>> BDC … EMC`，移除和重复应用都按这个标记找。
import { PDFDict, type PDFRef } from "@cantoo/pdf-lib";
import type { Anchor9, Args, DecoKind, RGB } from "../protocol";
import type { Face } from "./donor";
import { PageEdit } from "./edit";
import { type Mat, fmt, fmtMat, inv, mul } from "./geom";
import { embedImage } from "./images";
import { DECO_TAG, type PageModel, pageContent } from "./interp";
import { Lexer } from "./lexer";
import type { OpHost } from "./ops/host";
import { N, textOf } from "./pdfobj";
import type { Store } from "./store";

const KINDS: Record<DecoKind, string> = {
  watermark: "Watermark",
  background: "Background",
  headerFooter: "HeaderFooter",
  bates: "Bates",
};

interface Span {
  kind: DecoKind;
  start: number;
  end: number;
}

export function findDecos(content: Uint8Array): Span[] {
  const out: Span[] = [];
  const open: ({ kind: DecoKind; start: number } | null)[] = [];
  for (const op of new Lexer(content).ops()) {
    if (op.name === "BMC") open.push(null);
    else if (op.name === "BDC") {
      const [tag, props] = op.args;
      const k = tag?.t === "name" && tag.v === DECO_TAG && props?.t === "dict" ? props.v.get("K") : undefined;
      const kind = k?.t === "name" ? (Object.keys(KINDS) as DecoKind[]).find((x) => KINDS[x] === k.v) : undefined;
      open.push(kind ? { kind, start: op.start } : null);
    } else if (op.name === "EMC") {
      const t = open.pop();
      if (t) out.push({ ...t, end: op.end });
    }
  }
  return out;
}

/** 大多数页面没有装饰，先找标记名再做词法分析 */
function mentions(bytes: Uint8Array): boolean {
  const key = [...DECO_TAG].map((c) => c.charCodeAt(0));
  for (let i = bytes.indexOf(key[0]); i >= 0; i = bytes.indexOf(key[0], i + 1)) {
    if (key.every((c, k) => bytes[i + k] === c)) return true;
  }
  return false;
}

export function decoInfo(store: Store): Record<DecoKind, number[]> {
  const out: Record<DecoKind, number[]> = { watermark: [], background: [], headerFooter: [], bates: [] };
  store.pageRefs.forEach((_, i) => {
    const { bytes } = pageContent(store, store.page(i));
    if (!mentions(bytes)) return;
    for (const kind of new Set(findDecos(bytes).map((s) => s.kind))) out[kind].push(i);
  });
  return out;
}

function checkPages(store: Store, pages: number[]): number[] {
  const list = [...new Set(pages)].sort((a, b) => a - b);
  if (!list.length) throw new Error("没有选中页面");
  for (const i of list)
    if (!Number.isInteger(i) || i < 0 || i >= store.pageRefs.length) throw new Error(`页面 ${i + 1} 不存在`);
  return list;
}

interface Page {
  index: number;
  model: PageModel;
  edit: PageEdit;
  old: Span[];
}

/** 打开一页并摘掉同类旧装饰 */
function open(e: OpHost, index: number, kind: DecoKind): Page {
  const model = e.model(index);
  const edit = new PageEdit(e.store, model);
  const old = findDecos(model.containers[0].bytes);
  for (const s of old) if (s.kind === kind) edit.replace(0, s.start, s.end, "");
  return { index, model, edit, old };
}

/** 页面内容里画一段装饰。内部坐标一律用视图坐标：所见即所得，旋转页和裁剪页不用另算。 */
function wrap(page: Page, kind: DecoKind, opacity: number, body: string): string {
  const gs = page.edit.alpha(0, { ca: opacity, CA: opacity, BM: "Normal" });
  return `/${DECO_TAG} <</K /${KINDS[kind]}>> BDC\nq ${fmtMat(inv(page.model.view))} cm /${gs} gs\n${body}\nQ\nEMC`;
}

/** 垫底内容放在最前面；背景永远最靠底，垫底水印排在背景之后 */
function putUnder(page: Page, kind: DecoKind, text: string) {
  const bg = kind === "background" ? undefined : page.old.find((s) => s.kind === "background");
  page.edit.insert(0, bg?.end ?? 0, text);
}

const rg = (c: RGB) => `${c.map((v) => fmt(Math.min(1, Math.max(0, v)))).join(" ")} rg`;
const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);

// ---------------------------------------------------------------- 文字

interface Line {
  tj: string;
  width: number;
}

/** 供体字体整形后的一批文字：先把所有行排完，字体只需要子集化一次 */
class Typesetter {
  private gids = new Map<number, string>();
  readonly face: Face;
  private constructor(face: Face) {
    this.face = face;
  }

  static async for(e: OpHost, texts: string[]): Promise<Typesetter> {
    const chars = new Set(texts.join("").replace(/[\n\r\t]/g, ""));
    let face = await e.lib.load("arimo", false, false);
    if (![...chars].every((c) => face.has(c.codePointAt(0)!))) face = await e.lib.load("sans-sc", false, false);
    const missing = [...chars].filter((c) => c.trim() && !face.has(c.codePointAt(0)!));
    if (missing.length) throw new Error(`字体里没有这些字：${missing.slice(0, 8).join("")}`);
    return new Typesetter(face);
  }

  line(text: string): Line {
    const shaped = this.face.shape(text);
    const starts = [...new Set(shaped.map((g) => g.cluster))].sort((a, b) => a - b);
    const seen = new Set<number>();
    const parts: string[] = [];
    let run = "";
    let width = 0;
    const gap = (v: number) => {
      if (Math.abs(v) < 0.05) return;
      if (run) {
        parts.push(`<${run}>`);
        run = "";
      }
      parts.push(fmt(v));
    };
    for (const g of shaped) {
      const chunk = seen.has(g.cluster)
        ? ""
        : text.slice(g.cluster, starts[starts.indexOf(g.cluster) + 1] ?? text.length);
      seen.add(g.cluster);
      if (!this.gids.get(g.gid)) this.gids.set(g.gid, chunk);
      gap(-g.dx * 1000);
      run += g.gid.toString(16).padStart(4, "0");
      gap((this.face.font.glyphHAdvance(g.gid) / this.face.upem - g.adv + g.dx) * 1000);
      width += g.adv;
    }
    if (run) parts.push(`<${run}>`);
    return { tj: `[${parts.join(" ")}] TJ`, width };
  }

  /** 所有行都 line() 过之后调用一次 */
  embed(e: OpHost): PDFRef | null {
    return this.gids.size ? e.embeds.use(this.face, this.gids) : null;
  }
}

/** m 把「原点在基线起点、y 向上」的文字空间映到视图坐标 */
const show = (font: string, size: number, line: Line, m: Mat) =>
  `BT /${font} ${fmt(size)} Tf ${fmtMat(m)} Tm ${line.tj} ET`;
const upright = (x: number, y: number): Mat => [1, 0, 0, -1, x, y];

// ---------------------------------------------------------------- 水印

function anchorCenter(at: Anchor9, pw: number, ph: number, w: number, h: number, margin: number): [number, number] {
  const x = at[1] === "l" ? margin + w / 2 : at[1] === "r" ? pw - margin - w / 2 : pw / 2;
  const y = at[0] === "t" ? margin + h / 2 : at[0] === "b" ? ph - margin - h / 2 : ph / 2;
  return [x, y];
}

export async function watermark(e: OpHost, a: Args<"watermark">) {
  const { mark } = a;
  const list = checkPages(e.store, a.pages);
  const text = mark.text?.replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
  if (!mark.image && !text?.trim()) throw new Error("水印内容为空");
  const size = mark.size > 0 ? mark.size : 48;
  const setter = mark.image ? null : await Typesetter.for(e, [text!]);
  const lines = setter ? text!.split("\n").map((t) => setter.line(t)) : [];
  const image = mark.image ? await embedImage(e.store, mark.image.bytes, mark.image.mime) : null;
  const font = setter?.embed(e);
  // 图片水印的 size 是图片宽度（pt）
  const w = image ? size : Math.max(...lines.map((l) => l.width)) * size;
  const h = image ? (size * image.h) / image.w : lines.length * 1.2 * size;
  const th = (mark.angle * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const bw = Math.abs(w * c) + Math.abs(h * s);
  const bh = Math.abs(w * s) + Math.abs(h * c);

  for (const i of list) {
    const page = open(e, i, "watermark");
    const { w: pw, h: ph } = page.model;
    const centers: [number, number][] = [];
    if (mark.tile) {
      const gap = Math.max(36, Math.min(bw, bh) * 0.6);
      const sx = bw + gap;
      const sy = bh + gap;
      const nx = Math.min(30, Math.ceil(pw / sx) + 1);
      const ny = Math.min(30, Math.ceil(ph / sy) + 1);
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++) centers.push([pw / 2 + (x - (nx - 1) / 2) * sx, ph / 2 + (y - (ny - 1) / 2) * sy]);
    } else centers.push(anchorCenter(mark.at, pw, ph, bw, bh, 24));

    const res = image
      ? page.edit.resource(0, "XObject", "PeIm", image.ref)
      : page.edit.resource(0, "Font", "PeF", font!);
    const body = centers
      .map(([cx, cy]) => {
        // 视图坐标 y 向下，这个矩阵在屏幕上看是逆时针
        const turn: Mat = [c, -s, s, c, cx, cy];
        if (image) return `q ${fmtMat(mul([w, 0, 0, -h, -w / 2, h / 2], turn))} cm /${res} Do Q`;
        return lines
          .map((l, k) =>
            show(res, size, l, mul(upright((-l.width * size) / 2, -h / 2 + (k * 1.2 + 0.95) * size), turn)),
          )
          .join("\n");
      })
      .join("\n");
    const deco = wrap(page, "watermark", clamp01(mark.opacity), `${rg(mark.color)}\n${body}`);
    if (mark.under) putUnder(page, "watermark", deco);
    else page.edit.append(deco);
    page.edit.commit();
  }
}

// ---------------------------------------------------------------- 背景

export async function background(e: OpHost, a: Args<"background">) {
  const { bg } = a;
  const list = checkPages(e.store, a.pages);
  if (!bg.color && !bg.image) throw new Error("请选择背景颜色或图片");
  const image = bg.image ? await embedImage(e.store, bg.image.bytes, bg.image.mime) : null;
  for (const i of list) {
    const page = open(e, i, "background");
    const { w, h } = page.model;
    const body: string[] = [];
    if (bg.color) body.push(`${rg(bg.color)} 0 0 ${fmt(w)} ${fmt(h)} re f`);
    if (image) {
      // 铺满：等比放大到盖住整页，超出部分裁掉
      const k = Math.max(w / image.w, h / image.h);
      const iw = image.w * k;
      const ih = image.h * k;
      const name = page.edit.resource(0, "XObject", "PeIm", image.ref);
      body.push(
        `0 0 ${fmt(w)} ${fmt(h)} re W n q ${fmtMat([iw, 0, 0, -ih, (w - iw) / 2, (h + ih) / 2])} cm /${name} Do Q`,
      );
    }
    putUnder(page, "background", wrap(page, "background", clamp01(bg.opacity), body.join("\n")));
    page.edit.commit();
  }
}

// ---------------------------------------------------------------- 页眉页脚与贝茨页码

interface Slot {
  text: string;
  x: "l" | "c" | "r";
  edge: "top" | "middle" | "bottom";
}

/** 把每页的若干段文字按版心位置排好写入。margin 是文字到页边的距离。 */
async function stamp(
  e: OpHost,
  kind: DecoKind,
  pages: { index: number; slots: Slot[] }[],
  size: number,
  color: RGB,
  margin: number,
) {
  const setter = await Typesetter.for(
    e,
    pages.flatMap((p) => p.slots.map((s) => s.text)),
  );
  const set = pages.map((p) => ({
    index: p.index,
    slots: p.slots.map((s) => ({ ...s, lines: s.text.split("\n").map((t) => setter.line(t)) })),
  }));
  const font = setter.embed(e);
  for (const p of set) {
    const page = open(e, p.index, kind);
    const { w, h } = page.model;
    if (font && p.slots.length) {
      const name = page.edit.resource(0, "Font", "PeF", font);
      const body = p.slots.flatMap((s) =>
        s.lines.map((l, k) => {
          const width = l.width * size;
          const x = s.x === "l" ? margin : s.x === "r" ? w - margin - width : (w - width) / 2;
          // 页眉向下排，页脚向上排，多行都不会超出页边距
          const y =
            s.edge === "top"
              ? margin + (0.88 + k * 1.25) * size
              : s.edge === "bottom"
                ? h - margin - (0.22 + (s.lines.length - 1 - k) * 1.25) * size
                : h / 2 + 0.33 * size;
          return show(name, size, l, upright(x, y));
        }),
      );
      page.edit.append(wrap(page, kind, 1, `${rg(color)}\n${body.join("\n")}`));
    }
    page.edit.commit();
  }
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function docTitle(store: Store): string {
  const info = store.ctx.lookup(store.ctx.trailerInfo.Info);
  return (info instanceof PDFDict && textOf(info.lookup(N("Title")))) || "";
}

export async function headerFooter(e: OpHost, a: Args<"headerFooter">) {
  const { hf } = a;
  const list = checkPages(e.store, a.pages);
  if (![...hf.header, ...hf.footer].some((t) => t.trim())) throw new Error("页眉页脚内容为空");
  const start = Number.isFinite(hf.start) ? Math.trunc(hf.start) : 1;
  const vars: Record<string, string> = {
    pages: String(e.store.pageRefs.length + start - 1),
    date: today(),
    title: docTitle(e.store),
  };
  const pages = list.map((index) => {
    const fill = (t: string) =>
      t
        .replace(/\r\n?/g, "\n")
        .replace(/\{(page|pages|date|title)\}/g, (_, k: string) => (k === "page" ? String(index + start) : vars[k]));
    const slots: Slot[] = [];
    for (const [edge, row] of [
      ["top", hf.header],
      ["bottom", hf.footer],
    ] as const) {
      row.forEach((t, k) => {
        if (t.trim()) slots.push({ text: fill(t), x: (["l", "c", "r"] as const)[k], edge });
      });
    }
    return { index, slots };
  });
  await stamp(e, "headerFooter", pages, hf.size > 0 ? hf.size : 9, hf.color, Math.max(0, hf.margin));
}

export async function bates(e: OpHost, a: Args<"bates">) {
  const b = a.bates;
  const list = checkPages(e.store, a.pages);
  const digits = Math.min(15, Math.max(1, Math.trunc(b.digits) || 1));
  // 编号在所选页面里连续递增
  const pages = list.map((index, k) => ({
    index,
    slots: [
      {
        text: `${b.prefix}${String(Math.trunc(b.start) + k).padStart(digits, "0")}${b.suffix}`,
        x: b.at[1] === "l" ? "l" : b.at[1] === "r" ? "r" : "c",
        edge: b.at[0] === "t" ? "top" : b.at[0] === "b" ? "bottom" : "middle",
      } as Slot,
    ],
  }));
  await stamp(e, "bates", pages, b.size > 0 ? b.size : 9, b.color, Math.max(0, b.margin));
}

export function removeDeco(e: OpHost, a: Args<"decoRemove">) {
  for (const i of checkPages(e.store, a.pages)) open(e, i, a.kind).edit.commit();
}
