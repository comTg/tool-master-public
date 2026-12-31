import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFRef,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
} from "@cantoo/pdf-lib";
import { findDecos } from "../../src/lib/pdf-editor/engine/doc-deco";
import { interpret, pageContent } from "../../src/lib/pdf-editor/engine/interp";
import { Engine } from "../../src/lib/pdf-editor/engine/kernel";
import { FontCache } from "../../src/lib/pdf-editor/engine/pdffont";
import type { Store } from "../../src/lib/pdf-editor/engine/store";
import type { Bitmap, Watermark } from "../../src/lib/pdf-editor/protocol";
import { encodeJpeg } from "./jpeg";
import { SAMPLE, diff, donorDeps, fontFile, pdfiumWasm, renderer, savePng } from "./util";

const S = 1.25;

/** 生成 PNG：色带加圆形，alpha 为真时左右渐隐 */
function png(w: number, h: number, alpha = false): Uint8Array {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  let seed = 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      const i = y * (w * 4 + 1) + 1 + x * 4,
        inside = Math.hypot(x - w / 2, y - h / 2) < h / 3,
        grain = (seed >>> 28) - 8;
      raw[i] = (inside ? 220 : 30 + (180 * x) / w) + grain;
      raw[i + 1] = (inside ? 120 : 90 + (100 * y) / h) + grain;
      raw[i + 2] = (inside ? 60 : 160) + grain;
      raw[i + 3] = alpha ? Math.round((255 * x) / (w - 1)) : 255;
    }
  const chunk = (t: string, d: Buffer) => {
    const o = Buffer.alloc(12 + d.length);
    o.writeUInt32BE(d.length);
    o.write(t, 4, "latin1");
    d.copy(o, 8);
    o.writeUInt32BE(crc32(o.subarray(4, 8 + d.length)), 8 + d.length);
    return o;
  };
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(w);
  ih.writeUInt32BE(h, 4);
  ih[8] = 8;
  ih[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ih),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- 测试文档

const engine = () =>
  Engine.create({
    ...donorDeps,
    wasm: pdfiumWasm(),
    fontSync: fontFile,
    encodeJpeg: async (b, quality) => encodeJpeg(b, quality),
  });

/** 三页：正常、/Rotate 90、带 CropBox */
async function threePages(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) {
    const page = d.addPage([400, 500]);
    const at = i === 1 ? { rotate: degrees(90) } : {};
    for (let k = 0; k < 8; k++)
      page.drawText(`page ${i + 1} body line ${k + 1} of plain text`, {
        x: i === 1 ? 160 + k * 18 : 70,
        y: i === 1 ? 80 : 340 - k * 18,
        size: 12,
        font,
        ...at,
      });
    page.drawRectangle({ x: 60, y: 70, width: 90, height: 60, color: rgb(0.2, 0.5, 0.7) });
    if (i === 1) page.setRotation(degrees(90));
    if (i === 2) page.setCropBox(40, 40, 320, 420);
  }
  d.setTitle("装饰测试");
  return d.save();
}

const render = async (k: Engine, page: number, scale = S) => k.run("render", { page, scale });
const all = (k: Engine) => k.store.pageRefs.map((_, i) => i);
const shots = (k: Engine) => Promise.all(all(k).map((i) => render(k, i)));

function same(a: Bitmap[], b: Bitmap[], what: string) {
  a.forEach((x, i) => assert.equal(diff(x, b[i]), 0, `${what}：第 ${i + 1} 页不一致`));
}

/** 变化像素的包围盒（按页面宽高归一化） */
function changedBox(a: Bitmap, b: Bitmap) {
  let x0 = Number.POSITIVE_INFINITY,
    y0 = Number.POSITIVE_INFINITY,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      if (
        Math.abs(a.data[i] - b.data[i]) +
          Math.abs(a.data[i + 1] - b.data[i + 1]) +
          Math.abs(a.data[i + 2] - b.data[i + 2]) <
        40
      )
        continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  assert.ok(x1 >= 0, "画面没有变化");
  return { x0: x0 / a.width, y0: y0 / a.height, x1: x1 / a.width, y1: y1 / a.height };
}

