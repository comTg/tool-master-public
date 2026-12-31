import { PDFArray, type PDFContext, PDFDict, type PDFObject, PDFRef, PDFStream } from "@cantoo/pdf-lib";
import { Font as AfmFont, Encodings, type IFontNames } from "@cantoo/pdf-lib/standard-fonts";
import glyphList from "./glyphlist.json" with { type: "json" };
import { Lexer, type Tok } from "./lexer";
import { N, matOf, nameOf, numOf, numsOf, streamBytes } from "./pdfobj";

const AGL = glyphList as Record<string, string>;

export function glyphNameToText(name: string): string {
  const base = name.split(".")[0];
  if (!base) return "";
  const hit = AGL[base];
  if (hit) return hit;
  if (base.includes("_")) return base.split("_").map(glyphNameToText).join("");
  let m = /^uni((?:[0-9A-F]{4})+)$/.exec(base);
  if (m)
    return m[1]
      .match(/.{4}/g)!
      .map((h) => String.fromCharCode(Number.parseInt(h, 16)))
      .join("");
  m = /^u([0-9A-F]{4,6})$/.exec(base);
  if (m) return String.fromCodePoint(Math.min(Number.parseInt(m[1], 16), 0x10ffff));
  return "";
}

const STD_HIGH: Record<number, string> = Object.fromEntries(
  (
    "161 exclamdown 162 cent 163 sterling 164 fraction 165 yen 166 florin 167 section 168 currency 169 quotesingle " +
    "170 quotedblleft 171 guillemotleft 172 guilsinglleft 173 guilsinglright 174 fi 175 fl 177 endash 178 dagger " +
    "179 daggerdbl 180 periodcentered 182 paragraph 183 bullet 184 quotesinglbase 185 quotedblbase 186 quotedblright " +
    "187 guillemotright 188 ellipsis 189 perthousand 191 questiondown 193 grave 194 acute 195 circumflex 196 tilde " +
    "197 macron 198 breve 199 dotaccent 200 dieresis 202 ring 203 cedilla 205 hungarumlaut 206 ogonek 207 caron " +
    "208 emdash 225 AE 227 ordfeminine 232 Lslash 233 Oslash 234 OE 235 ordmasculine 241 ae 245 dotlessi 248 lslash " +
    "249 oslash 250 oe 251 germandbls"
  )
    .split(" ")
    .reduce<[string, string][]>((a, v, i, s) => (i % 2 ? a : [...a, [v, s[i + 1]]]), []),
);

type Table = { uni: string[]; name: string[] };
const tables = new Map<string, Table>();
function encodingTable(kind: string): Table {
  const hit = tables.get(kind);
  if (hit) return hit;
  const uni: string[] = Array(256).fill("");
  const name: string[] = Array(256).fill("");
  const fill = (e: (typeof Encodings)["WinAnsi"]) => {
    for (const cp of e.supportedCodePoints) {
      const { code, name: n } = e.encodeUnicodeCodePoint(cp);
      uni[code] ||= String.fromCodePoint(cp);
      name[code] ||= n;
    }
  };
  fill(Encodings.WinAnsi);
  if (kind === "Symbol" || kind === "ZapfDingbats") {
    uni.fill("");
    name.fill("");
    fill(Encodings[kind]);
  } else if (kind === "MacRomanEncoding") {
    const dec = new TextDecoder("macintosh");
    const rev = new Map(
      Object.entries(AGL)
        .reverse()
        .map(([k, v]) => [v, k]),
    );
    for (let c = 128; c < 256; c++) {
      uni[c] = dec.decode(Uint8Array.of(c));
      name[c] = rev.get(uni[c]) ?? "";
    }
  } else if (kind === "StandardEncoding") {
    for (let c = 127; c < 256; c++) {
      name[c] = STD_HIGH[c] ?? "";
      uni[c] = AGL[name[c]] ?? "";
    }
    name[39] = "quoteright";
    uni[39] = "\u2019";
    name[96] = "quoteleft";
    uni[96] = "\u2018";
  }
  const t = { uni, name };
  tables.set(kind, t);
  return t;
}

const be = (b: Uint8Array) => {
  let v = 0;
  for (const c of b) v = v * 256 + c;
  return v;
};
const utf16be = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] * 256 + b[i + 1]);
  return b.length === 1 ? String.fromCharCode(b[0]) : s;
};

interface CMap {
  spaces: { n: number; lo: Uint8Array; hi: Uint8Array }[];
  uni: Map<number, string>;
  cid: Map<number, number>;
  cidRanges: [number, number, number][];
  vertical: boolean;
}

