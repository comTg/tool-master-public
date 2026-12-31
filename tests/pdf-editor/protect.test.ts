import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  type PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
  decodePDFRawStream,
} from "@cantoo/pdf-lib";
import forge from "node-forge";
import { Engine } from "../../src/lib/pdf-editor/engine/kernel";
import { stripJpeg } from "../../src/lib/pdf-editor/engine/protect/meta";
import { Store } from "../../src/lib/pdf-editor/engine/store";
import type { Permissions, Point } from "../../src/lib/pdf-editor/protocol";
import { OUT, SAMPLE, donorDeps, fontFile, pdfiumWasm, rawPdf, renderer, savePng, shot } from "./util";

const N = (s: string) => PDFName.of(s);
const engine = () =>
  Engine.create({
    ...donorDeps,
    wasm: pdfiumWasm(),
    fontSync: fontFile,
  });
const sample = () => new Uint8Array(readFileSync(SAMPLE));
const out = (name: string, b: Uint8Array) => {
  mkdirSync(OUT, { recursive: true });
  const f = path.join(OUT, name);
  writeFileSync(f, b);
  return f;
};

/** 用本机 pymupdf 做第三方检查；没有就返回 null */
const hasPython = spawnSync("python", ["-I", "-c", "import pymupdf"]).status === 0;
function py(code: string, ...args: string[]): any {
  return JSON.parse(
    execFileSync("python", ["-I", "-X", "utf8", "-c", `import sys, json, pymupdf\n${code}`, ...args], {
      encoding: "utf8",
    }),
  );
}

async function open(k: Engine, bytes: Uint8Array, password?: string) {
  return k.run("open", { bytes, password });
}

async function renderPng(bytes: Uint8Array, name: string, page = 0, password = "") {
  const d = (await renderer()).open([bytes], password);
  try {
    savePng(d.render(page, 1.5), name);
  } finally {
    d.close();
  }
}

// ---------------------------------------------------------------- 清理元数据

const MARK = "LEAKMARK";

/** 在所有对象（流解压后）与 trailer 里找明文、UTF-16 十六进制和普通十六进制 */
async function leaks(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const utf16 = [...MARK].map((c) => "00" + c.charCodeAt(0).toString(16)).join("");
  const needles = [MARK, Buffer.from(MARK).toString("hex"), utf16].map((s) => s.toLowerCase());
  const found: string[] = [];
  const look = (s: string, where: string) => {
    if (needles.some((n) => s.toLowerCase().includes(n))) found.push(where);
  };
  look(Buffer.from(bytes).toString("latin1"), "raw");
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    let s = o instanceof PDFRawStream ? o.dict.toString() : o.toString();
    if (o instanceof PDFRawStream) {
      try {
        s += Buffer.from(decodePDFRawStream(o).decode()).toString("latin1");
      } catch {
        s += Buffer.from(o.contents).toString("latin1");
      }
    }
    look(s, ref.toString());
  }
  return found;
}

/** 1×1 灰度 JPEG，塞一个 EXIF 段 */
const TINY_JPEG = Buffer.from(
  "ffd8ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432" +
    "ffc0000b080001000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffda0008010100003f00fbfeffd9",
  "hex",
);
function jpegWithExif() {
  const body = Buffer.from(`Exif\0\0${MARK}-exif`);
  const seg = Buffer.from([0xff, 0xe1, 0, body.length + 2]);
  return new Uint8Array(Buffer.concat([TINY_JPEG.subarray(0, 2), seg, body, TINY_JPEG.subarray(2)]));
}

