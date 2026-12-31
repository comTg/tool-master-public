import {
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFDocument,
  PDFHexString,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  ParseSpeeds,
} from "@cantoo/pdf-lib";
import type { Args, Point } from "../../protocol";
import { DonorEmbeds, type Face } from "../donor";
import { ensureAcroForm, writableFields } from "../forms";
import { apply, boundsOf, fmt, inv } from "../geom";
import { pageView } from "../interp";
import type { OpHost } from "../ops/host";
import { N, concat, latin1, nameOf, numOf, numsOf, reachable, textOf } from "../pdfobj";
import type { Store } from "../store";
import { signDetached } from "./cms";
import type { Held } from "./identity";
import { signedFields } from "./verify";
import { type Written, isContainer, lastXref, plainBytes, randomHex, writeFull, writeIncremental } from "./write";

/**
 * 签名用的一次性草稿：在另一份解析出来的上下文上改，不碰正在编辑的文档。
 * 只实现了 ensureAcroForm / DonorEmbeds 用到的那部分 Store 接口。
 */
class Draft {
  ctx: PDFContext;
  changed = new Set<PDFRef>();
  constructor(ctx: PDFContext) {
    this.ctx = ctx;
  }
  get root() {
    return this.ctx.lookup(this.ctx.trailerInfo.Root, PDFDict);
  }
  replace(ref: PDFRef, o: PDFObject) {
    this.changed.add(ref);
    this.ctx.assign(ref, o);
  }
  create(o: PDFObject) {
    const ref = this.ctx.nextRef();
    this.replace(ref, o);
    return ref;
  }
  mutate<T extends PDFObject>(ref: PDFRef): T {
    this.changed.add(ref);
    return this.ctx.lookup(ref) as T;
  }
  mutableSub(owner: PDFDict, key: string): PDFDict {
    const v = owner.get(N(key));
    if (v instanceof PDFRef && this.ctx.lookup(v) instanceof PDFDict) return this.mutate<PDFDict>(v);
    if (v instanceof PDFDict) return v;
    const d = this.ctx.obj({}) as PDFDict;
    owner.set(N(key), d);
    return d;
  }
  get store() {
    return this as unknown as Store;
  }
}

const load = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes, { parseSpeed: ParseSpeeds.Fastest, updateMetadata: false })).context;

/**
 * 文件已经带签名且打开后没改过时，只在原字节后追加，之前的签名保持有效。
 * 其余情况返回 null，走整体重写。
 */
async function openForAppend(e: OpHost) {
  const { source } = e;
  const h = e.store.history();
  if (!source || h.undo || h.redo) return null;
  const prev = lastXref(source);
  if (!prev) return null;
  try {
    const ctx = await load(source);
    if (!signedFields(ctx).length) return null;
    if (!e.store.pageRefs.every((r) => ctx.lookup(r) instanceof PDFDict)) return null;
    ctx.largestObjectNumber = Math.max(ctx.largestObjectNumber, prev.size - 1);
    return { ctx, source, prev };
  } catch {
    return null; // 加密文件
  }
}

// ---------------------------------------------------------------- 签名域

interface Widget {
  page: number;
  ref: PDFRef;
  dict: PDFDict;
  field: PDFRef;
  name: string;
}

function widgets(d: Draft, pages: PDFRef[]): Widget[] {
  const { ctx } = d;
  const out: Widget[] = [];
  pages.forEach((pageRef, page) => {
    const annots = ctx.lookup((ctx.lookup(pageRef) as PDFDict).get(N("Annots")));
    if (!(annots instanceof PDFArray)) return;
    for (const ref of annots.asArray()) {
      const dict = ctx.lookup(ref);
      if (
        !(ref instanceof PDFRef) ||
        !(dict instanceof PDFDict) ||
        nameOf(ctx.lookup(dict.get(N("Subtype")))) !== "Widget"
      )
        continue;
      let field: PDFRef | undefined;
      let at = ref;
      let node = dict;
      const parts: string[] = [];
      for (let i = 0; i < 32; i++) {
        const t = textOf(ctx.lookup(node.get(N("T"))));
        // 终端字段是自下而上第一个带 /T 的节点
        if (t !== undefined) {
          field ??= at;
          parts.unshift(t);
        }
        const p = node.get(N("Parent"));
        const up = ctx.lookup(p);
        if (!(p instanceof PDFRef) || !(up instanceof PDFDict)) break;
        at = p;
        node = up;
      }
      out.push({ page, ref, dict, field: field ?? ref, name: parts.join(".") });
    }
  });
  return out;
}