function parseCMap(bytes: Uint8Array): CMap {
  const m: CMap = { spaces: [], uni: new Map(), cid: new Map(), cidRanges: [], vertical: false };
  const lx = new Lexer(bytes);
  let st: Tok[] = [];
  const str = (t: Tok | undefined) => (t?.t === "str" ? t.v : new Uint8Array(0));
  for (let t = lx.next(); t; t = lx.next()) {
    if (t.t !== "op") {
      st.push(t);
      continue;
    }
    switch (t.v) {
      case "endcodespacerange":
        for (let i = 0; i + 1 < st.length; i += 2) {
          const lo = str(st[i]);
          const hi = str(st[i + 1]);
          if (lo.length) m.spaces.push({ n: lo.length, lo, hi });
        }
        break;
      case "endbfchar":
        for (let i = 0; i + 1 < st.length; i += 2) {
          const d = st[i + 1];
          m.uni.set(be(str(st[i])), d.t === "name" ? glyphNameToText(d.v) : utf16be(str(d)));
        }
        break;
      case "endbfrange":
        for (let i = 0; i + 2 < st.length; i += 3) {
          const lo = be(str(st[i]));
          const hi = Math.min(be(str(st[i + 1])), lo + 0xffff);
          const d = st[i + 2];
          if (d.t === "arr")
            d.v.forEach((x, k) => {
              if (lo + k <= hi) m.uni.set(lo + k, utf16be(str(x)));
            });
          else {
            const s = utf16be(str(d));
            if (!s) continue;
            const head = s.slice(0, -1);
            const last = s.charCodeAt(s.length - 1);
            for (let c = lo; c <= hi; c++) m.uni.set(c, head + String.fromCharCode(last + c - lo));
          }
        }
        break;
      case "endcidchar":
        for (let i = 0; i + 1 < st.length; i += 2)
          if (st[i + 1].t === "num") m.cid.set(be(str(st[i])), (st[i + 1] as { v: number }).v);
        break;
      case "endcidrange":
        for (let i = 0; i + 2 < st.length; i += 3) {
          if (st[i + 2].t === "num")
            m.cidRanges.push([be(str(st[i])), be(str(st[i + 1])), (st[i + 2] as { v: number }).v]);
        }
        break;
      case "def":
        if (st.length >= 2) {
          const k = st.at(-2)!;
          const v = st.at(-1)!;
          if (k.t === "name" && k.v === "WMode" && v.t === "num") m.vertical = v.v === 1;
        }
        break;
    }
    st = [];
  }
  return m;
}

/** 预定义 CJK 编码：不带 CMap 数据，用等价的文本编码直接换算 Unicode。 */
function legacyCodec(name: string): string | null {
  if (/^GB/.test(name)) return "gb18030";
  if (/^(B5|ETen|HKscs|ETenms|CNS)/.test(name)) return "big5";
  if (/RKSJ/.test(name)) return "shift_jis";
  if (/^(EUC-H|EUC-V)$/.test(name)) return "euc-jp";
  if (/^KSC/.test(name)) return "euc-kr";
  return null;
}

export interface GlyphCode {
  code: number;
  len: number;
}

export class PdfFont {
  readonly key: string;
  readonly dict: PDFDict;
  /** 资源字典里的原值（通常是间接引用），写回时直接引用它 */
  readonly obj: PDFObject;
  readonly type: string;
  readonly baseName: string;
  readonly subset: boolean;
  readonly embedded: boolean;
  readonly vertical: boolean;
  readonly composite: boolean;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly serif: boolean;
  readonly mono: boolean;
  readonly ascent: number;
  readonly descent: number;
  /** 文档里真实出现过的字形编码 —— 子集字体只有这些可以放心复用 */
  readonly seen = new Set<number>();
  private widths = new Map<number, number>();
  private dw = 0;
  private scale = 0.001;
  private toUni: Map<number, string>;
  private table: Table | null = null;
  private cmap: CMap | null = null;
  private wide: "identity" | "utf16" | "legacy" | "cmap" | null = null;
  private codec: string | null = null;
  private rev: Map<string, number> | null = null;
  private revSize = -1;

