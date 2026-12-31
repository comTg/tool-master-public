import {
  PDFArray,
  type PDFContext,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFObjectParser,
  PDFRawStream,
  PDFRef,
  type PDFStream,
  PDFString,
  ParseSpeeds,
} from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import { N, concat, deepClone, latin1, nameOf, numOf, objBytes, reachable } from "./pdfobj";

/**
 * 修补 pdf-lib：它解密字面字符串 `(...)` 后没有重新转义，明文里的 `\\`、括号、CR 会丢失；
 * 落单的括号还会让导出文件的结构整个错位（UTF-16 中文很容易撞上这几个字节）。
 */
{
  type Parser = { cryptoFactory?: unknown; parseString(ref?: PDFRef): PDFString };
  const proto = PDFObjectParser.prototype as unknown as Parser;
  const parse = proto.parseString;
  proto.parseString = function (this: Parser, ref) {
    const s = parse.call(this, ref);
    return this.cryptoFactory && ref
      ? PDFString.of(
          s
            .asString()
            .replace(/[\\()]/g, "\\$&")
            .replace(/\r/g, "\\r"),
        )
      : s;
  };
}

interface Change {
  ref: PDFRef;
  before?: PDFObject;
  after?: PDFObject;
}
export interface Tx {
  label: string;
  pages: Set<number> | "all";
  changes: Map<PDFRef, Change>;
  focus?: unknown;
}

let opened = 0;

/**
 * 文档对象仓库。
 *
 * - 所有写入都走事务：首次改动某个间接对象时留下旧版本，撤销就是把旧版本放回去。
 * - `chunks()` 给渲染器用：打开时重排一次的基准字节 + 一段包含全部已改对象的增量尾巴，
 *   所以每次编辑只序列化动过的对象。
 * - `export()` 只写可达对象，被替换掉的旧内容不会残留在导出文件里。
 */
export class Store {
  ctx: PDFContext;
  readonly base: Uint8Array;
  private baseXref: number;
  private baseRefs: Set<PDFRef>;
  private changed = new Set<PDFRef>();
  private cache = new WeakMap<PDFObject, Uint8Array>();
  private tx: Tx | null = null;
  private undoStack: Tx[] = [];
  private redoStack: Tx[] = [];
  /** 由本次会话创建且只有一处引用的内容流，可以原地替换。 */
  owned = new Set<PDFRef>();
  /** 每打开一份文档换一段号，不同文档的版本号绝不会相等 */
  version = ++opened * 2 ** 24;

  private constructor(ctx: PDFContext) {
    this.ctx = ctx;
    flattenPageTree(ctx);
    const refs = this.live();
    const { bytes, xref } = writeFile(ctx, refs, (r) => objBytes(r, ctx.lookup(r)!));
    this.base = bytes;
    this.baseXref = xref;
    this.baseRefs = refs;
  }

  static async open(bytes: Uint8Array, password?: string): Promise<Store> {
    let doc: PDFDocument;
    try {
      doc = await PDFDocument.load(bytes, {
        password: password ?? "",
        parseSpeed: ParseSpeeds.Fastest,
        updateMetadata: false,
      });
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (/password|encrypt/i.test(msg)) throw new Error("PASSWORD_REQUIRED");
      throw new Error(`无法解析这个 PDF：${msg}`);
    }
    const ctx = doc.context;
    ctx.trailerInfo.Encrypt = undefined;
    // 解密后的流把解密器挂在对象上惰性执行，这里一次性落成明文
    for (const [ref, o] of ctx.enumerateIndirectObjects()) {
      if (o instanceof PDFRawStream && o.transform) {
        ctx.assign(ref, PDFRawStream.of(o.dict, o.transform.decryptBytes(o.contents)));
      }
    }
    return new Store(ctx);
  }