/** 导出后用全新的引擎打开，逐页渲染一致 */
async function reopened(k: Engine, what: string): Promise<Engine> {
  const now = await shots(k);
  const re = await engine();
  await re.run("open", { bytes: await k.run("export", {}) });
  same(now, await shots(re), `${what}（重新打开）`);
  return re;
}

/** 撤销回到 before，重做回到当前 */
async function undoRedo(k: Engine, before: Bitmap[], what: string) {
  const after = await shots(k);
  await k.run("undo", {});
  same(before, await shots(k), `${what}（撤销）`);
  await k.run("redo", {});
  same(after, await shots(k), `${what}（重做）`);
}

const pageText = (store: Store, i: number) => {
  const m = interpret(store, new FontCache(store.ctx), i);
  return m.items.flatMap((it) =>
    it.kind === "text"
      ? [{ text: it.glyphs.map((g) => g.ch).join(""), x: it.glyphs[0].x, y: it.glyphs[0].y, w: m.w, h: m.h }]
      : [],
  );
};

const mark = (over: Partial<Watermark> = {}): Watermark => ({
  text: "内部资料 DRAFT",
  size: 36,
  color: [0.85, 0.15, 0.1],
  opacity: 0.45,
  angle: 30,
  at: "mc",
  tile: false,
  under: false,
  ...over,
});

// ---------------------------------------------------------------- 裁剪

test("裁剪页面：视图坐标，旋转页与已裁剪页都对，可恢复", async () => {
  const k = await engine();
  await k.run("open", { bytes: await threePages() });
  const before = await shots(k);
  const rect = { x: 50, y: 60, w: 250, h: 200 };
  const st = await k.run("pageCrop", { pages: [0, 1, 2], rect });
  for (const i of [0, 1, 2]) assert.deepEqual([st.pages[i].w, st.pages[i].h], [250, 200], `第 ${i + 1} 页尺寸`);
  for (const i of [0, 1, 2]) {
    const got = await render(k, i, 1);
    // 裁剪后的整页应当就是原页面上那一块
    const open = (await renderer()).open(k.store.chunks());
    open.close();
    const k0 = await engine();
    await k0.run("open", { bytes: await threePages() });
    const want = await k0.run("render", { page: i, scale: 1, clip: rect });
    assert.ok(diff(got, want) < 0.004, `第 ${i + 1} 页裁剪内容 ${diff(got, want)}`);
    savePng(got, `doc-crop-${i}.png`);
  }
  await undoRedo(k, before, "裁剪");
  const re = await reopened(k, "裁剪");
  assert.equal((await re.run("render", { page: 1, scale: 1 })).width, 250);
  await k.run("pageCrop", { pages: [0, 1], rect: null });
  const restored = await shots(k);
  assert.equal(diff(restored[0], before[0]), 0);
  assert.equal(diff(restored[1], before[1]), 0);
  await assert.rejects(k.run("pageCrop", { pages: [0], rect: { x: 0, y: 0, w: 1, h: 1 } }), /太小/);
});

// ---------------------------------------------------------------- 装饰

