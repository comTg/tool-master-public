/** 链接批注的目标：URI 与页内跳转（含命名目标的解析）。 */
import { PDFArray, PDFDict, type PDFObject, PDFRef, PDFString } from "@cantoo/pdf-lib";
import type { LinkTarget } from "../protocol";
import { arrayAt, dictAt, nameAt } from "./annot-base";
import { N, nameOf, textOf } from "./pdfobj";
import type { Store } from "./store";

/** 名称树查找；树可能有多层 */
function lookupName(store: Store, node: PDFDict, key: string, depth = 0): PDFObject | undefined {
  const names = arrayAt(store, node, "Names");
  if (names) {
    for (let i = 0; i + 1 < names.size(); i += 2)
      if (textOf(store.ctx.lookup(names.get(i))) === key) return names.get(i + 1);
  }
  const kids = arrayAt(store, node, "Kids");
  if (kids && depth < 16) {
    for (const k of kids.asArray()) {
      const d = store.ctx.lookup(k);
      if (!(d instanceof PDFDict)) continue;
      const hit = lookupName(store, d, key, depth + 1);
      if (hit) return hit;
    }
  }
  return undefined;
}

function destPage(store: Store, dest: PDFObject | undefined, depth = 0): number | undefined {
  let o = store.ctx.lookup(dest);
  if (depth > 4) return undefined;
  const key = nameOf(o) ?? textOf(o);
  if (key !== undefined) {
    const dests = dictAt(store, store.root, "Dests");
    const names = dictAt(store, store.root, "Names");
    const tree = names && dictAt(store, names, "Dests");
    return destPage(store, dests?.get(N(key)) ?? (tree && lookupName(store, tree, key)), depth + 1);
  }
  if (o instanceof PDFDict) o = store.ctx.lookup(o.get(N("D")));
  if (!(o instanceof PDFArray) || !o.size()) return undefined;
  const first = o.get(0);
  const index = first instanceof PDFRef ? store.pageRefs.indexOf(first) : -1;
  return index >= 0 ? index : undefined;
}

export function linkTargetOf(store: Store, d: PDFDict): LinkTarget | undefined {
  const a = dictAt(store, d, "A");
  if (a) {
    const s = nameAt(store, a, "S");
    if (s === "URI") {
      const uri = textOf(store.ctx.lookup(a.get(N("URI"))));
      return uri === undefined ? undefined : { uri };
    }
    if (s !== "GoTo") return undefined;
    const page = destPage(store, a.get(N("D")));
    return page === undefined ? undefined : { page };
  }
  const page = destPage(store, d.get(N("Dest")));
  return page === undefined ? undefined : { page };
}

export function setLinkTarget(store: Store, d: PDFDict, target: LinkTarget) {
  d.delete(N("A"));
  d.delete(N("Dest"));
  d.delete(N("PA"));
  if ("uri" in target) {
    const uri = target.uri.trim();
    if (!uri) throw new Error("链接地址不能为空");
    const a = store.ctx.obj({ Type: "Action", S: "URI" }) as PDFDict;
    // URI 按规范是 7 位 ASCII，中文等要转义
    a.set(
      N("URI"),
      /^[\x20-\x7e]*$/.test(uri)
        ? PDFString.of(uri.replace(/[\\()]/g, "\\$&"))
        : PDFString.of(encodeURI(uri).replace(/[\\()]/g, "\\$&")),
    );
    d.set(N("A"), a);
  } else {
    const ref = store.pageRefs[target.page];
    if (!ref) throw new Error(`页面 ${target.page + 1} 不存在`);
    const dest = store.ctx.obj([]) as PDFArray;
    dest.push(ref);
    dest.push(N("Fit"));
    d.set(N("Dest"), dest);
  }
}
