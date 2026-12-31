import { PDFArray, type PDFContext, PDFDict, PDFDocument, PDFName, PDFRef, ParseSpeeds } from "@cantoo/pdf-lib";
import type { SignatureInfo } from "../../protocol";
import type { OpHost } from "../ops/host";
import { N, concat, nameOf, numOf, textOf } from "../pdfobj";
import { selfSigned, verifyCms } from "./cms";

export interface SigField {
  name: string;
  /** 第一个控件，用来定位页面 */
  widget?: PDFRef;
  sig: PDFDict;
}

const at = (ctx: PDFContext, d: PDFDict, k: string) => ctx.lookup(d.get(N(k)));

/** 字段树里所有已签名的签名域 */
export function signedFields(ctx: PDFContext): SigField[] {
  const out: SigField[] = [];
  const seen = new Set<PDFDict>();
  const used = new Set<PDFDict>();
  const root = ctx.lookup(ctx.trailerInfo.Root);
  const acro = root instanceof PDFDict ? at(ctx, root, "AcroForm") : undefined;
  const walk = (list: unknown, prefix: string, ft: string | undefined, depth: number) => {
    if (!(list instanceof PDFArray) || depth > 32) return;
    for (const v of list.asArray()) {
      const d = ctx.lookup(v);
      if (!(d instanceof PDFDict) || seen.has(d)) continue;
      seen.add(d);
      const t = textOf(at(ctx, d, "T"));
      const name = t === undefined ? prefix : prefix ? `${prefix}.${t}` : t;
      const type = nameOf(at(ctx, d, "FT")) ?? ft;
      const sig = at(ctx, d, "V");
      if (type === "Sig" && sig instanceof PDFDict && sig.has(N("ByteRange")) && !used.has(sig)) {
        used.add(sig);
        const kids = at(ctx, d, "Kids");
        const widget = d.has(N("Rect")) ? v : kids instanceof PDFArray ? kids.get(0) : undefined;
        out.push({ name, sig, widget: widget instanceof PDFRef ? widget : undefined });
      }
      walk(at(ctx, d, "Kids"), name, type, depth + 1);
    }
  };
  if (acro instanceof PDFDict) walk(at(ctx, acro, "Fields"), "", undefined, 0);
  return out;
}

/** 页面树顺序的页引用 */
function pageLeaves(ctx: PDFContext): PDFRef[] {
  const out: PDFRef[] = [];
  const seen = new Set<PDFDict>();
  const walk = (o: unknown, depth: number) => {
    const d = ctx.lookup(o as PDFRef);
    if (!(d instanceof PDFDict) || seen.has(d) || depth > 64) return;
    seen.add(d);
    const kids = at(ctx, d, "Kids");
    if (kids instanceof PDFArray) for (const k of kids.asArray()) walk(k, depth + 1);
    else if (o instanceof PDFRef) out.push(o);
  };
  const root = ctx.lookup(ctx.trailerInfo.Root);
  if (root instanceof PDFDict) walk(root.get(N("Pages")), 0);
  return out;
}

interface Checked {
  info: Omit<SignatureInfo, "page">;
  page?: PDFRef;
  pageAt: number;
}

function pdfTime(s: string | undefined): string | undefined {
  const m = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:(Z)|([+-])(\d\d)'?(\d\d)?)?/.exec(s ?? "");
  if (!m) return undefined;
  const zone = m[8] ? `${m[8]}${m[9]}:${m[10] ?? "00"}` : "Z";
  const t = new Date(`${m[1]}-${m[2] ?? "01"}-${m[3] ?? "01"}T${m[4] ?? "00"}:${m[5] ?? "00"}:${m[6] ?? "00"}${zone}`);
  return Number.isNaN(t.getTime()) ? undefined : t.toISOString();
}

/** ByteRange 之间的空隙必须正好是 <十六进制>，签名值从原始字节里取（解密器可能改过解析出的字符串） */
function gapHex(source: Uint8Array, from: number, to: number): Uint8Array | null {
  if (source[from] !== 0x3c || source[to - 1] !== 0x3e) return null;
  const hex = new TextDecoder("latin1").decode(source.subarray(from + 1, to - 1)).replace(/\s/g, "");
  if (!/^[0-9a-fA-F]*$/.test(hex)) return null;
  return Uint8Array.from({ length: hex.length >> 1 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

async function check(ctx: PDFContext, source: Uint8Array, f: SigField) {
  const range = at(ctx, f.sig, "ByteRange");
  const [a, b, c, d] = range instanceof PDFArray ? range.asArray().map((v) => numOf(ctx.lookup(v)) ?? -1) : [];
  let valid = false;
  let coversWhole = false;
  let signer: string | undefined;
  let self = false;
  let time: Date | undefined;
  if (a === 0 && b > 0 && c > b && d >= 0 && c + d <= source.length) {
    coversWhole = source.subarray(c + d).every((x) => x === 0 || x === 9 || x === 10 || x === 13 || x === 32);
    const der = gapHex(source, b, c);
    if (der) {
      const v = await verifyCms(der, concat([source.subarray(0, b), source.subarray(c, c + d)]));
      valid = v.valid;
      signer = v.cert?.name;
      self = !!v.cert && selfSigned(v.cert);
      time = v.time;
    }
  }
  return {
    field: f.name,
    valid,
    coversWhole,
    selfSigned: self,
    signer: signer ?? textOf(at(ctx, f.sig, "Name")),
    reason: textOf(at(ctx, f.sig, "Reason")),
    time: time?.toISOString() ?? pdfTime(textOf(at(ctx, f.sig, "M"))),
  };
}

const cache = new WeakMap<Uint8Array, Promise<Checked[]>>();

async function verifyAll(e: OpHost, source: Uint8Array): Promise<Checked[]> {
  let ctx: PDFContext;
  try {
    ctx = (
      await PDFDocument.load(source, {
        password: e.password ?? "",
        parseSpeed: ParseSpeeds.Fastest,
        updateMetadata: false,
      })
    ).context;
  } catch {
    // 解析不了原文件时，字段信息改从当前仓库读，签名值仍取自原始字节
    ctx = e.store.ctx;
  }
  const pages = pageLeaves(ctx);
  const out: Checked[] = [];
  for (const f of signedFields(ctx)) {
    const widget = f.widget && ctx.lookup(f.widget);
    let pageAt = widget
      ? pages.findIndex((p) => {
          const annots = at(ctx, ctx.lookup(p) as PDFDict, "Annots");
          return annots instanceof PDFArray && annots.asArray().includes(f.widget!);
        })
      : -1;
    if (pageAt < 0 && widget instanceof PDFDict) {
      const p = widget.get(PDFName.of("P"));
      if (p instanceof PDFRef) pageAt = pages.indexOf(p);
    }
    out.push({ info: await check(ctx, source, f), page: pages[pageAt], pageAt });
  }
  return out;
}

/** 打开时那份文件里的签名。页码按当前文档里同一页的位置给出，页被删掉则为 null */
export async function signatures(e: OpHost): Promise<SignatureInfo[]> {
  const { source } = e;
  if (!source) return [];
  let p = cache.get(source);
  if (!p) cache.set(source, (p = verifyAll(e, source)));
  const now = e.store.pageRefs;
  return (await p).map(({ info, page, pageAt }) => {
    let i = page ? now.indexOf(page) : -1;
    // 打开时重排过页面引用的少数文件
    if (i < 0 && page && !e.store.history().undo && pageAt < now.length) i = pageAt;
    return { ...info, page: i < 0 ? null : i };
  });
}