  static async blank(width = 595.28, height = 841.89): Promise<Store> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([width, height]);
    return new Store(doc.context);
  }

  private live() {
    return reachable(this.ctx, [this.ctx.trailerInfo.Root, this.ctx.trailerInfo.Info]);
  }

  // ---- 读取 ----
  get root(): PDFDict {
    return this.ctx.lookup(this.ctx.trailerInfo.Root, PDFDict);
  }
  get pagesRef(): PDFRef {
    return this.root.get(N("Pages")) as PDFRef;
  }
  get pageRefs(): PDFRef[] {
    return this.ctx.lookup(this.pagesRef, PDFDict).lookup(N("Kids"), PDFArray).asArray() as PDFRef[];
  }
  page(i: number): PDFDict {
    const ref = this.pageRefs[i];
    if (!ref) throw new Error(`页面 ${i + 1} 不存在`);
    return this.ctx.lookup(ref, PDFDict);
  }

  // ---- 事务 ----
  get inTx() {
    return !!this.tx;
  }

  begin(label: string) {
    if (this.tx) throw new Error("事务未结束");
    this.tx = { label, pages: new Set(), changes: new Map() };
  }

  touchPage(i: number | "all") {
    if (!this.tx) return;
    if (i === "all") this.tx.pages = "all";
    else if (this.tx.pages !== "all") this.tx.pages.add(i);
  }

  private record(ref: PDFRef) {
    if (!this.tx) throw new Error("写入必须在事务内");
    if (!this.tx.changes.has(ref)) this.tx.changes.set(ref, { ref, before: this.ctx.lookup(ref) });
    this.changed.add(ref);
  }

  /** 取得可修改的副本；旧对象保持不变，作为撤销快照。 */
  mutate<T extends PDFObject>(ref: PDFRef): T {
    const cur = this.ctx.lookup(ref);
    if (!cur) throw new Error(`对象 ${ref} 不存在`);
    const known = this.tx?.changes.get(ref);
    if (known && known.before !== cur) return cur as T;
    this.record(ref);
    const copy = deepClone(cur);
    this.ctx.assign(ref, copy);
    return copy as T;
  }

  replace(ref: PDFRef, o: PDFObject) {
    this.record(ref);
    this.ctx.assign(ref, o);
  }

  create(o: PDFObject): PDFRef {
    const ref = this.ctx.nextRef();
    this.record(ref);
    this.ctx.assign(ref, o);
    return ref;
  }

  end(): Tx | null {
    const tx = this.tx;
    this.tx = null;
    if (!tx || tx.changes.size === 0) return null;
    for (const c of tx.changes.values()) c.after = this.ctx.lookup(c.ref);
    this.undoStack.push(tx);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.version++;
    return tx;
  }

  abort() {
    const tx = this.tx;
    this.tx = null;
    if (tx) this.restore(tx, "before");
  }

  /** 试写：执行 fn 后取得字节再整体回滚，文档和版本号都不变。 */
  variant(fn: () => void): Uint8Array[] {
    this.begin("variant");
    try {
      fn();
      return this.chunks();
    } finally {
      const tx = this.tx!;
      this.tx = null;
      this.restore(tx, "before");
      this.version--;
    }
  }

  /** 只含一页的独立小文档，用来快速渲染叠加层。page 可以引用 extra 里的临时对象和文档里的任何对象。 */
  mini(page: PDFDict, extra: Map<PDFRef, PDFObject>): Uint8Array[] {
    const top = this.ctx.largestObjectNumber + 100000;
    const [root, pages, leaf] = [PDFRef.of(top), PDFRef.of(top + 1), PDFRef.of(top + 2)];
    const own = new Map(extra);
    page.set(N("Type"), N("Page"));
    page.set(N("Parent"), pages);
    own.set(leaf, page);
    own.set(pages, this.ctx.obj({ Type: "Pages", Count: 1, Kids: [leaf] }));
    own.set(root, this.ctx.obj({ Type: "Catalog", Pages: pages }));
    const get = (r: PDFRef) => own.get(r) ?? this.ctx.lookup(r);
    const parts: Uint8Array[] = [latin1("%PDF-1.7\n")];
    const entries: [PDFRef, number][] = [];
    let at = parts[0].length;
    for (const r of reachable(this.ctx, [root], undefined, get)) {
      const b = own.has(r) ? objBytes(r, own.get(r)!) : this.serialize(r);
      parts.push(b);
      entries.push([r, at]);
      at += b.length;
    }
    parts.push(latin1(xrefText(this.ctx, entries, at, undefined, root)));
    return parts;
  }

  private restore(tx: Tx, side: "before" | "after") {
    for (const c of tx.changes.values()) {
      const o = c[side];
      if (o) this.ctx.assign(c.ref, o);
      else this.ctx.delete(c.ref);
      this.changed.add(c.ref);
    }
    this.version++;
  }

  undo(): Tx | null {
    const tx = this.undoStack.pop();
    if (!tx) return null;
    this.restore(tx, "before");
    this.redoStack.push(tx);
    return tx;
  }
  redo(): Tx | null {
    const tx = this.redoStack.pop();
    if (!tx) return null;
    this.restore(tx, "after");
    this.undoStack.push(tx);
    return tx;
  }
  history() {
    return {
      undo: this.undoStack.at(-1)?.label ?? null,
      redo: this.redoStack.at(-1)?.label ?? null,
      depth: this.undoStack.length,
    };
  }

  // ---- 序列化 ----
  serialize(ref: PDFRef): Uint8Array {
    const o = this.ctx.lookup(ref);
    if (!o) return new Uint8Array(0);
    let b = this.cache.get(o);
    if (!b) {
      b = objBytes(ref, o);
      this.cache.set(o, b);
    }
    return b;
  }

  /** 基准 + 增量尾巴。overrides 用来生成「隐藏某些对象」之类的一次性变体，不影响文档。 */
  chunks(overrides?: Map<PDFRef, PDFObject>): Uint8Array[] {
    const refs = new Set(this.changed);
    if (overrides) for (const r of overrides.keys()) refs.add(r);
    if (refs.size === 0) return [this.base];
    const parts: Uint8Array[] = [this.base];
    const entries: [PDFRef, number][] = [];
    let at = this.base.length;
    for (const ref of refs) {
      const o = overrides?.get(ref) ?? this.ctx.lookup(ref);
      if (!o) continue;
      const b = overrides?.has(ref) ? objBytes(ref, o) : this.serialize(ref);
      parts.push(b);
      entries.push([ref, at]);
      at += b.length;
    }
    parts.push(latin1(xrefText(this.ctx, entries, at, this.baseXref)));
    return parts;
  }

  /** 完整重写：丢弃不可达对象，压缩裸流。 */
  export(only?: Set<PDFRef>): Uint8Array {
    const refs = only ?? this.live();
    return writeFile(this.ctx, refs, (r) => {
      const o = this.ctx.lookup(r)!;
      if (o instanceof PDFRawStream && !o.dict.has(N("Filter")) && o.contents.length > 128) {
        const d = deepClone(o.dict);
        d.set(N("Filter"), N("FlateDecode"));
        return objBytes(r, PDFRawStream.of(d, zlibSync(o.contents, { level: 6 })));
      }
      return this.serialize(r);
    }).bytes;
  }

  stats() {
    return { base: this.base.length, changed: this.changed.size, original: this.baseRefs.size };
  }

  /** 解析可能是间接引用的子字典，保证返回的对象可写。 */
  mutableSub(owner: PDFDict, key: string): PDFDict {
    const v = owner.get(N(key));
    if (v instanceof PDFRef && this.ctx.lookup(v) instanceof PDFDict) return this.mutate<PDFDict>(v);
    if (v instanceof PDFDict) return v;
    const d = this.ctx.obj({}) as PDFDict;
    owner.set(N(key), d);
    return d;
  }

  private seq = 0;
  freshName(prefix: string, dict?: PDFDict): string {
    let n: string;
    do n = `${prefix}${++this.seq}`;
    while (dict?.has(N(n)));
    return n;
  }
}

