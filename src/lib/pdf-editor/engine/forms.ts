import { PDFArray, PDFDict, PDFHexString, type PDFObject, PDFRawStream, PDFRef, PDFStream } from "@cantoo/pdf-lib";
import type { Args, WidgetInfo } from "../protocol";
import { annotEntries, resolveAnnots } from "./annots";
import { barcodeOps } from "./barcode";
import type { DonorEmbeds, DonorLib } from "./donor";
import { apply, boundsOf, fmt, inv } from "./geom";
import { embedImage } from "./images";
import { pageView } from "./interp";
import { Lexer, tokNum, tokText } from "./lexer";
import { N, deepClone, latin1, nameOf, numOf, numsOf, streamBytes, textOf } from "./pdfobj";
import type { Store } from "./store";
import { type Fonts, Painter, fontsFor, metrics, pickFace, widthOf, wrap } from "./textlayout";

const FF_READONLY = 1;
const FF_REQUIRED = 2;
const FF_NOTOGGLEOFF = 1 << 14;
const FF_MULTILINE = 1 << 12;
const FF_PASSWORD = 1 << 13;
const FF_RADIO = 1 << 15;
const FF_PUSH = 1 << 16;
const FF_COMBO = 1 << 17;
const FF_COMB = 1 << 24;
const FF_UNISON = 1 << 25;
const LINE_HEIGHT = 1.2;
const DATE_FORMAT = "yyyy-mm-dd";

const f = (...v: number[]) => v.map(fmt).join(" ");

// ---------------------------------------------------------------- 字段树

const look = (store: Store, o: PDFObject | undefined) => store.ctx.lookup(o);
const dictAt = (store: Store, d: PDFDict | undefined, k: string): PDFDict | undefined => {
  const o = look(store, d?.get(N(k)));
  return o instanceof PDFDict ? o : undefined;
};
const acroForm = (store: Store) => dictAt(store, store.root, "AcroForm");

/** 沿 /Parent 继承的字段属性 */
function inherited(store: Store, d: PDFDict, key: string): PDFObject | undefined {
  let node: PDFDict | undefined = d;
  for (let i = 0; node && i < 32; i++) {
    const v = node.get(N(key));
    if (v !== undefined) return look(store, v);
    node = dictAt(store, node, "Parent");
  }
  return undefined;
}
const flagsOf = (store: Store, d: PDFDict) => numOf(inherited(store, d, "Ff")) ?? 0;

/** 控件所属的终端字段：自身带 /T 就是字段本身，否则向上找 */
function fieldOf(store: Store, ref: PDFRef): PDFRef {
  let node = ref;
  for (let i = 0; i < 32; i++) {
    const d = store.ctx.lookup(node, PDFDict);
    const p = d.get(N("Parent"));
    if (d.has(N("T")) || !(p instanceof PDFRef)) break;
    node = p;
  }
  return node;
}

function fullName(store: Store, d: PDFDict): string {
  const parts: string[] = [];
  let node: PDFDict | undefined = d;
  for (let i = 0; node && i < 32; i++) {
    const t = textOf(look(store, node.get(N("T"))));
    if (t !== undefined) parts.unshift(t);
    node = dictAt(store, node, "Parent");
  }
  return parts.join(".");
}

/** 动作字典里的脚本文本 */
function scriptOf(store: Store, action: PDFDict | undefined): string {
  const js = look(store, action?.get(N("JS")));
  return js === undefined ? "" : decodeValue(js);
}

const barcodeKind = (store: Store, d: PDFDict): "code128" | "qr" | undefined => {
  const k = nameOf(inherited(store, d, "PeBarcode"));
  return k === "QR" ? "qr" : k === "Code128" ? "code128" : undefined;
};

function typeOf(store: Store, d: PDFDict): WidgetInfo["type"] | undefined {
  switch (nameOf(inherited(store, d, "FT"))) {
    case "Tx": {
      if (barcodeKind(store, d)) return "barcode";
      const aa = inherited(store, d, "AA");
      const actions = aa instanceof PDFDict ? aa : undefined;
      return /AFDate_/.test(scriptOf(store, dictAt(store, actions, "F")) + scriptOf(store, dictAt(store, actions, "K")))
        ? "date"
        : "text";
    }
    case "Ch":
      return flagsOf(store, d) & FF_COMBO ? "choice" : "list";
    case "Sig":
      return "signature";
    case "Btn": {
      const ff = flagsOf(store, d);
      if (!(ff & FF_PUSH)) return ff & FF_RADIO ? "radio" : "checkbox";
      const photo =
        nameOf(look(store, d.get(N("PeWidget")))) === "Photo" ||
        /buttonImportIcon/.test(scriptOf(store, dictAt(store, d, "A")));
      return photo ? "photo" : "button";
    }
    default:
      return undefined;
  }
}

/** 复选框、单选钮的选中状态名取自外观字典 */
function onState(store: Store, d: PDFDict): string {
  const n = dictAt(store, dictAt(store, d, "AP"), "N") ?? dictAt(store, dictAt(store, d, "AP"), "D");
  const on = n
    ?.keys()
    .map((k) => k.decodeText())
    .find((k) => k !== "Off");
  if (on) return on;
  const as = nameOf(look(store, d.get(N("AS"))));
  return as && as !== "Off" ? as : "Yes";
}

