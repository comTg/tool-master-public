import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { type PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "@cantoo/pdf-lib";
import { Engine } from "../../src/lib/pdf-editor/engine/kernel";
import { SAMPLE, donorDeps, fontFile, pdfiumWasm } from "./util";

const MARK = "TOPSECRET";

/** 在所有流（解压后）与字典里搜索明文 */
async function leaks(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const out: string[] = [];
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    let s = o instanceof PDFRawStream ? o.dict.toString() : o.toString();
    if (o instanceof PDFRawStream) {
      try {
        s += Buffer.from(decodePDFRawStream(o).decode()).toString("latin1");
      } catch {
        s += Buffer.from(o.contents).toString("latin1");
      }
    }
    if (s.includes(MARK) || s.includes(Buffer.from(MARK).toString("hex").toUpperCase())) out.push(ref.toString());
  }
  return out;
}

test("涂黑：图片、表单对象、共享资源、结构树里都不留原文", async () => {
  const doc = await PDFDocument.create(),
    { context: ctx } = doc;
  const N = (s: string) => PDFName.of(s);
  const raw = new TextEncoder().encode(MARK.padEnd(12 * 12, "."));
  const im = ctx.register(
    PDFRawStream.of(
      ctx.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: 12,
        Height: 12,
        BitsPerComponent: 8,
        ColorSpace: "DeviceGray",
      }) as PDFDict,
      raw,
    ),
  );
  const font = ctx.register(
    ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica", Encoding: "WinAnsiEncoding" }),
  );
  const fm = ctx.register(
    ctx.stream(`BT /F1 20 Tf 10 10 Td (${MARK}) Tj ET`, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 200, 50],
      Resources: ctx.obj({ Font: { F1: font } }),
    }),
  );
  // 两页共用同一份资源字典，第二页并不画这些对象
  const res = ctx.register(ctx.obj({ XObject: { Im: im, Fm: fm }, Font: { F1: font } }));
  const pages = [doc.addPage([400, 300]), doc.addPage([400, 300])];
  pages[0].node.set(
    N("Contents"),
    ctx.register(
      ctx.stream(
        `q 100 0 0 100 20 150 cm /Im Do Q q 1 0 0 1 150 150 cm /Fm Do Q /Span <</ActualText (${MARK})>> BDC BT /F1 14 Tf 20 60 Td (${MARK}) Tj ET EMC`,
      ),
    ),
  );
  pages[1].node.set(N("Contents"), ctx.register(ctx.stream("BT /F1 14 Tf 20 60 Td (clean page) Tj ET")));
  for (const p of pages) p.node.set(N("Resources"), res);
  const el = ctx.register(ctx.obj({ Type: "StructElem", S: "Figure", Pg: pages[0].ref }));
  (ctx.lookup(el) as PDFDict).set(N("Alt"), (await import("@cantoo/pdf-lib")).PDFString.of(MARK));
  doc.catalog.set(N("StructTreeRoot"), ctx.register(ctx.obj({ Type: "StructTreeRoot", K: [el] })));
  const src = await doc.save({ useObjectStreams: false });
  assert.ok((await leaks(src)).length >= 4);

  const k = await Engine.create({ ...donorDeps, wasm: pdfiumWasm(), fontSync: fontFile });
  await k.run("open", { bytes: src });
  await k.run("annotAdd", { page: 0, init: { type: "redact", rects: [{ x: 0, y: 0, w: 400, h: 300 }] } });
  const r = await k.run("redactApply", {});
  assert.deepEqual([r.report.images, r.report.glyphs], [1, MARK.length * 2]);
  assert.deepEqual(await leaks(await k.run("export", {})), []);
  // 撤销仍能恢复；重做后再导出依旧干净
  await k.run("undo", {});
  assert.ok((await leaks(await k.run("export", {}))).length >= 4);
  await k.run("redo", {});
  assert.deepEqual(await leaks(await k.run("export", {})), []);
});