function xrefText(ctx: PDFContext, entries: [PDFRef, number][], at: number, prev?: number, root?: PDFRef): string {
  entries.sort((a, b) => a[0].objectNumber - b[0].objectNumber);
  let s = "xref\n";
  if (prev === undefined) s += "0 1\n0000000000 65535 f \n";
  for (let i = 0; i < entries.length; ) {
    let j = i + 1;
    while (j < entries.length && entries[j][0].objectNumber === entries[j - 1][0].objectNumber + 1) j++;
    s += `${entries[i][0].objectNumber} ${j - i}\n`;
    for (; i < j; i++) {
      s += `${String(entries[i][1]).padStart(10, "0")} ${String(entries[i][0].generationNumber).padStart(5, "0")} n \n`;
    }
  }
  const t = ctx.trailerInfo;
  if (root) return `${s}trailer\n<< /Size ${root.objectNumber + 3} /Root ${root} >>\nstartxref\n${at}\n%%EOF\n`;
  s += `trailer\n<< /Size ${ctx.largestObjectNumber + 1} /Root ${t.Root}`;
  if (t.Info instanceof PDFRef && ctx.lookup(t.Info)) s += ` /Info ${t.Info}`;
  if (t.ID) s += ` /ID ${ctx.lookup(t.ID)}`;
  if (prev !== undefined) s += ` /Prev ${prev}`;
  return `${s} >>\nstartxref\n${at}\n%%EOF\n`;
}

