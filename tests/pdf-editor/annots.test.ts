import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import { PDFDocument, PDFName } from "@cantoo/pdf-lib";
import {
  addAnnot,
  annotAppearances,
  flattenAnnots,
  listAnnots,
  removeAnnots,
  transformAnnots,
  updateAnnot,
} from "../../src/lib/pdf-editor/engine/annots";
import { FontCache } from "../../src/lib/pdf-editor/engine/pdffont";
import { Store } from "../../src/lib/pdf-editor/engine/store";
import type { AnnotInit, Rect } from "../../src/lib/pdf-editor/protocol";
import { diff, rawPdf, savePng, shot } from "./util";

/** 左边半透明的蓝色圆 + 右上角红块，能看出图章有没有镜像或转向 */
function stampPng(w = 120, h = 60): Uint8Array {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = y * (w * 4 + 1) + 1 + x * 4;
      const circle = (x - 30) ** 2 + (y - 30) ** 2 < 22 ** 2;
      const corner = x > w - 24 && y < 20;
      const edge = x < 3 || y < 3 || x >= w - 3 || y >= h - 3;
      const c = corner ? [220, 30, 30, 255] : circle ? [30, 90, 200, 180] : edge ? [0, 120, 0, 255] : [0, 0, 0, 0];
      raw.set(c, o);
    }
  const chunk = (t: string, d: Buffer) => {
    const o = Buffer.alloc(12 + d.length);
    o.writeUInt32BE(d.length);
    o.write(t, 4, "latin1");
    d.copy(o, 8);
    o.writeUInt32BE(zlib.crc32(o.subarray(4, 8 + d.length)), 8 + d.length);
    return o;
  };
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(w);
  ih.writeUInt32BE(h, 4);
  ih[8] = 8;
  ih[9] = 6;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ih),
      chunk("IDAT", zlib.deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

/** 在视图坐标里摆文字的页面：rotate 时用反向 cm，让文字在屏幕上仍是正的 */
async function textPage(rotate = 0): Promise<Store> {
  const [W, H] = [420, 320];
  const cm =
    rotate === 90
      ? `0 1 -1 0 ${H} 0 cm`
      : rotate === 270
        ? `0 -1 1 0 0 ${W} cm`
        : rotate === 180
          ? `-1 0 0 -1 ${W} ${H} cm`
          : "";
  const lines = [
    "Highlight this line of text",
    "Underline this line of text",
    "Strike out this line of text",
    "Squiggly line under this text",
    "Redact: account 6222 0000",
  ]
    .map((t, i) => `BT /F1 14 Tf 20 ${H - 34 - i * 24} Td (${t}) Tj ET`)
    .join("\n");
  const [w, h] = rotate % 180 ? [H, W] : [W, H];
  return Store.open(await rawPdf(`q ${cm} 0 g ${lines} Q`, { w, h, rotate }));
}

const line = (i: number, w = 180): Rect => ({ x: 20, y: 34 + i * 24 - 13, w, h: 17 });

const INITS: AnnotInit[] = [
  { type: "highlight", rects: [line(0, 175)], contents: "高亮备注" },
  { type: "underline", rects: [line(1, 178)] },
  { type: "strikeout", rects: [line(2, 185)] },
  { type: "squiggly", rects: [line(3, 192)] },
  { type: "redact", rects: [{ ...line(4, 100), x: 74 }] },
  {
    type: "ink",
    strokes: [
      [
        [30, 170],
        [45, 150],
        [60, 175],
        [80, 148],
        [95, 178],
        [120, 160],
        [150, 165],
      ],
      [
        [40, 190],
        [140, 188],
      ],
      [[160, 180]],
    ],
    width: 3,
  },
  { type: "square", rect: { x: 240, y: 20, w: 70, h: 45 }, fill: [0.75, 0.87, 1], color: [0.1, 0.3, 0.8], width: 3 },
  { type: "circle", rect: { x: 325, y: 20, w: 75, h: 45 }, width: 4, opacity: 0.6, fill: [1, 0.85, 0.3] },
  {
    type: "line",
    strokes: [
      [
        [240, 90],
        [400, 90],
      ],
    ],
    width: 2,
  },
  {
    type: "arrow",
    strokes: [
      [
        [240, 140],
        [390, 105],
      ],
    ],
    width: 3,
    color: [0.1, 0.5, 0.2],
  },
  { type: "note", rect: { x: 250, y: 160, w: 20, h: 20 }, contents: "便签内容" },
  { type: "stamp", rect: { x: 250, y: 210, w: 120, h: 60 }, image: { bytes: stampPng(), mime: "image/png" } },
];

async function addAll(store: Store) {
  const ids: string[] = [];
  store.begin("添加批注");
  for (const init of INITS) ids.push(await addAnnot(store, 0, init));
  store.end();
  return ids;
}

const near = (a: Rect, b: Rect, tol = 0.6) =>
  assert.ok(
    ["x", "y", "w", "h"].every((k) => Math.abs(a[k as keyof Rect] - b[k as keyof Rect]) <= tol),
    `${JSON.stringify(a)} != ${JSON.stringify(b)}`,
  );

for (const rotate of [0, 90, 180, 270]) {
  test(`每种批注：创建、撤销重做、导出后仍能列出（Rotate ${rotate}）`, async () => {
    const store = await textPage(rotate);
    const before = await shot(store, 0, 2);
    const ids = await addAll(store);
    const after = await shot(store, 0, 2);
    savePng(after, `annots-all-${rotate}.png`);

    const list = listAnnots(store, 0);
    assert.deepEqual(
      list.map((a) => a.type),
      INITS.map((i) => i.type),
    );
    assert.ok(list.every((a) => a.editable));
    assert.deepEqual(
      list.map((a) => a.id),
      ids,
    );
    near(list[0].rects![0], INITS[0].rects![0]);
    near(list[6].rect, INITS[6].rect!);
    near(list[10].rect, { x: 250, y: 160, w: 20, h: 20 });
    near(list[11].rect, INITS[11].rect!);
    assert.equal(list[0].contents, "高亮备注");
    for (const [i, [x, y]] of INITS[9].strokes![0].entries()) {
      assert.ok(Math.hypot(list[9].strokes![0][i][0] - x, list[9].strokes![0][i][1] - y) < 0.01);
    }

    store.undo();
    assert.equal(diff(before, await shot(store, 0, 2)), 0);
    store.redo();
    assert.equal(diff(after, await shot(store, 0, 2)), 0);

    const re = await Store.open(store.export());
    assert.equal(diff(after, await shot(re, 0, 2)), 0);
    assert.deepEqual(
      listAnnots(re, 0).map((a) => [a.type, a.editable]),
      INITS.map((i) => [i.type, true]),
    );
  });

  test(`移动、缩放与改样式（Rotate ${rotate}）`, async () => {
    const store = await textPage(rotate);
    const ids = await addAll(store);
    const before = await shot(store, 0, 2);
    const was = listAnnots(store, 0);

    store.begin("整体移动");
    await transformAnnots(store, 0, ids, [1, 0, 0, 1, 12, 30]);
    store.end();
    savePng(await shot(store, 0, 2), `annots-moved-${rotate}.png`);
    for (const [i, a] of listAnnots(store, 0).entries())
      near(a.rect, { ...was[i].rect, x: was[i].rect.x + 12, y: was[i].rect.y + 30 });
    store.undo();
    assert.equal(diff(before, await shot(store, 0, 2)), 0);

    store.begin("缩放与改色");
    await updateAnnot(store, 0, ids[5], { rect: { x: 20, y: 200, w: 200, h: 100 } });
    await updateAnnot(store, 0, ids[6], {
      rect: { x: 240, y: 20, w: 150, h: 60 },
      fill: [1, 0.8, 0.8],
      color: [0.6, 0, 0.6],
      width: 6,
    });
    await updateAnnot(store, 0, ids[9], { rect: { x: 230, y: 100, w: 180, h: 80 }, color: [0.9, 0.4, 0] });
    await updateAnnot(store, 0, ids[10], { rect: { x: 370, y: 150, w: 20, h: 20 }, color: [0.5, 0.85, 1] });
    await updateAnnot(store, 0, ids[11], { rect: { x: 240, y: 200, w: 160, h: 80 }, opacity: 0.45 });
    await updateAnnot(store, 0, ids[0], { color: [0.4, 0.95, 0.5], contents: "改过的备注" });
    store.end();
    savePng(await shot(store, 0, 2), `annots-resized-${rotate}.png`);
    const now = listAnnots(store, 0);
    near(now[5].rect, { x: 20, y: 200, w: 200, h: 100 }, 2);
    near(now[6].rect, { x: 240, y: 20, w: 150, h: 60 });
    near(now[9].rect, { x: 230, y: 100, w: 180, h: 80 }, 2.5);
    near(now[10].rect, { x: 370, y: 150, w: 20, h: 20 });
    near(now[11].rect, { x: 240, y: 200, w: 160, h: 80 });
    assert.equal(now[11].opacity, 0.45);
    assert.equal(now[6].width, 6);
    assert.equal(now[0].contents, "改过的备注");
    store.undo();
    assert.equal(diff(before, await shot(store, 0, 2)), 0);
  });

  test(`展平后像素一致且批注消失（Rotate ${rotate}）`, async () => {
    const store = await textPage(rotate);
    await addAll(store);
    const before = await shot(store, 0, 2);
    store.begin("展平");
    const n = await flattenAnnots(store, new FontCache(store.ctx), 0);
    store.end();
    assert.equal(n, INITS.length - 1);
    assert.deepEqual(
      listAnnots(store, 0).map((a) => a.type),
      ["redact"],
    );
    const after = await shot(store, 0, 2);
    savePng(after, `annots-flat-${rotate}.png`);
    assert.ok(diff(before, after) < 0.002, `差异 ${diff(before, after)}`);
    store.undo();
    assert.equal(diff(before, await shot(store, 0, 2)), 0);
  });
}

test("删除批注连带弹窗；直接字典与外来批注", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const ctx = doc.context;
  const square = ctx.obj({ Type: "Annot", Subtype: "Square", Rect: [20, 100, 90, 160], C: [1, 0, 0] });
  const star = ctx.register(
    ctx.stream("0 0.6 0.2 rg 20 0 m 8 38 l 40 14 l 0 14 l 32 38 l f", {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 40, 40],
    }),
  );
  const freeText = ctx.obj({ Type: "Annot", Subtype: "FreeText", Rect: [150, 60, 230, 140], AP: { N: star } });
  page.node.set(PDFName.of("Annots"), ctx.obj([square, freeText]));
  const store = await Store.open(await doc.save({ useObjectStreams: false }));

  const list = listAnnots(store, 0);
  assert.deepEqual(
    list.map((a) => [a.type, a.editable]),
    [
      ["square", true],
      ["freetext", false],
    ],
  );
  assert.ok(list[0].id.startsWith("direct-"));
  savePng(await shot(store), "annots-foreign.png");

  store.begin("改");
  await assert.rejects(updateAnnot(store, 0, list[1].id, { color: [0, 0, 1] }));
  store.abort();

  const before = await shot(store);
  store.begin("转 90°");
  const c = list[1].rect.x + list[1].rect.w / 2,
    m = list[1].rect.y + list[1].rect.h / 2;
  await transformAnnots(store, 0, [list[1].id], [0, 1, -1, 0, c + m, m - c]);
  await updateAnnot(store, 0, list[0].id, { width: 5 });
  store.end();
  savePng(await shot(store), "annots-foreign-rotated.png");
  assert.equal(
    annotAppearances(
      store,
      0,
      listAnnots(store, 0).map((a) => a.id),
    ).length,
    2,
  );

  store.begin("删除");
  assert.equal(
    removeAnnots(
      store,
      0,
      listAnnots(store, 0).map((a) => a.id),
    ),
    2,
  );
  store.end();
  assert.equal(listAnnots(store, 0).length, 0);
  store.undo();
  store.undo();
  assert.equal(diff(before, await shot(store)), 0);

  const s2 = await Store.open(await rawPdf("", { w: 100, h: 100 }));
  s2.begin("note");
  const id = await addAnnot(s2, 0, { type: "note", rect: { x: 10, y: 10, w: 20, h: 20 } });
  const popup = s2.create(s2.ctx.obj({ Type: "Annot", Subtype: "Popup", Rect: [0, 0, 50, 50] }));
  s2.mutate(s2.pageRefs[0]);
  const note = s2.ctx.lookup(s2.page(0).get(PDFName.of("Annots"))) as any;
  note.push(popup);
  (s2.ctx.lookup(note.get(0)) as any).set(PDFName.of("Popup"), popup);
  s2.end();
  s2.begin("删");
  assert.equal(removeAnnots(s2, 0, [id]), 1);
  s2.end();
  assert.equal((s2.ctx.lookup(s2.page(0).get(PDFName.of("Annots"))) as any).size(), 0);
});

test("便签外观的 BBox 从原点起算（MuPDF 在旋转页上只认这种写法）", async () => {
  const store = await textPage(90);
  store.begin("note");
  await addAnnot(store, 0, { type: "note", rect: { x: 60, y: 40, w: 20, h: 20 } });
  store.end();
  const bytes = await store.export();
  const doc = await PDFDocument.load(bytes);
  const annot = doc.getPage(0).node.Annots()!.lookup(0) as any;
  const form = annot.lookup(PDFName.of("AP")).lookup(PDFName.of("N"));
  assert.equal(String(form.dict.get(PDFName.of("BBox"))), "[ 0 0 20 20 ]");
});