function inherited(ctx: PDFContext, d: PDFDict, key: string): PDFObject | undefined {
  let node: PDFObject | undefined = d;
  for (let i = 0; node instanceof PDFDict && i < 32; i++) {
    const v = node.get(N(key));
    if (v !== undefined) return ctx.lookup(v);
    node = ctx.lookup(node.get(N("Parent")));
  }
  return undefined;
}

function acroOf(d: Draft): PDFDict {
  const v = d.root.get(N("AcroForm"));
  if (v instanceof PDFRef && d.ctx.lookup(v) instanceof PDFDict) return d.ctx.lookup(v) as PDFDict;
  if (v instanceof PDFDict) return v;
  return ensureAcroForm(d.store);
}

/** 只在内容确实要变时登记 AcroForm，追加签名时尽量少动原有对象 */
function writableAcro(d: Draft): PDFDict {
  acroOf(d);
  const v = d.root.get(N("AcroForm"));
  if (v instanceof PDFRef) return d.mutate<PDFDict>(v);
  d.mutate(d.ctx.trailerInfo.Root as PDFRef);
  return v as PDFDict;
}

function finishAcro(d: Draft, pages: PDFRef[], newField?: PDFRef) {
  const acro = acroOf(d);
  const { ctx } = d;
  const flags = numOf(ctx.lookup(acro.get(N("SigFlags"))));
  // NeedAppearances 会让阅读器重画外观、把签过名的文件显示为「已修改」；
  // 但别的字段还靠它显示内容时不能去掉
  const relied = () => widgets(d, pages).some((w) => !w.dict.has(N("AP")) && inherited(ctx, w.dict, "V") !== undefined);
  const need = acro.has(N("NeedAppearances")) && !relied();
  if (!newField && flags === 3 && !need) return;
  const w = writableAcro(d);
  w.set(N("SigFlags"), ctx.obj(3));
  if (need) w.delete(N("NeedAppearances"));
  if (newField) {
    if (!(ctx.lookup(w.get(N("Fields"))) instanceof PDFArray)) w.set(N("Fields"), ctx.obj([]));
    writableFields(d.store, w).push(newField);
  }
}

interface Target {
  page: number;
  widgets: Widget[];
  field: PDFRef;
  isNew: boolean;
}

function existingField(d: Draft, pages: PDFRef[], wanted: string): Target {
  const all = widgets(d, pages);
  const hit =
    all.find((w) => w.ref.toString() === wanted || w.field.toString() === wanted) ?? all.find((w) => w.name === wanted);
  if (!hit) throw new Error("找不到这个签名域");
  const dict = d.ctx.lookup(hit.field, PDFDict);
  if (nameOf(inherited(d.ctx, dict, "FT")) !== "Sig") throw new Error("这个控件不是签名域");
  if (inherited(d.ctx, dict, "V")) throw new Error("这个签名域已经签过名了");
  return { page: hit.page, field: hit.field, widgets: all.filter((w) => w.field === hit.field), isNew: false };
}

function newField(d: Draft, e: OpHost, pages: PDFRef[], a: Args<"exportSigned">): Target {
  const { ctx } = d;
  const page = a.page ?? 0;
  const pageRef = pages[page];
  if (!pageRef) throw new Error(`页面 ${page + 1} 不存在`);
  let rect = [0, 0, 0, 0];
  if (a.rect) {
    const iv = inv(pageView(e.store, e.store.page(page)).view);
    const r = a.rect;
    const b = boundsOf([apply(iv, r.x, r.y), apply(iv, r.x + r.w, r.y + r.h)]);
    rect = [b.x, b.y, b.x + b.w, b.y + b.h];
  }
  const taken = new Set(widgets(d, pages).map((w) => w.name));
  const fields = ctx.lookup(acroOf(d).get(N("Fields")));
  if (fields instanceof PDFArray) {
    for (const f of fields.asArray())
      taken.add(textOf(ctx.lookup((ctx.lookup(f) as PDFDict | undefined)?.get(N("T")))) ?? "");
  }
  let name = "签名1";
  for (let i = 2; taken.has(name); i++) name = `签名${i}`;
  // F：Print | Locked
  const dict = ctx.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", F: 132, Rect: rect }) as PDFDict;
  dict.set(N("T"), PDFHexString.fromText(name));
  dict.set(N("P"), pageRef);
  const ref = d.create(dict);
  const p = ctx.lookup(pageRef, PDFDict);
  const list = p.get(N("Annots"));
  if (list instanceof PDFRef && ctx.lookup(list) instanceof PDFArray) d.mutate<PDFArray>(list).push(ref);
  else {
    d.mutate(pageRef);
    if (list instanceof PDFArray) list.push(ref);
    else p.set(N("Annots"), ctx.obj([ref]));
  }
  return { page, field: ref, widgets: [{ page, ref, dict, field: ref, name }], isNew: true };
}

