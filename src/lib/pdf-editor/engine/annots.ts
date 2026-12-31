import {
  JpegEmbedder,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  PngEmbedder,
} from "@cantoo/pdf-lib";
import type { AnnotInfo, AnnotInit, AnnotPatch, AnnotType, LinkTarget, Point, RGB, TextLook } from "../protocol";
import {
  type Box,
  type Drawing,
  MARKUP,
  PATHS,
  type Pt,
  arrayAt,
  borderWidth,
  boxOfPoints,
  colorOf,
  dictAt,
  inkOf,
  innerBox,
  lineEnds,
  mapBox,
  measureDict,
  measureLabel,
  nameAt,
  numArray,
  numAt,
  nums,
  pairs,
  quadsOf,
  rectBox,
  round,
  scaleOf,
  textAt,
  textStyleOf,
  verticesOf,
  viewRect,
} from "./annot-base";
import { DEFAULT_COLOR, type Env, NOTE_SIZE, STAMP_IMAGE, draw, drawImageStamp } from "./annot-draw";
import { eraseStroke } from "./annot-erase";
import { linkTargetOf, setLinkTarget } from "./annot-links";
import { PageEdit, fmt6 } from "./edit";
import { type Mat, type Rect, apply, boundsOf, inv, mul } from "./geom";
import { interpret, pageView } from "./interp";
import type { FontCache } from "./pdffont";
import { N, deepClone, latin1, matOf, numsOf } from "./pdfobj";
import type { Store } from "./store";
import { type Fonts, provideFonts } from "./textlayout";

export { provideFonts, type Fonts };

const F_HIDDEN = 2;
const F_PRINT = 4;
const F_NOROTATE = 16;
const F_NOVIEW = 32;

const SUBTYPE: Record<AnnotInit["type"], string> = {
  highlight: "Highlight",
  underline: "Underline",
  strikeout: "StrikeOut",
  squiggly: "Squiggly",
  ink: "Ink",
  square: "Square",
  circle: "Circle",
  line: "Line",
  arrow: "Line",
  note: "Text",
  stamp: "Stamp",
  redact: "Redact",
  polygon: "Polygon",
  polyline: "PolyLine",
  cloud: "Polygon",
  distance: "Line",
  perimeter: "PolyLine",
  area: "Polygon",
  freetext: "FreeText",
  callout: "FreeText",
  caret: "Caret",
  replace: "Caret",
};
/** 子类型之外还要靠 /IT 区分 */
const INTENT: Partial<Record<AnnotInit["type"], string>> = {
  cloud: "PolygonCloud",
  distance: "LineDimension",
  perimeter: "PolyLineDimension",
  area: "PolygonDimension",
  callout: "FreeTextCallout",
  replace: "Replace",
};
const MEASURES = new Set<AnnotType>(["distance", "perimeter", "area"]);

// ---------------------------------------------------------------- 类型与属性

function typeOf(store: Store, d: PDFDict): AnnotType {
  const it = nameAt(store, d, "IT");
  const cloudy = () => {
    const be = dictAt(store, d, "BE");
    return !!be && nameAt(store, be, "S") === "C";
  };
  switch (nameAt(store, d, "Subtype")) {
    case "Highlight":
      return "highlight";
    case "Underline":
      return "underline";
    case "StrikeOut":
      return "strikeout";
    case "Squiggly":
      return "squiggly";
    case "Ink":
      return "ink";
    case "Square":
      return "square";
    case "Circle":
      return "circle";
    case "Line":
      if (it === "LineDimension") return "distance";
      return lineEnds(store, d).some((e) => e.includes("Arrow")) ? "arrow" : "line";
    case "Polygon":
      return it === "PolygonDimension" ? "area" : cloudy() ? "cloud" : "polygon";
    case "PolyLine":
      return it === "PolyLineDimension" ? "perimeter" : "polyline";
    case "FreeText":
      return it === "FreeTextCallout" ? "callout" : "freetext";
    case "Caret":
      return it === "Replace" ? "replace" : "caret";
    case "Text":
      return "note";
    case "Stamp":
      return "stamp";
    case "Link":
      return "link";
    case "Redact":
      return "redact";
    default:
      return "other";
  }
}

function appearanceRef(store: Store, d: PDFDict): { ref?: PDFObject; stream: PDFStream } | undefined {
  const ap = dictAt(store, d, "AP");
  if (!ap) return undefined;
  let ref = ap.get(N("N"));
  let o = store.ctx.lookup(ref);
  if (o instanceof PDFDict) {
    const state = d.get(N("AS"));
    ref = o.get(state instanceof PDFName ? state : N("Off"));
    o = store.ctx.lookup(ref);
  }
  return o instanceof PDFStream ? { ref, stream: o } : undefined;
}
function stampImage(store: Store, d: PDFDict): PDFObject | undefined {
  const ap = appearanceRef(store, d);
  if (!ap) return undefined;
  const find = (s: PDFStream, depth: number): PDFObject | undefined => {
    const res = store.ctx.lookup(s.dict.get(N("Resources")));
    const xo = res instanceof PDFDict ? dictAt(store, res, "XObject") : undefined;
    if (!xo) return undefined;
    const hit = xo.get(N(STAMP_IMAGE));
    if (hit) return hit;
    const inner = store.ctx.lookup(xo.get(N("PeGroup")));
    return inner instanceof PDFStream && depth < 2 ? find(inner, depth + 1) : undefined;
  };
  return find(ap.stream, 0);
}
const isImageStamp = (store: Store, d: PDFDict) => typeOf(store, d) === "stamp" && !dictAt(store, d, "PeStamp");

/** 能否只靠标准字段重建外观；重建会丢样式的外来批注一律返回 false */
function canRegenerate(store: Store, d: PDFDict, type: AnnotType): boolean {
  const be = dictAt(store, d, "BE");
  if (be && nameAt(store, be, "S") === "C" && type !== "cloud" && type !== "area") return false;
  if (MARKUP.has(type)) return quadsOf(store, d).length > 0;
  const plainEnds = () => lineEnds(store, d).every((e) => e === "None");
  switch (type) {
    case "ink":
      return inkOf(store, d).some((s) => s.length > 0);
    case "square":
    case "circle":
    case "note":
    case "caret":
    case "replace":
      return true;
    case "stamp":
      return !!dictAt(store, d, "PeStamp") || !!stampImage(store, d);
    case "line":
    case "arrow":
      if (nums(store, d, "L")?.length !== 4) return false;
      if (numAt(store, d, "LL") || boolTrue(store, d, "Cap")) return false;
      return lineEnds(store, d).every((e) => e === "None" || e === "OpenArrow" || e === "ClosedArrow");
    case "distance":
      return nums(store, d, "L")?.length === 4 && !!scaleOf(store, d) && !numAt(store, d, "LL");
    case "polygon":
    case "cloud":
      return verticesOf(store, d).length >= 3;
    case "polyline":
      return verticesOf(store, d).length >= 2 && plainEnds();
    case "perimeter":
      return verticesOf(store, d).length >= 2 && plainEnds() && !!scaleOf(store, d);
    case "area":
      return verticesOf(store, d).length >= 3 && !!scaleOf(store, d);
    case "freetext":
      return d.has(N("DA")) && !d.has(N("RC"));
    case "callout":
      return d.has(N("DA")) && !d.has(N("RC")) && (nums(store, d, "CL")?.length ?? 0) >= 4;
    default:
      return false;
  }
}
const boolTrue = (store: Store, d: PDFDict, k: string) => String(store.ctx.lookup(d.get(N(k)))) === "true";

