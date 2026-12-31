import {
  PDFArray,
  PDFContext,
  PDFDict,
  PDFHexString,
  PDFNull,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import type { PageInfo, Rect } from "../protocol";
import { detachField } from "./annots";
import { ensureAcroForm, writableFields } from "./forms";
import { inv, rectOf } from "./geom";
import { pageView } from "./interp";
import { N, concat, deepClone, latin1, nameOf, numsOf, objBytes, textOf } from "./pdfobj";
import type { Store } from "./store";

export function pageInfos(store: Store): PageInfo[] {
  return store.pageRefs.map((ref, index) => {
    const { w, h, rotate } = pageView(store, store.ctx.lookup(ref, PDFDict));
    return { index, key: ref.toString(), w, h, rotate };
  });
}

function setKids(store: Store, refs: PDFRef[]) {
  const node = store.mutate<PDFDict>(store.pagesRef);
  node.set(N("Kids"), store.ctx.obj(refs as unknown as []));
  node.set(N("Count"), store.ctx.obj(refs.length));
  store.touchPage("all");
}

function indices(store: Store, pages: number[]): number[] {
  const n = store.pageRefs.length;
  for (const i of pages) if (!Number.isInteger(i) || i < 0 || i >= n) throw new Error(`页面 ${i + 1} 不存在`);
  return [...new Set(pages)].sort((a, b) => a - b);
}

export function rotatePages(store: Store, pages: number[], by: 90 | -90 | 180) {
  for (const i of indices(store, pages)) {
    const { rotate } = pageView(store, store.page(i));
    store.mutate<PDFDict>(store.pageRefs[i]).set(N("Rotate"), store.ctx.obj((rotate + by + 360) % 360));
    store.touchPage(i);
  }
}

/** rect 是各页当前的视图坐标；null 恢复到 MediaBox。只改显示范围，不删内容。 */
export function cropPages(store: Store, pages: number[], rect: Rect | null) {
  for (const i of indices(store, pages)) {
    const page = store.page(i);
    let box: number[] | null = null;
    if (rect) {
      const { view } = pageView(store, page);
      const r = rectOf(inv(view), rect.x, rect.y, rect.w, rect.h);
      const m = numsOf(store.ctx, page.get(N("MediaBox"))) ?? [0, 0, 612, 792];
      const x0 = Math.max(r.x, Math.min(m[0], m[2]));
      const y0 = Math.max(r.y, Math.min(m[1], m[3]));
      const x1 = Math.min(r.x + r.w, Math.max(m[0], m[2]));
      const y1 = Math.min(r.y + r.h, Math.max(m[1], m[3]));
      if (x1 - x0 < 3 || y1 - y0 < 3) throw new Error(`第 ${i + 1} 页的裁剪范围太小`);
      box = [x0, y0, x1, y1].map((v) => Math.round(v * 1000) / 1000);
    } else if (!page.has(N("CropBox"))) continue;
    const own = store.mutate<PDFDict>(store.pageRefs[i]);
    if (box) own.set(N("CropBox"), store.ctx.obj(box));
    else own.delete(N("CropBox"));
    store.touchPage(i);
  }
}

const annotList = (ctx: PDFContext, page: PDFDict): PDFObject[] => {
  const a = ctx.lookup(page.get(N("Annots")));
  return a instanceof PDFArray ? a.asArray() : [];
};
const isWidget = (ctx: PDFContext, o: PDFObject | undefined) => {
  const d = ctx.lookup(o);
  return d instanceof PDFDict && nameOf(d.get(N("Subtype"))) === "Widget";
};

export function deletePages(store: Store, pages: number[]) {
  const gone = new Set(indices(store, pages));
  if (!gone.size) return;
  const refs = store.pageRefs;
  if (gone.size >= refs.length) throw new Error("不能删除全部页面");
  const kept = new Set(
    refs.filter((_, i) => !gone.has(i)).flatMap((r) => annotList(store.ctx, store.ctx.lookup(r, PDFDict))),
  );
  // 不摘掉的话，AcroForm → 控件 → /P 会让删掉的页面整个留在导出文件里
  for (const i of gone) {
    for (const a of annotList(store.ctx, store.page(i))) {
      if (a instanceof PDFRef && !kept.has(a) && isWidget(store.ctx, a)) detachField(store, a);
    }
  }
  setKids(
    store,
    refs.filter((_, i) => !gone.has(i)),
  );
}

export function insertPage(store: Store, at: number, w?: number, h?: number) {
  const refs = [...store.pageRefs];
  const to = Math.max(0, Math.min(refs.length, at));
  const near = pageView(store, store.page(Math.min(refs.length - 1, Math.max(0, to - 1))));
  const page = store.ctx.obj({ Type: "Page", MediaBox: [0, 0, w ?? near.w, h ?? near.h], Resources: {} }) as PDFDict;
  page.set(N("Parent"), store.pagesRef);
  refs.splice(to, 0, store.create(page));
  setKids(store, refs);
}

export function movePages(store: Store, pages: number[], to: number) {
  const refs = store.pageRefs;
  const picked = new Set(indices(store, pages));
  const next = refs.filter((_, i) => !picked.has(i));
  next.splice(Math.max(0, Math.min(next.length, to)), 0, ...refs.filter((_, i) => picked.has(i)));
  if (next.some((r, i) => r !== refs[i])) setKids(store, next);
}

/** 属于字段（而不是控件外观）的键 */
const FIELD_KEYS = [
  "FT",
  "Ff",
  "T",
  "TU",
  "TM",
  "V",
  "DV",
  "DA",
  "Q",
  "DS",
  "RV",
  "Opt",
  "MaxLen",
  "I",
  "TI",
  "Lock",
  "SV",
  "Parent",
];

/** 复制出来的控件与原控件归到同一个字段下，值保持同步 */
function shareField(store: Store, orig: PDFRef, copy: PDFRef) {
  const { ctx } = store;
  const acro = ctx.lookup(store.root.get(N("AcroForm")));
  if (!(acro instanceof PDFDict)) return;
  const d = store.mutate<PDFDict>(orig);
  const c = store.mutate<PDFDict>(copy);
  const swap = (owner: PDFDict, key: string, from: PDFRef, ...to: PDFRef[]) => {
    const v = owner.get(N(key));
    const cur = ctx.lookup(v);
    if (!(cur instanceof PDFArray) || !cur.asArray().includes(from)) return;
    const arr = v instanceof PDFRef ? store.mutate<PDFArray>(v) : (v as PDFArray);
    const list = arr.asArray();
    const at = list.indexOf(from);
    arr.remove(at);
    to.forEach((r, i) => arr.insert(at + i, r));
  };
  if (!d.has(N("T"))) {
    const p = d.get(N("Parent"));
    if (p instanceof PDFRef) swap(store.mutate<PDFDict>(p), "Kids", orig, orig, copy);
    return;
  }
  const field = ctx.obj({}) as PDFDict;
  for (const k of FIELD_KEYS) {
    const v = d.get(N(k));
    if (v !== undefined) field.set(N(k), v);
    d.delete(N(k));
    c.delete(N(k));
  }
  field.set(N("Kids"), ctx.obj([orig, copy] as unknown as []));
  const ref = store.create(field);
  d.set(N("Parent"), ref);
  c.set(N("Parent"), ref);
  const up = field.get(N("Parent"));
  const writableAcro = () => {
    const v = store.root.get(N("AcroForm"));
    return v instanceof PDFRef
      ? store.mutate<PDFDict>(v)
      : (store.mutate<PDFDict>(ctx.trailerInfo.Root as PDFRef).get(N("AcroForm")) as PDFDict);
  };
  if (up instanceof PDFRef) swap(store.mutate<PDFDict>(up), "Kids", orig, ref);
  else swap(writableAcro(), "Fields", orig, ref);
  const co = ctx.lookup(acro.get(N("CO")));
  if (co instanceof PDFArray && co.asArray().includes(orig)) swap(writableAcro(), "CO", orig, ref);
}

export function duplicatePage(store: Store, i: number) {
  const { ctx } = store;
  const refs = [...store.pageRefs];
  const src = store.page(i);
  const page = deepClone(src);
  page.delete(N("StructParents"));
  page.delete(N("B"));
  const pageRef = store.create(page);

  const map = new Map<PDFRef, PDFRef>();
  const copies: PDFRef[] = [];
  for (const a of annotList(ctx, src)) {
    const d = ctx.lookup(a);
    if (!(d instanceof PDFDict)) continue;
    const c = deepClone(d);
    c.delete(N("StructParent"));
    c.set(N("P"), pageRef);
    const ref = store.create(c);
    copies.push(ref);
    if (a instanceof PDFRef) map.set(a, ref);
  }
  for (const ref of copies) {
    const d = ctx.lookup(ref, PDFDict);
    const popupChild = nameOf(d.get(N("Subtype"))) === "Popup";
    for (const k of popupChild ? ["Parent"] : ["Popup", "IRT"]) {
      const to = map.get(d.get(N(k)) as PDFRef);
      if (to) d.set(N(k), to);
    }
  }
  for (const [from, to] of map) if (isWidget(ctx, from)) shareField(store, from, to);
  if (copies.length) page.set(N("Annots"), ctx.obj(copies as unknown as []));
  else page.delete(N("Annots"));

  refs.splice(i + 1, 0, pageRef);
  setKids(store, refs);
  // 内容流和表单现在两页共用，不能再原地替换
  store.owned.clear();
}

// ---------------------------------------------------------------- 跨文档拷贝

interface Imported {
  pages: PDFRef[];
  /** 带有本次拷贝到的控件的根字段（目标引用） */
  fields: PDFRef[];
  clone: (o: PDFObject) => PDFObject;
  drain: () => void;
}

/**
 * 把 from 里的若干页拷到 into。保持共享关系、处理循环引用；
 * 指向未拷贝页面的引用写成 null，未拷贝页面上的控件从字段树里剪掉。
 */
function importPages(
  from: Store,
  picked: number[],
  into: PDFContext,
  parent: PDFRef,
  write: (ref: PDFRef, o: PDFObject) => void,
): Imported {
  const src = from.ctx;
  const map = new Map<PDFRef, PDFRef | null>();
  const queue: [PDFRef, PDFRef][] = [];
  const follow = (r: PDFRef): PDFRef | null => {
    const hit = map.get(r);
    if (hit !== undefined) return hit;
    const o = src.lookup(r);
    const type = o instanceof PDFDict ? nameOf(o.get(N("Type"))) : undefined;
    let to: PDFRef | null = null;
    if (o && type !== "Page" && type !== "Pages" && type !== "Catalog") {
      to = into.nextRef();
      queue.push([r, to]);
    }
    map.set(r, to);
    return to;
  };
  const dict = (d: PDFDict, skip?: string[]): PDFDict => {
    const out = PDFDict.withContext(into);
    for (const [k, v] of d.entries()) {
      const key = k.decodeText();
      if (skip?.includes(key)) continue;
      if (key === "Kids") {
        const a = src.lookup(v);
        if (a instanceof PDFArray) {
          const kids = PDFArray.withContext(into);
          for (const x of a.asArray()) {
            const y = clone(x);
            if (y !== PDFNull) kids.push(y);
          }
          out.set(k, kids);
          continue;
        }
      }
      out.set(k, clone(v));
    }
    return out;
  };
  const clone = (o: PDFObject): PDFObject => {
    if (o instanceof PDFRef) return follow(o) ?? PDFNull;
    if (o instanceof PDFDict) return dict(o);
    if (o instanceof PDFArray) {
      const a = PDFArray.withContext(into);
      for (const x of o.asArray()) a.push(clone(x));
      return a;
    }
    if (o instanceof PDFStream) {
      let bytes: Uint8Array;
      if (o instanceof PDFRawStream) bytes = o.contents;
      else {
        bytes = o.getContents();
        o.updateDict();
      }
      return PDFRawStream.of(dict(o.dict, ["Length"]), bytes);
    }
    return o;
  };

  const sources = picked.map((i) => from.pageRefs[i]);
  const pages = sources.map((r) => {
    const to = into.nextRef();
    map.set(r, to);
    return to;
  });
  const annots = new Set(sources.flatMap((r) => annotList(src, src.lookup(r, PDFDict))));

  // 剪枝：没有任何「拷贝页上的控件」的字段节点整枝去掉
  const roots: PDFRef[] = [];
  const acro = src.lookup(from.root.get(N("AcroForm")));
  const list = acro instanceof PDFDict ? src.lookup(acro.get(N("Fields"))) : undefined;
  const prune = (r: PDFObject, depth: number): boolean => {
    const d = src.lookup(r);
    if (!(d instanceof PDFDict) || depth > 32) return false;
    const kids = src.lookup(d.get(N("Kids")));
    let live = annots.has(r);
    if (kids instanceof PDFArray) for (const k of kids.asArray()) live = prune(k, depth + 1) || live;
    if (!live && r instanceof PDFRef) map.set(r, null);
    return live;
  };
  if (list instanceof PDFArray) for (const r of list.asArray()) if (prune(r, 0) && r instanceof PDFRef) roots.push(r);

  const drain = () => {
    for (let next = queue.pop(); next; next = queue.pop()) write(next[1], clone(src.lookup(next[0])!));
  };
  sources.forEach((r, i) => {
    const page = dict(src.lookup(r, PDFDict), ["Parent", "B", "StructParents"]);
    page.set(N("Parent"), parent);
    write(pages[i], page);
  });
  const fields = roots.map((r) => follow(r)!);
  drain();
  for (const to of pages) {
    for (const a of annotList(into, into.lookup(to, PDFDict))) {
      const d = into.lookup(a);
      if (!(d instanceof PDFDict)) continue;
      d.delete(N("StructParent"));
      d.set(N("P"), to);
    }
  }
  return { pages, fields, clone, drain };
}

export function mergePages(store: Store, other: Store, at: number) {
  const { ctx } = store;
  const all = other.pageRefs.map((_, i) => i);
  const got = importPages(other, all, ctx, store.pagesRef, (r, o) => store.replace(r, o));

  const src = other.ctx;
  const theirs = src.lookup(other.root.get(N("AcroForm")));
  if (got.fields.length && theirs instanceof PDFDict) {
    const acro = ensureAcroForm(store);
    const fields = writableFields(store, acro);
    const used = new Set(
      fields.asArray().map((r) => textOf(ctx.lookup((ctx.lookup(r) as PDFDict | undefined)?.get(N("T"))))),
    );
    const da = theirs.get(N("DA"));
    for (const ref of got.fields) {
      const d = ctx.lookup(ref, PDFDict);
      const t = textOf(ctx.lookup(d.get(N("T"))));
      // 两份文档里同名的字段本来互不相干，改名以免值被串起来
      if (t !== undefined && used.has(t)) {
        let n = 2;
        while (used.has(`${t}_${n}`)) n++;
        d.set(N("T"), PDFHexString.fromText(`${t}_${n}`));
        used.add(`${t}_${n}`);
      } else used.add(t);
      if (da && !d.has(N("DA"))) d.set(N("DA"), got.clone(da));
      fields.push(ref);
    }
    const dr = src.lookup(theirs.get(N("DR")));
    const theirFonts = dr instanceof PDFDict ? src.lookup(dr.get(N("Font"))) : undefined;
    if (theirFonts instanceof PDFDict) {
      const mine = store.mutableSub(store.mutableSub(acro, "DR"), "Font");
      for (const [k, v] of theirFonts.entries()) if (!mine.has(k)) mine.set(k, got.clone(v));
      got.drain();
    }
    if (String(src.lookup(theirs.get(N("NeedAppearances")))) === "true") acro.set(N("NeedAppearances"), ctx.obj(true));
  }

  const refs = [...store.pageRefs];
  refs.splice(Math.max(0, Math.min(refs.length, at)), 0, ...got.pages);
  setKids(store, refs);
}

/** 不经 Store 直接写出一个新文件，当前文档不受影响 */
function serialize(ctx: PDFContext, root: PDFRef, info: PDFRef | undefined): Uint8Array {
  const parts: Uint8Array[] = [latin1("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")];
  let at = parts[0].length;
  const offsets = new Map<number, number>();
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    let out = o;
    if (o instanceof PDFRawStream && !o.dict.has(N("Filter")) && o.contents.length > 128) {
      const d = deepClone(o.dict);
      d.set(N("Filter"), N("FlateDecode"));
      out = PDFRawStream.of(d, zlibSync(o.contents, { level: 6 }));
    }
    const b = objBytes(ref, out);
    parts.push(b);
    offsets.set(ref.objectNumber, at);
    at += b.length;
  }
  const size = ctx.largestObjectNumber + 1;
  let xref = `xref\n0 ${size}\n`;
  for (let n = 0; n < size; n++) {
    const o = offsets.get(n);
    xref += o === undefined ? "0000000000 65535 f \n" : `${String(o).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${size} /Root ${root}${info ? ` /Info ${info}` : ""} >>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(latin1(xref));
  return concat(parts);
}

export function extractPages(store: Store, pages: number[]): Uint8Array {
  const picked = indices(store, pages);
  if (!picked.length) throw new Error("没有选中页面");
  const into = PDFContext.create();
  const pagesRef = into.nextRef();
  const got = importPages(store, picked, into, pagesRef, (r, o) => into.assign(r, o));
  const tree = into.obj({ Type: "Pages", Count: got.pages.length }) as PDFDict;
  tree.set(N("Kids"), into.obj(got.pages as unknown as []));
  into.assign(pagesRef, tree);
  const catalog = into.obj({ Type: "Catalog" }) as PDFDict;
  catalog.set(N("Pages"), pagesRef);

  const acro = store.ctx.lookup(store.root.get(N("AcroForm")));
  if (got.fields.length && acro instanceof PDFDict) {
    const form = PDFDict.withContext(into);
    form.set(N("Fields"), into.obj(got.fields as unknown as []));
    for (const k of ["DA", "DR", "Q", "NeedAppearances"]) {
      const v = acro.get(N(k));
      if (v) form.set(N(k), got.clone(v));
    }
    catalog.set(N("AcroForm"), into.register(form));
  }
  const info = store.ctx.trailerInfo.Info;
  const infoCopy = info && store.ctx.lookup(info) ? got.clone(info) : undefined;
  got.drain();
  const root = into.register(catalog);
  return serialize(into, root, infoCopy instanceof PDFRef ? infoCopy : undefined);
}