  constructor(ctx: PDFContext, dict: PDFDict, key: string, obj: PDFObject) {
    this.obj = obj;
    this.key = key;
    this.dict = dict;
    const get = (d: PDFDict, k: string) => ctx.lookup(d.get(N(k)));
    this.type = nameOf(get(dict, "Subtype")) ?? "Type1";
    this.composite = this.type === "Type0";
    const raw = nameOf(get(dict, "BaseFont")) ?? nameOf(get(dict, "Name")) ?? "Font";
    this.subset = /^[A-Z]{6}\+/.test(raw);
    this.baseName = raw.replace(/^[A-Z]{6}\+/, "");

    const tu = get(dict, "ToUnicode");
    const tuMap = tu instanceof PDFStream ? parseCMap(streamBytes(tu)) : null;
    this.toUni = tuMap?.uni ?? new Map();

    let desc = get(dict, "FontDescriptor") as PDFDict | undefined;
    let vertical = false;
    if (this.composite) {
      const df = ctx.lookup((get(dict, "DescendantFonts") as PDFArray | undefined)?.get(0)) as PDFDict | undefined;
      desc = df && (get(df, "FontDescriptor") as PDFDict | undefined);
      this.dw = (df && numOf(get(df, "DW"))) ?? 1000;
      const w = df && get(df, "W");
      if (w instanceof PDFArray) {
        for (let i = 0; i < w.size(); ) {
          const first = numOf(ctx.lookup(w.get(i))) ?? 0;
          const nx = ctx.lookup(w.get(i + 1));
          if (nx instanceof PDFArray) {
            nx.asArray().forEach((v, k) => this.widths.set(first + k, numOf(ctx.lookup(v)) ?? 0));
            i += 2;
          } else {
            const last = Math.min(numOf(nx) ?? first, first + 0xffff);
            const v = numOf(ctx.lookup(w.get(i + 2))) ?? 0;
            for (let c = first; c <= last; c++) this.widths.set(c, v);
            i += 3;
          }
        }
      }
      const enc = get(dict, "Encoding");
      if (enc instanceof PDFStream) {
        this.cmap = parseCMap(streamBytes(enc));
        const use = nameOf(ctx.lookup(enc.dict.get(N("UseCMap"))));
        this.wide = this.cmap.cid.size || this.cmap.cidRanges.length || !use ? "cmap" : "identity";
        vertical = this.cmap.vertical || numOf(ctx.lookup(enc.dict.get(N("WMode")))) === 1;
      } else {
        const n = nameOf(enc) ?? "Identity-H";
        vertical = /-V$/.test(n);
        this.codec = legacyCodec(n);
        this.wide = /^Identity/.test(n)
          ? "identity"
          : /^Uni.*(UCS2|UTF16)/.test(n)
            ? "utf16"
            : this.codec
              ? "legacy"
              : "identity";
      }
    } else {
      if (this.type === "Type3") this.scale = Math.abs((matOf(ctx, dict.get(N("FontMatrix"))) ?? [0.001])[0]) || 0.001;
      const flags = (desc && numOf(get(desc, "Flags"))) ?? 0;
      const enc = get(dict, "Encoding");
      let base = nameOf(enc) ?? (enc instanceof PDFDict ? nameOf(get(enc, "BaseEncoding")) : undefined);
      if (!base) {
        base = /^Symbol/.test(this.baseName)
          ? "Symbol"
          : /ZapfDingbats/.test(this.baseName)
            ? "ZapfDingbats"
            : this.type === "TrueType" || flags & 4
              ? "WinAnsiEncoding"
              : "StandardEncoding";
      }
      const t = encodingTable(base);
      this.table = { uni: [...t.uni], name: [...t.name] };
      const own =
        !nameOf(enc) && !(enc instanceof PDFDict && enc.has(N("BaseEncoding"))) && desc
          ? get(desc, "FontFile")
          : undefined;
      if (own instanceof PDFStream) {
        // 没有指定基础编码时，以字体程序内建的编码为准（TeX 符号字体常见）
        const head = new TextDecoder("latin1").decode(streamBytes(own).subarray(0, 20000)).split("eexec")[0];
        const own256 = [...head.matchAll(/dup\s+(\d+)\s*\/(\S+)\s+put/g)];
        if (own256.length) {
          this.table.uni.fill("");
          this.table.name.fill("");
        }
        for (const [, c, g] of own256)
          if (+c < 256) {
            this.table.name[+c] = g;
            this.table.uni[+c] = glyphNameToText(g);
          }
      }
      const diff = enc instanceof PDFDict ? get(enc, "Differences") : undefined;
      if (diff instanceof PDFArray) {
        let c = 0;
        for (const o of diff.asArray()) {
          const v = ctx.lookup(o);
          const n = numOf(v);
          if (n !== undefined) c = n;
          else {
            const g = nameOf(v) ?? "";
            this.table.name[c] = g;
            this.table.uni[c] = glyphNameToText(g);
            c++;
          }
        }
      }
      const ws = numsOf(ctx, dict.get(N("Widths")));
      const fc = numOf(get(dict, "FirstChar")) ?? 0;
      this.dw = (desc && numOf(get(desc, "MissingWidth"))) ?? 0;
      if (ws) ws.forEach((w, i) => this.widths.set(fc + i, w));
      else {
        const afm = AfmFont.load(standardName(this.baseName));
        for (let c = 0; c < 256; c++) {
          const w = this.table.name[c] ? afm.getWidthOfGlyph(this.table.name[c]) : undefined;
          if (w !== undefined) this.widths.set(c, w);
        }
      }
    }
    this.vertical = vertical;
    this.embedded = !!desc && ["FontFile", "FontFile2", "FontFile3"].some((k) => desc!.has(N(k)));
    const flags = (desc && numOf(get(desc, "Flags"))) ?? 0;
    const n = this.baseName;
    this.bold =
      /bold|black|heavy|semibold|demi|-medi(ital)?$|[-,]bd\b|cmbx|w[789]\b/i.test(n) ||
      !!(flags & 0x40000) ||
      ((desc && numOf(get(desc, "FontWeight"))) ?? 400) >= 600;
    this.italic =
      /italic|oblique|cmti|cmmi|[-,]it\b/i.test(n) ||
      !!(flags & 64) ||
      Math.abs((desc && numOf(get(desc, "ItalicAngle"))) ?? 0) > 4;
    this.mono = /courier|mono|consol|menlo|cmtt|code/i.test(n) || (!!(flags & 1) && !this.composite);
    this.serif =
      !this.mono &&
      (/times|serif|roman|georgia|garamond|song|ming|kai|fang|cmr|cmbx|cmti|cambria|palatino|book|minion/i.test(n)
        ? !/sans/i.test(n)
        : !!(flags & 2) && !/arial|helvet|sans|gothic|hei/i.test(n));
    const asc = (desc && numOf(get(desc, "Ascent"))) || 880;
    const dsc = (desc && numOf(get(desc, "Descent"))) || -220;
    this.ascent = Math.min(1.2, Math.max(0.6, asc / 1000));
    this.descent = Math.min(0.5, Math.max(0.1, Math.abs(dsc) / 1000));
  }

