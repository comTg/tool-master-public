import {
  PDFArray,
  PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFSecurity,
  PDFStream,
  PDFString,
} from "@cantoo/pdf-lib";
import { zlibSync } from "fflate";
import type { Args } from "../../protocol";
import { N, deepClone, nameOf, objBytes, reachable } from "../pdfobj";
import type { Store } from "../store";
import { type Written, isContainer, randomHex, writeFull } from "./write";

type Encrypt = (data: Uint8Array) => Promise<Uint8Array>;

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** 逐个对象加密：字符串和流各自带随机 IV */
async function encryptObject(ctx: PDFContext, o: PDFObject, enc: Encrypt): Promise<PDFObject> {
  if (o instanceof PDFString || o instanceof PDFHexString) return PDFHexString.of(toHex(await enc(o.asBytes())));
  if (o instanceof PDFDict) {
    const c = o.clone();
    // 签名字典的 Contents 按规范不加密
    const signature = o.has(N("ByteRange")) && o.has(N("Contents"));
    for (const [k, v] of o.entries()) {
      if (signature && k === N("Contents")) continue;
      c.set(k, await encryptObject(ctx, v, enc));
    }
    return c;
  }
  if (o instanceof PDFArray) {
    const c = o.clone();
    for (let i = 0; i < o.size(); i++) c.set(i, await encryptObject(ctx, o.get(i), enc));
    return c;
  }
  if (o instanceof PDFStream) {
    let dict: PDFDict;
    let contents: Uint8Array;
    if (o instanceof PDFRawStream) {
      dict = o.dict.clone() as PDFDict;
      contents = o.contents;
    } else {
      const s = o as PDFStream & { updateDict?(): void; getContents(): Uint8Array };
      s.updateDict?.();
      dict = s.dict.clone() as PDFDict;
      contents = s.getContents();
    }
    dropCryptFilter(ctx, dict);
    if (!dict.has(N("Filter")) && contents.length > 128) {
      contents = zlibSync(contents, { level: 6 });
      dict.set(N("Filter"), PDFName.of("FlateDecode"));
    }
    dict.delete(N("Length"));
    return PDFRawStream.of((await encryptObject(ctx, dict, enc)) as PDFDict, await enc(contents));
  }
  return o;
}

/** 源文件里的逐流 Crypt 过滤器只可能是 Identity（打开时已解密），换了加密方式后要去掉 */
function dropCryptFilter(ctx: PDFContext, dict: PDFDict) {
  const f = ctx.lookup(dict.get(N("Filter")));
  if (nameOf(f) === "Crypt") {
    dict.delete(N("Filter"));
    dict.delete(N("DecodeParms"));
    return;
  }
  if (!(f instanceof PDFArray)) return;
  const at = f.asArray().findIndex((x) => nameOf(ctx.lookup(x)) === "Crypt");
  if (at < 0) return;
  const filters = f.clone() as PDFArray;
  filters.remove(at);
  dict.set(N("Filter"), filters);
  const p = ctx.lookup(dict.get(N("DecodeParms")));
  if (p instanceof PDFArray && at < p.size()) {
    const parms = p.clone() as PDFArray;
    parms.remove(at);
    dict.set(N("DecodeParms"), parms);
  }
}

export async function exportEncrypted(store: Store, a: Args<"exportEncrypted">): Promise<Uint8Array> {
  if (!a.open && !a.owner) throw new Error("请设置密码");
  const dummy = PDFContext.create();
  const p = a.permissions;
  const security = PDFSecurity.create(dummy, {
    userPassword: a.open ?? "",
    // 权限密码留空时不能退回打开密码，否则知道打开密码的人就有全部权限
    ownerPassword: a.owner || randomHex(),
    permissions: {
      printing: p.print ? "highResolution" : undefined,
      modifying: p.modify,
      copying: p.copy,
      annotating: p.annotate,
      fillingForms: p.fillForms,
      documentAssembly: p.assemble,
      contentAccessibility: true,
    },
  }).encrypt();
  const key = (security as unknown as { encryptionKey: Uint8Array }).encryptionKey;
  const fallback = security.getEncryptFn(0, 0);
  const aes =
    globalThis.crypto.subtle &&
    (await crypto.subtle.importKey("raw", key as BufferSource, "AES-CBC", false, ["encrypt"]));
  const enc: Encrypt = async (data) => {
    if (!aes) return fallback(data);
    const iv = crypto.getRandomValues(new Uint8Array(16));
    const out = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, aes, data as BufferSource));
    const all = new Uint8Array(16 + out.length);
    all.set(iv);
    all.set(out, 16);
    return all;
  };

  const { ctx } = store;
  const { Root, Info } = ctx.trailerInfo;
  const info = Info instanceof PDFRef && ctx.lookup(Info) ? Info : undefined;
  const refs = reachable(ctx, [Root, info]);
  const objects: Written[] = [];
  for (const ref of refs) {
    if (isContainer(ctx, ref)) continue;
    let o = ctx.lookup(ref)!;
    if (ref === Root) o = declareExtension(ctx, o as PDFDict);
    objects.push({ ref, bytes: objBytes(ref, await encryptObject(ctx, o, enc)) });
  }
  const encrypt = PDFRef.of(Math.max(ctx.largestObjectNumber, ...objects.map((o) => o.ref.objectNumber)) + 1);
  objects.push({ ref: encrypt, bytes: objBytes(encrypt, dummy.lookup(dummy.trailerInfo.Encrypt)!) });
  const id = randomHex();
  return writeFull(objects, { root: Root as PDFRef, info, id: [id, id], encrypt }).bytes;
}

/** AES-256 (R6) 在 PDF 1.7 里要由 Catalog 声明扩展级别；只改写出去的副本 */
function declareExtension(ctx: PDFContext, root: PDFDict): PDFDict {
  const copy = deepClone(root);
  const old = ctx.lookup(copy.get(N("Extensions")));
  const ext = old instanceof PDFDict ? deepClone(old) : (ctx.obj({}) as PDFDict);
  ext.set(N("ADBE"), ctx.obj({ BaseVersion: "1.7", ExtensionLevel: 8 }));
  copy.set(N("Extensions"), ext);
  return copy;
}