function writeFile(ctx: PDFContext, refs: Set<PDFRef>, ser: (r: PDFRef) => Uint8Array) {
  const parts: Uint8Array[] = [latin1("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")];
  let at = parts[0].length;
  const entries: [PDFRef, number][] = [];
  for (const r of [...refs].sort((a, b) => a.objectNumber - b.objectNumber)) {
    // 对象流和交叉引用流是旧文件的容器，内容已经展开
    const t = nameOf((ctx.lookup(r) as PDFStream)?.dict?.get?.(N("Type")));
    if (t === "ObjStm" || t === "XRef") continue;
    const b = ser(r);
    parts.push(b);
    entries.push([r, at]);
    at += b.length;
  }
  parts.push(latin1(xrefText(ctx, entries, at)));
  return { bytes: concat(parts), xref: at };
}

/** 把页面树压平成一层，并把继承属性落到每一页，后续页面操作只需要改一个数组。 */
function flattenPageTree(ctx: PDFContext) {
  const root = ctx.lookup(ctx.trailerInfo.Root, PDFDict);
  const leaves: PDFRef[] = [];
  const seen = new Set<PDFRef>();
  const INHERIT = ["Resources", "MediaBox", "CropBox", "Rotate"];
  const walk = (o: PDFObject | undefined, inherited: Map<string, PDFObject>, depth: number) => {
    const node = ctx.lookup(o);
    if (!(node instanceof PDFDict) || depth > 64) return;
    const own = new Map(inherited);
    for (const k of INHERIT) {
      const v = node.get(N(k));
      if (v) own.set(k, v);
    }
    const kids = ctx.lookup(node.get(N("Kids")));
    if (kids instanceof PDFArray) {
      if (o instanceof PDFRef) {
        if (seen.has(o)) return;
        seen.add(o);
      }
      for (const k of kids.asArray()) walk(k, own, depth + 1);
      return;
    }
    let ref = o instanceof PDFRef ? o : ctx.register(node);
    let leaf = node;
    if (seen.has(ref)) {
      leaf = deepClone(node);
      ref = ctx.register(leaf);
    }
    seen.add(ref);
    for (const [k, v] of own) if (!leaf.get(N(k))) leaf.set(N(k), v instanceof PDFRef ? v : deepClone(v));
    if (!leaf.get(N("MediaBox"))) leaf.set(N("MediaBox"), ctx.obj([0, 0, 612, 792]));
    if (!leaf.get(N("Resources"))) leaf.set(N("Resources"), ctx.obj({}));
    leaves.push(ref);
  };
  walk(root.get(N("Pages")), new Map(), 0);
  if (!leaves.length) throw new Error("文档里没有页面");
  const pages = ctx.obj({ Type: "Pages", Count: leaves.length }) as PDFDict;
  pages.set(N("Kids"), ctx.obj(leaves as unknown as []));
  const ref = ctx.register(pages);
  for (const l of leaves) ctx.lookup(l, PDFDict).set(PDFName.Parent, ref);
  root.set(N("Pages"), ref);
}

export const intOf = (d: PDFDict, k: string, dflt = 0) => numOf(d.lookup(N(k))) ?? dflt;
export { PDFNumber };