function decodeValue(o: PDFObject | undefined): string {
  if (o instanceof PDFStream) {
    const b = streamBytes(o);
    return b[0] === 0xfe && b[1] === 0xff
      ? new TextDecoder("utf-16be").decode(b.subarray(2))
      : new TextDecoder("latin1").decode(b);
  }
  return textOf(o) ?? nameOf(o) ?? "";
}

function valuesOf(store: Store, d: PDFDict): string[] {
  const v = inherited(store, d, "V");
  if (v instanceof PDFArray) return v.asArray().map((x) => decodeValue(look(store, x)));
  return v === undefined ? [] : [decodeValue(v)];
}

function optionsOf(store: Store, d: PDFDict): { value: string; label: string }[] {
  const opt = inherited(store, d, "Opt");
  if (!(opt instanceof PDFArray)) return [];
  return opt.asArray().map((x) => {
    const o = look(store, x);
    if (o instanceof PDFArray)
      return { value: decodeValue(look(store, o.get(0))), label: decodeValue(look(store, o.get(1))) };
    const s = decodeValue(o);
    return { value: s, label: s };
  });
}

export function listWidgets(store: Store, page: number): WidgetInfo[] {
  const { view } = pageView(store, store.page(page));
  const out: WidgetInfo[] = [];
  for (const { id, dict: d } of annotEntries(store, page)) {
    if (nameOf(look(store, d.get(N("Subtype")))) !== "Widget") continue;
    if ((numOf(look(store, d.get(N("F")))) ?? 0) & (2 | 32)) continue;
    const type = typeOf(store, d);
    if (!type) continue;
    const r = numsOf(store.ctx, d.get(N("Rect"))) ?? [0, 0, 0, 0];
    const ff = flagsOf(store, d);
    const info: WidgetInfo = {
      id,
      name: fullName(store, d),
      type,
      rect: boundsOf([apply(view, r[0], r[1]), apply(view, r[2], r[3])]),
      value: valuesOf(store, d)[0] ?? "",
      multiline: type === "text" && !!(ff & FF_MULTILINE),
      readOnly: !!(ff & FF_READONLY),
      required: !!(ff & FF_REQUIRED),
    };
    if (type === "checkbox" || type === "radio") {
      info.on = onState(store, d);
      info.value = info.value || nameOf(look(store, d.get(N("AS")))) || "Off";
    }
    if (type === "choice" || type === "list") info.options = optionsOf(store, d);
    if (type === "signature") {
      info.signed = inherited(store, d, "V") instanceof PDFDict;
      info.value = "";
    }
    if (type === "photo") info.value = dictAt(store, d, "MK")?.has(N("I")) ? "image" : "";
    out.push(info);
  }
  return out;
}

// ---------------------------------------------------------------- 外观

interface Style {
  rect: [number, number];
  rotate: number;
  bg?: string;
  bc?: string;
  bw: number;
  border: string;
  dash: number[];
}

const colorOps = (c: number[] | undefined, stroke: boolean): string | undefined => {
  if (!c) return undefined;
  const op =
    c.length === 1
      ? stroke
        ? "G"
        : "g"
      : c.length === 3
        ? stroke
          ? "RG"
          : "rg"
        : c.length === 4
          ? stroke
            ? "K"
            : "k"
          : "";
  return op ? `${f(...c)} ${op}` : undefined;
};

function styleOf(store: Store, d: PDFDict): Style {
  const r = numsOf(store.ctx, d.get(N("Rect"))) ?? [0, 0, 0, 0];
  const w = Math.abs(r[2] - r[0]);
  const h = Math.abs(r[3] - r[1]);
  const mk = dictAt(store, d, "MK");
  const rotate = (((numOf(look(store, mk?.get(N("R")))) ?? 0) % 360) + 360) % 360;
  const bs = dictAt(store, d, "BS");
  const bc = colorOps(numsOf(store.ctx, mk?.get(N("BC"))), true);
  const width = numOf(look(store, bs?.get(N("W")))) ?? numsOf(store.ctx, d.get(N("Border")))?.[2] ?? 1;
  return {
    // 旋转 90/270 时版面在横过来的框里排，再由 Matrix 转回去
    rect: rotate % 180 ? [h, w] : [w, h],
    rotate,
    bc,
    bg: colorOps(numsOf(store.ctx, mk?.get(N("BG"))), false),
    bw: bc ? width : 0,
    border: nameOf(look(store, bs?.get(N("S")))) ?? "S",
    dash: numsOf(store.ctx, bs?.get(N("D"))) ?? [3],
  };
}

/** 解析 /DA：字号与颜色（颜色保留原操作符） */
function daOf(store: Store, d: PDFDict): { size: number; color: string } {
  const da =
    textOf(inherited(store, d, "DA")) ?? textOf(look(store, acroForm(store)?.get(N("DA")))) ?? "/Helv 0 Tf 0 g";
  let size = 0;
  let color = "0 g";
  for (const op of new Lexer(latin1(da)).ops()) {
    if (op.name === "Tf") size = op.args[1] ? tokNum(op.args[1]) : 0;
    else if (op.name === "g" || op.name === "rg" || op.name === "k")
      color = `${op.args.map(tokText).join(" ")} ${op.name}`;
  }
  return { size: Math.abs(size), color };
}