// ---------------------------------------------------------------- 外观

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const widthOf = (face: Face, s: string) => face.shape(s).reduce((w, g) => w + g.adv, 0);

/** 西文按词、中日韩按字换行，放不下的长词按字拆 */
function wrap(face: Face, text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  const push = () => {
    if (line.trim()) out.push(line.trimEnd());
    line = "";
  };
  for (const word of text.match(
    /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]|[^\s\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]+\s*|\s+/g,
  ) ?? []) {
    if (widthOf(face, (line + word).trimEnd()) <= max) {
      line += word;
      continue;
    }
    push();
    if (widthOf(face, word.trimEnd()) <= max) {
      line = word;
      continue;
    }
    for (const c of word) {
      if (line && widthOf(face, line + c) > max) push();
      line += c;
    }
  }
  push();
  return out;
}

function tj(face: Face, text: string, gids: Map<number, string>): string {
  const shaped = face.shape(text);
  const starts = [...new Set(shaped.map((g) => g.cluster))].sort((a, b) => a - b);
  const seen = new Set<number>();
  const parts = shaped.map((g) => {
    const chunk = seen.has(g.cluster)
      ? ""
      : text.slice(g.cluster, starts[starts.indexOf(g.cluster) + 1] ?? text.length);
    seen.add(g.cluster);
    if (!gids.get(g.gid)) gids.set(g.gid, chunk);
    // 嵌入的字宽是取整的名义宽度，差额用 TJ 调整
    const gap = Math.round((face.font.glyphHAdvance(g.gid) * 1000) / face.upem) - g.adv * 1000;
    return `<${g.gid.toString(16).padStart(4, "0")}>${Math.abs(gap) < 0.05 ? "" : fmt(gap)}`;
  });
  return `[${parts.join("")}] TJ`;
}

/** 手写笔迹等比放进框内居中；输入坐标 y 向下 */
function ink(strokes: Point[][], box: Box, width: number): string {
  const all = strokes.flat();
  if (!all.length) return "";
  const b = boundsOf(all);
  const pad = width;
  const k = Math.min((box.w - pad * 2) / Math.max(b.w, 1e-6), (box.h - pad * 2) / Math.max(b.h, 1e-6));
  const ox = box.x + (box.w - b.w * k) / 2;
  const oy = box.y + (box.h + b.h * k) / 2;
  const map = ([x, y]: Point): Point => [ox + (x - b.x) * k, oy - (y - b.y) * k];
  const f = (p: Point) => `${fmt(p[0])} ${fmt(p[1])}`;
  let out = `q 0.05 0.08 0.35 RG ${fmt(width)} w 1 J 1 j\n`;
  for (const s of strokes) {
    if (!s.length) continue;
    const p = s.map(map);
    out += `${f(p[0])} m `;
    // 以各点为控制点、相邻中点为端点的二次曲线，转成三次
    let from = p[0];
    for (let i = 1; i < p.length - 1; i++) {
      const c = p[i];
      const to: Point = [(c[0] + p[i + 1][0]) / 2, (c[1] + p[i + 1][1]) / 2];
      const q = (a: Point): Point => [a[0] + (2 / 3) * (c[0] - a[0]), a[1] + (2 / 3) * (c[1] - a[1])];
      out += `${f(q(from))} ${f(q(to))} ${f(to)} c `;
      from = to;
    }
    out += `${f(p.at(-1)!)} l S\n`;
  }
  return `${out}Q\n`;
}