test("涂黑只盖住图片一角：重编码后的图片不含被盖住的像素", async () => {
  const k = await Engine.create({ ...donorDeps, wasm: pdfiumWasm(), fontSync: fontFile });
  await k.run("open", { bytes: new Uint8Array(readFileSync(SAMPLE)) });
  const c = await k.run("content", { page: 0 });
  const img = c.objects.find((o) => o.kind === "image")!;
  await k.run("annotAdd", {
    page: 0,
    init: { type: "redact", rects: [{ x: img.rect.x, y: img.rect.y, w: img.rect.w / 2, h: img.rect.h }] },
  });
  await k.run("redactApply", {});
  const out = await k.run("export", {});
  const k2 = await Engine.create({ ...donorDeps, wasm: pdfiumWasm(), fontSync: fontFile });
  await k2.run("open", { bytes: out });
  const px = await k2.run("extractImage", {
    page: 0,
    object: (await k2.run("content", { page: 0 })).objects.find((o) => o.kind === "image")!.id,
  });
  for (let y = 0; y < px.height; y += 7)
    for (let x = 0; x < px.width / 2 - 2; x += 7) {
      const o = (y * px.width + x) * 4;
      assert.ok(px.data[o] + px.data[o + 1] + px.data[o + 2] === 0, `像素 ${x},${y} 未涂黑`);
    }
});

test("搜索涂黑覆盖看不见的和竖排的文字：OCR 层、被裁掉的、逐字竖排", async () => {
  const doc = await PDFDocument.create(),
    { context: ctx } = doc;
  const N = (s: string) => PDFName.of(s);
  const page = doc.addPage([400, 300]);
  const f1 = ctx.register(
    ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica", Encoding: "WinAnsiEncoding" }),
  );
  const cid = ctx.register(ctx.obj({ Type: "Font", Subtype: "CIDFontType0", BaseFont: "STSong-Light", DW: 1000 }));
  const v = ctx.register(
    ctx.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: "STSong-Light",
      Encoding: "UniGB-UCS2-V",
      DescendantFonts: [cid],
    }),
  );
  page.node.set(N("Resources"), ctx.obj({ Font: { F1: f1, V: v } }));
  const han = [..."机密"]
    .map((c) => c.charCodeAt(0).toString(16))
    .map((h) => `<${h}> Tj`)
    .join(" ");
  page.node.set(
    N("Contents"),
    ctx.register(
      ctx.stream(
        `BT 3 Tr /F1 14 Tf 20 250 Td (ocr ${MARK} layer) Tj ET q 0 0 10 10 re W n BT 0 Tr /F1 14 Tf 20 200 Td (clipped ${MARK}) Tj ET Q BT 0 Tr /V 20 Tf 300 250 Td ${han} ET`,
      ),
    ),
  );
  const k = await Engine.create({ ...donorDeps, wasm: pdfiumWasm(), fontSync: fontFile });
  await k.run("open", { bytes: await doc.save({ useObjectStreams: false }) });
  assert.equal(
    (await k.run("content", { page: 0 })).blocks.filter((b) => b.editable).length,
    0,
    "看不见的文字不应可选中编辑",
  );
  const hits = [...(await k.run("find", { query: MARK })), ...(await k.run("find", { query: "机密" }))];
  assert.deepEqual(
    hits.map((h) => h.block),
    [-1, -1, -1],
  );
  assert.equal((await k.run("replace", { hits, text: "x" })).replaced, 0);
  await k.run("annotAdd", { page: 0, init: { type: "redact", rects: hits.flatMap((h) => h.rects) } });
  await k.run("redactApply", {});
  const out = await k.run("export", {});
  assert.deepEqual(await leaks(out), []);
  await k.run("open", { bytes: out });
  const left = await k.run("find", { query: "机" });
  assert.deepEqual(
    left.map((h) => [h.before, h.match, h.after]),
    [],
  );
  assert.equal((await k.run("find", { query: "layer" })).length, 1, "同一行其余文字应保留");
});

