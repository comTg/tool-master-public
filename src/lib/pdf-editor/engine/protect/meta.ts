import {
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFHexString,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from "@cantoo/pdf-lib";
import type { Args, MetaReport } from "../../protocol";
import { annotEntries, removeAnnots } from "../annots";
import { N, concat, nameOf, reachable, textOf } from "../pdfobj";
import type { Store } from "../store";
import { randomHex } from "./write";

/** 算作「批注」的标记类型。Widget、Link 是功能件，Redact 是尚未应用的涂黑标记，删掉会让人误以为已经涂黑 */
const COMMENTS = new Set([
  "Text",
  "FreeText",
  "Line",
  "Square",
  "Circle",
  "Polygon",
  "PolyLine",
  "Highlight",
  "Underline",
  "Squiggly",
  "StrikeOut",
  "Caret",
  "Stamp",
  "Ink",
  "Sound",
]);

const dictOfStream = (o: PDFObject | undefined) =>
  o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : undefined;
const at = (ctx: PDFContext, d: PDFDict | undefined, k: string) => ctx.lookup(d?.get(N(k)));
const dictAt = (ctx: PDFContext, d: PDFDict | undefined, k: string) => dictOfStream(at(ctx, d, k));

const isScript = (ctx: PDFContext, v: PDFObject | undefined) => {
  const d = ctx.lookup(v);
  return d instanceof PDFDict && (nameOf(at(ctx, d, "S")) === "JavaScript" || d.has(N("JS")));
};
const isFileSpec = (d: PDFDict) => d.has(N("EF"));

/** 遍历一个间接对象里的所有直接字典（不跨引用） */
function* dicts(o: PDFObject): Generator<PDFDict> {
  if (o instanceof PDFStream) yield* dicts(o.dict);
  else if (o instanceof PDFDict) {
    yield o;
    for (const v of o.values()) if (v instanceof PDFDict || v instanceof PDFArray) yield* dicts(v);
  } else if (o instanceof PDFArray) {
    for (const v of o.asArray()) if (v instanceof PDFDict || v instanceof PDFArray) yield* dicts(v);
  }
}

const live = (store: Store) => reachable(store.ctx, [store.ctx.trailerInfo.Root]);

// ---------------------------------------------------------------- JPEG 内嵌元数据

/** EXIF / XMP（APP1）、Photoshop IPTC（APP13）、注释。阅读器渲染 PDF 时不看它们 */
const JPEG_META = new Set([0xe1, 0xed, 0xfe]);

/** 去掉元数据段后的 JPEG；没有可去的返回 null */
export function stripJpeg(b: Uint8Array): Uint8Array | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let p = 2;
  let cut = false;
  while (p + 3 < b.length && b[p] === 0xff) {
    const marker = b[p + 1];
    if (marker === 0xff) {
      p++;
      continue;
    }
    if (marker === 0xda) break;
    const end = p + 2 + ((b[p + 2] << 8) | b[p + 3]);
    if (JPEG_META.has(marker)) cut = true;
    else keep.push(b.subarray(p, end));
    p = end;
  }
  if (!cut) return null;
  keep.push(b.subarray(p));
  return concat(keep);
}

function jpegOf(ctx: PDFContext, o: PDFObject): Uint8Array | null {
  if (!(o instanceof PDFRawStream) || nameOf(at(ctx, o.dict, "Subtype")) !== "Image") return null;
  let f = at(ctx, o.dict, "Filter");
  if (f instanceof PDFArray && f.size() === 1) f = ctx.lookup(f.get(0));
  return nameOf(f) === "DCTDecode" ? stripJpeg(o.contents) : null;
}

// ---------------------------------------------------------------- 批注与图层

interface PageAnnot {
  page: number;
  id: string;
  subtype: string;
  dict: PDFDict;
}

function* pageAnnots(store: Store): Generator<PageAnnot> {
  for (let page = 0; page < store.pageRefs.length; page++) {
    for (const { id, dict } of annotEntries(store, page))
      yield { page, id, dict, subtype: nameOf(at(store.ctx, dict, "Subtype")) ?? "" };
  }
}

