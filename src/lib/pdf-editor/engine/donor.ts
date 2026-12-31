import {
  PDFArray,
  type PDFContext,
  type PDFDict,
  PDFHexString,
  type PDFObject,
  PDFRawStream,
  type PDFRef,
} from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import type * as HB from "harfbuzzjs";
import { N } from "./pdfobj";
import type { Store } from "./store";

/** 供体字体：原文档字体缺字、或用户主动换字体时使用。 */
export interface Family {
  id: string;
  label: string;
  cjk: boolean;
  serif?: boolean;
  mono?: boolean;
  local?: boolean;
  /** [常规, 粗体, 斜体, 粗斜体]；同一文件出现两次表示用可变字体的 wght 轴区分 */
  files: [string, string?, string?, string?];
  variable?: boolean;
  /** 文档里叫这些名字的字体与它同款（或字宽一致），加粗、变斜时可以直接换过来。名字已去掉空格和下划线 */
  twins?: RegExp;
}

export const SOURCE_HAN_SANS = /^(NotoSans(SC|CJK)|SourceHanSans|思源黑体)/i;
export const SOURCE_HAN_SERIF = /^(NotoSerif(SC|CJK)|SourceHanSerif|思源宋体)/i;
/** 三款西文字体：文件不同（开放许可版或系统自带的原版），字宽相同，同款规则共用 */
export const ARIAL_LIKE =
  /^(Arimo|Arial(?!Narrow|Black|Unicode)|Helvetica(?!Neue)|LiberationSans(?!Narrow)|NimbusSan)/i;
export const TIMES_LIKE = /^(Tinos|Times|LiberationSerif|NimbusRom)/i;
export const COURIER_LIKE = /^(Cousine|Courier|LiberationMono|NimbusMon)/i;

export const FAMILIES: Family[] = [
  {
    id: "sans-sc",
    label: "思源黑体",
    cjk: true,
    files: ["NotoSansSC-400.ttf", "NotoSansSC-700.ttf"],
    twins: SOURCE_HAN_SANS,
  },
  {
    id: "serif-sc",
    label: "思源宋体",
    cjk: true,
    serif: true,
    files: ["NotoSerifSC-400.ttf", "NotoSerifSC-700.ttf"],
    twins: SOURCE_HAN_SERIF,
  },
  {
    id: "arimo",
    label: "Arimo",
    cjk: false,
    files: ["Arimo.ttf", "Arimo.ttf", "Arimo-Italic.ttf", "Arimo-Italic.ttf"],
    variable: true,
    twins: ARIAL_LIKE,
  },
  {
    id: "tinos",
    label: "Tinos",
    cjk: false,
    serif: true,
    files: ["Tinos-Regular.ttf", "Tinos-Bold.ttf", "Tinos-Italic.ttf", "Tinos-BoldItalic.ttf"],
    twins: TIMES_LIKE,
  },
  {
    id: "cousine",
    label: "Cousine",
    cjk: false,
    mono: true,
    files: ["Cousine-Regular.ttf", "Cousine-Bold.ttf", "Cousine-Italic.ttf", "Cousine-BoldItalic.ttf"],
    twins: COURIER_LIKE,
  },
];

export interface Shaped {
  gid: number;
  cluster: number;
  adv: number;
  dx: number;
  dy: number;
}

interface FontFile {
  bytes: Uint8Array;
  index: number;
  face: HB.Face;
  cover: Set<number>;
  cff: boolean;
  name: string;
  sub?: Subsetter;
}

export class Face {
  readonly id: string;
  readonly family: Family;
  readonly file: FontFile;
  readonly font: HB.Font;
  readonly wght: number | null;
  readonly bold: boolean;
  readonly synBold: boolean;
  readonly synItalic: boolean;
  readonly upem: number;
  private cache = new Map<string, Shaped[]>();
  constructor(
    id: string,
    family: Family,
    file: FontFile,
    wght: number | null,
    bold: boolean,
    synBold: boolean,
    synItalic: boolean,
  ) {
    this.id = id;
    this.family = family;
    this.file = file;
    this.wght = wght;
    this.bold = bold;
    this.synBold = synBold;
    this.synItalic = synItalic;
    this.font = new hb.Font(file.face);
    if (wght) this.font.setVariations([new hb.Variation("wght", wght)]);
    this.upem = file.face.upem;
  }
  has(cp: number) {
    return this.file.cover.has(cp);
  }
  shape(text: string): Shaped[] {
    const hit = this.cache.get(text);
    if (hit) return hit;
    const b = new hb.Buffer();
    b.addText(text);
    b.guessSegmentProperties();
    hb.shape(this.font, b);
    const out = b.getGlyphInfosAndPositions().map((g) => ({
      gid: g.codepoint,
      cluster: g.cluster,
      adv: (g.xAdvance ?? 0) / this.upem,
      dx: (g.xOffset ?? 0) / this.upem,
      dy: (g.yOffset ?? 0) / this.upem,
    }));
    if (this.cache.size > 4000) this.cache.clear();
    this.cache.set(text, out);
    return out;
  }
  subset(gids: Iterable<number>): Uint8Array {
    return (this.file.sub ??= new Subsetter(this.file.bytes, this.file.index)).run(gids, this.wght);
  }
}