test("水印：方向按看到的页面，重复应用替换旧的，移除后逐像素还原", async () => {
  const k = await engine();
  await k.run("open", { bytes: await threePages() });
  const before = await shots(k);

  // 左上角、不旋转：三页（含旋转、裁剪）都应当出现在左上
  await k.run("watermark", { pages: [0, 1, 2], mark: mark({ at: "tl", angle: 0, size: 24, opacity: 1 }) });
  let now = await shots(k);
  for (let i = 0; i < 3; i++) {
    savePng(now[i], `doc-mark-tl-${i}.png`);
    const b = changedBox(before[i], now[i]);
    assert.ok(b.x0 < 0.12 && b.y0 < 0.1 && b.x1 < 0.75 && b.y1 < 0.2, `第 ${i + 1} 页位置 ${JSON.stringify(b)}`);
    assert.ok(b.x1 - b.x0 > (b.y1 - b.y0) * 3, "文字应当是横着的");
  }

  await k.run("watermark", { pages: [0, 1, 2], mark: mark({ tile: true }) });
  now = await shots(k);
  now.forEach((b, i) => savePng(b, `doc-mark-tile-${i}.png`));
  for (let i = 0; i < 3; i++)
    assert.equal(findDecos(pageContent(k.store, k.store.page(i)).bytes).length, 1, "旧水印应当被换掉");
  assert.deepEqual((await k.run("decoInfo", {})).watermark, [0, 1, 2]);
  const re = await reopened(k, "水印");
  assert.deepEqual((await re.run("decoInfo", {})).watermark, [0, 1, 2]);

  // 重开后依然能移除，并逐像素还原
  await re.run("decoRemove", { pages: [0, 1, 2], kind: "watermark" });
  same(before, await shots(re), "移除水印");
  assert.deepEqual((await re.run("decoInfo", {})).watermark, []);

  await k.run("decoRemove", { pages: [1], kind: "watermark" });
  assert.deepEqual((await k.run("decoInfo", {})).watermark, [0, 2]);
  assert.equal(diff((await shots(k))[1], before[1]), 0);
  await k.run("undo", {});
  await k.run("undo", {});
  await k.run("undo", {});
  same(before, await shots(k), "撤销两次水印");
});

test("水印：图片、垫底；背景颜色与图片铺满，且始终在垫底水印之下", async () => {
  const k = await engine();
  await k.run("open", { bytes: await threePages() });
  const before = await shots(k);
  await k.run("watermark", {
    pages: [1],
    mark: mark({
      text: undefined,
      image: { bytes: png(240, 160, true), mime: "image/png" },
      size: 180,
      angle: 0,
      opacity: 0.8,
      under: true,
    }),
  });
  let now = await render(k, 1);
  savePng(now, "doc-mark-image.png");
  const b = changedBox(before[1], now);
  assert.ok(Math.abs((b.x0 + b.x1) / 2 - 0.55) < 0.15 && b.x1 - b.x0 > 0.25, `图片水印位置 ${JSON.stringify(b)}`);

  await k.run("background", { pages: [0, 1, 2], bg: { color: [1, 0.95, 0.8], opacity: 1 } });
  now = await render(k, 1);
  savePng(now, "doc-background-color.png");
  const order = findDecos(pageContent(k.store, k.store.page(1)).bytes).map((s) => s.kind);
  assert.deepEqual(order, ["background", "watermark"]);
  // 正文与图形仍然盖在背景上面
  const px = (bm: Bitmap, x: number, y: number) => [
    ...bm.data.subarray((Math.round(y * bm.height) * bm.width + Math.round(x * bm.width)) * 4).subarray(0, 3),
  ];
  assert.deepEqual(px(now, 0.02, 0.02), [255, 242, 204]);

  // 垫底水印重新应用后仍在背景之上
  await k.run("watermark", { pages: [1], mark: mark({ under: true, opacity: 1 }) });
  assert.deepEqual(
    findDecos(pageContent(k.store, k.store.page(1)).bytes).map((s) => s.kind),
    ["background", "watermark"],
  );
  savePng(await render(k, 1), "doc-mark-under.png");

  const state = await shots(k);
  await k.run("background", {
    pages: [0, 1, 2],
    bg: { image: { bytes: png(300, 200), mime: "image/png" }, opacity: 0.35 },
  });
  now = await render(k, 2);
  savePng(now, "doc-background-image.png");
  const c = changedBox(before[2], now);
  assert.ok(c.x0 === 0 && c.y0 === 0 && c.x1 > 0.99 && c.y1 > 0.99, "背景图应当铺满看到的页面");
  await undoRedo(k, state, "背景图");
  await reopened(k, "背景");
  await assert.rejects(k.run("background", { pages: [0], bg: { opacity: 1 } }), /请选择/);
});