/** 默认配置下不可见的可选内容组数量 */
export function hiddenLayers(store: Store): number {
  const { ctx } = store;
  const oc = dictAt(ctx, store.root, "OCProperties");
  const all = at(ctx, oc, "OCGs");
  if (!(all instanceof PDFArray)) return 0;
  const d = dictAt(ctx, oc, "D");
  const list = (k: string) => {
    const a = at(ctx, d, k);
    return new Set<PDFObject>(a instanceof PDFArray ? a.asArray() : []);
  };
  const off = list("OFF");
  const on = list("ON");
  const base = nameOf(at(ctx, d, "BaseState")) === "OFF";
  return all.asArray().filter((g) => (base ? !on.has(g) : off.has(g))).length;
}

function hasScriptXfa(store: Store): boolean {
  const { ctx } = store;
  const x = at(ctx, dictAt(ctx, store.root, "AcroForm"), "XFA");
  if (!x) return false;
  const parts = x instanceof PDFArray ? x.asArray().map((v) => ctx.lookup(v)) : [x];
  return parts.some(
    (s) => s instanceof PDFRawStream && /<script[\s>]/.test(new TextDecoder("latin1").decode(decode(s))),
  );
}

function decode(s: PDFRawStream): Uint8Array {
  try {
    return s.dict.has(N("Filter")) ? decodePDFRawStream(s).decode() : s.contents;
  } catch {
    return new Uint8Array(0);
  }
}

// ---------------------------------------------------------------- 清单

export function inspectMeta(store: Store): MetaReport {
  const { ctx } = store;
  const report: MetaReport = {
    info: {},
    xmp: false,
    attachments: 0,
    scripts: 0,
    thumbnails: 0,
    privateData: 0,
    hiddenLayers: hiddenLayers(store),
    comments: 0,
  };
  const info = ctx.lookup(ctx.trailerInfo.Info);
  if (info instanceof PDFDict) {
    for (const [k, v] of info.entries()) {
      const o = ctx.lookup(v);
      const s = textOf(o) ?? nameOf(o) ?? o?.toString() ?? "";
      if (s) report.info[k.decodeText()] = s;
    }
  }
  const scripts = new Set<PDFObject>();
  const files = new Set<PDFDict>();
  for (const ref of live(store)) {
    const o = ctx.lookup(ref)!;
    if (jpegOf(ctx, o)) report.privateData++;
    for (const d of dicts(o)) {
      if (d.has(N("Metadata"))) report.xmp = true;
      if (d.has(N("Thumb"))) report.thumbnails++;
      for (const k of ["PieceInfo", "SpiderInfo", "XFA"]) if (d.has(N(k))) report.privateData++;
      if (isScript(ctx, d)) scripts.add(d);
      if (isFileSpec(d)) files.add(d);
    }
  }
  report.scripts = scripts.size + (hasScriptXfa(store) ? 1 : 0);
  report.attachments = files.size;
  for (const { subtype, dict } of pageAnnots(store)) {
    // 「替换文本」一组两个批注，只算一条
    if (COMMENTS.has(subtype) && nameOf(at(ctx, dict, "RT")) !== "Group") report.comments++;
    if (subtype === "FileAttachment" && !isFileSpec(dictAt(ctx, dict, "FS") ?? dict)) report.attachments++;
  }
  return report;
}

// ---------------------------------------------------------------- 清理

export type CleanFlags = Args<"metaClean">;

/** 删批注。结构树等处可能还引用着它们，所以对象本身也要清空，否则内容照样被写出 */
function dropAnnots(store: Store, match: (a: PageAnnot) => boolean) {
  const byPage = new Map<number, string[]>();
  for (const a of pageAnnots(store)) {
    if (!match(a)) continue;
    byPage.set(a.page, [...(byPage.get(a.page) ?? []), a.id]);
  }
  for (const [page, ids] of byPage) {
    const before = annotEntries(store, page);
    removeAnnots(store, page, ids);
    const left = new Set(annotEntries(store, page).map((e) => e.id));
    // 回复和弹窗是跟着删掉的，一并算进来
    for (const e of before) if (e.ref && !left.has(e.ref.toString())) store.replace(e.ref, store.ctx.obj({}));
  }
}

/**
 * 按标志清理。info 同时管所有看不见的数据（XMP、缩略图、私有数据、图片里的 EXIF、文件 ID）；
 * 隐藏图层由调用方先行处理。必须在事务内调用。
 */