function frame(s: Style, round = false): string {
  const [W, H] = s.rect;
  let out = "";
  if (s.bg) out += `${s.bg} ${round ? circle(W / 2, H / 2, Math.min(W, H) / 2) : `0 0 ${f(W, H)} re`} f\n`;
  if (s.bc && s.bw > 0) {
    const i = s.bw / 2;
    const path = round
      ? `${circle(W / 2, H / 2, Math.min(W, H) / 2 - i)} S`
      : s.border === "U"
        ? `0 ${f(i)} m ${f(W, i)} l S`
        : `${f(i, i, W - s.bw, H - s.bw)} re S`;
    out += `${s.bc} ${f(s.bw)} w ${s.border === "D" ? `[${f(...s.dash)}] 0 d ` : ""}${path}\n`;
  }
  return out ? `q ${out}Q\n` : "";
}

function circle(cx: number, cy: number, r: number): string {
  const k = r * 0.5523;
  return (
    `${f(cx + r, cy)} m ${f(cx + r, cy + k, cx + k, cy + r, cx, cy + r)} c ${f(cx - k, cy + r, cx - r, cy + k, cx - r, cy)} c ` +
    `${f(cx - r, cy - k, cx - k, cy - r, cx, cy - r)} c ${f(cx + k, cy - r, cx + r, cy - k, cx + r, cy)} c h`
  );
}

function formXObject(store: Store, s: Style, content: string, fonts?: Record<string, PDFRef>): PDFRef {
  const { ctx } = store;
  const dict = ctx.obj({
    Type: "XObject",
    Subtype: "Form",
    BBox: [0, 0, s.rect[0], s.rect[1]],
    Resources: {},
  }) as PDFDict;
  if (fonts) dict.lookup(N("Resources"), PDFDict).set(N("Font"), ctx.obj(fonts));
  if (s.rotate) {
    const t = (s.rotate * Math.PI) / 180;
    const c = Math.round(Math.cos(t));
    const n = Math.round(Math.sin(t));
    dict.set(N("Matrix"), ctx.obj([c, n, -n, c, 0, 0]));
  }
  return store.create(PDFRawStream.of(dict, latin1(content)));
}

function setNormal(store: Store, widget: PDFRef, n: PDFObject) {
  store.mutate<PDFDict>(widget).set(N("AP"), store.ctx.obj({ N: n }));
}

function buttonContent(s: Style, radio: boolean, checked: boolean, color: string): string {
  const [W, H] = s.rect;
  const m = Math.min(W, H);
  const x = (W - m) / 2;
  const y = (H - m) / 2;
  let out = frame(s, radio);
  if (!checked) return out;
  if (radio) out += `q ${color} ${circle(W / 2, H / 2, m * 0.26)} f Q\n`;
  else {
    out +=
      `q ${color.replace(/rg$/, "RG").replace(/g$/, "G").replace(/k$/, "K")} ${f(m * 0.13)} w 1 J 1 j ` +
      `${f(x + m * 0.22, y + m * 0.52)} m ${f(x + m * 0.42, y + m * 0.3)} l ${f(x + m * 0.79, y + m * 0.72)} l S Q\n`;
  }
  return out;
}

/** 只补缺的状态，文档自带的外观保持原样 */
function ensureButton(store: Store, ref: PDFRef, radio: boolean, on: string) {
  const d = store.ctx.lookup(ref, PDFDict);
  const n = dictAt(store, dictAt(store, d, "AP"), "N");
  if (n?.has(N(on)) && n.has(N("Off"))) return;
  const s = styleOf(store, d);
  const { color } = daOf(store, d);
  const next = n ? deepClone(n) : (store.ctx.obj({}) as PDFDict);
  for (const [state, checked] of [
    [on, true],
    ["Off", false],
  ] as const) {
    if (!next.has(N(state))) next.set(N(state), formXObject(store, s, buttonContent(s, radio, checked, color)));
  }
  setNormal(store, ref, next);
}

// ---------------------------------------------------------------- 文本排版

/** 没有数据时条码框里的灰色示意图（故意不是可扫的码） */
function barcodePlaceholder(kind: "code128" | "qr", W: number, H: number): string {
  const m = Math.min(W, H);
  let ops = "q 0.78 g ";
  if (kind === "qr") {
    const u = m / 12;
    const x = (W - m) / 2;
    const y = (H - m) / 2;
    for (const [cx, cy] of [
      [2, 7],
      [7, 7],
      [2, 2],
    ])
      ops += `${f(x + cx * u, y + cy * u, u * 3, u * 3)} re `;
  } else {
    const u = Math.min(W * 0.7, H * 2.4) / 30;
    const x = W / 2 - u * 15;
    [0, 3, 5, 9, 12, 16, 18, 22, 25, 28].forEach((at, i) => {
      ops += `${f(x + at * u, H * 0.25, u * (i % 3 ? 1 : 2), H * 0.5)} re `;
    });
  }
  return `${ops}f Q\n`;
}

function photoPlaceholder(s: Style): string {
  const [W, H] = s.rect;
  const u = (Math.min(W, H) * 0.5) / 20;
  const x = W / 2 - 12 * u;
  const y = H / 2 - 9 * u;
  const at = (px: number, py: number) => f(x + px * u, y + py * u);
  return (
    frame(s) +
    `q 0.6 0.63 0.68 RG 0.6 0.63 0.68 rg ${f(u * 1.6)} w 1 j 1 J ${at(1, 1)} ${f(22 * u, 16 * u)} re S ` +
    `${at(3, 3)} m ${at(9, 10)} l ${at(13, 6)} l ${at(16, 9)} l ${at(21, 3)} l h f ${circle(x + 17 * u, y + 13 * u, 2 * u)} f Q\n`
  );
}