/** 整形库自带 wasm，浏览器里由 Worker 从 public/noprecache 加载后传进来，不经过打包器 */
let hb: typeof HB;
let subsetModule: WebAssembly.Module;
const tag4 = (s: string) =>
  ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;

/** 每个字体文件独占一个 hb-subset 实例：它的线性内存上限约 65 MB，混用会把大字体挤爆。 */
class Subsetter {
  private ex: Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory };
  private face: number;
  constructor(bytes: Uint8Array, index: number) {
    this.ex = new WebAssembly.Instance(subsetModule, {}).exports as never;
    this.ex._initialize?.();
    const p = this.ex.malloc(bytes.length);
    if (!p) throw new Error("字体过大，无法子集化");
    new Uint8Array(this.ex.memory.buffer).set(bytes, p);
    this.face = this.ex.hb_face_create(this.ex.hb_blob_create(p, bytes.length, 2, 0, 0), index);
  }
  run(gids: Iterable<number>, wght: number | null): Uint8Array {
    const x = this.ex;
    const input = x.hb_subset_input_create_or_fail();
    // RETAIN_GIDS：字形编号不变，已写进内容流的编码在扩充子集后仍然有效
    x.hb_subset_input_set_flags(input, 0x2 | 0x40);
    const set = x.hb_subset_input_glyph_set(input);
    for (const g of gids) x.hb_set_add(set, g);
    const drop = x.hb_subset_input_set(input, 3);
    for (const t of ["GSUB", "GPOS", "GDEF", "BASE", "vhea", "vmtx", "VORG", "name", "DSIG", "Debg", "meta"])
      x.hb_set_add(drop, tag4(t));
    if (wght) x.hb_subset_input_pin_axis_location(input, this.face, tag4("wght"), wght);
    const sub = x.hb_subset_or_fail(this.face, input);
    x.hb_subset_input_destroy(input);
    if (!sub) throw new Error("字体子集化失败");
    const blob = x.hb_face_reference_blob(sub);
    const lp = x.malloc(4);
    const dp = x.hb_blob_get_data(blob, lp);
    const len = new DataView(x.memory.buffer).getUint32(lp, true);
    const out = new Uint8Array(x.memory.buffer).slice(dp, dp + len);
    x.free(lp);
    x.hb_blob_destroy(blob);
    x.hb_face_destroy(sub);
    if (len < 100) throw new Error("字体子集化结果异常");
    return out;
  }
}

export interface DonorDeps {
  harfbuzz: typeof HB;
  /** 读取编辑器字体目录下的文件 */
  font(name: string): Promise<Uint8Array>;
  subsetWasm: WebAssembly.Module;
  /** 换掉默认的供体字体。前两款必须是黑体 sans-sc、宋体 serif-sc：缺中文字形时按这两个 id 找 */
  families?: Family[];
}

export class DonorLib {
  families: Family[];
  private files = new Map<string, FontFile>();
  private faces = new Map<string, Face>();
  private localBytes = new Map<string, { bytes: Uint8Array; index: number }>();
  private deps: DonorDeps;
  constructor(deps: DonorDeps) {
    this.deps = deps;
    this.families = [...(deps.families ?? FAMILIES)];
    hb = deps.harfbuzz;
    subsetModule = deps.subsetWasm;
  }

  family(id: string) {
    return this.families.find((f) => f.id === id);
  }

  private static slot(f: Family, bold: boolean, italic: boolean) {
    const want = (bold ? 1 : 0) + (italic ? 2 : 0);
    for (const s of [want, italic ? 2 : 0, bold ? 1 : 0, 0]) if (f.files[s]) return s;
    return 0;
  }

  async load(id: string, bold: boolean, italic: boolean): Promise<Face> {
    const f = this.family(id) ?? this.families[0];
    const slot = DonorLib.slot(f, bold, italic);
    const name = f.files[slot]!;
    if (!this.files.has(name)) {
      const loc = this.localBytes.get(name);
      const bytes = loc?.bytes ?? (await this.deps.font(name));
      const face = new hb.Face(new hb.Blob(bytes), loc?.index ?? 0);
      const cff = !!face.referenceTable("CFF ");
      this.files.set(name, {
        bytes,
        index: loc?.index ?? 0,
        face,
        cover: new Set(face.collectUnicodes()),
        cff,
        name: psName(face) ?? name.replace(/\.\w+$/, ""),
      });
    }
    return this.face(f.id, bold, italic)!;
  }