export function cleanMeta(store: Store, flags: CleanFlags) {
  const { ctx } = store;
  // 没有主批注的弹窗一起清掉
  if (flags.comments)
    dropAnnots(store, (a) => COMMENTS.has(a.subtype) || (a.subtype === "Popup" && !a.dict.has(N("Parent"))));
  if (flags.attachments) dropAnnots(store, (a) => a.subtype === "FileAttachment");

  const rootRef = ctx.trailerInfo.Root as PDFRef;
  if (flags.attachments || flags.scripts) {
    const names = at(ctx, store.root, "Names");
    if (names instanceof PDFDict) {
      const own = store.mutableSub(store.mutate<PDFDict>(rootRef), "Names");
      if (flags.attachments) own.delete(N("EmbeddedFiles"));
      if (flags.scripts) own.delete(N("JavaScript"));
    }
    if (flags.attachments && store.root.has(N("Collection"))) store.mutate<PDFDict>(rootRef).delete(N("Collection"));
  }
  if (flags.scripts && hasScriptXfa(store)) {
    const acro = store.mutableSub(store.mutate<PDFDict>(rootRef), "AcroForm");
    acro.delete(N("XFA"));
  }

  /** 对一个字典做清理；apply 为 false 时只回答「有没有要改的」 */
  const scrub = (d: PDFDict, apply: boolean): boolean => {
    let dirty = false;
    const drop = (k: string) => {
      if (!d.has(N(k))) return;
      dirty = true;
      if (apply) d.delete(N(k));
    };
    if (flags.info)
      for (const k of ["Metadata", "Thumb", "PieceInfo", "SpiderInfo", "LastModified", "XFA", "NeedsRendering"])
        drop(k);
    if (flags.attachments) {
      drop("AF");
      if (isFileSpec(d)) {
        dirty = true;
        // 文件名和说明同样是内容
        if (apply) for (const k of d.keys()) d.delete(k);
      }
    }
    if (flags.scripts) {
      for (const k of ["A", "PA", "OpenAction"]) if (isScript(ctx, d.get(N(k)))) drop(k);
      if (d.has(N("CO")) && d.has(N("Fields"))) drop("CO");
      const next = at(ctx, d, "Next");
      if (d.has(N("S"))) {
        if (isScript(ctx, next)) drop("Next");
        else if (next instanceof PDFArray && next.asArray().some((v) => isScript(ctx, v))) {
          dirty = true;
          if (apply) d.set(N("Next"), ctx.obj(next.asArray().filter((v) => !isScript(ctx, v)) as unknown as []));
        }
      }
      const aa = at(ctx, d, "AA");
      if (aa instanceof PDFDict && aa.values().some((v) => isScript(ctx, v))) {
        dirty = true;
        if (apply) {
          const own = store.mutableSub(d, "AA");
          for (const [k, v] of own.entries()) if (isScript(ctx, v)) own.delete(k);
          if (!own.keys().length) d.delete(N("AA"));
        }
      }
      // 动作对象本身也清掉：别处（名称树、结构树）可能还引用着
      if (isScript(ctx, d)) {
        dirty = true;
        if (apply) for (const k of d.keys()) d.delete(k);
      }
    }
    return dirty;
  };

  for (const ref of live(store)) {
    let o = ctx.lookup(ref);
    if (!o) continue;
    const jpeg = flags.info ? jpegOf(ctx, o) : null;
    if (jpeg) store.replace(ref, (o = PDFRawStream.of((o as PDFRawStream).dict.clone() as PDFDict, jpeg)));
    // 先改引用方再清动作对象，否则引用方认不出它曾是脚本
    if (flags.scripts && o instanceof PDFDict && isScript(ctx, o)) continue;
    if ([...dicts(o)].some((d) => scrub(d, false))) for (const d of dicts(store.mutate(ref))) scrub(d, true);
  }

  if (flags.scripts) {
    for (const ref of live(store)) {
      const o = ctx.lookup(ref);
      if (o instanceof PDFDict && isScript(ctx, o)) store.replace(ref, ctx.obj({}));
    }
  }

  if (flags.info) {
    const info = ctx.trailerInfo.Info;
    if (info instanceof PDFRef && ctx.lookup(info)) store.replace(info, ctx.obj({}));
    // trailer 不受事务管理，新 ID 撤销后也保留；它只是文件标识
    const id = randomHex();
    ctx.trailerInfo.ID = ctx.obj([PDFHexString.of(id), PDFHexString.of(id)]);
  }
  store.touchPage("all");
}