  *codes(b: Uint8Array): Generator<GlyphCode> {
    if (!this.composite) {
      for (const c of b) yield { code: c, len: 1 };
      return;
    }
    for (let i = 0; i < b.length; ) {
      let len = 2;
      if (this.wide === "legacy") {
        len =
          b[i] < 0x80 || (this.codec === "shift_jis" && b[i] >= 0xa1 && b[i] <= 0xdf)
            ? 1
            : this.codec === "gb18030" && b[i + 1] >= 0x30 && b[i + 1] <= 0x39
              ? 4
              : 2;
      } else if (this.wide === "cmap" && this.cmap!.spaces.length) {
        len =
          this.cmap!.spaces.find((s) => {
            for (let k = 0; k < s.n; k++)
              if (b[i + k] === undefined || b[i + k] < s.lo[k] || b[i + k] > s.hi[k]) return false;
            return true;
          })?.n ?? Math.min(...this.cmap!.spaces.map((s) => s.n));
      }
      if (i + len > b.length) len = b.length - i;
      yield { code: be(b.subarray(i, i + len)), len };
      i += len;
    }
  }

  private codeText(code: number, len: number): string {
    const b = this.bytes(code, len);
    return this.wide === "utf16" ? utf16be(b) : new TextDecoder(this.codec!).decode(b);
  }

  private cidOf(code: number, len = 2): number {
    switch (this.wide) {
      case "identity":
        return code;
      case "cmap": {
        const c = this.cmap!.cid.get(code);
        if (c !== undefined) return c;
        for (const [lo, hi, cid] of this.cmap!.cidRanges) if (code >= lo && code <= hi) return cid + code - lo;
        return 0;
      }
      default: {
        // Adobe-GB1/CNS1/Japan1/Korea1 的 CID 1–95 都是 ASCII，其余按默认全角
        const u = this.codeText(code, len).charCodeAt(0);
        return u >= 0x20 && u < 0x7f ? u - 0x1f : -1;
      }
    }
  }