async function textAppearance(store: Store, fonts: Fonts, ref: PDFRef) {
  const d = store.ctx.lookup(ref, PDFDict);
  const type = typeOf(store, d);
  const ff = flagsOf(store, d);
  const s = styleOf(store, d);
  const [W, H] = s.rect;
  const kind = barcodeKind(store, d);
  if (kind) {
    const value = valuesOf(store, d)[0] ?? "";
    const i = s.bw;
    const code = value
      ? `q 1 0 0 1 ${f(i, i)} cm\n${barcodeOps(kind, value, W - i * 2, H - i * 2)}Q\n`
      : barcodePlaceholder(kind, W, H);
    setNormal(store, ref, formXObject(store, s, frame(s) + code));
    return;
  }
  const da = daOf(store, d);
  const q = numOf(inherited(store, d, "Q")) ?? numOf(look(store, acroForm(store)?.get(N("Q")))) ?? 0;
  const inset = s.bw * (s.border === "B" || s.border === "I" ? 2 : 1);
  const padX = inset + 2;
  const availW = Math.max(1, W - padX * 2);
  const availH = Math.max(1, H - inset * 2 - 2);
  const list = type === "list";
  const multiline = type === "text" && !!(ff & FF_MULTILINE);
  const options = list || type === "choice" ? optionsOf(store, d) : [];
  const values = valuesOf(store, d);

  let text: string;
  if (list) text = options.map((o) => o.label).join("\n");
  else if (type === "choice") text = options.find((o) => o.value === values[0])?.label ?? values[0] ?? "";
  else text = (values[0] ?? "").replace(/\r\n?/g, "\n");
  if (!multiline && !list) text = text.replace(/\n/g, " ");
  if (type === "text" && ff & FF_PASSWORD) text = "*".repeat([...text].length);

  let content = frame(s);
  let painter: Painter | undefined;
  if (text) {
    const face = await pickFace(fonts.lib, text);
    const { asc, desc } = metrics(face);
    const x = (w: number) => (q === 1 ? (W - w) / 2 : q === 2 ? W - padX - w : padX);
    let size = da.size;
    let body = "";
    let under = "";
    painter = new Painter(fonts.embeds);
    const line = (str: string, lx: number, y: number) => {
      body += painter!.show(face, str, lx, y, size);
    };
    if (list) {
      size ||= Math.min(12, Math.max(4, availH / LINE_HEIGHT));
      const step = size * LINE_HEIGHT;
      const labels = text.split("\n");
      const sel = options.map((o, i) => (values.includes(o.value) ? i : -1)).filter((i) => i >= 0);
      const rows = Math.max(1, Math.floor(availH / step));
      let top = numOf(inherited(store, d, "TI")) ?? 0;
      if (sel.length && (sel[0] < top || sel[0] >= top + rows)) top = Math.max(0, sel[0] - rows + 1);
      for (let i = top; i < labels.length && (i - top) * step < availH; i++) {
        const y = H - inset - 1 - (i - top + 1) * step;
        if (sel.includes(i)) under += `0.72 0.82 0.96 rg ${f(inset, y, W - inset * 2, step)} re f\n`;
        line(labels[i], x(widthOf(face, labels[i]) * size), y + (step - (asc - desc) * size) / 2 - desc * size);
      }
    } else if (multiline) {
      let lines = wrap(face, text, availW / (size || 12));
      if (!size) {
        for (size = 12; size > 4; size -= 0.5) {
          lines = wrap(face, text, availW / size);
          if (lines.length * size * LINE_HEIGHT <= availH) break;
        }
        lines = wrap(face, text, availW / size);
      }
      lines.forEach((str, i) =>
        line(str, x(widthOf(face, str) * size), H - inset - 1 - asc * size - i * size * LINE_HEIGHT),
      );
    } else {
      const max = numOf(inherited(store, d, "MaxLen"));
      const comb = ff & FF_COMB && max && type === "text" && !(ff & FF_PASSWORD);
      const w = widthOf(face, text);
      if (!size) {
        size = availH / (asc - desc);
        if (!comb && w * size > availW) size = availW / w;
        size = Math.max(4, Math.round(size * 10) / 10);
      }
      const y = (H - (asc - desc) * size) / 2 - desc * size;
      if (comb) {
        const cell = W / max;
        const chars = [...text].slice(0, max);
        const skip = q === 1 ? (max - chars.length) / 2 : q === 2 ? max - chars.length : 0;
        chars.forEach((c, i) => line(c, (skip + i + 0.5) * cell - (widthOf(face, c) * size) / 2, y));
      } else line(text, x(w * size), y);
    }
    content += `/Tx BMC\nq ${f(inset, inset, W - inset * 2, H - inset * 2)} re W n\n${under}${da.color}\n${body}Q\nEMC\n`;
  }
  setNormal(store, ref, formXObject(store, s, content, painter?.resources()));
}

// ---------------------------------------------------------------- 填写

interface Placed {
  page: number;
  ref: PDFRef;
}

function allWidgets(store: Store, match: (d: PDFDict) => boolean): Placed[] {
  const out: Placed[] = [];
  for (let page = 0; page < store.pageRefs.length; page++) {
    const hits = annotEntries(store, page).filter(
      (e) => nameOf(look(store, e.dict.get(N("Subtype")))) === "Widget" && match(e.dict),
    );
    if (hits.length)
      for (const { ref } of resolveAnnots(
        store,
        page,
        hits.map((h) => h.id),
      ))
        out.push({ page, ref });
  }
  return out;
}

