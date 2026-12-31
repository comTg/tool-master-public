// 附件（/Names /EmbeddedFiles 名称树）与书签树。
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import type { Args, Attachment, OutlineItem } from "../protocol";
import { apply } from "./geom";
import { pageView } from "./interp";
import { N, nameOf, numOf, streamBytes, textOf } from "./pdfobj";
import type { Store } from "./store";

const catalogRef = (store: Store) => store.ctx.trailerInfo.Root as PDFRef;

/** 名称树的全部 [键, 值]；中间节点的 /Limits 只是索引，遍历时用不着 */
function treeEntries(store: Store, root: PDFObject | undefined): [PDFString | PDFHexString, PDFObject][] {
  const out: [PDFString | PDFHexString, PDFObject][] = [];
  const seen = new Set<PDFObject>();
  const walk = (o: PDFObject | undefined, depth: number) => {
    const node = store.ctx.lookup(o);
    if (!(node instanceof PDFDict) || seen.has(node) || depth > 32) return;
    seen.add(node);
    const kids = store.ctx.lookup(node.get(N("Kids")));
    if (kids instanceof PDFArray) for (const k of kids.asArray()) walk(k, depth + 1);
    const names = store.ctx.lookup(node.get(N("Names")));
    if (names instanceof PDFArray) {
      for (let i = 0; i + 1 < names.size(); i += 2) {
        const k = store.ctx.lookup(names.get(i));
        if (k instanceof PDFString || k instanceof PDFHexString) out.push([k, names.get(i + 1)]);
      }
    }
  };
  walk(root, 0);
  return out;
}

const namesTree = (store: Store, which: string) => {
  const names = store.ctx.lookup(store.root.get(N("Names")));
  return names instanceof PDFDict ? names.get(N(which)) : undefined;
};

// ---------------------------------------------------------------- 附件

interface FileEntry {
  id: string;
  key: PDFString | PDFHexString;
  value: PDFObject;
  spec: PDFDict;
}

function fileEntries(store: Store): FileEntry[] {
  return treeEntries(store, namesTree(store, "EmbeddedFiles")).flatMap(([key, value]) => {
    const spec = store.ctx.lookup(value);
    if (!(spec instanceof PDFDict)) return [];
    return [{ id: value instanceof PDFRef ? value.toString() : `k:${key.decodeText()}`, key, value, spec }];
  });
}

function fileStream(store: Store, spec: PDFDict): PDFStream | null {
  const ef = store.ctx.lookup(spec.get(N("EF")));
  if (!(ef instanceof PDFDict)) return null;
  for (const k of ["UF", "F", "Unix", "Mac", "DOS"]) {
    const s = store.ctx.lookup(ef.get(N(k)));
    if (s instanceof PDFStream) return s;
  }
  return null;
}

const displayName = (store: Store, f: FileEntry) =>
  textOf(store.ctx.lookup(f.spec.get(N("UF")))) || textOf(store.ctx.lookup(f.spec.get(N("F")))) || f.key.decodeText();