async function appearance(
  e: OpHost,
  d: Draft,
  embeds: DonorEmbeds,
  rect: number[],
  rotate: number,
  lines: string[],
  strokes: Point[][] | undefined,
): Promise<PDFRef> {
  const { ctx } = d;
  const w = Math.abs(rect[2] - rect[0]);
  const h = Math.abs(rect[3] - rect[1]);
  const [W, H] = rotate % 180 ? [h, w] : [w, h];
  const dict = ctx.obj({ Type: "XObject", Subtype: "Form", BBox: [0, 0, W, H], Resources: {} }) as PDFDict;
  if (rotate) {
    const t = (rotate * Math.PI) / 180;
    const c = Math.round(Math.cos(t));
    const s = Math.round(Math.sin(t));
    dict.set(N("Matrix"), ctx.obj([c, s, -s, c, 0, 0]));
  }
  let content = "";
  if (W > 4 && H > 4) {
    const pad = Math.min(3, W * 0.03, H * 0.06);
    const full: Box = { x: pad, y: pad, w: W - pad * 2, h: H - pad * 2 };
    let area = full;
    if (strokes?.some((s) => s.length)) {
      const wide = W / H >= 1.8;
      const pen: Box = wide ? { ...full, w: full.w * 0.5 } : { ...full, y: full.y + full.h * 0.42, h: full.h * 0.58 };
      area = wide ? { ...full, x: full.x + full.w * 0.52, w: full.w * 0.48 } : { ...full, h: full.h * 0.42 };
      content += ink(strokes, pen, Math.min(2.2, Math.max(0.7, pen.h * 0.03)));
    }
    const text = lines.join("\n");
    const latin = await e.lib.load("arimo", false, false);
    const face = [...text].every((c) => c === "\n" || latin.has(c.codePointAt(0)!))
      ? latin
      : await e.lib.load("sans-sc", false, false);
    // 第一行是签名人，没有手写笔迹时放大
    const big = area === full ? 1.5 : 1.1;
    let size = 11;
    let rows: { text: string; size: number }[] = [];
    for (; ; size -= 0.25) {
      rows = lines.flatMap((l, i) => {
        const s = i ? size : size * big;
        return wrap(face, l, area.w / s).map((t) => ({ text: t, size: s }));
      });
      // 签名人和时间尽量不折行
      const whole = lines.slice(0, 2).every((l, i) => widthOf(face, l) * (i ? size : size * big) <= area.w);
      if (size <= 3 || (rows.reduce((n, r) => n + r.size * 1.25, 0) <= area.h && (whole || size <= 6))) break;
    }
    const gids = new Map<number, string>();
    let y = area.y + area.h - Math.max(0, (area.h - rows.reduce((n, r) => n + r.size * 1.25, 0)) / 2);
    let body = "";
    for (const r of rows) {
      body += `/PeF0 ${fmt(r.size)} Tf 1 0 0 1 ${fmt(area.x)} ${fmt(y - r.size)} Tm ${tj(face, r.text, gids)}\n`;
      y -= r.size * 1.25;
    }
    if (gids.size) {
      dict.lookup(N("Resources"), PDFDict).set(N("Font"), ctx.obj({ PeF0: embeds.use(face, gids) }));
      content += `q ${fmt(pad / 2)} ${fmt(pad / 2)} ${fmt(W - pad)} ${fmt(H - pad)} re W n 0.1 g BT\n${body}ET Q\n`;
    }
  }
  return d.create(PDFRawStream.of(dict, latin1(content)));
}

// ---------------------------------------------------------------- 签名

const two = (n: number) => String(n).padStart(2, "0");
function localTime(d: Date) {
  const off = -d.getTimezoneOffset();
  const sign = off < 0 ? "-" : "+";
  const [oh, om] = [two(Math.floor(Math.abs(off) / 60)), two(Math.abs(off) % 60)];
  const [date, clock] = [
    [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())],
    [two(d.getHours()), two(d.getMinutes()), two(d.getSeconds())],
  ];
  return {
    shown: `${date.join("-")} ${clock[0]}:${clock[1]} ${sign}${oh}:${om}`,
    pdf: `D:${date.join("")}${clock.join("")}${sign}${oh}'${om}'`,
  };
}