test("页眉页脚与贝茨页码：占位符、位置、补零", async () => {
  const k = await engine();
  await k.run("open", { bytes: await threePages() });
  const before = await shots(k);
  await k.run("headerFooter", {
    pages: [0, 1, 2],
    hf: {
      header: ["{title}", "", "{date}"],
      footer: ["", "第 {page} 页 / 共 {pages} 页", ""],
      size: 10,
      color: [0.1, 0.1, 0.5],
      margin: 18,
      start: 5,
    },
  });
  await k.run("bates", {
    pages: [0, 1, 2],
    bates: { prefix: "CASE-", suffix: "-A", digits: 6, start: 42, at: "br", size: 9, color: [0, 0, 0], margin: 18 },
  });
  const now = await shots(k);
  now.forEach((b, i) => savePng(b, `doc-headfoot-${i}.png`));
  for (let i = 0; i < 3; i++) {
    const items = pageText(k.store, i);
    const find = (re: RegExp) => {
      const t = items.find((x) => re.test(x.text));
      assert.ok(t, `第 ${i + 1} 页缺少 ${re}`);
      return t;
    };
    const title = find(/^装饰测试$/),
      date = find(/^\d{4}-\d\d-\d\d$/),
      foot = find(new RegExp(`^第 ${i + 5} 页 / 共 7 页$`)),
      bates = find(new RegExp(`^CASE-0000${42 + i}-A$`));
    assert.ok(Math.abs(title.x - 18) < 0.5 && title.y > 18 && title.y < 30, "左页眉");
    assert.ok(date.x > date.w - 80 && date.y < 30, "右页眉");
    assert.ok(foot.y > foot.h - 24 && Math.abs(foot.x - (foot.w / 2 - 45)) < 20, "居中页脚");
    assert.ok(bates.y > bates.h - 24 && bates.x > bates.w - 100, "贝茨号在右下");
  }
  assert.deepEqual(await k.run("decoInfo", {}), {
    watermark: [],
    background: [],
    headerFooter: [0, 1, 2],
    bates: [0, 1, 2],
  });
  // 只换页眉页脚，不影响贝茨号
  await k.run("headerFooter", {
    pages: [0],
    hf: { header: ["", "新页眉", ""], footer: ["", "", ""], size: 10, color: [0, 0, 0], margin: 18, start: 1 },
  });
  const texts = pageText(k.store, 0).map((t) => t.text);
  assert.ok(texts.includes("新页眉") && texts.includes("CASE-000042-A") && !texts.includes("装饰测试"));
  await k.run("undo", {});
  same(now, await shots(k), "撤销页眉");
  const re = await reopened(k, "页眉页脚");
  await re.run("decoRemove", { pages: [0, 1, 2], kind: "headerFooter" });
  await re.run("decoRemove", { pages: [0, 1, 2], kind: "bates" });
  same(before, await shots(re), "移除页眉页脚与贝茨号");
});

test("装饰不会混进正文文本块", async () => {
  const k = await engine();
  await k.run("open", { bytes: await threePages() });
  const body = (await k.run("content", { page: 0 })).blocks.map((b) => b.text);
  await k.run("headerFooter", {
    pages: [0],
    hf: {
      header: ["", "page header", ""],
      footer: ["", "page footer", ""],
      size: 12,
      color: [0, 0, 0],
      margin: 60,
      start: 1,
    },
  });
  const now = (await k.run("content", { page: 0 })).blocks.map((b) => b.text);
  assert.deepEqual(now, body);
});