function writableAcro(store: Store): PDFDict | undefined {
  const v = store.root.get(N("AcroForm"));
  if (v instanceof PDFRef) return store.mutate<PDFDict>(v);
  if (!(v instanceof PDFDict)) return undefined;
  return store.mutate<PDFDict>(store.ctx.trailerInfo.Root as PDFRef).get(N("AcroForm")) as PDFDict;
}

/**
 * 去掉 NeedAppearances / XFA。原来依赖 NeedAppearances 的文档，
 * 别的字段可能没有可用外观，得趁现在一起生成。
 */
async function settleAppearances(store: Store, fonts: Fonts, done: Set<PDFRef>): Promise<number[]> {
  const acro = acroForm(store);
  if (!acro) return [];
  const need = String(look(store, acro.get(N("NeedAppearances")))) === "true";
  const pages: number[] = [];
  if (need) {
    for (const { page, ref } of allWidgets(store, () => true)) {
      if (done.has(ref)) continue;
      const d = store.ctx.lookup(ref, PDFDict);
      const type = typeOf(store, d);
      if (type && TEXTUAL.has(type) && (valuesOf(store, d).some((v) => v) || !d.has(N("AP"))))
        await textAppearance(store, fonts, ref);
      else if (type === "checkbox" || type === "radio") ensureButton(store, ref, type === "radio", onState(store, d));
      else continue;
      pages.push(page);
    }
  }
  if (acro.has(N("NeedAppearances")) || acro.has(N("XFA"))) {
    const w = writableAcro(store)!;
    w.delete(N("NeedAppearances"));
    w.delete(N("XFA"));
  }
  return pages;
}

const TEXTUAL = new Set<WidgetInfo["type"]>(["text", "date", "barcode", "choice", "list"]);
const FILLABLE = new Set<WidgetInfo["type"]>([...TEXTUAL, "checkbox", "radio"]);

export async function setWidget(
  store: Store,
  lib: DonorLib,
  embeds: DonorEmbeds,
  page: number,
  id: string,
  value: string,
): Promise<number[]> {
  const [{ ref }] = resolveAnnots(store, page, [id]);
  const clicked = store.ctx.lookup(ref, PDFDict);
  const type = typeOf(store, clicked);
  if (!type || !FILLABLE.has(type)) throw new Error("这个控件不能填写");
  if (flagsOf(store, clicked) & FF_READONLY) throw new Error("这个字段是只读的");
  const name = fullName(store, clicked);
  // 同一全名可能对应多个字段对象（合并、复制出来的文档），要一起改
  const widgets = allWidgets(store, (d) => fullName(store, d) === name && typeOf(store, d) === type);
  const fields = new Set(widgets.map((w) => fieldOf(store, w.ref)));
  const fonts = { lib, embeds };

  if (type === "checkbox" || type === "radio") {
    const own = onState(store, clicked);
    const states = widgets.map((w) => onState(store, store.ctx.lookup(w.ref, PDFDict)));
    const on = value === "Off" || value === "" ? "Off" : states.includes(value) ? value : own;
    for (const field of fields) store.mutate<PDFDict>(field).set(N("V"), N(on));
    const unison = !!(flagsOf(store, clicked) & FF_UNISON);
    widgets.forEach((w, i) => {
      ensureButton(store, w.ref, type === "radio", states[i]);
      const solo = type === "radio" && !unison && own === on;
      const checked = on !== "Off" && states[i] === on && (!solo || w.ref === ref);
      store.mutate<PDFDict>(w.ref).set(N("AS"), N(checked ? on : "Off"));
    });
  } else {
    let v = value;
    const max = numOf(inherited(store, clicked, "MaxLen"));
    if (type === "text" && max !== undefined) v = [...v].slice(0, max).join("");
    for (const field of fields) {
      const d = store.mutate<PDFDict>(field);
      d.set(N("V"), PDFHexString.fromText(v));
      d.delete(N("RV"));
      if (type === "choice" || type === "list") {
        const at = optionsOf(store, d).findIndex((o) => o.value === v);
        if (at >= 0) d.set(N("I"), store.ctx.obj([at]));
        else d.delete(N("I"));
      }
    }
    for (const w of widgets) {
      if (!fields.has(w.ref)) store.mutate<PDFDict>(w.ref).delete(N("V"));
      await textAppearance(store, fonts, w.ref);
    }
  }
  const pages = new Set(widgets.map((w) => w.page));
  for (const p of await settleAppearances(store, fonts, new Set(widgets.map((w) => w.ref)))) pages.add(p);
  for (const p of pages) store.touchPage(p);
  return [...pages].sort((a, b) => a - b);
}

// ---------------------------------------------------------------- 新建

/** 全部终端与非终端字段的全名 */
function fieldNames(store: Store): Set<string> {
  const out = new Set<string>();
  const seen = new Set<PDFObject>();
  const walk = (list: PDFObject | undefined, prefix: string) => {
    const a = look(store, list);
    if (!(a instanceof PDFArray)) return;
    for (const v of a.asArray()) {
      const d = look(store, v);
      if (!(d instanceof PDFDict) || seen.has(d)) continue;
      seen.add(d);
      const t = textOf(look(store, d.get(N("T"))));
      const name = t === undefined ? prefix : prefix ? `${prefix}.${t}` : t;
      out.add(name);
      walk(d.get(N("Kids")), name);
    }
  };
  walk(acroForm(store)?.get(N("Fields")), "");
  return out;
}