const RANGE_WIDTH = 48;

export async function exportSigned(e: OpHost, who: Held, a: Args<"exportSigned">): Promise<Uint8Array> {
  const append = await openForAppend(e);
  const d = new Draft(append?.ctx ?? (await load(e.store.export())));
  const pages = e.store.pageRefs;
  const now = new Date();
  const when = localTime(now);
  const target = a.field ? existingField(d, pages, a.field) : newField(d, e, pages, a);

  const reason = a.reason?.trim();
  const location = a.location?.trim();
  const lines = [
    who.info.name,
    when.shown,
    ...(reason ? [`理由：${reason}`] : []),
    ...(location ? [`地点：${location}`] : []),
  ];
  const embeds = new DonorEmbeds(d.store, () => {});
  const rotate = pageView(e.store, e.store.page(target.page)).rotate;
  for (const w of target.widgets) {
    const rect = numsOf(d.ctx, w.dict.get(N("Rect"))) ?? [0, 0, 0, 0];
    const ap = await appearance(e, d, embeds, rect, rotate, lines, a.strokes);
    const dict = d.mutate<PDFDict>(w.ref);
    dict.set(N("AP"), d.ctx.obj({ N: ap }));
    dict.delete(N("AS"));
  }

  const sigRef = d.ctx.nextRef();
  d.ctx.assign(sigRef, d.ctx.obj({ Type: "Sig" }));
  d.mutate<PDFDict>(target.field).set(N("V"), sigRef);
  finishAcro(d, pages, target.isNew ? target.field : undefined);

  const reserve = [who.signer.cert, ...who.signer.chain].reduce((n, c) => n + c.length, 0) + 4096;
  const text = (k: string, v: string | undefined) => (v ? ` /${k} ${PDFHexString.fromText(v)}` : "");
  const head = `${sigRef.objectNumber} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange `;
  const mid = " /Contents ";
  const sigBytes = latin1(
    `${head}${" ".repeat(RANGE_WIDTH)}${mid}<${"0".repeat(reserve * 2)}> /M (${when.pdf})${text("Name", who.info.name)}${text("Reason", reason)}${text("Location", location)} >>\nendobj\n`,
  );

  const { ctx } = d;
  const { Root, Info, ID } = ctx.trailerInfo;
  const info = Info instanceof PDFRef && ctx.lookup(Info) ? Info : undefined;
  const refs = append ? d.changed : reachable(ctx, [Root, info]);
  const objects: Written[] = [{ ref: sigRef, bytes: sigBytes }];
  for (const ref of refs) {
    if (ref !== sigRef && ctx.lookup(ref) && !isContainer(ctx, ref)) objects.push({ ref, bytes: plainBytes(ctx, ref) });
  }
  const first = ctx.lookup(ID);
  const id0 = first instanceof PDFArray && first.size() ? hexOf(ctx.lookup(first.get(0))) : "";
  const trailer = { root: Root as PDFRef, info, id: [id0 || randomHex(), randomHex()] as [string, string] };
  const out = append
    ? writeIncremental(append.source, append.prev, objects, trailer, ctx.largestObjectNumber + 1)
    : writeFull(objects, trailer);

  const bytes = out.bytes;
  const from = out.offsets.get(sigRef)! + head.length + RANGE_WIDTH + mid.length;
  const to = from + reserve * 2 + 2;
  const range = `[0 ${from} ${to} ${bytes.length - to}]`;
  bytes.set(latin1(range.padEnd(RANGE_WIDTH)), from - mid.length - RANGE_WIDTH);
  const cms = await signDetached(who.signer, concat([bytes.subarray(0, from), bytes.subarray(to)]), now);
  if (cms.length > reserve) throw new Error("签名数据超出预留空间");
  bytes.set(latin1(Array.from(cms, (x) => x.toString(16).padStart(2, "0")).join("")), from + 1);
  return bytes;
}

function hexOf(o: PDFObject | undefined): string {
  const s = o as { asBytes?(): Uint8Array } | undefined;
  return s?.asBytes ? Array.from(s.asBytes(), (x) => x.toString(16).padStart(2, "0")).join("") : "";
}