// ---------------------------------------------------------------- 附件与书签

test("附件：中文名、重名、读取、删除、撤销与重开", async () => {
  const k = await engine();
  await k.run("open", { bytes: await threePages() });
  const data = new Uint8Array(3000).map((_, i) => (i * 7) % 251);
  await k.run("attachAdd", { name: "实验数据.csv", bytes: data, mime: "text/csv", description: "原始记录" });
  await k.run("attachAdd", { name: "实验数据.csv", bytes: Uint8Array.of(1, 2, 3) });
  await k.run("attachAdd", { name: "a-notes (v1).txt", bytes: new TextEncoder().encode("hello") });
  let list = await k.run("attachments", {});
  assert.deepEqual(list.map((a) => a.name).sort(), ["a-notes (v1).txt", "实验数据 (2).csv", "实验数据.csv"]);
  const main = list.find((a) => a.name === "实验数据.csv")!;
  assert.equal(main.size, 3000);
  assert.equal(main.description, "原始记录");
  assert.ok(Date.now() - Date.parse(main.modified!) < 60_000);
  const got = await k.run("attachGet", { id: main.id });
  assert.deepEqual(got, data);
  // 返回的是副本：传走缓冲区后还能再读
  got.fill(0);
  assert.deepEqual(await k.run("attachGet", { id: main.id }), data);

  const bytes = await k.run("export", {});
  const other = await PDFDocument.load(bytes);
  assert.equal(other.getAttachments().length, 3, "别的实现也能读到");
  const re = await engine();
  await re.run("open", { bytes });
  list = await re.run("attachments", {});
  assert.equal(list.length, 3);
  await re.run("attachRemove", { id: list.find((a) => a.name === "实验数据.csv")!.id });
  assert.deepEqual((await re.run("attachments", {})).map((a) => a.name).sort(), [
    "a-notes (v1).txt",
    "实验数据 (2).csv",
  ]);
  const slim = await re.run("export", {});
  assert.ok(slim.length < bytes.length, "删掉的附件内容不应留在导出里");
  await re.run("undo", {});
  assert.equal((await re.run("attachments", {})).length, 3);
  await re.run("redo", {});
  assert.equal((await re.run("attachments", {})).length, 2);
});