// ---------------------------------------------------------------- /Annots 访问

function annotArray(store: Store, page: number): PDFArray | undefined {
  return arrayAt(store, store.page(page), "Annots");
}

function writableAnnots(store: Store, page: number): PDFArray {
  const ref = store.pageRefs[page];
  const cur = store.page(page).get(N("Annots"));
  if (cur instanceof PDFRef && store.ctx.lookup(cur) instanceof PDFArray) return store.mutate<PDFArray>(cur);
  const p = store.mutate<PDFDict>(ref);
  let a = p.get(N("Annots"));
  if (!(a instanceof PDFArray)) {
    a = store.ctx.obj([]) as PDFArray;
    p.set(N("Annots"), a);
  }
  return a as PDFArray;
}

function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16);
}

interface Entry {
  id: string;
  at: number;
  ref: PDFRef | null;
  dict: PDFDict;
}

/** 直接字典按内容取临时 id：数组被事务复制后对象身份会变，内容不会 */
export function annotEntries(store: Store, page: number): Entry[] {
  const out: Entry[] = [];
  const seen = new Map<string, number>();
  const list = annotArray(store, page)?.asArray() ?? [];
  for (let at = 0; at < list.length; at++) {
    const v = list[at];
    const dict = store.ctx.lookup(v);
    if (!(dict instanceof PDFDict)) continue;
    if (v instanceof PDFRef) {
      out.push({ id: v.toString(), at, ref: v, dict });
      continue;
    }
    const h = hash(dict.toString());
    const n = seen.get(h) ?? 0;
    seen.set(h, n + 1);
    out.push({ id: `direct-${h}-${n}`, at, ref: null, dict });
  }
  return out;
}

/** 事务内：按 id 找批注，直接字典先转成间接对象 */
export function resolveAnnots(store: Store, page: number, ids: string[]): { id: string; ref: PDFRef }[] {
  const entries = annotEntries(store, page);
  const found = ids.map((id) => {
    const e = entries.find((x) => x.id === id);
    if (!e) throw new Error(`批注 ${id} 不存在`);
    return e;
  });
  let arr: PDFArray | undefined;
  return found.map((e) => {
    if (e.ref) return { id: e.id, ref: e.ref };
    arr ??= writableAnnots(store, page);
    const ref = store.create(deepClone(e.dict));
    arr.set(e.at, ref);
    return { id: e.id, ref };
  });
}

/** 「替换文字」里跟着插入符走的删除线。只认这一种组合，别人用 RT /Group 绑起来的图形照常单独列出。 */
function isReplaceChild(store: Store, d: PDFDict): boolean {
  if (nameAt(store, d, "RT") !== "Group") return false;
  const parent = store.ctx.lookup(d.get(N("IRT")));
  return parent instanceof PDFDict && typeOf(store, parent) === "replace";
}
function groupOf(store: Store, page: number, ref: PDFRef | null): Entry[] {
  if (!ref) return [];
  return annotEntries(store, page).filter((e) => e.dict.get(N("IRT")) === ref && isReplaceChild(store, e.dict));
}
const withGroups = (store: Store, page: number, targets: { id: string; ref: PDFRef }[]) =>
  targets.flatMap((t) => [t.ref, ...groupOf(store, page, t.ref).flatMap((e) => (e.ref ? [e.ref] : []))]);

// ---------------------------------------------------------------- 列出

/** NoRotate 批注以左上角为锚点保持正立，视图框不能直接由 Rect 变换得到 */
function annotViewRect(store: Store, d: PDFDict, view: Mat, rotate: number): Rect {
  const b = rectBox(store, d);
  if (rotate && (numAt(store, d, "F") ?? 0) & F_NOROTATE) {
    const [x, y] = apply(view, b[0], b[3]);
    return { x, y, w: b[2] - b[0], h: b[3] - b[1] };
  }
  return viewRect(view, b);
}