/** 保证有可写的 AcroForm，带 Fields、DA 和默认字体资源 */
export function ensureAcroForm(store: Store): PDFDict {
  const { ctx } = store;
  let acro = writableAcro(store);
  if (!acro) {
    const ref = store.create(ctx.obj({}) as PDFDict);
    store.mutate<PDFDict>(ctx.trailerInfo.Root as PDFRef).set(N("AcroForm"), ref);
    acro = ctx.lookup(ref, PDFDict);
  }
  if (!(look(store, acro.get(N("Fields"))) instanceof PDFArray)) acro.set(N("Fields"), ctx.obj([]));
  if (!acro.has(N("DA"))) acro.set(N("DA"), PDFHexString.fromText("/Helv 0 Tf 0 g"));
  const fonts = store.mutableSub(store.mutableSub(acro, "DR"), "Font");
  for (const [key, base] of [
    ["Helv", "Helvetica"],
    ["ZaDb", "ZapfDingbats"],
  ]) {
    if (!fonts.has(N(key)))
      fonts.set(N(key), store.create(ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: base, Name: key })));
  }
  return acro;
}

export function writableFields(store: Store, acro: PDFDict): PDFArray {
  const v = acro.get(N("Fields"));
  return v instanceof PDFRef ? store.mutate<PDFArray>(v) : (v as PDFArray);
}

const BASE_NAME: Record<Args<"widgetAdd">["type"], string> = {
  text: "文本",
  checkbox: "复选框",
  radio: "单选组",
  choice: "下拉框",
  list: "列表框",
  date: "日期",
  barcode: "条码",
  photo: "照片",
  signature: "签名",
};
const FIELD_TYPE: Record<Args<"widgetAdd">["type"], string> = {
  text: "Tx",
  date: "Tx",
  barcode: "Tx",
  checkbox: "Btn",
  radio: "Btn",
  photo: "Btn",
  choice: "Ch",
  list: "Ch",
  signature: "Sig",
};
/** 单选组里归字段、不归单个控件的键 */
const FIELD_KEYS = ["FT", "Ff", "T", "TU", "TM", "V", "DV", "DA", "Opt", "Parent"];

function pushAnnot(store: Store, page: number, ref: PDFRef) {
  const p = store.mutate<PDFDict>(store.pageRefs[page]);
  const cur = p.get(N("Annots"));
  if (cur instanceof PDFRef && store.ctx.lookup(cur) instanceof PDFArray) store.mutate<PDFArray>(cur).push(ref);
  else if (cur instanceof PDFArray) cur.push(ref);
  else p.set(N("Annots"), store.ctx.obj([ref]));
}

/** 「字段即控件」的单选钮要拆成父字段 + 子控件，才能往组里加按钮 */
function radioParent(store: Store, widget: PDFRef): PDFRef {
  const { ctx } = store;
  const field = fieldOf(store, widget);
  if (field !== widget) return field;
  const d = store.mutate<PDFDict>(widget);
  const parent = ctx.obj({}) as PDFDict;
  for (const k of FIELD_KEYS) {
    const v = d.get(N(k));
    if (v !== undefined) parent.set(N(k), v);
    d.delete(N(k));
  }
  parent.set(N("Kids"), ctx.obj([widget]));
  const ref = store.create(parent);
  d.set(N("Parent"), ref);
  const up = parent.get(N("Parent"));
  const owner = up instanceof PDFRef ? store.mutate<PDFDict>(up) : ensureAcroForm(store);
  const key = N(up instanceof PDFRef ? "Kids" : "Fields");
  const v = owner.get(key);
  const arr = v instanceof PDFRef ? store.mutate<PDFArray>(v) : (v as PDFArray);
  const at = arr.asArray().indexOf(widget);
  if (at >= 0) arr.set(at, ref);
  else arr.push(ref);
  return ref;
}

async function signaturePlaceholder(store: Store, ref: PDFRef, fonts: Fonts) {
  const s = styleOf(store, store.ctx.lookup(ref, PDFDict));
  const [W, H] = s.rect;
  const label = "在此签名";
  const face = await pickFace(fonts.lib, label);
  const size = Math.max(4, Math.min(H * 0.42, (W * 0.8) / widthOf(face, label), 18));
  const { asc, desc } = metrics(face);
  const painter = new Painter(fonts.embeds);
  const text = painter.show(
    face,
    label,
    (W - widthOf(face, label) * size) / 2,
    (H - (asc - desc) * size) / 2 - desc * size,
    size,
  );
  const content = `${frame(s)}q 0.55 0.6 0.68 RG 0.8 w [3 2] 0 d ${f(2, 2, W - 4, H - 4)} re S [] 0 d 0.45 0.5 0.58 rg\n${text}Q\n`;
  setNormal(store, ref, formXObject(store, s, content, painter.resources()));
}