  /** 已加载的字体面；未加载返回 undefined。 */
  face(id: string, bold: boolean, italic: boolean): Face | undefined {
    const f = this.family(id) ?? this.families[0];
    const slot = DonorLib.slot(f, bold, italic);
    const file = this.files.get(f.files[slot]!);
    if (!file) return undefined;
    const wght = f.variable ? (bold ? 700 : 400) : null;
    const fid = `${f.files[slot]}@${wght ?? "s"}`;
    const key = `${fid}/${bold}/${italic}`;
    let face = this.faces.get(key);
    if (!face) {
      face = new Face(fid, f, file, wght, bold, bold && !f.variable && !(slot & 1), italic && !(slot & 2));
      this.faces.set(key, face);
    }
    return face;
  }

  /** 注册一款本机字体（Local Font Access API 或用户选的文件）。 */
  addLocal(label: string, bytes: Uint8Array, postscript?: string): Family {
    const id = `local:${postscript ?? label}`;
    const known = this.family(id);
    if (known) return known;
    let index = 0;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const isTtc = v.getUint32(0) === tag4("ttcf");
    if (isTtc && postscript) {
      for (let i = 0; i < v.getUint32(8); i++)
        if (psName(new hb.Face(new hb.Blob(bytes), i)) === postscript) {
          index = i;
          break;
        }
    }
    const probe = new hb.Face(new hb.Blob(bytes), index);
    if (!probe.referenceTable("glyf") && !probe.referenceTable("CFF ")) throw new Error("不支持这种字体格式");
    const cover = new Set(probe.collectUnicodes());
    this.localBytes.set(id, { bytes, index });
    const f: Family = { id, label, cjk: cover.has(0x4e2d), files: [id], local: true };
    this.families.push(f);
    return f;
  }
}

function psName(face: HB.Face): string | undefined {
  const t = face.referenceTable("name");
  if (!t) return undefined;
  const v = new DataView(t.buffer, t.byteOffset, t.length);
  const n = v.getUint16(2);
  const so = v.getUint16(4);
  for (let i = 0; i < n; i++) {
    const o = 6 + i * 12;
    if (v.getUint16(o + 6) !== 6) continue;
    const plat = v.getUint16(o);
    const len = v.getUint16(o + 8);
    const at = so + v.getUint16(o + 10);
    let s = "";
    if (plat === 1) for (let k = 0; k < len; k++) s += String.fromCharCode(t[at + k]);
    else for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(v.getUint16(at + k));
    return s.replace(/[^\w-]/g, "");
  }
  return undefined;
}

/**
 * 写进 PDF 的字体名。可变字体和由它裁出的静态字重，name 表里都还是默认实例的名字
 * （思源黑体是 NotoSansSC-Thin），照抄会让别的阅读器把常规、粗体都显示成 Thin，这里按实际字重重写。
 * 其余静态字体（Tinos、微软雅黑……）的名字本来就对。
 */
function fontName(face: Face): string {
  const { name } = face.file;
  if (face.family.local || (!face.family.variable && !/-(Thin|ExtraLight)$/.test(name))) return name;
  const stem = name.replace(/-(Thin|ExtraLight|Light|Regular|Medium|Bold|Italic|BoldItalic)$/, "");
  const italic = /Italic/.test(name);
  const bold = face.bold && !face.synBold;
  return `${stem}-${bold ? (italic ? "BoldItalic" : "Bold") : italic ? "Italic" : "Regular"}`;
}