test("附件与书签：多层名称树、命名目的地、动作与样式", async () => {
  const d = await PDFDocument.load(await threePages());
  const ctx = d.context,
    N = (s: string) => PDFName.of(s);
  const pages = d.getPages().map((p) => p.ref);
  const spec = (name: string) => {
    const file = ctx.register(ctx.stream(`content of ${name}`, { Type: "EmbeddedFile" }));
    return ctx.register(ctx.obj({ Type: "Filespec", F: PDFString.of(name), EF: { F: file } }));
  };
  const leaf = (names: string[], values: PDFRef[]) =>
    ctx.register(
      ctx.obj({
        Names: names.flatMap((n, i) => [PDFString.of(n), values[i]]),
        Limits: [PDFString.of(names[0]), PDFString.of(names.at(-1)!)],
      }),
    );
  const files = ctx.register(
    ctx.obj({ Kids: [leaf(["a.txt"], [spec("a.txt")]), leaf(["m.txt", "z.txt"], [spec("m.txt"), spec("z.txt")])] }),
  );
  const dests = ctx.register(
    ctx.obj({ Names: [PDFString.of("chapter2"), ctx.obj({ D: [pages[1], "XYZ", 100, 300, 0] })] }),
  );
  d.catalog.set(N("Names"), ctx.obj({ EmbeddedFiles: files, Dests: dests }));
  d.catalog.set(N("Dests"), ctx.obj({ legacy: [pages[2], "FitH", 400] }));

  const root = ctx.nextRef(),
    a = ctx.nextRef(),
    b = ctx.nextRef(),
    c = ctx.nextRef(),
    child = ctx.nextRef();
  const title = (s: string) => d.context.obj({ Title: PDFString.of(s) }) as PDFDict;
  const item = (ref: PDFRef, name: string, set: Record<string, unknown>) => {
    const o = title(name);
    for (const [k, v] of Object.entries(set)) o.set(N(k), v as never);
    ctx.assign(ref, o);
  };
  item(a, "first", {
    Parent: root,
    Next: b,
    Dest: ctx.obj([pages[0], "XYZ", 0, 450, 0]),
    F: PDFNumber.of(2),
    First: child,
    Last: child,
    Count: PDFNumber.of(1),
  });
  item(child, "named child", { Parent: a, Dest: PDFString.of("chapter2"), F: PDFNumber.of(1) });
  item(b, "legacy", { Parent: root, Next: c, Dest: N("legacy") });
  item(c, "action", { Parent: root, A: ctx.obj({ S: "GoTo", D: [pages[2], "Fit"] }), Next: a });
  ctx.assign(root, ctx.obj({ Type: "Outlines", First: a, Last: c, Count: 3 }));
  d.catalog.set(N("Outlines"), root);

  const k = await engine();
  await k.run("open", { bytes: await d.save({ useObjectStreams: false }) });
  const out = await k.run("outline", {});
  assert.deepEqual(out, [
    {
      title: "first",
      page: 0,
      y: 50,
      bold: true,
      children: [{ title: "named child", page: 1, y: 100, italic: true, children: [] }],
    },
    { title: "legacy", page: 2, y: 60, children: [] },
    { title: "action", page: 2, children: [] },
  ]);
  assert.deepEqual(
    (await k.run("attachments", {})).map((x) => x.name),
    ["a.txt", "m.txt", "z.txt"],
  );
  await k.run("attachAdd", { name: "b.txt", bytes: Uint8Array.of(66) });
  const re = await engine();
  await re.run("open", { bytes: await k.run("export", {}) });
  assert.deepEqual(
    (await re.run("attachments", {})).map((x) => x.name),
    ["a.txt", "b.txt", "m.txt", "z.txt"],
  );
  const names = re.store.ctx.lookup(re.store.root.get(N("Names")), PDFDict);
  assert.ok(names.lookup(N("EmbeddedFiles"), PDFDict).lookup(N("Names"), PDFArray).size() === 8);
  assert.ok(names.has(N("Dests")), "其他名称树不受影响");
  assert.equal((await re.run("outline", {})).length, 3);
});

// ---------------------------------------------------------------- 压缩