export async function addWidget(
  store: Store,
  page: number,
  spec: Omit<Args<"widgetAdd">, "page">,
  fonts?: Fonts,
): Promise<string> {
  const { ctx } = store;
  const pageRef = store.pageRefs[page];
  const { view, rotate } = pageView(store, store.page(page));
  const iv = inv(view);
  const r = spec.rect;
  const box = boundsOf([apply(iv, r.x, r.y), apply(iv, r.x + r.w, r.y + r.h)]);
  const type = spec.type;

  const taken = fieldNames(store);
  const wanted = spec.name?.replace(/\./g, "_");
  // 单选钮按名字归组：同名的已有单选组直接加进去
  const group =
    type === "radio" && wanted
      ? allWidgets(store, (w) => fullName(store, w) === wanted && typeOf(store, w) === "radio")
      : [];
  const base = wanted || BASE_NAME[type];
  let name = wanted || `${base}1`;
  if (!group.length) for (let i = 2; taken.has(name); i++) name = `${base}${i}`;

  const d = ctx.obj({
    Type: "Annot",
    Subtype: "Widget",
    F: 4,
    Rect: [box.x, box.y, box.x + box.w, box.y + box.h],
    MK: { BC: [0.55, 0.6, 0.68], BG: type === "photo" ? [0.94, 0.95, 0.96] : [1, 1, 1] },
    BS: { W: 1, S: "S" },
  }) as PDFDict;
  d.set(N("P"), pageRef);
  if (rotate) d.lookup(N("MK"), PDFDict).set(N("R"), ctx.obj(rotate));

  if (type !== "radio") {
    d.set(N("FT"), N(FIELD_TYPE[type]));
    d.set(N("T"), PDFHexString.fromText(name));
    if (type !== "signature") d.set(N("DA"), PDFHexString.fromText("/Helv 0 Tf 0 g"));
  }
  if (type === "text" && spec.multiline) d.set(N("Ff"), ctx.obj(FF_MULTILINE));
  if (type === "choice" || type === "list") {
    if (type === "choice") d.set(N("Ff"), ctx.obj(FF_COMBO));
    d.set(N("Opt"), ctx.obj((spec.options ?? []).map((o) => PDFHexString.fromText(o))));
  }
  if (type === "checkbox") {
    d.set(N("V"), N("Off"));
    d.set(N("AS"), N("Off"));
  }
  if (type === "date") {
    const action = (fn: string) => {
      const a = ctx.obj({ S: "JavaScript" }) as PDFDict;
      a.set(N("JS"), PDFHexString.fromText(`${fn}("${DATE_FORMAT}");`));
      return a;
    };
    const aa = ctx.obj({}) as PDFDict;
    aa.set(N("K"), action("AFDate_KeystrokeEx"));
    aa.set(N("F"), action("AFDate_FormatEx"));
    d.set(N("AA"), aa);
  }
  if (type === "barcode") d.set(N("PeBarcode"), N(spec.barcode === "qr" ? "QR" : "Code128"));
  if (type === "photo") {
    d.set(N("Ff"), ctx.obj(FF_PUSH));
    d.set(N("H"), N("P"));
    d.set(N("PeWidget"), N("Photo"));
    d.lookup(N("MK"), PDFDict).set(N("TP"), ctx.obj(1));
    const a = ctx.obj({ S: "JavaScript" }) as PDFDict;
    a.set(N("JS"), PDFHexString.fromText("event.target.buttonImportIcon();"));
    d.set(N("A"), a);
  }

  const acro = ensureAcroForm(store);
  acro.delete(N("XFA"));
  const ref = store.create(d);

  if (type === "radio") {
    let parent: PDFRef;
    const used = new Set(group.map((w) => onState(store, store.ctx.lookup(w.ref, PDFDict))));
    if (group.length) parent = radioParent(store, group[0].ref);
    else {
      const field = ctx.obj({ FT: "Btn", Ff: FF_RADIO | FF_NOTOGGLEOFF, V: "Off", Kids: [] }) as PDFDict;
      field.set(N("T"), PDFHexString.fromText(name));
      field.set(N("DA"), PDFHexString.fromText("/Helv 0 Tf 0 g"));
      parent = store.create(field);
      writableFields(store, acro).push(parent);
    }
    const want = spec.options?.[0]?.trim();
    // 状态名是 PDF 名称，只用 ASCII，免得别的阅读器读出乱码
    let on = want && /^[!-~]+$/.test(want) && want !== "Off" && !used.has(want) ? want : "";
    for (let i = 1; !on; i++) if (!used.has(String(i))) on = String(i);
    d.set(N("Parent"), parent);
    d.set(N("AS"), N("Off"));
    const holder = store.mutate<PDFDict>(parent);
    const kids = holder.get(N("Kids"));
    (kids instanceof PDFRef ? store.mutate<PDFArray>(kids) : (kids as PDFArray)).push(ref);
    ensureButton(store, ref, true, on);
  } else {
    writableFields(store, acro).push(ref);
    if (type === "checkbox") ensureButton(store, ref, false, "Yes");
    else if (type === "signature") await signaturePlaceholder(store, ref, fontsFor(store, fonts));
    else {
      const s = styleOf(store, d);
      const content =
        type === "photo"
          ? photoPlaceholder(s)
          : type === "barcode"
            ? frame(s) + barcodePlaceholder(spec.barcode ?? "code128", ...s.rect)
            : frame(s);
      setNormal(store, ref, formXObject(store, s, content));
    }
  }
  pushAnnot(store, page, ref);
  store.touchPage(page);
  return ref.toString();
}

// ---------------------------------------------------------------- 属性与照片

/** 与指定控件同名同类的全部控件 */
function siblings(store: Store, page: number, id: string) {
  const [{ ref }] = resolveAnnots(store, page, [id]);
  const d = store.ctx.lookup(ref, PDFDict);
  const type = typeOf(store, d);
  if (!type) throw new Error("选中的不是表单控件");
  const name = fullName(store, d);
  const widgets = allWidgets(store, (w) => fullName(store, w) === name && typeOf(store, w) === type);
  return { ref, type, name, widgets, fields: new Set(widgets.map((w) => fieldOf(store, w.ref))) };
}