/** 生成一套 Type0 字体对象，顺序：[type0, cidfont, descriptor, fontfile, tounicode] */
export function fontObjects(
  ctx: PDFContext,
  face: Face,
  gids: Map<number, string>,
  refs: PDFRef[],
  compress: boolean,
): PDFObject[] {
  const [, cid, desc, file, tou] = refs;
  const bytes = face.subset(gids.keys());
  const f = face.file;
  const os2 = f.face.referenceTable("OS/2");
  const hhea = f.face.referenceTable("hhea");
  const em = (v: number) => Math.round((v * 1000) / face.upem);
  const hv = hhea && new DataView(hhea.buffer, hhea.byteOffset);
  const asc = hv ? em(hv.getInt16(4)) : 900;
  const dsc = hv ? em(hv.getInt16(6)) : -200;
  const cap = os2 && os2.length > 90 ? em(new DataView(os2.buffer, os2.byteOffset).getInt16(88)) : 700;
  const list = [...gids.keys()].sort((a, b) => a - b);
  const w = PDFArray.withContext(ctx);
  for (let i = 0; i < list.length; ) {
    const ws: number[] = [];
    const s = i;
    // 用整数字宽：小数会被 PDFium 截断，排版时按同样的整数推算笔位
    do ws.push(Math.round((face.font.glyphHAdvance(list[i]) * 1000) / face.upem));
    while (++i < list.length && list[i] === list[i - 1] + 1);
    w.push(ctx.obj(list[s]));
    w.push(ctx.obj(ws));
  }
  const base = `${subsetTag(face.id)}+${fontName(face)}`;
  const stream = (b: Uint8Array, d: Record<string, string | number>) =>
    compress
      ? PDFRawStream.of(ctx.obj({ ...d, Filter: "FlateDecode" }) as PDFDict, zlibSync(b, { level: 1 }))
      : PDFRawStream.of(ctx.obj(d) as PDFDict, b);
  const type0 = ctx.obj({
    Type: "Font",
    Subtype: "Type0",
    BaseFont: base,
    Encoding: "Identity-H",
    DescendantFonts: [cid],
    ToUnicode: tou,
  });
  const cidDict = ctx.obj({
    Type: "Font",
    Subtype: f.cff ? "CIDFontType0" : "CIDFontType2",
    BaseFont: base,
    FontDescriptor: desc,
    DW: 1000,
    ...(f.cff ? {} : { CIDToGIDMap: "Identity" }),
  }) as PDFDict;
  cidDict.set(N("W"), w);
  const si = ctx.obj({ Supplement: 0 }) as PDFDict;
  si.set(N("Registry"), PDFHexString.of("41646F6265"));
  si.set(N("Ordering"), PDFHexString.of("4964656E74697479"));
  cidDict.set(N("CIDSystemInfo"), si);
  const flags =
    (face.family.mono ? 1 : 0) |
    (face.family.serif ? 2 : 0) |
    4 |
    (/Italic/.test(f.name) ? 64 : 0) |
    (face.bold ? 0x40000 : 0);
  const descDict = ctx.obj({
    Type: "FontDescriptor",
    FontName: base,
    Flags: flags,
    FontBBox: [-200, dsc, 1200, asc],
    ItalicAngle: /Italic/.test(f.name) ? -12 : 0,
    Ascent: asc,
    Descent: dsc,
    CapHeight: cap || 700,
    StemV: face.bold ? 140 : 80,
    [f.cff ? "FontFile3" : "FontFile2"]: file,
  });
  const fileObj = stream(bytes, f.cff ? { Subtype: "OpenType" } : { Length1: bytes.length });
  return [type0, cidDict, descDict, fileObj, stream(new TextEncoder().encode(toUnicode(gids)), {})];
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
function toUnicode(gids: Map<number, string>): string {
  const rows = [...gids]
    .filter(([, t]) => t)
    .map(([g, t]) => `<${hex4(g)}> <${[...Array(t.length)].map((_, i) => hex4(t.charCodeAt(i))).join("")}>`);
  let s =
    "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
    "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n";
  for (let i = 0; i < rows.length; i += 100) {
    const c = rows.slice(i, i + 100);
    s += `${c.length} beginbfchar\n${c.join("\n")}\nendbfchar\n`;
  }
  return `${s}endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
}
function subsetTag(id: string) {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  let s = "";
  for (let i = 0; i < 6; i++) {
    s += String.fromCharCode(65 + (h % 26));
    h = Math.floor(h / 26) + 17 * (i + 1);
  }
  return s;
}

/** 每款供体字体在文档里只嵌一份，随用随扩充。 */
export class DonorEmbeds {
  private refs = new Map<string, PDFRef[]>();
  /** ToUnicode 对象的每个版本 → 该版本包含的字形。撤销把旧对象放回去后，这里自然读到旧集合。 */
  private present = new WeakMap<PDFObject, Map<number, string>>();
  private store: Store;
  private onChange: (r: PDFRef) => void;
  constructor(store: Store, onChange: (r: PDFRef) => void) {
    this.store = store;
    this.onChange = onChange;
  }

  use(face: Face, need: Map<number, string>): PDFRef {
    const { store } = this;
    let refs = this.refs.get(face.id);
    if (!refs) this.refs.set(face.id, (refs = Array.from({ length: 5 }, () => store.ctx.nextRef())));
    const tou = store.ctx.lookup(refs[4]);
    const cur = tou && this.present.get(tou);
    if (cur && [...need.keys()].every((g) => cur.has(g))) return refs[0];
    const gids = new Map([...(cur ?? []), ...need]);
    fontObjects(store.ctx, face, gids, refs, true).forEach((o, i) => {
      if (cur && (i === 0 || i === 2)) return;
      store.replace(refs![i], o);
    });
    this.present.set(store.ctx.lookup(refs[4])!, gids);
    this.onChange(refs[0]);
    return refs[0];
  }
}