test("压缩：降采样、保留透明、合并重复流，当前文档不动", async () => {
  const d = await PDFDocument.create();
  const solid = await d.embedPng(png(900, 600)),
    soft = await d.embedPng(png(600, 400, true));
  const small = await d.embedPng(png(200, 134));
  const bits = d.context.register(
    d.context.stream(new Uint8Array((800 / 8) * 800).fill(0x0f), {
      Type: "XObject",
      Subtype: "Image",
      Width: 800,
      Height: 800,
      ColorSpace: "DeviceGray",
      BitsPerComponent: 1,
    }),
  );
  for (let i = 0; i < 2; i++) {
    const page = d.addPage([400, 500]);
    page.drawRectangle({ x: 0, y: 0, width: 400, height: 500, color: rgb(0.9, 0.85, 0.7) });
    page.drawImage(solid, { x: 40, y: 300, width: 216, height: 144 });
    page.drawImage(soft, { x: 40, y: 120, width: 144, height: 96, rotate: degrees(i ? 12 : 0) });
    page.drawImage(small, { x: 230, y: 120, width: 150, height: 100.5 });
    page.node.setXObject(PDFName.of("Bits"), bits);
    page.node.addContentStream(d.context.register(d.context.stream("q 40 0 0 40 320 420 cm /Bits Do Q")));
    // 两页各有一份内容完全相同的流
    page.node.addContentStream(d.context.register(d.context.stream(`${"0 0 m 10 10 l S\n".repeat(200)}`)));
    if (i) page.setRotation(degrees(90));
  }
  const k = await engine();
  await k.run("open", { bytes: await d.save({ useObjectStreams: false }) });
  const before = await shots(k);
  const exported = await k.run("export", {});
  const version = k.store.version;
  const { bytes, report } = await k.run("compress", { dpi: 96, quality: 0.8 });
  assert.equal(k.store.version, version);
  assert.deepEqual(await k.run("export", {}), exported, "当前文档不应改变");
  assert.equal(report.before, exported.length);
  assert.equal(report.after, bytes.length);
  assert.equal(report.images, 4);
  assert.equal(report.recoded, 2, "只有超过目标 dpi 的彩色图重编码");
  assert.ok(report.merged >= 1, `合并 ${report.merged}`);
  assert.ok(report.after < report.before * 0.4, `${report.before} → ${report.after}`);

  const re = await engine();
  await re.run("open", { bytes });
  const after = await shots(re);
  after.forEach((b, i) => {
    savePng(b, `doc-compress-${i}.png`);
    savePng(before[i], `doc-compress-orig-${i}.png`);
  });
  after.forEach((b, i) => assert.ok(diff(before[i], b) < 0.02, `第 ${i + 1} 页差异 ${diff(before[i], b)}`));
  const images = re.store.ctx.enumerateIndirectObjects().flatMap(([, o]) => {
    const dict = (o as { dict?: PDFDict }).dict;
    return dict && String(dict.get(PDFName.of("Subtype"))) === "/Image" ? [dict] : [];
  });
  const size = (dict: PDFDict) => `${dict.get(PDFName.of("Width"))}x${dict.get(PDFName.of("Height"))}`;
  assert.ok(
    images.some((x) => size(x) === "288x192" && String(x.get(PDFName.of("Filter"))) === "/DCTDecode"),
    images.map(size).join(),
  );
  assert.ok(
    images.some((x) => size(x) === "192x128" && x.has(PDFName.of("SMask"))),
    "透明图保留蒙版",
  );
  assert.ok(
    images.some((x) => size(x) === "800x800"),
    "黑白图不动",
  );
  assert.ok(Buffer.from(bytes).includes("/ObjStm") && Buffer.from(bytes).includes("/XRef"), "对象流 + 交叉引用流");

  // 已经够小的文档再压一次不会重编码
  const again = await re.run("compress", { dpi: 96, quality: 0.8 });
  assert.equal(again.report.recoded, 0);
});

test("示例文档：装饰、压缩都能走通", async () => {
  const k = await engine();
  await k.run("open", { bytes: new Uint8Array(readFileSync(SAMPLE)) });
  const before = await shots(k);
  const pages = all(k);
  await k.run("watermark", { pages, mark: mark({ tile: true, opacity: 0.18, size: 28 }) });
  await k.run("headerFooter", {
    pages,
    hf: { header: ["", "", ""], footer: ["", "— {page} —", ""], size: 8, color: [0.4, 0.4, 0.4], margin: 10, start: 1 },
  });
  const now = await shots(k);
  now.forEach((b, i) => savePng(b, `doc-sample-${i}.png`));
  await reopened(k, "示例文档装饰");
  const { bytes, report } = await k.run("compress", { dpi: 72, quality: 0.6 });
  assert.ok(report.recoded >= 1 && report.after < report.before, JSON.stringify(report));
  const re = await engine();
  await re.run("open", { bytes });
  const small = await shots(re);
  small.forEach((b, i) => assert.ok(diff(now[i], b) < 0.12, `第 ${i + 1} 页差异 ${diff(now[i], b)}`));
  savePng(small[1], "doc-sample-compressed.png");
  await k.run("undo", {});
  await k.run("undo", {});
  same(before, await shots(k), "撤销");
});