export async function updateWidget(
  store: Store,
  page: number,
  id: string,
  patch: Args<"widgetUpdate">["patch"],
  fonts?: Fonts,
): Promise<number[]> {
  const { ctx } = store;
  const { ref, type, name, widgets, fields } = siblings(store, page, id);
  const flag = (bit: number, on: boolean) => {
    for (const field of fields) {
      const d = store.mutate<PDFDict>(field);
      const ff = flagsOf(store, d);
      d.set(N("Ff"), ctx.obj(on ? ff | bit : ff & ~bit));
    }
    // 子控件自带的 Ff 会盖住字段上的设置
    for (const w of widgets) if (!fields.has(w.ref)) store.mutate<PDFDict>(w.ref).delete(N("Ff"));
  };

  if (patch.name !== undefined) {
    const own = textOf(look(store, store.ctx.lookup(fieldOf(store, ref), PDFDict).get(N("T")))) ?? "";
    const next = patch.name.trim().replace(/\./g, "_");
    if (!next) throw new Error("名称不能为空");
    const full = name.slice(0, name.length - own.length) + next;
    if (full !== name) {
      if (fieldNames(store).has(full)) throw new Error(`已经有名为「${next}」的字段`);
      for (const field of fields) store.mutate<PDFDict>(field).set(N("T"), PDFHexString.fromText(next));
    }
  }
  if (patch.required !== undefined) flag(FF_REQUIRED, patch.required);
  if (patch.readOnly !== undefined) flag(FF_READONLY, patch.readOnly);
  let redraw = false;
  if (patch.multiline !== undefined && type === "text") {
    flag(FF_MULTILINE, patch.multiline);
    redraw = true;
  }
  if (patch.options !== undefined && (type === "choice" || type === "list")) {
    for (const field of fields) {
      const d = store.mutate<PDFDict>(field);
      d.set(N("Opt"), ctx.obj(patch.options.map((o) => PDFHexString.fromText(o))));
      d.delete(N("I"));
      d.delete(N("TI"));
      const at = patch.options.indexOf(valuesOf(store, d)[0] ?? "");
      if (at >= 0) d.set(N("I"), ctx.obj([at]));
      else d.delete(N("V"));
    }
    for (const w of widgets) if (!fields.has(w.ref)) store.mutate<PDFDict>(w.ref).delete(N("Opt"));
    redraw = true;
  }
  if (redraw) for (const w of widgets) await textAppearance(store, fontsFor(store, fonts), w.ref);
  const pages = [...new Set(widgets.map((w) => w.page))].sort((a, b) => a - b);
  for (const p of pages) store.touchPage(p);
  return pages;
}

export async function setPhoto(
  store: Store,
  page: number,
  id: string,
  bytes: Uint8Array,
  mime: string,
): Promise<number[]> {
  const { ctx } = store;
  const { type, widgets } = siblings(store, page, id);
  if (type !== "photo") throw new Error("选中的不是照片框");
  const image = await embedImage(store, bytes, mime);
  const res = ctx.obj({}) as PDFDict;
  res.set(N("XObject"), ctx.obj({ Im: image.ref }));
  const icon = ctx.obj({ Type: "XObject", Subtype: "Form", BBox: [0, 0, image.w, image.h] }) as PDFDict;
  icon.set(N("Resources"), res);
  const iconRef = store.create(PDFRawStream.of(icon, latin1(`q ${image.w} 0 0 ${image.h} 0 0 cm /Im Do Q\n`)));
  for (const w of widgets) {
    const d = store.mutate<PDFDict>(w.ref);
    const mk = dictAt(store, d, "MK");
    const next = mk ? deepClone(mk) : (ctx.obj({}) as PDFDict);
    next.set(N("I"), iconRef);
    next.set(N("TP"), ctx.obj(1));
    d.set(N("MK"), next);
    const s = styleOf(store, d);
    const [W, H] = s.rect;
    const k = Math.min((W - s.bw * 2) / image.w, (H - s.bw * 2) / image.h);
    const content = `${frame(s)}q ${f(k, 0, 0, k, (W - image.w * k) / 2, (H - image.h * k) / 2)} cm /Icon Do Q\n`;
    const form = formXObject(store, s, content);
    (store.ctx.lookup(form) as PDFStream).dict
      .lookup(N("Resources"), PDFDict)
      .set(N("XObject"), ctx.obj({ Icon: iconRef }));
    setNormal(store, w.ref, form);
  }
  const pages = [...new Set(widgets.map((w) => w.page))].sort((a, b) => a - b);
  for (const p of pages) store.touchPage(p);
  return pages;
}

/** 拼合前调用：补齐依赖 NeedAppearances 的外观 */
export async function settleForms(store: Store, fonts?: Fonts) {
  if (acroForm(store)?.has(N("NeedAppearances"))) await settleAppearances(store, fontsFor(store, fonts), new Set());
}

/** 只是占位、拼合时不该印进页面的控件：未签的签名域、空照片框、空条码 */
export function isPlaceholder(store: Store, d: PDFDict): boolean {
  const type = typeOf(store, d);
  if (type === "signature") return !(inherited(store, d, "V") instanceof PDFDict);
  if (type === "photo") return !dictAt(store, d, "MK")?.has(N("I"));
  if (type === "barcode") return !(valuesOf(store, d)[0] ?? "");
  return false;
}