  /** 字宽，单位 em。 */
  width(code: number, len = 2): number {
    if (!this.composite) return (this.widths.get(code) ?? this.dw) * this.scale;
    const cid = this.cidOf(code, len);
    const w = this.widths.get(cid);
    if (w !== undefined) return w / 1000;
    return (cid > 0 && this.wide === "legacy" && len === 1 ? 500 : this.dw) / 1000;
  }

  text(code: number, len = 2): string {
    const u = this.toUni.get(code);
    if (u && u !== "\0" && u !== "\ufffd" && u !== "\uffff") return u.replace(/\u00a0/g, " ");
    if (this.table) return this.table.uni[code] || "";
    if (this.wide === "utf16" || this.wide === "legacy") return this.codeText(code, len);
    return "";
  }

  bytes(code: number, len?: number): Uint8Array {
    const n = len ?? this.codeLen(code);
    const out = new Uint8Array(n);
    for (let i = n - 1; i >= 0; i--) {
      out[i] = code & 255;
      code = Math.floor(code / 256);
    }
    return out;
  }
  private codeLen(code: number) {
    if (!this.composite) return 1;
    if (this.wide === "legacy") return code < 256 ? 1 : code > 0xffff ? 4 : 2;
    return 2;
  }

  /** 字符 → 本字体编码。只返回确信有字形的编码，否则调用方改用供体字体。 */
  encode(ch: string): number | undefined {
    if (this.vertical) return undefined;
    if (!this.rev || this.revSize !== this.seen.size) {
      this.revSize = this.seen.size;
      this.rev = new Map();
      const put = (code: number) => {
        const t = this.text(code, this.codeLen(code));
        if (t && !this.rev!.has(t)) this.rev!.set(t, code);
      };
      // 优先用文档里真实画过的编码
      for (const c of this.seen) put(c);
      for (const c of this.toUni.keys()) if (this.composite || (this.widths.get(c) ?? 0) > 0) put(c);
      // 完整嵌入或标准字体：编码表里有宽度的都可用；子集字体则不能信编码表
      if (!this.subset && this.table && this.type !== "Type3" && (this.embedded || isStandard(this.baseName))) {
        for (let c = 32; c < 256; c++) if ((this.widths.get(c) ?? 0) > 0) put(c);
      }
    }
    const hit = this.rev.get(ch);
    if (hit !== undefined) return hit;
    if (this.wide === "utf16" && !this.embedded && ch.length === 1 && ch >= " ") return ch.charCodeAt(0);
    return undefined;
  }

  get label() {
    return this.baseName.replace(/(PSMT|MT|PS)$/, "").replace(/[-,](Regular|Roman)$/i, "");
  }
}

const isStandard = (n: string) => /^(Helvetica|Times|Courier|Arial|Symbol|ZapfDingbats)/.test(n);

function standardName(n: string): IFontNames {
  if (/^Symbol/.test(n)) return "Symbol";
  if (/ZapfDingbats/.test(n)) return "ZapfDingbats";
  const b = /bold/i.test(n);
  const i = /italic|oblique/i.test(n);
  if (/courier|mono/i.test(n))
    return b ? (i ? "Courier-BoldOblique" : "Courier-Bold") : i ? "Courier-Oblique" : "Courier";
  if (/times|serif|roman|georgia/i.test(n))
    return b ? (i ? "Times-BoldItalic" : "Times-Bold") : i ? "Times-Italic" : "Times-Roman";
  return b ? (i ? "Helvetica-BoldOblique" : "Helvetica-Bold") : i ? "Helvetica-Oblique" : "Helvetica";
}

/** 按间接引用缓存字体；字体字典本身不会被编辑，撤销/重做也不影响缓存。 */
export class FontCache {
  private map = new Map<string, PdfFont>();
  private ctx: PDFContext;
  constructor(ctx: PDFContext) {
    this.ctx = ctx;
  }
  get(o: PDFObject | undefined): PdfFont | null {
    const d = this.ctx.lookup(o);
    if (!(d instanceof PDFDict)) return null;
    const key = o instanceof PDFRef ? `r${o.objectNumber}` : `d${hash(d.toString())}`;
    let f = this.map.get(key);
    if (!f) {
      f = new PdfFont(this.ctx, d, key, o!);
      this.map.set(key, f);
    }
    return f;
  }
  byKey(key: string) {
    return this.map.get(key);
  }
  /** 供体字体扩充子集后，字典内容变了，需要重新读 */
  drop(ref: PDFRef) {
    this.map.delete(`r${ref.objectNumber}`);
  }
  all() {
    return [...this.map.values()];
  }
  reset() {
    this.map.clear();
  }
}

function hash(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