async function dirty(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const { context: ctx, catalog } = doc;
  const page = doc.addPage([400, 300]);
  doc.setTitle(`${MARK}-title`);
  doc.setAuthor("作者 " + MARK);
  (ctx.lookup(ctx.trailerInfo.Info) as PDFDict).set(N("Custom"), PDFString.of(`${MARK}-custom`));
  const str = (s: string) => PDFHexString.fromText(s);
  const xmp = () =>
    ctx.register(ctx.stream(`<x:xmpmeta>${MARK}-xmp</x:xmpmeta>`, { Type: "Metadata", Subtype: "XML" }));
  const js = (tag: string) => ctx.obj({ S: "JavaScript", JS: PDFString.of(`app.alert('${MARK}-${tag}')`) });
  const file = ctx.register(ctx.stream(`${MARK}-attachment-body`, { Type: "EmbeddedFile" }));
  const spec = (name: string) =>
    ctx.register(
      ctx.obj({ Type: "Filespec", F: PDFString.of(name), UF: str(name), EF: { F: file }, Desc: str(`${MARK}-desc`) }),
    );
  const s1 = spec(`${MARK}-a.txt`);

  const image = ctx.register(
    PDFRawStream.of(
      ctx.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: 1,
        Height: 1,
        BitsPerComponent: 8,
        ColorSpace: "DeviceGray",
        Filter: "DCTDecode",
      }) as PDFDict,
      jpegWithExif(),
    ),
  );
  (ctx.lookup(image) as PDFRawStream).dict.set(N("Metadata"), xmp());

  const ocg = ctx.register(ctx.obj({ Type: "OCG", Name: str("hidden") }));
  catalog.set(N("OCProperties"), ctx.obj({ OCGs: [ocg], D: { OFF: [ocg] } }));
  page.node.set(
    N("Resources"),
    ctx.obj({
      XObject: { Im: image },
      Properties: { oc1: ocg },
      Font: { F1: ctx.register(ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica" })) },
    }),
  );
  page.node.set(
    N("Contents"),
    ctx.register(
      ctx.stream(
        `q 50 0 0 50 20 20 cm /Im Do Q BT /F1 14 Tf 20 200 Td (visible body) Tj ET /OC /oc1 BDC BT /F1 14 Tf 20 100 Td (${MARK}-hidden) Tj ET EMC`,
      ),
    ),
  );
  page.node.set(N("Thumb"), ctx.register(ctx.stream(`${MARK}-thumb`)));
  page.node.set(N("PieceInfo"), ctx.obj({ App: { Private: str(`${MARK}-private`), LastModified: str("D:20260101") } }));
  page.node.set(N("Metadata"), xmp());
  page.node.set(N("AA"), ctx.obj({ O: js("pageopen") }));
  catalog.set(N("Metadata"), xmp());
  catalog.set(N("OpenAction"), ctx.register(js("openaction")));
  catalog.set(N("AA"), ctx.obj({ WC: js("willclose") }));
  catalog.set(
    N("Names"),
    ctx.obj({
      EmbeddedFiles: { Names: [str("a"), s1] },
      JavaScript: { Names: [str("init"), ctx.register(js("named"))] },
    }),
  );
  catalog.set(N("AF"), ctx.obj([s1]));

  const note = ctx.register(
    ctx.obj({
      Type: "Annot",
      Subtype: "Text",
      Rect: [300, 250, 320, 270],
      Contents: str(`${MARK}-note`),
      T: str(`${MARK}-author`),
    }),
  );
  const popup = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Popup", Rect: [0, 0, 10, 10], Parent: note }));
  const reply = ctx.register(
    ctx.obj({ Type: "Annot", Subtype: "Text", Rect: [300, 250, 320, 270], IRT: note, Contents: str(`${MARK}-reply`) }),
  );
  const clip = ctx.register(
    ctx.obj({
      Type: "Annot",
      Subtype: "FileAttachment",
      Rect: [340, 250, 360, 270],
      FS: spec(`${MARK}-b.txt`),
      Contents: str(`${MARK}-clip`),
    }),
  );
  const link = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Link", Rect: [20, 200, 100, 215], A: js("link") }));
  const field = ctx.register(
    ctx.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Tx",
      T: str("f1"),
      V: str("kept value"),
      Rect: [150, 150, 300, 170],
      AA: { K: js("keystroke"), F: js("format") },
      A: js("fieldclick"),
    }),
  );
  page.node.set(N("Annots"), ctx.obj([note, popup, reply, clip, link, field]));
  catalog.set(N("AcroForm"), ctx.obj({ Fields: [field], CO: [field] }));
  // 结构树还引用着批注：光从页面上摘掉，内容仍会被写出
  catalog.set(
    N("StructTreeRoot"),
    ctx.register(
      ctx.obj({ Type: "StructTreeRoot", K: [{ Type: "StructElem", S: "Annot", K: [{ Type: "OBJR", Obj: note }] }] }),
    ),
  );
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