const unionRect = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** D:YYYYMMDDHHmmSS+hh'mm' → ISO 8601 */
function isoDate(s: string | undefined): string | undefined {
  const m = s && /^(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:(Z)|([+-])(\d\d)'?(\d\d)?)?/.exec(s);
  if (!m) return undefined;
  const [, y, mo = "01", d = "01", h = "00", mi = "00", sec = "00", z, sign, th, tm = "00"] = m;
  const t = new Date(`${y}-${mo}-${d}T${h}:${mi}:${sec}${z || !sign ? "Z" : `${sign}${th}:${tm}`}`);
  return Number.isNaN(t.getTime()) ? undefined : t.toISOString();
}

const HAS_WIDTH = new Set<AnnotType>([
  "square",
  "circle",
  "ink",
  "line",
  "arrow",
  "polygon",
  "polyline",
  "cloud",
  "distance",
  "perimeter",
  "area",
  "freetext",
  "callout",
]);
const HAS_FILL = new Set<AnnotType>(["square", "circle", "polygon", "cloud", "area"]);
const ALIGN = ["left", "center", "right"] as const;

export function listAnnots(store: Store, page: number): AnnotInfo[] {
  const { view, rotate } = pageView(store, store.page(page));
  const toView = (p: Pt): Point => apply(view, ...p);
  const out: AnnotInfo[] = [];
  for (const { id, ref, dict: d } of annotEntries(store, page)) {
    const sub = nameAt(store, d, "Subtype");
    if (sub === "Widget" || sub === "Popup") continue;
    if ((numAt(store, d, "F") ?? 0) & (F_HIDDEN | F_NOVIEW)) continue;
    if (isReplaceChild(store, d)) continue;
    const type = typeOf(store, d);
    const info: AnnotInfo = {
      id,
      type,
      rect: annotViewRect(store, d, view, rotate),
      opacity: numAt(store, d, "CA") ?? 1,
      editable: canRegenerate(store, d, type),
    };
    const text = type === "freetext" || type === "callout";
    // 自由文本的 /C 是底色，边框色另存
    const color = text ? colorOf(store, d, "PeBC") : colorOf(store, d, "C");
    if (color) info.color = color;
    if (HAS_FILL.has(type) || text) {
      const fill = colorOf(store, d, text ? "C" : "IC");
      if (fill) info.fill = fill;
    }
    if (HAS_WIDTH.has(type)) info.width = borderWidth(store, d);
    const contents = textAt(store, d, "Contents");
    if (contents) info.contents = contents;
    const author = textAt(store, d, "T");
    if (author) info.author = author;
    const modified = isoDate(textAt(store, d, "M"));
    if (modified) info.modified = modified;
    if (type === "link") {
      const link = linkTargetOf(store, d);
      if (link) info.link = link;
    }
    if (MARKUP.has(type)) {
      const q = quadsOf(store, d);
      info.rects = q.length ? q.map((p) => boundsOf(p.map(toView))) : [info.rect];
    } else if (type === "ink") {
      info.strokes = inkOf(store, d).map((s) => s.map(toView));
      if (d.has(N("PeHL"))) info.highlighter = true;
    } else if (type === "line" || type === "arrow" || type === "distance") {
      const l = nums(store, d, "L");
      if (l?.length === 4) info.strokes = [[toView([l[0], l[1]]), toView([l[2], l[3]])]];
    } else if (
      type === "polygon" ||
      type === "polyline" ||
      type === "cloud" ||
      type === "perimeter" ||
      type === "area"
    ) {
      info.strokes = [verticesOf(store, d).map(toView)];
    } else if (text) {
      const style = textStyleOf(store, d);
      info.look = { size: style.size || 12, color: style.color, align: ALIGN[numAt(store, d, "Q") ?? 0] ?? "left" };
      if (type === "callout") {
        info.strokes = [pairs(nums(store, d, "CL") ?? []).map(toView)];
        info.rects = [viewRect(view, innerBox(store, d))];
      }
    } else if (type === "replace") {
      const children = groupOf(store, page, ref);
      info.rects = children.flatMap((c) => quadsOf(store, c.dict).map((p) => boundsOf(p.map(toView))));
      for (const c of children) info.rect = unionRect(info.rect, annotViewRect(store, c.dict, view, rotate));
    }
    if (MEASURES.has(type)) {
      const scale = scaleOf(store, d);
      if (scale) {
        info.scale = scale;
        info.measure = labelOf(store, d, type);
      }
    }
    out.push(info);
  }
  return out;
}

function measurePoints(store: Store, d: PDFDict, type: AnnotType): Pt[] {
  return type === "distance" ? pairs(nums(store, d, "L") ?? []) : verticesOf(store, d);
}
function labelOf(store: Store, d: PDFDict, type: AnnotType): string | undefined {
  const scale = MEASURES.has(type) ? scaleOf(store, d) : undefined;
  return scale && measureLabel(type, measurePoints(store, d, type), scale);
}
/** 批注文字原本就是测量值时，几何变了要跟着更新；用户写的备注不动 */
function syncMeasure(store: Store, d: PDFDict, type: AnnotType, before: string | undefined) {
  if (before === undefined || textAt(store, d, "Contents") !== before) return;
  d.set(N("Contents"), PDFHexString.fromText(labelOf(store, d, type)!));
}

// ---------------------------------------------------------------- 外观写入

/** 生成 /AP /N。半透明时套一层透明组，让自相交的笔画、填充加描边整体只叠一次 */
function buildForm(store: Store, dr: Drawing): PDFRef {
  const { ctx } = store;
  const bbox = numArray(store, dr.bbox ?? dr.box);
  const resources = (
    states: NonNullable<Drawing["states"]>,
    xobjects?: Record<string, PDFObject>,
    fonts?: Record<string, PDFRef>,
  ) => {
    const res = ctx.obj({}) as PDFDict;
    const sub = (key: string, entries: [string, PDFObject][]) => {
      if (!entries.length) return;
      const d = ctx.obj({}) as PDFDict;
      for (const [k, v] of entries) d.set(N(k), v);
      res.set(N(key), d);
    };
    sub(
      "ExtGState",
      Object.entries(states).map(([k, v]) => [k, ctx.obj({ Type: "ExtGState", ...v })]),
    );
    sub("XObject", Object.entries(xobjects ?? {}));
    sub("Font", Object.entries(fonts ?? {}));
    return res;
  };
  const form = (content: string, res: PDFDict, group: boolean) => {
    const dict = ctx.obj({ Type: "XObject", Subtype: "Form" }) as PDFDict;
    dict.set(N("BBox"), deepClone(bbox));
    dict.set(N("Resources"), res);
    if (group) dict.set(N("Group"), ctx.obj({ Type: "Group", S: "Transparency" }));
    return store.create(PDFRawStream.of(dict, latin1(content)));
  };
  const own = () => resources(dr.states ?? {}, dr.xobjects, dr.fonts);
  if (dr.alpha >= 1 && !dr.blend) return form(dr.ops, own(), false);
  const inner = form(dr.ops, own(), true);
  const gs = { ca: dr.alpha, CA: dr.alpha, ...(dr.blend ? { BM: dr.blend } : {}) };
  return form(
    "/PeGs gs /PeGroup Do\n",
    resources({ PeGs: gs as { ca: number; CA: number } }, { PeGroup: inner }),
    false,
  );
}

/** 图章只改不透明度：原样保留内容与 Matrix，只换外面那层 */
function restamp(store: Store, d: PDFDict) {
  const cur = appearanceRef(store, d)!.stream;
  const res = store.ctx.lookup(cur.dict.get(N("Resources"))) as PDFDict;
  let inner = dictAt(store, res, "XObject")?.get(N("PeGroup"));
  if (!inner) {
    const copy = deepClone(cur);
    copy.dict.delete(N("Matrix"));
    copy.dict.set(N("Group"), store.ctx.obj({ Type: "Group", S: "Transparency" }));
    inner = store.create(copy);
  }
  const alpha = numAt(store, d, "CA") ?? 1;
  const outer = store.ctx.obj({
    Type: "XObject",
    Subtype: "Form",
    Resources: { ExtGState: { PeGs: { Type: "ExtGState", ca: alpha, CA: alpha } } },
  }) as PDFDict;
  outer.lookup(N("Resources"), PDFDict).set(N("XObject"), store.ctx.obj({ PeGroup: inner }));
  outer.set(N("BBox"), deepClone(cur.dict.get(N("BBox"))!));
  const m = cur.dict.get(N("Matrix"));
  if (m) outer.set(N("Matrix"), deepClone(m));
  d.set(N("AP"), store.ctx.obj({ N: store.create(PDFRawStream.of(outer, latin1("/PeGs gs /PeGroup Do\n"))) }));
}

const envFor = (store: Store, page: number, fonts?: Fonts, autoHeight?: boolean): Env => ({
  store,
  view: pageView(store, store.page(page)).view,
  fonts,
  autoHeight,
});

async function regenerate(env: Env, ref: PDFRef) {
  const { store } = env;
  const d = store.mutate<PDFDict>(ref);
  const type = typeOf(store, d);
  if (isImageStamp(store, d)) {
    restamp(store, d);
    return;
  }
  const dr = await draw(env, d, type);
  d.set(N("Rect"), numArray(store, dr.box));
  if (dr.inner) {
    const [a, b] = [dr.box, dr.inner];
    d.set(N("RD"), numArray(store, [b[0] - a[0], a[3] - b[3], a[2] - b[2], b[1] - a[1]]));
  }
  d.set(N("AP"), store.ctx.obj({ N: buildForm(store, dr) }));
  d.delete(N("AS"));
}

function touch(store: Store, page: number, ref: PDFRef) {
  store.mutate<PDFDict>(ref).set(N("M"), PDFString.of(pdfDate()));
  store.touchPage(page);
}

function pdfDate(d = new Date()) {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `D:${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

// ---------------------------------------------------------------- 新建

const toUserQuads = (rects: Rect[], iv: Mat): number[] =>
  rects.flatMap((r) =>
    (
      [
        [r.x, r.y],
        [r.x + r.w, r.y],
        [r.x, r.y + r.h],
        [r.x + r.w, r.y + r.h],
      ] as Pt[]
    ).flatMap((p) => apply(iv, ...p)),
  );

/** 把 pdf-lib 嵌图时直接写进 context 的对象补登记进事务，撤销时才会一起删掉 */
async function embedImage(store: Store, image: { bytes: Uint8Array; mime: string }): Promise<PDFRef> {
  const { ctx } = store;
  const png = image.bytes[0] === 0x89 && image.bytes[1] === 0x50;
  const jpg = image.bytes[0] === 0xff && image.bytes[1] === 0xd8;
  if (!png && !jpg) throw new Error("图章图片只支持 PNG 和 JPEG");
  const embedder = png ? await PngEmbedder.for(image.bytes) : await JpegEmbedder.for(image.bytes);
  const from = ctx.largestObjectNumber;
  const ref = await embedder.embedIntoContext(ctx);
  for (let n = from + 1; n <= ctx.largestObjectNumber; n++) {
    const r = PDFRef.of(n);
    const o = ctx.lookup(r);
    if (!o) continue;
    ctx.delete(r);
    store.replace(r, o);
  }
  return ref;
}

const daString = (look: { size: number; color: RGB }) =>
  `${look.color.map((c) => +c.toFixed(4)).join(" ")} rg /Helv ${+look.size.toFixed(2)} Tf`;

function setLook(store: Store, d: PDFDict, look: TextLook) {
  d.set(N("DA"), PDFString.of(daString(look)));
  if (look.align) d.set(N("Q"), store.ctx.obj(ALIGN.indexOf(look.align)));
}

export async function addAnnot(store: Store, page: number, init: AnnotInit, fonts?: Fonts): Promise<string> {
  const pageRef = store.pageRefs[page];
  const { view, rotate } = pageView(store, store.page(page));
  const iv = inv(view);
  const { ctx } = store;
  const type = init.type;
  const d = ctx.obj({ Type: "Annot", Subtype: SUBTYPE[type], F: F_PRINT }) as PDFDict;
  d.set(N("P"), pageRef);
  if (INTENT[type]) d.set(N("IT"), N(INTENT[type]!));
  const marker = type === "ink" && !!init.highlighter;
  const color = init.color ?? (marker ? DEFAULT_COLOR.highlight! : DEFAULT_COLOR[type]) ?? [0, 0, 0];
  const isText = type === "freetext" || type === "callout";
  if (!isText) d.set(N("C"), numArray(store, color));
  if (init.contents !== undefined) d.set(N("Contents"), PDFHexString.fromText(init.contents));
  if (init.author) d.set(N("T"), PDFHexString.fromText(init.author));
  const opacity = init.opacity ?? 1;
  if (opacity < 1) d.set(N("CA"), ctx.obj(Math.max(0, opacity)));
  const userBox = (r: Rect) => mapBox(iv, [r.x, r.y, r.x + r.w, r.y + r.h]);
  const toUser = (p: Point[]) => p.map((q) => apply(iv, ...q));
  const need = <T>(v: T | undefined, what: string): T => {
    if (v === undefined) throw new Error(`缺少${what}`);
    return v;
  };
  const border = (w: number) => d.set(N("BS"), ctx.obj({ Type: "Border", W: w, S: "S" }));
  const rectFrom = (p: Pt[]) => d.set(N("Rect"), numArray(store, boxOfPoints(p)));
  const corners = (r: Rect): Point[] => [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x + r.w, r.y + r.h],
    [r.x, r.y + r.h],
  ];
  /** 单独的一个引用对象，替换组的删除线要用 */
  let child: PDFDict | undefined;

  if (MARKUP.has(type)) {
    const rects = init.rects?.length ? init.rects : init.rect ? [init.rect] : undefined;
    const quads = toUserQuads(need(rects, "标记区域"), iv);
    d.set(N("QuadPoints"), numArray(store, quads));
    rectFrom(pairs(quads));
    if (type === "redact" && init.fill) d.set(N("IC"), numArray(store, init.fill));
  } else if (type === "ink") {
    const strokes = need(
      init.strokes?.filter((s) => s.length),
      "笔迹",
    );
    if (!strokes.length) throw new Error("缺少笔迹");
    const user = strokes.map(toUser);
    d.set(N("InkList"), ctx.obj(user.map((s) => s.flat().map(round))));
    rectFrom(user.flat());
    if (marker) d.set(N("PeHL"), ctx.obj(true));
    border(init.width ?? (marker ? 12 : 2));
  } else if (type === "line" || type === "arrow" || type === "distance") {
    const s = init.strokes?.[0];
    const ends: Point[] =
      s && s.length > 1
        ? [s[0], s[s.length - 1]]
        : need(
            init.rect &&
              ([
                [init.rect.x, init.rect.y],
                [init.rect.x + init.rect.w, init.rect.y + init.rect.h],
              ] as Point[]),
            "线段端点",
          );
    const user = toUser(ends);
    d.set(N("L"), numArray(store, user.flat()));
    rectFrom(user);
    const end = type === "distance" ? "Butt" : "None";
    d.set(N("LE"), ctx.obj([end, type === "arrow" ? "ClosedArrow" : end]));
    if (type === "arrow") d.set(N("IC"), numArray(store, color));
    if (type === "distance") {
      d.set(N("Cap"), ctx.obj(true));
      d.set(N("CP"), N("Top"));
    }
    border(init.width ?? (type === "distance" ? 1 : 2));
  } else if (type === "polygon" || type === "polyline" || type === "cloud" || type === "perimeter" || type === "area") {
    const open = type === "polyline" || type === "perimeter";
    const points = init.strokes?.[0] ?? (init.rect && !open ? corners(init.rect) : undefined);
    if (!points || points.length < (open ? 2 : 3)) throw new Error("顶点数量不够");
    const user = toUser(points);
    d.set(N("Vertices"), numArray(store, user.flat()));
    rectFrom(user);
    if (type === "cloud") d.set(N("BE"), ctx.obj({ S: "C", I: 1 }));
    if (type === "area") d.set(N("IC"), numArray(store, init.fill ?? color));
    else if (!open && init.fill) d.set(N("IC"), numArray(store, init.fill));
    border(init.width ?? (type === "polygon" ? 2 : 1.5));
  } else if (type === "square" || type === "circle") {
    d.set(N("Rect"), numArray(store, userBox(need(init.rect, "位置"))));
    if (init.fill) d.set(N("IC"), numArray(store, init.fill));
    border(init.width ?? 2);
  } else if (isText) {
    const look = init.look ?? { size: 12, color: [0, 0, 0] as RGB };
    setLook(store, d, look);
    if (init.fill) d.set(N("C"), numArray(store, init.fill));
    if (init.color) d.set(N("PeBC"), numArray(store, init.color));
    border(init.width ?? (type === "callout" ? 1 : 0));
    if (rotate) d.set(N("Rotate"), ctx.obj(rotate));
    if (type === "freetext") d.set(N("Rect"), numArray(store, userBox(need(init.rect, "位置"))));
    else {
      const s = init.strokes?.[0];
      if (!s?.length) throw new Error("缺少引线位置");
      const tip = s[0];
      const last = s[s.length - 1];
      const box = init.rect ?? { x: last[0], y: last[1] - 14, w: 140, h: 28 };
      // 只给了箭头尖时，引线接到文本框靠近它的那一侧
      let path = s;
      if (s.length === 1) {
        const left = tip[0] < box.x + box.w / 2;
        const end: Point = [left ? box.x : box.x + box.w, box.y + box.h / 2];
        path = [tip, [end[0] + (left ? -14 : 14), end[1]], end];
      }
      d.set(N("CL"), numArray(store, toUser(path.length > 3 ? [path[0], path[1], last] : path).flat()));
      d.set(N("LE"), N("ClosedArrow"));
      d.set(N("Rect"), numArray(store, userBox(box)));
    }
  } else if (type === "caret" || type === "replace") {
    let r: Rect;
    if (type === "replace") {
      const rects = need(init.rects?.length ? init.rects : init.rect ? [init.rect] : undefined, "要替换的文字区域");
      const last = rects[rects.length - 1];
      r = caretRect({ x: last.x + last.w, y: last.y, w: 0, h: last.h });
      const quads = toUserQuads(rects, iv);
      child = ctx.obj({
        Type: "Annot",
        Subtype: "StrikeOut",
        F: F_PRINT,
        IT: "StrikeOutTextEdit",
        RT: "Group",
      }) as PDFDict;
      child.set(N("P"), pageRef);
      child.set(N("C"), numArray(store, color));
      child.set(N("QuadPoints"), numArray(store, quads));
      child.set(N("Rect"), numArray(store, boxOfPoints(pairs(quads))));
      if (init.author) child.set(N("T"), PDFHexString.fromText(init.author));
      if (opacity < 1) child.set(N("CA"), ctx.obj(Math.max(0, opacity)));
    } else r = caretRect(need(init.rect, "位置"));
    d.set(N("Rect"), numArray(store, userBox(r)));
    d.set(N("Sy"), N("None"));
    if (rotate) d.set(N("Rotate"), ctx.obj(rotate));
  } else if (type === "note") {
    const r = need(init.rect, "位置");
    const [x, y] = apply(iv, r.x, r.y);
    d.set(N("F"), ctx.obj(F_PRINT | F_NOROTATE));
    d.set(N("Name"), N("Note"));
    d.set(N("Rect"), numArray(store, [x, y - NOTE_SIZE, x + NOTE_SIZE, y]));
  } else {
    d.set(N("Rect"), numArray(store, userBox(need(init.rect, "位置"))));
    if (init.image) {
      d.set(N("Name"), N("Image"));
      const img = await embedImage(store, init.image);
      const dr = drawImageStamp(rectBox(store, d), rotate, img, opacity);
      d.set(N("AP"), ctx.obj({ N: buildForm(store, dr) }));
    } else {
      const stamp = need(init.stamp, "图章图片或文字");
      if (!stamp.text.trim()) throw new Error("图章文字不能为空");
      const info = ctx.obj({}) as PDFDict;
      info.set(N("Text"), PDFHexString.fromText(stamp.text));
      if (stamp.date) info.set(N("Date"), PDFHexString.fromText(stamp.date));
      d.set(N("PeStamp"), info);
      d.set(N("Name"), N("PeText"));
      if (rotate) d.set(N("Rotate"), ctx.obj(rotate));
      if (init.contents === undefined)
        d.set(N("Contents"), PDFHexString.fromText([stamp.text, stamp.date].filter(Boolean).join(" ")));
    }
  }

  if (MEASURES.has(type)) {
    const scale = need(init.scale, "比例尺");
    d.set(N("Measure"), measureDict(store, scale));
    if (init.look) setLook(store, d, init.look);
    if (init.contents === undefined) d.set(N("Contents"), PDFHexString.fromText(labelOf(store, d, type)!));
  }

  const ref = store.create(d);
  d.set(N("NM"), PDFString.of(`pe-${ref.objectNumber}-${Date.now().toString(36)}`));
  d.set(N("M"), PDFString.of(pdfDate()));
  const arr = writableAnnots(store, page);
  const env = envFor(store, page, fonts, true);
  if (child) {
    child.set(N("IRT"), ref);
    child.set(N("M"), PDFString.of(pdfDate()));
    const childRef = store.create(child);
    child.set(N("NM"), PDFString.of(`pe-${childRef.objectNumber}-${Date.now().toString(36)}`));
    arr.push(childRef);
    await regenerate(env, childRef);
  }
  arr.push(ref);
  if (!(type === "stamp" && init.image)) await regenerate(env, ref);
  store.touchPage(page);
  return ref.toString();
}

/** 插入符的框：以给定矩形的底边中点为插入位置；本身够大的矩形直接使用 */
function caretRect(r: Rect): Rect {
  if (r.w >= 4 && r.h >= 4 && r.h <= 24) return r;
  const s = Math.max(6, Math.min(14, r.h * 0.5 || 10));
  return { x: r.x + r.w / 2 - s / 2, y: r.y + r.h - s * 0.7, w: s, h: s };
}

// ---------------------------------------------------------------- 变换与修改

/** 把几何字段按用户空间矩阵 U 变换（Rect 另行处理） */
function transformGeometry(store: Store, d: PDFDict, U: Mat) {
  const flat = (v: number[]) =>
    numArray(
      store,
      pairs(v).flatMap((p) => apply(U, ...p)),
    );
  for (const k of ["QuadPoints", "L", "Vertices", "CL"]) {
    const v = nums(store, d, k);
    if (v) d.set(N(k), flat(v));
  }
  const ink = arrayAt(store, d, "InkList");
  if (ink) {
    const next = store.ctx.obj([]) as PDFArray;
    for (const s of ink.asArray()) next.push(flat(numsOf(store.ctx, s) ?? []));
    d.set(N("InkList"), next);
  }
}

/** PDF 规定的外观摆放矩阵：把 BBox×Matrix 的外接框贴到 Rect 上 */
function fitMatrix(store: Store, form: PDFStream, rect: Box): Mat {
  const bb = numsOf(store.ctx, form.dict.get(N("BBox"))) ?? [0, 0, 1, 1];
  const m = matOf(store.ctx, form.dict.get(N("Matrix"))) ?? [1, 0, 0, 1, 0, 0];
  const t = mapBox(m, [bb[0], bb[1], bb[2], bb[3]]);
  const sx = t[2] - t[0] > 1e-6 ? (rect[2] - rect[0]) / (t[2] - t[0]) : 1;
  const sy = t[3] - t[1] > 1e-6 ? (rect[3] - rect[1]) / (t[3] - t[1]) : 1;
  return [sx, 0, 0, sy, rect[0] - t[0] * sx, rect[1] - t[1] * sy];
}

/** 保留原外观做任意仿射变换：把变换写进外观流的 Matrix（流可能被共享，所以另建一份） */
function remapAppearance(store: Store, d: PDFDict, U: Mat) {
  const ap = appearanceRef(store, d);
  const rect = rectBox(store, d);
  if (!ap) {
    d.set(N("Rect"), numArray(store, mapBox(U, rect)));
    return;
  }
  const m = matOf(store.ctx, ap.stream.dict.get(N("Matrix"))) ?? [1, 0, 0, 1, 0, 0];
  const next = mul(mul(m, fitMatrix(store, ap.stream, rect)), U);
  const copy = deepClone(ap.stream);
  copy.dict.set(N("Matrix"), store.ctx.obj(next.map((v) => Math.round(v * 1e6) / 1e6)));
  const bb = numsOf(store.ctx, copy.dict.get(N("BBox"))) ?? [0, 0, 1, 1];
  d.set(N("Rect"), numArray(store, mapBox(next, [bb[0], bb[1], bb[2], bb[3]])));
  d.set(N("AP"), store.ctx.obj({ N: store.create(copy) }));
  d.delete(N("AS"));
}

async function transformOne(env: Env, page: number, ref: PDFRef, delta: Mat) {
  const { store } = env;
  const { view, rotate } = pageView(store, store.page(page));
  const iv = inv(view);
  const U = mul(mul(view, delta), iv);
  const d = store.mutate<PDFDict>(ref);
  const type = typeOf(store, d);
  const translate =
    Math.abs(U[0] - 1) < 1e-6 && Math.abs(U[3] - 1) < 1e-6 && Math.abs(U[1]) < 1e-6 && Math.abs(U[2]) < 1e-6;
  const axis = Math.abs(U[1]) < 1e-6 && Math.abs(U[2]) < 1e-6 && U[0] > 0 && U[3] > 0;
  const editable = canRegenerate(store, d, type);
  const flags = numAt(store, d, "F") ?? 0;
  const label = labelOf(store, d, type);
  if (axis && !translate && editable && PATHS.has(type)) {
    // 线宽、箭头、云朵、标签的余量不随缩放变，按目标外框反推几何
    const r = annotViewRect(store, d, view, rotate);
    const [x, y] = apply(delta, r.x, r.y);
    await fitStrokes(env, ref, type, { x, y, w: r.w * delta[0], h: r.h * delta[3] });
    return touch(store, page, ref);
  }
  transformGeometry(store, d, U);
  if (flags & F_NOROTATE || type === "note") {
    // 图标保持原尺寸，只跟着中心点走
    const r = annotViewRect(store, d, view, rotate);
    const c = apply(delta, r.x + r.w / 2, r.y + r.h / 2);
    const b = rectBox(store, d);
    const w = b[2] - b[0];
    const h = b[3] - b[1];
    const keep = rotate && flags & F_NOROTATE;
    const [x, y] = keep ? apply(iv, c[0] - r.w / 2, c[1] - r.h / 2) : apply(U, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
    d.set(N("Rect"), numArray(store, keep ? [x, y - h, x + w, y] : [x - w / 2, y - h / 2, x + w / 2, y + h / 2]));
  } else if (translate) {
    d.set(N("Rect"), numArray(store, mapBox(U, rectBox(store, d))));
  } else if (editable && !isImageStamp(store, d)) {
    if (type === "square" || type === "circle") d.set(N("Rect"), numArray(store, mapBox(U, rectBox(store, d))));
    else if (!PATHS.has(type) && !MARKUP.has(type)) {
      // 文字类：框跟着变换，文字按新框重排；整四分之一圈的旋转同时转文字方向
      d.set(N("Rect"), numArray(store, mapBox(U, innerBox(store, d))));
      d.delete(N("RD"));
      const turn = Math.round(Math.atan2(U[1], U[0]) / (Math.PI / 2));
      if (turn && Math.abs(U[0] * U[3] - U[1] * U[2]) > 0 && (Math.abs(U[0]) < 1e-6 || Math.abs(U[1]) < 1e-6)) {
        d.set(N("Rotate"), store.ctx.obj(((((numAt(store, d, "Rotate") ?? 0) + turn * 90) % 360) + 360) % 360));
      }
    }
    syncMeasure(store, d, type, label);
    await regenerate(env, ref);
  } else if (axis) {
    d.set(N("Rect"), numArray(store, mapBox(U, rectBox(store, d))));
  } else {
    remapAppearance(store, d, U);
  }
  touch(store, page, ref);
}

export async function transformAnnots(
  store: Store,
  page: number,
  ids: string[],
  delta: Mat,
  fonts?: Fonts,
): Promise<void> {
  const env = envFor(store, page, fonts);
  for (const ref of withGroups(store, page, resolveAnnots(store, page, ids))) await transformOne(env, page, ref, delta);
}

/** 几何本体的用户空间外接框：Rect 可能比它多出线宽、箭头和标签的余量 */
function geometryBox(store: Store, d: PDFDict, type: AnnotType): Box {
  const p =
    type === "ink"
      ? inkOf(store, d).flat()
      : type === "line" || type === "arrow" || type === "distance"
        ? pairs(nums(store, d, "L") ?? [])
        : verticesOf(store, d);
  return p.length ? boxOfPoints(p) : rectBox(store, d);
}

/** 视图坐标里把 from 贴到 to 的缩放平移；水平线、竖直线这类退化方向只居中 */
function rectToRect(from: Rect, to: Rect): Mat {
  const sx = from.w > 0.01 ? to.w / from.w : 1;
  const sy = from.h > 0.01 ? to.h / from.h : 1;
  const tx = from.w > 0.01 ? to.x - from.x * sx : to.x + to.w / 2 - from.x - from.w / 2;
  const ty = from.h > 0.01 ? to.y - from.y * sy : to.y + to.h / 2 - from.y - from.h / 2;
  return [sx, 0, 0, sy, tx, ty];
}

/** 线条类的 Rect 余量随方向变化，缩放后会变，迭代几次让外接框精确落到目标上 */
async function fitStrokes(env: Env, ref: PDFRef, type: AnnotType, target: Rect) {
  const { store, view } = env;
  const d = store.mutate<PDFDict>(ref);
  const label = labelOf(store, d, type);
  for (let i = 0; i < 8; i++) {
    const full = viewRect(view, (await draw(env, d, type)).box);
    const geo = viewRect(view, geometryBox(store, d, type));
    const to = {
      x: target.x + geo.x - full.x,
      y: target.y + geo.y - full.y,
      w: Math.max(0.1, target.w - (full.w - geo.w)),
      h: Math.max(0.1, target.h - (full.h - geo.h)),
    };
    if (Math.abs(to.x - geo.x) + Math.abs(to.y - geo.y) + Math.abs(to.w - geo.w) + Math.abs(to.h - geo.h) < 0.05) break;
    transformGeometry(store, d, mul(mul(view, rectToRect(geo, to)), inv(view)));
  }
  syncMeasure(store, d, type, label);
  await regenerate(env, ref);
}

function setStrokes(store: Store, d: PDFDict, type: AnnotType, strokes: Point[][], iv: Mat) {
  const user = strokes.filter((s) => s.length).map((s) => s.map((p) => apply(iv, ...p)));
  if (!user.length) throw new Error("缺少顶点");
  if (type === "ink") d.set(N("InkList"), store.ctx.obj(user.map((s) => s.flat().map(round))));
  else if (type === "line" || type === "arrow" || type === "distance") {
    if (user[0].length < 2) throw new Error("顶点数量不够");
    d.set(N("L"), numArray(store, [...user[0][0], ...user[0][user[0].length - 1]]));
  } else if (type === "polygon" || type === "cloud" || type === "area" || type === "polyline" || type === "perimeter") {
    if (user[0].length < (type === "polyline" || type === "perimeter" ? 2 : 3)) throw new Error("顶点数量不够");
    d.set(N("Vertices"), numArray(store, user[0].flat()));
  } else if (type === "callout") {
    if (user[0].length < 2) throw new Error("顶点数量不够");
    const p = user[0];
    d.set(N("CL"), numArray(store, (p.length > 3 ? [p[0], p[1], p[p.length - 1]] : p).flat()));
    // 文本框不动，先把 Rect 收回到框上
    d.set(N("Rect"), numArray(store, innerBox(store, d)));
    d.delete(N("RD"));
  } else throw new Error("这个批注没有顶点可改");
}

export async function updateAnnot(
  store: Store,
  page: number,
  id: string,
  patch: AnnotPatch,
  fonts?: Fonts,
): Promise<void> {
  const [{ ref }] = resolveAnnots(store, page, [id]);
  const look = ["color", "fill", "opacity", "width", "look", "scale", "strokes"].some(
    (k) => patch[k as keyof AnnotPatch] !== undefined,
  );
  const before = store.ctx.lookup(ref, PDFDict);
  const type = typeOf(store, before);
  const editable = canRegenerate(store, before, type);
  if (look && !editable) throw new Error("这个批注的外观不能修改");
  const children = groupOf(store, page, ref).flatMap((e) => (e.ref ? [e.ref] : []));
  const env = envFor(store, page, fonts);
  const { view, rotate } = pageView(store, store.page(page));

  if (patch.rect) {
    let full = annotViewRect(store, before, view, rotate);
    for (const c of children) full = unionRect(full, annotViewRect(store, store.ctx.lookup(c, PDFDict), view, rotate));
    const t = patch.rect;
    if (type === "note") {
      // 便签图标尺寸固定，只取新位置
      const d = store.mutate<PDFDict>(ref);
      const b = rectBox(store, d);
      if (rotate && (numAt(store, d, "F") ?? 0) & F_NOROTATE) {
        const [x, y] = apply(inv(view), t.x, t.y);
        d.set(N("Rect"), numArray(store, [x, y - (b[3] - b[1]), x + b[2] - b[0], y]));
      } else d.set(N("Rect"), numArray(store, mapBox(inv(view), [t.x, t.y, t.x + full.w, t.y + full.h])));
    } else if (editable && PATHS.has(type)) {
      await fitStrokes(env, ref, type, t);
    } else {
      for (const r of [ref, ...children]) await transformOne(env, page, r, rectToRect(full, t));
    }
  }

  const d = store.mutate<PDFDict>(ref);
  const label = labelOf(store, d, type);
  const text = type === "freetext" || type === "callout";
  if (patch.contents !== undefined) {
    d.set(N("Contents"), PDFHexString.fromText(patch.contents));
    d.delete(N("RC"));
  }
  if (patch.strokes) setStrokes(store, d, type, patch.strokes, inv(view));
  if (patch.scale) {
    if (!MEASURES.has(type)) throw new Error("只有测量批注有比例尺");
    d.set(N("Measure"), measureDict(store, patch.scale));
  }
  if (patch.look) setLook(store, d, patch.look);
  const each = [d, ...children.map((c) => store.mutate<PDFDict>(c))];
  if (patch.color !== undefined) {
    const old = String(d.get(N("C")));
    for (const x of each) x.set(N(text ? "PeBC" : "C"), numArray(store, patch.color));
    // 箭头头部、面积底色原本跟线条同色的，一起换
    if (type === "arrow" || (type === "area" && String(d.get(N("IC"))) === old))
      d.set(N("IC"), numArray(store, patch.color));
  }
  if (patch.fill !== undefined && (HAS_FILL.has(type) || type === "redact" || text)) {
    const key = N(text ? "C" : "IC");
    if (patch.fill) d.set(key, numArray(store, patch.fill));
    else d.delete(key);
  }
  if (patch.opacity !== undefined)
    for (const x of each) x.set(N("CA"), store.ctx.obj(Math.min(1, Math.max(0, patch.opacity))));
  if (patch.width !== undefined) {
    const bs = dictAt(store, d, "BS");
    const next = bs ? deepClone(bs) : (store.ctx.obj({ Type: "Border", S: "S" }) as PDFDict);
    next.set(N("W"), store.ctx.obj(Math.max(0, patch.width)));
    d.set(N("BS"), next);
    d.delete(N("Border"));
  }
  syncMeasure(store, d, type, label);
  // 只改批注文字时，画面上有字的类型才需要重画
  if (look || (patch.contents !== undefined && text && editable)) {
    env.autoHeight = patch.contents !== undefined || patch.look !== undefined;
    for (const r of [ref, ...children]) await regenerate(env, r);
  }
  for (const r of [ref, ...children]) touch(store, page, r);
}

// ---------------------------------------------------------------- 橡皮擦与链接

/** 沿 path（视图坐标）擦掉笔迹；返回是否有改动 */
export async function eraseInk(store: Store, page: number, path: Point[], radius: number): Promise<boolean> {
  if (!path.length || !(radius > 0)) return false;
  const { view } = pageView(store, store.page(page));
  const iv = inv(view);
  const hits: { id: string; strokes: Pt[][] }[] = [];
  for (const { id, dict: d } of annotEntries(store, page)) {
    if (typeOf(store, d) !== "ink" || !canRegenerate(store, d, "ink")) continue;
    // 锁定、只读、隐藏的批注不擦
    if ((numAt(store, d, "F") ?? 0) & (F_HIDDEN | F_NOVIEW | 64 | 128)) continue;
    // 圆头线帽会向切口里伸出半个线宽，要一并算上
    const r = radius + borderWidth(store, d) / 2;
    let touched = false;
    const strokes = inkOf(store, d).flatMap((s) => {
      const pieces = eraseStroke(
        s.map((p) => apply(view, ...p)),
        path,
        r,
      );
      if (!pieces) return [s];
      touched = true;
      return pieces.map((piece) => piece.map((p) => apply(iv, ...p)));
    });
    if (touched) hits.push({ id, strokes });
  }
  if (!hits.length) return false;
  const refs = resolveAnnots(
    store,
    page,
    hits.map((h) => h.id),
  );
  const env = envFor(store, page);
  const gone: string[] = [];
  for (const [i, { ref }] of refs.entries()) {
    const { strokes } = hits[i];
    if (!strokes.length) {
      gone.push(ref.toString());
      continue;
    }
    store.mutate<PDFDict>(ref).set(N("InkList"), store.ctx.obj(strokes.map((s) => s.flat().map(round))));
    await regenerate(env, ref);
    touch(store, page, ref);
  }
  if (gone.length) removeAnnots(store, page, gone);
  return true;
}

export function addLink(store: Store, page: number, rect: Rect, target: LinkTarget): string {
  const pageRef = store.pageRefs[page];
  const { view } = pageView(store, store.page(page));
  const d = store.ctx.obj({ Type: "Annot", Subtype: "Link", F: F_PRINT, Border: [0, 0, 0] }) as PDFDict;
  d.set(N("P"), pageRef);
  d.set(N("Rect"), numArray(store, mapBox(inv(view), [rect.x, rect.y, rect.x + rect.w, rect.y + rect.h])));
  setLinkTarget(store, d, target);
  const ref = store.create(d);
  d.set(N("M"), PDFString.of(pdfDate()));
  writableAnnots(store, page).push(ref);
  store.touchPage(page);
  return ref.toString();
}

export function updateLink(store: Store, page: number, id: string, target: LinkTarget) {
  const [{ ref }] = resolveAnnots(store, page, [id]);
  const d = store.mutate<PDFDict>(ref);
  if (typeOf(store, d) !== "link") throw new Error("选中的不是链接");
  setLinkTarget(store, d, target);
  touch(store, page, ref);
}

// ---------------------------------------------------------------- 删除

/** 把控件从字段树摘下；父字段没有子控件了就一并摘掉 */
export function detachField(store: Store, ref: PDFRef) {
  const acro = dictAt(store, store.root, "AcroForm");
  if (!acro) return;
  const acroDict = () => {
    const v = store.root.get(N("AcroForm"));
    if (v instanceof PDFRef) return store.mutate<PDFDict>(v);
    const root = store.mutate<PDFDict>(store.ctx.trailerInfo.Root as PDFRef);
    return root.get(N("AcroForm")) as PDFDict;
  };
  const drop = (owner: () => PDFDict, key: string, target: PDFRef): number | undefined => {
    const cur = arrayAt(store, owner(), key);
    const at = cur?.asArray().indexOf(target) ?? -1;
    if (at < 0) return undefined;
    const holder = owner();
    const v = holder.get(N(key));
    const arr = v instanceof PDFRef ? store.mutate<PDFArray>(v) : (holder.get(N(key)) as PDFArray);
    arr.remove(at);
    return arr.size();
  };
  let node = ref;
  for (let depth = 0; depth < 32; depth++) {
    const d = store.ctx.lookup(node);
    if (!(d instanceof PDFDict)) return;
    const parent = d.get(N("Parent"));
    if (!(parent instanceof PDFRef)) break;
    const left = drop(() => store.mutate<PDFDict>(parent), "Kids", node);
    if (left === undefined || left > 0) {
      dropCalc(node);
      return;
    }
    dropCalc(node);
    node = parent;
  }
  if (
    arrayAt(store, dictAt(store, store.root, "AcroForm")!, "Fields")
      ?.asArray()
      .includes(node)
  )
    drop(acroDict, "Fields", node);
  dropCalc(node);

  function dropCalc(target: PDFRef) {
    if (
      arrayAt(store, dictAt(store, store.root, "AcroForm")!, "CO")
        ?.asArray()
        .includes(target)
    )
      drop(acroDict, "CO", target);
  }
}

export function removeAnnots(store: Store, page: number, ids: string[]): number {
  const targets = resolveAnnots(store, page, ids);
  if (!targets.length) return 0;
  const gone = new Set(targets.map((t) => t.ref));
  const entries = annotEntries(store, page);
  // 回复（IRT）和弹窗跟着主批注走
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of entries) {
      if (!e.ref || gone.has(e.ref)) continue;
      const irt = e.dict.get(N("IRT"));
      const parent = nameAt(store, e.dict, "Subtype") === "Popup" ? e.dict.get(N("Parent")) : undefined;
      if ((irt instanceof PDFRef && gone.has(irt)) || (parent instanceof PDFRef && gone.has(parent))) {
        gone.add(e.ref);
        grew = true;
      }
    }
  }
  for (const e of entries) {
    const popup = e.ref && gone.has(e.ref) ? e.dict.get(N("Popup")) : undefined;
    if (popup instanceof PDFRef) gone.add(popup);
  }
  for (const { ref } of targets) {
    if (nameAt(store, store.ctx.lookup(ref, PDFDict), "Subtype") === "Widget") detachField(store, ref);
  }
  const arr = writableAnnots(store, page);
  for (let i = arr.size() - 1; i >= 0; i--) if (gone.has(arr.get(i) as PDFRef)) arr.remove(i);
  store.touchPage(page);
  return targets.length;
}

// ---------------------------------------------------------------- 外观提取与展平

function placement(store: Store, d: PDFDict, rotate: number): { ref: PDFRef; m: Mat } | undefined {
  const ap = appearanceRef(store, d);
  if (!ap || !(ap.ref instanceof PDFRef)) return undefined;
  const rect = rectBox(store, d);
  let m = fitMatrix(store, ap.stream, rect);
  if (rotate && (numAt(store, d, "F") ?? 0) & F_NOROTATE) {
    const t = (rotate * Math.PI) / 180;
    const c = Math.round(Math.cos(t));
    const s = Math.round(Math.sin(t));
    const x = rect[0];
    const y = rect[3];
    m = mul(m, [c, s, -s, c, x - c * x + s * y, y - s * x - c * y]);
  }
  return { ref: ap.ref, m };
}

export function annotAppearances(store: Store, page: number, ids: string[]): { ref: PDFRef; m: Mat }[] {
  const { rotate } = pageView(store, store.page(page));
  const want = new Set(ids);
  const out: { ref: PDFRef; m: Mat }[] = [];
  for (const e of annotEntries(store, page)) {
    const parent = e.dict.get(N("IRT"));
    if (!want.has(e.id) && !(parent && want.has(parent.toString()) && isReplaceChild(store, e.dict))) continue;
    const p = placement(store, e.dict, rotate);
    if (p) out.push(p);
  }
  return out;
}

/** 把若干外观按各自的摆放矩阵画进页面内容末尾 */
export function paintAppearances(store: Store, fonts: FontCache, page: number, draws: { ref: PDFRef; m: Mat }[]) {
  if (!draws.length) return;
  const edit = new PageEdit(store, interpret(store, fonts, page));
  for (const { ref, m } of draws) {
    const form = store.ctx.lookup(ref) as PDFStream;
    let use = ref;
    if (nameAt(store, form.dict, "Subtype") !== "Form") {
      const copy = deepClone(form);
      copy.dict.set(N("Subtype"), N("Form"));
      use = store.create(copy);
    }
    edit.append(`q ${m.map(fmt6).join(" ")} cm /${edit.resource(0, "XObject", "PeAp", use)} Do Q`);
  }
  edit.commit();
}

export async function flattenAnnots(store: Store, fonts: FontCache, page: number, text?: Fonts): Promise<number> {
  const picked = annotEntries(store, page).filter(({ dict }) => {
    const sub = nameAt(store, dict, "Subtype");
    if (sub === "Widget" || sub === "Popup" || sub === "Link" || sub === "Redact") return false;
    return !((numAt(store, dict, "F") ?? 0) & (F_HIDDEN | F_NOVIEW));
  });
  if (!picked.length) return 0;
  const { rotate } = pageView(store, store.page(page));
  const targets = resolveAnnots(
    store,
    page,
    picked.map((e) => e.id),
  );
  const done: { id: string; ref: PDFRef }[] = [];
  const draws: { ref: PDFRef; m: Mat }[] = [];
  for (const t of targets) {
    let d = store.ctx.lookup(t.ref, PDFDict);
    if (!appearanceRef(store, d) && canRegenerate(store, d, typeOf(store, d))) {
      await regenerate(envFor(store, page, text), t.ref);
      d = store.ctx.lookup(t.ref, PDFDict);
    }
    const p = placement(store, d, rotate);
    // 没有外观又生成不出来的保留原样，免得内容凭空消失
    if (!p) continue;
    draws.push(p);
    done.push(t);
  }
  if (!draws.length) return 0;
  paintAppearances(store, fonts, page, draws);
  removeAnnots(
    store,
    page,
    done.map((t) => t.ref.toString()),
  );
  return done.length;
}