test("手动画框涂黑竖排文字、镜像文字和组合符号：真正删除，框外的保留", async () => {
  const doc = await PDFDocument.create(),
    { context: ctx } = doc;
  const N = (s: string) => PDFName.of(s);
  const page = doc.addPage([400, 300]);
  const cid = ctx.register(ctx.obj({ Type: "Font", Subtype: "CIDFontType0", BaseFont: "STSong-Light", DW: 1000 }));
  const v = ctx.register(
    ctx.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: "STSong-Light",
      Encoding: "UniGB-UCS2-V",
      DescendantFonts: [cid],
    }),
  );
  // 组合符号 U+0301 宽度为 0
  const cz = ctx.register(ctx.obj({ Type: "Font", Subtype: "CIDFontType0", BaseFont: "STSong-Light", DW: 0 }));
  const z = ctx.register(
    ctx.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: "STSong-Light",
      Encoding: "UniGB-UCS2-H",
      DescendantFonts: [cz],
    }),
  );
  const f1 = ctx.register(
    ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica", Encoding: "WinAnsiEncoding" }),
  );
  page.node.set(N("Resources"), ctx.obj({ Font: { V: v, Z: z, F1: f1 } }));
  const hex = (s: string) => `<${[...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("")}>`;
  page.node.set(
    N("Contents"),
    ctx.register(
      ctx.stream(
        `BT /V 20 Tf 300 280 Td ${hex("绝密文件公开部分")} Tj ET BT /F1 20 Tf -1 0 0 1 150 200 Tm (MIRROR) Tj ET BT /Z 20 Tf 50 100 Td <0301> Tj ET`,
      ),
    ),
  );
  const k = await Engine.create({ ...donorDeps, wasm: pdfiumWasm(), fontSync: fontFile });
  await k.run("open", { bytes: await doc.save({ useObjectStreams: false }) });
  // 竖排前四个字约占 y 20–100
  await k.run("annotAdd", {
    page: 0,
    init: {
      type: "redact",
      rects: [
        { x: 285, y: 15, w: 30, h: 84 },
        { x: 60, y: 80, w: 100, h: 30 },
        { x: 45, y: 180, w: 20, h: 30 },
      ],
    },
  });
  const r = await k.run("redactApply", {});
  assert.equal(r.report.glyphs, 4 + 6 + 1);
  await k.run("open", { bytes: await k.run("export", {}) });
  for (const q of ["绝", "密", "文", "件", "MIRROR", "\u0301"])
    assert.equal((await k.run("find", { query: q })).length, 0, q);
  assert.equal((await k.run("find", { query: "公开部分" })).length, 1);
});

test("搜索涂黑覆盖水印、页眉页脚和贝茨号里的字", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([400, 300]);
  const k = await Engine.create({ ...donorDeps, wasm: pdfiumWasm(), fontSync: fontFile });
  await k.run("open", { bytes: await doc.save() });
  const gray: [number, number, number] = [0.5, 0.5, 0.5];
  await k.run("watermark", {
    pages: [0],
    mark: { text: `水印${MARK}`, size: 24, color: gray, opacity: 0.3, angle: 30, at: "mc", tile: false, under: false },
  });
  await k.run("headerFooter", {
    pages: [0],
    hf: { header: [`甲${MARK}`, "", ""], footer: ["", "", ""], size: 9, color: gray, margin: 24, start: 1 },
  });
  await k.run("bates", {
    pages: [0],
    bates: { prefix: MARK, suffix: "", digits: 4, start: 1, at: "br", size: 10, color: gray, margin: 24 },
  });
  const hits = await k.run("find", { query: MARK });
  assert.equal(hits.length, 3);
  assert.ok(
    hits.every((h) => h.block === -1),
    "只能定位，不能当正文替换",
  );
  const [from, to] = [hits[1].rects[0], hits[1].rects[0]];
  assert.equal(
    (await k.run("selectText", { page: 0, from: [from.x, from.y], to: [to.x + to.w, to.y + to.h] })).text,
    "",
    "拖选正文时不该带上装饰文字",
  );
  await k.run("annotAdd", { page: 0, init: { type: "redact", rects: hits.flatMap((h) => h.rects) } });
  await k.run("redactApply", {});
  assert.equal((await k.run("find", { query: MARK })).length, 0);
  assert.deepEqual(await leaks(await k.run("export", {})), []);
});

test("界面手里的版本过期时不执行渲染和读取，不同文档的版本号不会撞上", async () => {
  const k = await Engine.create({ ...donorDeps, wasm: pdfiumWasm(), fontSync: fontFile });
  const doc = await PDFDocument.create();
  doc.addPage([400, 300]);
  doc.addPage([300, 400]);
  const bytes = await doc.save();
  const a = await k.run("open", { bytes });
  assert.equal((await k.run("content", { page: 1, version: a.version })).stale, undefined);
  await k.run("pageDelete", { pages: [1] });
  assert.equal((await k.run("content", { page: 1, version: a.version })).stale, true);
  assert.equal((await k.run("render", { page: 1, scale: 1, version: a.version })).stale, true);
  assert.notEqual((await k.run("open", { bytes })).version, a.version);
});