const ALL = { info: true, attachments: true, scripts: true, comments: true };

test("清理元数据：清单、导出无残留、撤销还原", async () => {
  const src = await dirty();
  const k = await engine();
  await open(k, src);
  const before = await k.run("metaInspect", {});
  assert.equal(before.info.Title, `${MARK}-title`);
  assert.equal(before.info.Custom, `${MARK}-custom`);
  assert.equal(before.xmp, true);
  assert.equal(before.attachments, 2);
  assert.equal(before.scripts, 8);
  assert.equal(before.thumbnails, 1);
  assert.equal(before.privateData, 2); // PieceInfo + JPEG 里的 EXIF
  assert.equal(before.hiddenLayers, 1);
  assert.equal(before.comments, 2);

  const original = await k.run("export", {});
  await k.run("metaClean", ALL);
  const after = await k.run("metaInspect", {});
  assert.deepEqual(after, {
    info: {},
    xmp: false,
    attachments: 0,
    scripts: 0,
    thumbnails: 0,
    privateData: 0,
    hiddenLayers: 0,
    comments: 0,
  });
  const cleaned = await k.run("export", {});
  assert.deepEqual(await leaks(cleaned), []);
  const idOf = (b: Uint8Array) => /\/ID\s*\[\s*<([0-9a-fA-F]+)>/.exec(Buffer.from(b).toString("latin1"))?.[1];
  assert.ok(idOf(cleaned));
  assert.notEqual(idOf(cleaned), idOf(original));
  // 正文和表单值不受影响
  await open(k, cleaned);
  const c = await k.run("content", { page: 0 });
  assert.equal(c.blocks.map((b) => b.text).join(), "visible body");
  assert.equal(c.widgets[0].value, "kept value");
  assert.deepEqual(
    c.annots.map((a) => a.type),
    ["link"],
  );

  await open(k, src);
  await k.run("metaClean", ALL);
  await k.run("undo", {});
  const restored = await k.run("metaInspect", {});
  assert.deepEqual(restored, before);
  await k.run("redo", {});
  assert.deepEqual(await leaks(await k.run("export", {})), []);
});

test("清理元数据：只清批注时其他内容保留", async () => {
  const k = await engine();
  await open(k, await dirty());
  await k.run("metaClean", { info: false, attachments: false, scripts: false, comments: true });
  const r = await k.run("metaInspect", {});
  assert.equal(r.comments, 0);
  assert.equal(r.scripts, 8);
  assert.equal(r.attachments, 2);
  assert.equal(r.info.Title, `${MARK}-title`);
});

test("JPEG 元数据段剥离后仍可解码", () => {
  const stripped = stripJpeg(jpegWithExif())!;
  assert.deepEqual(stripped, new Uint8Array(TINY_JPEG));
  assert.equal(stripJpeg(stripped), null);
});

// ---------------------------------------------------------------- 加密

const PERMS: Permissions = {
  print: true,
  copy: false,
  modify: false,
  annotate: true,
  fillForms: true,
  assemble: false,
};
const PY_PERMS = `
d = pymupdf.open(sys.argv[1])
r = {"needs": bool(d.needs_pass), "wrong": d.authenticate("nope"), "auth": d.authenticate(sys.argv[2])}
p = d.permissions
r["perm"] = {k: bool(p & v) for k, v in dict(print=pymupdf.PDF_PERM_PRINT, hq=pymupdf.PDF_PERM_PRINT_HQ, modify=pymupdf.PDF_PERM_MODIFY,
  copy=pymupdf.PDF_PERM_COPY, annotate=pymupdf.PDF_PERM_ANNOTATE, fill=pymupdf.PDF_PERM_FORM, assemble=pymupdf.PDF_PERM_ASSEMBLE).items()}
r["method"] = d.metadata["encryption"]
r["title"] = d.metadata["title"]
r["text"] = d[0].get_text()
r["pages"] = d.page_count
d[0].get_pixmap()
print(json.dumps(r))`;
const EXPECT = { print: true, hq: true, modify: false, copy: false, annotate: true, fill: true, assemble: false };

async function titled() {
  const doc = await PDFDocument.load(await rawPdf("BT /F1 24 Tf 40 200 Td (secret \\(text\\) \\\\ here) Tj ET"), {
    updateMetadata: false,
  });
  doc.setTitle("报告 (内部) \\ 终稿");
  return doc.save({ useObjectStreams: false });
}

test("加密导出：PDFium、Store、pymupdf 三方验证", async (t) => {
  const k = await engine();
  await open(k, await titled());
  const enc = await k.run("exportEncrypted", { open: "打开-pass1", owner: "owner-pass2", permissions: PERMS });
  const raw = Buffer.from(enc).toString("latin1");
  assert.ok(raw.includes("/AESV3") && raw.includes("/R 6"));
  assert.ok(!raw.includes("secret"));

  const r = await renderer();
  for (const pw of ["打开-pass1", "owner-pass2"]) {
    const d = r.open([enc], pw);
    assert.equal(d.pageCount, 1);
    savePng(d.render(0, 1), "protect-encrypted.png");
    d.close();
  }
  assert.throws(() => r.open([enc], "wrong"), /PASSWORD_REQUIRED/);
  assert.throws(() => r.open([enc], ""), /PASSWORD_REQUIRED/);

  await assert.rejects(Store.open(enc), /PASSWORD_REQUIRED/);
  await assert.rejects(Store.open(enc, "wrong"), /PASSWORD_REQUIRED/);
  for (const pw of ["打开-pass1", "owner-pass2"]) {
    const s = await Store.open(enc, pw);
    assert.equal((await shot(s)).width, 600);
  }
  const k2 = await engine();
  await open(k2, enc, "打开-pass1");
  assert.equal((await k2.run("content", { page: 0 })).blocks[0].text, "secret (text) \\ here");
  assert.equal((await k2.run("metaInspect", {})).info.Title, "报告 (内部) \\ 终稿");

  await t.test("pymupdf", { skip: !hasPython }, () => {
    const f = out("protect-encrypted.pdf", enc);
    const u = py(PY_PERMS, f, "打开-pass1");
    assert.equal(u.needs, true);
    assert.equal(u.wrong, 0);
    assert.equal(u.auth, 2);
    assert.deepEqual(u.perm, EXPECT);
    assert.match(u.method, /AES.*256|V5 R6/);
    assert.equal(u.title, "报告 (内部) \\ 终稿");
    assert.match(u.text, /secret \(text\) \\ here/);
    assert.equal(py(PY_PERMS, f, "owner-pass2").auth, 4);
  });
});

test("只设权限密码：免密打开但受限；大文档整体可读", async (t) => {
  const k = await engine();
  await open(k, sample());
  const enc = await k.run("exportEncrypted", { owner: "boss", permissions: PERMS });
  const d = (await renderer()).open([enc], "");
  assert.equal(d.pageCount, 5);
  savePng(d.render(3, 1), "protect-encrypted-sample.png");
  d.close();
  const k2 = await engine();
  await open(k2, enc);
  assert.equal((await k2.run("content", { page: 3 })).widgets.length > 3, true);
  await assert.rejects(k.run("exportEncrypted", { owner: "", permissions: PERMS }), /密码/);
  await t.test("pymupdf", { skip: !hasPython }, () => {
    const u = py(PY_PERMS, out("protect-owner-only.pdf", enc), "boss");
    assert.equal(u.needs, false);
    assert.equal(u.pages, 5);
    assert.equal(u.auth, 4);
    const v = py(
      PY_PERMS.replace(`"wrong": d.authenticate("nope"), "auth": d.authenticate(sys.argv[2])`, `"x": 0`),
      path.join(OUT, "protect-owner-only.pdf"),
      "",
    );
    assert.deepEqual(v.perm, EXPECT);
  });
});

// ---------------------------------------------------------------- 签章

/** 手写笔迹：两笔波浪，x、y 同一比例 */
const STROKES: Point[][] = [
  Array.from({ length: 40 }, (_, i): Point => [0.05 + i * 0.022, 0.18 + Math.sin(i / 4) * 0.12 * (1 - i / 60)]),
  [
    [0.15, 0.3],
    [0.5, 0.27],
    [0.92, 0.22],
  ],
];

const openssl = spawnSync("openssl", ["version"]).status === 0;

/** 用 openssl 独立验证第 n 个签名 */
function opensslVerify(pdf: Uint8Array, n = 0) {
  const text = Buffer.from(pdf).toString("latin1");
  const m = [...text.matchAll(/\/ByteRange \[(\d+) (\d+) (\d+) (\d+)\]/g)][n];
  const [a, b, c, d] = m.slice(1).map(Number);
  const hex = text.slice(b + 1, c - 1);
  const der = Buffer.from(hex, "hex");
  const len = der[1] & 0x80 ? 2 + (der[1] & 0x7f) + der.readUIntBE(2, der[1] & 0x7f) : 2 + der[1];
  const sig = out("sig.der", der.subarray(0, len));
  const data = out("sig.data", Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]));
  const r = spawnSync(
    "openssl",
    [
      "cms",
      "-verify",
      "-binary",
      "-inform",
      "DER",
      "-in",
      sig,
      "-content",
      data,
      "-noverify",
      "-out",
      path.join(OUT, "sig.out"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
}

const PY_SIG = `
d = pymupdf.open(sys.argv[1])
w = []
for i, p in enumerate(d):
    for x in p.widgets() or []:
        if x.field_type == pymupdf.PDF_WIDGET_TYPE_SIGNATURE:
            w.append({"page": i, "name": x.field_name, "signed": bool(x.is_signed)})
    p.get_pixmap()
print(json.dumps({"flags": d.get_sigflags(), "widgets": w, "pages": d.page_count, "warnings": pymupdf.TOOLS.mupdf_warnings(), "repaired": d.is_repaired}))`;

test("数字签章：生成身份、签名、自校验、篡改、追加、连续签两次", async (t) => {
  const k = await engine();
  await open(k, sample());
  const id = await k.run("identityCreate", { name: "测试 签署人", org: "示例机构", email: "signer@example.com" });
  assert.equal(id.selfSigned, true);
  assert.equal(id.name, "测试 签署人");
  assert.equal(id.org, "示例机构");
  assert.ok(Date.parse(id.expires) - Date.now() > 3 * 364 * 86400e3);
  assert.deepEqual(await k.run("identities", {}), [id]);
  assert.deepEqual(await k.run("signatures", {}), []);

  const before = await k.run("export", {});
  const signed = await k.run("exportSigned", {
    identity: id.id,
    page: 0,
    rect: { x: 300, y: 700, w: 240, h: 90 },
    reason: "同意本报告",
    location: "雾屿",
    strokes: STROKES,
  });
  // 签名不改动正在编辑的文档
  assert.deepEqual(await k.run("export", {}), before);
  out("protect-signed.pdf", signed);
  await renderPng(signed, "protect-signed.png");
  if (openssl) opensslVerify(signed);

  await open(k, signed);
  const [s] = await k.run("signatures", {});
  assert.deepEqual(
    {
      field: s.field,
      page: s.page,
      signer: s.signer,
      reason: s.reason,
      valid: s.valid,
      coversWhole: s.coversWhole,
      selfSigned: s.selfSigned,
    },
    {
      field: "签名1",
      page: 0,
      signer: "测试 签署人",
      reason: "同意本报告",
      valid: true,
      coversWhole: true,
      selfSigned: true,
    },
  );
  assert.ok(Math.abs(Date.parse(s.time!) - Date.now()) < 120e3);

  const tampered = signed.slice();
  const at = Buffer.from(tampered).indexOf("endobj");
  tampered[at - 2] ^= 1;
  await open(k, tampered).catch(() => {});
  assert.equal((await k.run("signatures", {}))[0].valid, false);

  const appended = new Uint8Array(Buffer.concat([signed, Buffer.from("\n% appended\n")]));
  await open(k, appended);
  const [t1] = await k.run("signatures", {});
  assert.deepEqual([t1.valid, t1.coversWhole], [true, false]);

  // 没改过的已签名文件再签一次：增量追加，第一个签名保持有效
  await open(k, signed);
  const twice = await k.run("exportSigned", { identity: id.id, page: 1, rect: { x: 60, y: 60, w: 220, h: 60 } });
  assert.deepEqual(twice.subarray(0, signed.length), signed);
  out("protect-signed-twice.pdf", twice);
  if (openssl) {
    opensslVerify(twice, 0);
    opensslVerify(twice, 1);
  }
  await renderPng(twice, "protect-signed-twice.png", 1);
  await open(k, twice);
  const two = await k.run("signatures", {});
  assert.deepEqual(
    two.map((x) => [x.field, x.page, x.valid, x.coversWhole]),
    [
      ["签名1", 0, true, false],
      ["签名2", 1, true, true],
    ],
  );
  // 页面删除后页码为 null，结果仍按打开时的文件给出
  await k.run("pageDelete", { pages: [0] });
  assert.deepEqual(
    (await k.run("signatures", {})).map((x) => [x.page, x.valid]),
    [
      [null, true],
      [0, true],
    ],
  );

  await t.test("pymupdf", { skip: !hasPython }, () => {
    const a = py(PY_SIG, path.join(OUT, "protect-signed.pdf"));
    assert.deepEqual([a.flags, a.repaired, a.warnings], [3, false, ""]);
    assert.deepEqual(a.widgets, [{ page: 0, name: "签名1", signed: true }]);
    const b = py(PY_SIG, path.join(OUT, "protect-signed-twice.pdf"));
    assert.deepEqual([b.flags, b.repaired, b.warnings, b.widgets.length], [3, false, "", 2]);
  });
});

test("签已有的签名域；旋转页外观为正", async () => {
  const k = await engine();
  await open(k, await rawPdf("BT /F1 18 Tf 30 260 Td (rotated page) Tj ET", { rotate: 90 }));
  const id = await k.run("identityCreate", { name: "Rotated Signer" });
  const view = (await k.run("content", { page: 0 }), { x: 40, y: 250, w: 220, h: 80 });
  const first = await k.run("exportSigned", {
    identity: id.id,
    page: 0,
    rect: view,
    strokes: STROKES,
    reason: "旋转页",
  });
  await renderPng(first, "protect-signed-rotated.png");

  // 造一个空签名域
  const doc = await PDFDocument.load(await rawPdf("BT /F1 18 Tf 30 260 Td (field) Tj ET"), { updateMetadata: false });
  const { context: ctx } = doc;
  const page = doc.getPages()[0];
  const field = ctx.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", F: 4, Rect: [40, 60, 280, 140] }) as PDFDict;
  field.set(N("T"), PDFHexString.fromText("审批"));
  field.set(N("P"), page.ref);
  const ref = ctx.register(field);
  page.node.set(N("Annots"), ctx.obj([ref]));
  doc.catalog.set(N("AcroForm"), ctx.obj({ Fields: [ref] }));
  await open(k, await doc.save({ updateFieldAppearances: false }));
  const signed = await k.run("exportSigned", { identity: id.id, field: ref.toString() });
  await renderPng(signed, "protect-signed-field.png");
  await open(k, signed);
  const [s] = await k.run("signatures", {});
  assert.deepEqual([s.field, s.page, s.valid, s.coversWhole], ["审批", 0, true, true]);
  await assert.rejects(k.run("exportSigned", { identity: id.id, field: "审批" }), /已经签过/);
  await assert.rejects(k.run("exportSigned", { identity: id.id, field: "没有" }), /找不到/);
});

test("导入 .p12：签名有效；密码错误报中文错", async () => {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01a2";
  cert.validity.notBefore = new Date(Date.now() - 86400e3);
  cert.validity.notAfter = new Date(Date.now() + 86400e3 * 30);
  const attrs = [
    { name: "commonName", value: "Imported Person" },
    { name: "organizationName", value: "Org" },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const k = await engine();
  await open(k, await rawPdf("BT /F1 18 Tf 30 260 Td (p12) Tj ET"));
  for (const algorithm of ["3des", "aes256"] as const) {
    const der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "p@ss", { algorithm })).getBytes();
    const p12 = Uint8Array.from(Buffer.from(der, "binary"));
    await assert.rejects(k.run("identityImport", { p12, password: "bad" }), /密码不正确/);
    const id = await k.run("identityImport", { p12, password: "p@ss" });
    assert.deepEqual([id.name, id.org, id.selfSigned], ["Imported Person", "Org", true]);
    const signed = await k.run("exportSigned", { identity: id.id });
    if (openssl) opensslVerify(signed);
    const k2 = await engine();
    await open(k2, signed);
    assert.equal((await k2.run("signatures", {}))[0].valid, true);
  }
  await assert.rejects(k.run("identityImport", { p12: new Uint8Array([1, 2, 3]), password: "" }), /无法读取|密码/);
});

test("交叉引用流的已签名文件续签用流；改过内容再签则整体重写", async (t) => {
  // 带一个占位签名值、用交叉引用流保存的文件
  const doc = await PDFDocument.load(await rawPdf("BT /F1 18 Tf 30 260 Td (stream xref) Tj ET"), {
    updateMetadata: false,
  });
  const { context: ctx } = doc;
  const page = doc.getPages()[0];
  const old = ctx.register(
    ctx.obj({ Type: "Sig", Filter: "Adobe.PPKLite", ByteRange: [0, 0, 0, 0], Contents: PDFHexString.of("00") }),
  );
  const field = ctx.register(
    ctx.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Sig",
      T: PDFString.of("old"),
      V: old,
      Rect: [0, 0, 0, 0],
      P: page.ref,
    }),
  );
  page.node.set(N("Annots"), ctx.obj([field]));
  doc.catalog.set(N("AcroForm"), ctx.obj({ Fields: [field], SigFlags: 3 }));
  const src = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  assert.ok(Buffer.from(src).toString("latin1").includes("/XRef"));

  const k = await engine();
  await open(k, src);
  assert.equal((await k.run("signatures", {}))[0].valid, false);
  const id = await k.run("identityCreate", { name: "A" });
  const signed = await k.run("exportSigned", { identity: id.id, page: 0, rect: { x: 20, y: 100, w: 160, h: 50 } });
  assert.deepEqual(signed.subarray(0, src.length), src);
  if (openssl) opensslVerify(signed);
  await renderPng(signed, "protect-signed-xref.png");
  await open(k, signed);
  assert.deepEqual(
    (await k.run("signatures", {})).map((s) => [s.field, s.valid, s.coversWhole]),
    [
      ["old", false, false],
      ["签名1", true, true],
    ],
  );

  await t.test("pymupdf", { skip: !hasPython }, () => {
    const a = py(PY_SIG, out("protect-signed-xref.pdf", signed));
    assert.deepEqual([a.repaired, a.warnings, a.widgets.length], [false, "", 2]);
  });

  await k.run("pageRotate", { pages: [0], by: 90 });
  const rewritten = await k.run("exportSigned", { identity: id.id, page: 0, rect: { x: 20, y: 40, w: 160, h: 50 } });
  assert.notDeepEqual(rewritten.subarray(0, signed.length), signed);
  await open(k, rewritten);
  assert.deepEqual(
    (await k.run("signatures", {})).map((s) => [s.field, s.valid]),
    [
      ["old", false],
      ["签名1", false],
      ["签名2", true],
    ],
  );
});

test("加密导出不加密已有签名的 Contents", async () => {
  const k = await engine();
  await open(k, await rawPdf("BT /F1 18 Tf 30 260 Td (sig) Tj ET"));
  const id = await k.run("identityCreate", { name: "B" });
  const signed = await k.run("exportSigned", { identity: id.id });
  const contents = /\/Contents <([0-9a-f]{64})/.exec(Buffer.from(signed).toString("latin1"))![1];
  await open(k, signed);
  const enc = await k.run("exportEncrypted", { owner: "o", permissions: PERMS });
  assert.ok(Buffer.from(enc).toString("latin1").includes(contents));

  // 带打开密码的已签名文件：字段信息能解密读出（整体重写过，签名本身应判无效）
  const locked = await k.run("exportEncrypted", { open: "pw", owner: "o", permissions: PERMS });
  await open(k, locked, "pw");
  const [s] = await k.run("signatures", {});
  assert.deepEqual([s.field, s.signer, s.valid], ["签名1", "B", false]);
});