/** "D:20270115093000+08'00'" → ISO；写法不合规范的返回 undefined */
export function isoDate(s: string | undefined): string | undefined {
  const m = s && /^(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:(Z)|([+-])(\d\d)'?(\d\d)?'?)?/.exec(s);
  if (!m) return undefined;
  const [, y, mo = "01", d = "01", h = "00", mi = "00", sec = "00", , sign, oh, om = "00"] = m;
  const t = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${sec}${sign ? `${sign}${oh}:${om}` : "Z"}`);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

export function attachments(store: Store): Attachment[] {
  return fileEntries(store).map((f) => {
    const s = fileStream(store, f.spec);
    const params = s && store.ctx.lookup(s.dict.get(N("Params")));
    const param = (k: string) => (params instanceof PDFDict ? store.ctx.lookup(params.get(N(k))) : undefined);
    const description = textOf(store.ctx.lookup(f.spec.get(N("Desc"))));
    const modified = isoDate(textOf(param("ModDate")) ?? textOf(param("CreationDate")));
    return {
      id: f.id,
      name: displayName(store, f),
      size: numOf(param("Size")) ?? (s ? streamBytes(s).length : 0),
      ...(description ? { description } : {}),
      ...(modified ? { modified } : {}),
    };
  });
}

const keyBytes = (k: PDFString | PDFHexString) => k.asBytes();
const compareBytes = (a: Uint8Array, b: Uint8Array) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};

/** 整棵树重写成单个叶子节点：键按字节序排列，多层结构和 /Limits 一并省掉 */
function writeFiles(store: Store, entries: [PDFString | PDFHexString, PDFObject][]) {
  const catalog = store.mutate<PDFDict>(catalogRef(store));
  const names = store.mutableSub(catalog, "Names");
  if (!entries.length) {
    names.delete(N("EmbeddedFiles"));
    return;
  }
  const flat = PDFArray.withContext(store.ctx);
  for (const [k, v] of [...entries].sort((a, b) => compareBytes(keyBytes(a[0]), keyBytes(b[0])))) {
    flat.push(k);
    flat.push(v);
  }
  const leaf = store.ctx.obj({}) as PDFDict;
  leaf.set(N("Names"), flat);
  names.set(N("EmbeddedFiles"), store.create(leaf));
}

/** PDFString.of 原样写出，括号和反斜杠要自己转义 */
const literal = (s: string) => s.replace(/[\\()]/g, "\\$&");

export function addAttachment(store: Store, a: Args<"attachAdd">) {
  const base = a.name
    .replace(/^.*[\\/]/, "")
    .replace(/[\u0000-\u001f]/g, "")
    .trim();
  if (!base) throw new Error("附件名不能为空");
  const files = fileEntries(store);
  const used = new Set(files.flatMap((f) => [displayName(store, f), f.key.decodeText()]));
  let name = base;
  const dot = base.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, ""];
  for (let n = 2; used.has(name); n++) name = `${stem} (${n})${ext}`;

  const now = PDFString.fromDate(new Date());
  const dict = store.ctx.obj({ Type: "EmbeddedFile", Filter: "FlateDecode" }) as PDFDict;
  if (a.mime) dict.set(N("Subtype"), N(a.mime));
  const params = store.ctx.obj({ Size: a.bytes.length }) as PDFDict;
  params.set(N("CreationDate"), now);
  params.set(N("ModDate"), now);
  dict.set(N("Params"), params);
  const file = store.create(PDFRawStream.of(dict, zlibSync(a.bytes, { level: 6 })));

  const spec = store.ctx.obj({ Type: "Filespec" }) as PDFDict;
  // /F 只能放单字节字符串，中文名靠 /UF
  spec.set(N("F"), PDFString.of(literal(name.replace(/[^ -~]/g, "_"))));
  spec.set(N("UF"), PDFHexString.fromText(name));
  const ef = store.ctx.obj({}) as PDFDict;
  ef.set(N("F"), file);
  ef.set(N("UF"), file);
  spec.set(N("EF"), ef);
  if (a.description) spec.set(N("Desc"), PDFHexString.fromText(a.description));

  // ASCII 名字用单字节键，排序才和字面顺序一致
  const key = /^[ -~]*$/.test(name) ? PDFString.of(literal(name)) : PDFHexString.fromText(name);
  writeFiles(store, [
    ...files.map((f): [PDFString | PDFHexString, PDFObject] => [f.key, f.value]),
    [key, store.create(spec)],
  ]);
}

export function removeAttachment(store: Store, id: string) {
  const files = fileEntries(store);
  const gone = files.find((f) => f.id === id);
  if (!gone) throw new Error("附件不存在");
  writeFiles(
    store,
    files.filter((f) => f !== gone).map((f) => [f.key, f.value]),
  );
  // 关联文件数组里还引用着的话，删掉的内容会跟着导出
  if (!(gone.value instanceof PDFRef)) return;
  for (const owner of [catalogRef(store), ...store.pageRefs]) {
    const d = store.ctx.lookup(owner, PDFDict);
    const af = store.ctx.lookup(d.get(N("AF")));
    if (!(af instanceof PDFArray) || !af.asArray().includes(gone.value)) continue;
    const rest = af.asArray().filter((x) => x !== gone.value);
    const w = store.mutate<PDFDict>(owner);
    if (rest.length) w.set(N("AF"), store.ctx.obj(rest as unknown as []));
    else w.delete(N("AF"));
  }
}

export function attachmentBytes(store: Store, id: string): Uint8Array {
  const f = fileEntries(store).find((x) => x.id === id);
  const s = f && fileStream(store, f.spec);
  if (!s) throw new Error("附件不存在或没有内容");
  // 复制一份：解码结果是缓存着的，跨线程传输会把缓冲区搬走
  return streamBytes(s).slice();
}

// ---------------------------------------------------------------- 书签

export function outline(store: Store): OutlineItem[] {
  const { ctx } = store;
  const pageIndex = new Map(store.pageRefs.map((r, i) => [r, i]));
  const named = new Map<string, PDFObject>();
  for (const [k, v] of treeEntries(store, namesTree(store, "Dests"))) named.set(k.decodeText(), v);
  const legacy = ctx.lookup(store.root.get(N("Dests")));
  if (legacy instanceof PDFDict) for (const [k, v] of legacy.entries()) named.set(k.decodeText(), v);

  /** 目的地 → 页号与视图纵坐标 */
  const resolve = (o: PDFObject | undefined, depth = 0): { page: number | null; y?: number } => {
    const d = ctx.lookup(o);
    if (depth > 4) return { page: null };
    const key = nameOf(d) ?? textOf(d);
    if (key !== undefined) return resolve(named.get(key), depth + 1);
    if (d instanceof PDFDict) return resolve(d.get(N("D")), depth + 1);
    if (!(d instanceof PDFArray) || !d.size()) return { page: null };
    const first = d.get(0);
    const page = first instanceof PDFRef ? (pageIndex.get(first) ?? null) : (numOf(first) ?? null);
    if (page === null || page < 0 || page >= store.pageRefs.length) return { page: null };
    const fit = nameOf(ctx.lookup(d.size() > 1 ? d.get(1) : undefined));
    const at = (i: number) => (i < d.size() ? numOf(ctx.lookup(d.get(i))) : undefined);
    const [x, y] =
      fit === "XYZ"
        ? [at(2), at(3)]
        : fit === "FitH" || fit === "FitBH"
          ? [undefined, at(2)]
          : fit === "FitR"
            ? [at(2), at(5)]
            : [undefined, undefined];
    if (x === undefined && y === undefined) return { page };
    const { view, box } = pageView(store, store.page(page));
    // 旋转页上视图的纵向对应用户空间的横向，缺的那个坐标取页面边缘
    const vy = apply(view, x ?? box[0], y ?? box[3])[1];
    return { page, y: Math.max(0, vy) };
  };

  const seen = new Set<PDFDict>();
  let count = 0;
  const siblings = (first: PDFObject | undefined, depth: number): OutlineItem[] => {
    const out: OutlineItem[] = [];
    for (
      let o = ctx.lookup(first);
      o instanceof PDFDict && !seen.has(o) && depth < 32 && count < 5000;
      o = ctx.lookup(o.get(N("Next")))
    ) {
      seen.add(o);
      count++;
      let dest = o.get(N("Dest"));
      const action = ctx.lookup(o.get(N("A")));
      if (!dest && action instanceof PDFDict && nameOf(action.get(N("S"))) === "GoTo") dest = action.get(N("D"));
      const flags = numOf(ctx.lookup(o.get(N("F")))) ?? 0;
      out.push({
        title: (textOf(ctx.lookup(o.get(N("Title")))) ?? "").replace(/\s+/g, " ").trim(),
        ...resolve(dest),
        ...(flags & 2 ? { bold: true } : {}),
        ...(flags & 1 ? { italic: true } : {}),
        children: siblings(o.get(N("First")), depth + 1),
      });
    }
    return out;
  };
  const root = ctx.lookup(store.root.get(N("Outlines")));
  return root instanceof PDFDict ? siblings(root.get(N("First")), 0) : [];
}
