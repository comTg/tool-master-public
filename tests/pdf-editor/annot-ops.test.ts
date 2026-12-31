/** 经由 Engine 的端到端测试：新批注类型、橡皮擦、链接、拼合、新表单控件。 */
import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import { type PDFDict, PDFDocument, PDFName, StandardFonts, degrees } from "@cantoo/pdf-lib";
import { CODE128, code128Symbols, qrMatrix } from "../../src/lib/pdf-editor/engine/barcode";
import { Engine } from "../../src/lib/pdf-editor/engine/kernel";
import type { AnnotInfo, AnnotInit, Bitmap, Rect, Scale } from "../../src/lib/pdf-editor/protocol";
import { diff, donorDeps, fontFile, pdfiumWasm, savePng } from "./util";

const engine = () =>
  Engine.create({
    ...donorDeps,
    wasm: pdfiumWasm(),
    fontSync: fontFile,
  });

/** 空白页（可旋转），视图尺寸固定为 w×h */
async function blank(w = 500, h = 400, rotate = 0, text = ""): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(rotate % 180 ? [h, w] : [w, h]);
  page.setRotation(degrees(rotate));
  if (text) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText(text, { x: 20, y: 20, size: 14, font });
  }
  return doc.save({ useObjectStreams: false });
}

async function open(bytes: Uint8Array) {
  const k = await engine();
  await k.run("open", { bytes });
  return k;
}
const shot = (k: Engine, page = 0, scale = 1.6) => k.run("render", { page, scale });
const list = async (k: Engine, page = 0) => (await k.run("content", { page })).annots;
const widgets = async (k: Engine, page = 0) => (await k.run("content", { page })).widgets;
const add = async (k: Engine, init: AnnotInit) => (await k.run("annotAdd", { page: 0, init })).id;
const near = (a: Rect, b: Rect, tol = 1) =>
  assert.ok(
    (["x", "y", "w", "h"] as const).every((p) => Math.abs(a[p] - b[p]) <= tol),
    `${JSON.stringify(a)} != ${JSON.stringify(b)}`,
  );

/** 1pt = 1:100 图纸上的 0.0353 m */
const SCALE: Scale = { perPt: 100 * 0.0003528, unit: "m", digits: 2 };

const SHAPES: AnnotInit[] = [
  {
    type: "polygon",
    strokes: [
      [
        [20, 30],
        [90, 15],
        [120, 70],
        [60, 95],
      ],
    ],
    fill: [0.85, 0.92, 1],
    color: [0.1, 0.3, 0.8],
  },
  {
    type: "polyline",
    strokes: [
      [
        [140, 90],
        [165, 20],
        [200, 80],
        [235, 25],
      ],
    ],
    width: 2,
  },
  { type: "cloud", rect: { x: 270, y: 25, w: 130, h: 70 } },
  {
    type: "cloud",
    strokes: [
      [
        [420, 20],
        [485, 30],
        [470, 110],
        [445, 65],
        [415, 100],
      ],
    ],
    color: [0.1, 0.5, 0.2],
  },
  {
    type: "distance",
    strokes: [
      [
        [30, 150],
        [200, 130],
      ],
    ],
    scale: SCALE,
  },
  {
    type: "perimeter",
    strokes: [
      [
        [230, 140],
        [300, 180],
        [380, 130],
      ],
    ],
    scale: SCALE,
  },
  {
    type: "area",
    strokes: [
      [
        [30, 200],
        [190, 195],
        [180, 300],
        [110, 250],
        [40, 310],
      ],
    ],
    scale: SCALE,
  },
  {
    type: "freetext",
    rect: { x: 230, y: 200, w: 150, h: 20 },
    contents: "中文文本框：自动折行，装不下时向下撑高。Mixed English words too.",
    look: { size: 12, color: [0.1, 0.1, 0.1] },
    fill: [1, 0.97, 0.75],
    color: [0.8, 0.6, 0.1],
    width: 1,
  },
  {
    type: "callout",
    rect: { x: 340, y: 300, w: 140, h: 40 },
    strokes: [
      [
        [230, 350],
        [320, 318],
        [340, 318],
      ],
    ],
    contents: "引线标注\n第二行",
    look: { size: 12, color: [0.7, 0.1, 0.1], align: "center" },
  },
  { type: "caret", rect: { x: 410, y: 140, w: 12, h: 12 }, contents: "插入的文字" },
  { type: "replace", rects: [{ x: 20, y: 366, w: 90, h: 17 }], contents: "替换成这个" },
  { type: "stamp", rect: { x: 200, y: 330, w: 0, h: 0 }, stamp: { text: "" } },
];
// 文字图章单独给尺寸
SHAPES[11] = { type: "stamp", rect: { x: 395, y: 195, w: 95, h: 48 }, stamp: { text: "已审核", date: "2026-12-31" } };
const INK: AnnotInit = {
  type: "ink",
  highlighter: true,
  strokes: [
    [
      [125, 374],
      [200, 372],
      [290, 376],
    ],
  ],
  color: [0.3, 0.9, 0.4],
};
const ALL = [...SHAPES, INK];

for (const rotate of [0, 90, 180, 270]) {
  test(`新批注类型：创建、列出、撤销重做、导出重开、移动缩放（Rotate ${rotate}）`, async () => {
    // 文字放在视图左下角：旋转页上用视图坐标无关紧要，只作为背景
    const k = await open(await blank(500, 400, rotate, "replace this line of text"));
    const before = await shot(k);
    const ids: string[] = [];
    for (const init of ALL) ids.push(await add(k, init));
    const after = await shot(k);
    savePng(after, `ops-shapes-${rotate}.png`);

    const got = await list(k);
    assert.deepEqual(
      got.map((a) => a.type),
      ALL.map((a) => a.type),
    );
    assert.deepEqual(
      got.map((a) => a.id),
      ids,
    );
    assert.ok(
      got.every((a) => a.editable),
      got
        .filter((a) => !a.editable)
        .map((a) => a.type)
        .join(),
    );
    const by = (t: string) => got.find((a) => a.type === t)!;
    for (const t of ["polygon", "polyline", "distance", "perimeter", "area", "callout"]) {
      const want = ALL.find((a) => a.type === t)!.strokes![0];
      by(t).strokes![0].forEach(([x, y], i) =>
        assert.ok(Math.hypot(x - want[i][0], y - want[i][1]) < 0.02, `${t} 顶点 ${i}`),
      );
    }
    assert.equal(by("distance").measure, `${(Math.hypot(170, 20) * SCALE.perPt).toFixed(2)} m`);
    assert.equal(by("distance").contents, by("distance").measure);
    assert.match(by("area").measure!, /^\d+\.\d\d m²$/);
    assert.deepEqual(by("distance").scale, SCALE);
    assert.ok(by("freetext").rect.h > 40, "文本框应当撑高");
    assert.equal(by("freetext").look!.size, 12);
    assert.equal(by("callout").look!.align, "center");
    near(by("callout").rects![0], ALL[8].rect!);
    near(by("stamp").rect, ALL[11].rect!);
    near(by("replace").rects![0], ALL[10].rects![0]);
    assert.equal(by("replace").contents, "替换成这个");
    assert.equal(got.at(-1)!.highlighter, true);
    assert.ok(got.every((a) => a.modified));

    await k.run("undo", {});
    assert.equal((await list(k)).length, ALL.length - 1);
    for (let i = 1; i < ALL.length; i++) await k.run("undo", {});
    assert.equal(diff(before, await shot(k)), 0);
    for (let i = 0; i < ALL.length; i++) await k.run("redo", {});
    assert.equal(diff(after, await shot(k)), 0);

    const bytes = await k.run("export", {});
    const re = await open(bytes);
    assert.equal(diff(after, await shot(re)), 0);
    assert.deepEqual(
      (await list(re)).map((a) => [a.type, a.editable]),
      ALL.map((a) => [a.type, true]),
    );

    const was = await list(k);
    await k.run("transform", { page: 0, annots: ids, delta: [1, 0, 0, 1, 6, -5] });
    for (const [i, a] of (await list(k)).entries())
      near(a.rect, { ...was[i].rect, x: was[i].rect.x + 6, y: was[i].rect.y - 5 });
    await k.run("undo", {});
    assert.equal(diff(after, await shot(k)), 0);

    // 缩放到新外接框
    const target: Record<string, Rect> = {
      polygon: { x: 20, y: 20, w: 140, h: 100 },
      cloud: { x: 250, y: 20, w: 160, h: 90 },
      distance: { x: 20, y: 120, w: 200, h: 60 },
      area: { x: 20, y: 190, w: 200, h: 140 },
      freetext: { x: 230, y: 195, w: 220, h: 60 },
      callout: { x: 250, y: 280, w: 240, h: 100 },
      stamp: { x: 330, y: 190, w: 160, h: 80 },
    };
    for (const [type, rect] of Object.entries(target)) {
      const a = (await list(k)).find((x) => x.type === type)!;
      await k.run("annotUpdate", { page: 0, id: a.id, patch: { rect } });
      const now = (await list(k)).find((x) => x.id === a.id)!;
      near(now.rect, rect, type === "callout" ? 8 : type === "freetext" ? 2 : 3);
    }
    const d = (await list(k)).find((x) => x.type === "distance")!;
    assert.notEqual(d.measure, was.find((x) => x.type === "distance")!.measure);
    assert.equal(d.contents, d.measure);
    savePng(await shot(k), `ops-resized-${rotate}.png`);

    await k.run("flatten", { annots: true, forms: false, layers: false });
    assert.equal((await list(k)).length, 0);
  });

  test(`拼合批注后像素一致（Rotate ${rotate}）`, async () => {
    const k = await open(await blank(500, 400, rotate, "replace this line of text"));
    for (const init of ALL) await add(k, init);
    const before = await shot(k);
    await k.run("flatten", { annots: true, forms: false, layers: false });
    assert.equal((await list(k)).length, 0);
    const after = await shot(k);
    savePng(after, `ops-flat-${rotate}.png`);
    assert.ok(diff(before, after) < 0.003, `差异 ${diff(before, after)}`);
    await k.run("undo", {});
    assert.equal(diff(before, await shot(k)), 0);
  });
}

test("改样式、顶点、比例尺；替换组一起动一起删", async () => {
  const k = await open(await blank());
  for (const init of ALL) await add(k, init);
  const find = async (t: string) => (await list(k)).find((a) => a.type === t)!;
  const update = async (t: string, patch: Parameters<Engine["run"]>[1] extends never ? never : object) =>
    k.run("annotUpdate", { page: 0, id: (await find(t)).id, patch: patch as never });

  await update("polygon", {
    strokes: [
      [
        [20, 30],
        [130, 30],
        [130, 100],
        [20, 100],
      ],
    ],
    fill: [1, 0.8, 0.8],
    color: [0.7, 0, 0.5],
    width: 4,
  });
  await update("area", { scale: { perPt: 1, unit: "mm", digits: 0 }, color: [0.8, 0.4, 0], opacity: 0.8 });
  await update("distance", { contents: "门宽" });
  await update("distance", {
    strokes: [
      [
        [30, 160],
        [130, 160],
      ],
    ],
  });
  await update("freetext", {
    look: { size: 16, color: [0, 0.3, 0.7], align: "right" },
    fill: null,
    width: 0,
    contents: "改过的内容",
  });
  await update("callout", {
    strokes: [
      [
        [250, 260],
        [320, 318],
        [340, 318],
      ],
    ],
    color: [0, 0, 0],
    fill: [0.9, 1, 0.9],
  });
  await update("stamp", { color: [0.05, 0.4, 0.75], opacity: 0.6 });
  await update("replace", { color: [0.5, 0, 0.8], contents: "新的替换文字" });
  savePng(await shot(k), "ops-restyled.png");

  assert.equal((await find("polygon")).width, 4);
  assert.deepEqual((await find("polygon")).fill, [1, 0.8, 0.8]);
  assert.match((await find("area")).measure!, /^\d+ mm²$/);
  assert.equal((await find("area")).contents, (await find("area")).measure);
  assert.equal((await find("distance")).contents, "门宽");
  assert.equal((await find("distance")).measure, `${(100 * SCALE.perPt).toFixed(2)} m`);
  assert.equal((await find("freetext")).fill, undefined);
  assert.equal((await find("freetext")).look!.align, "right");
  assert.equal((await find("replace")).contents, "新的替换文字");

  const before = await list(k);
  const rep = before.find((a) => a.type === "replace")!;
  await k.run("transform", { page: 0, annots: [rep.id], delta: [1, 0, 0, 1, 0, -30] });
  near((await find("replace")).rects![0], { ...rep.rects![0], y: rep.rects![0].y - 30 });
  near((await find("replace")).rect, { ...rep.rect, y: rep.rect.y - 30 });
  const n = before.length;
  await k.run("remove", { page: 0, annots: [rep.id] });
  assert.equal((await list(k)).length, n - 1);
  const raw = k.store.ctx.lookup(k.store.page(0).get(PDFName.of("Annots"))) as unknown as { size(): number };
  assert.equal(raw.size(), n - 1, "删除线要跟着插入符一起删掉");
});

test("橡皮擦：精确切断、两侧保留、一步撤销、擦空即删", async () => {
  for (const rotate of [0, 90]) {
    const k = await open(await blank(500, 400, rotate));
    await add(k, {
      type: "ink",
      width: 2,
      strokes: [
        [
          [50, 100],
          [250, 100],
        ],
        [
          [50, 150],
          [250, 150],
        ],
        [
          [50, 300],
          [60, 310],
        ],
      ],
    });
    await add(k, {
      type: "ink",
      highlighter: true,
      strokes: [
        [
          [50, 220],
          [120, 200],
          [200, 240],
          [260, 215],
        ],
      ],
    });
    await add(k, { type: "square", rect: { x: 100, y: 60, w: 60, h: 200 } });
    const before = await shot(k);
    const s = await k.run("annotErase", {
      page: 0,
      path: [
        [150, 80],
        [150, 260],
      ],
      radius: 10,
    });
    assert.equal(s.history.undo, "擦除笔迹");
    savePng(await shot(k), `ops-erased-${rotate}.png`);
    const [ink, marker] = await list(k);
    assert.equal(ink.strokes!.length, 5);
    const xs = ink.strokes!.slice(0, 2).map((p) => [p[0][0], p.at(-1)![0]]);
    // 半径 10 加半个线宽 1
    near({ x: xs[0][0], y: xs[0][1], w: xs[1][0], h: xs[1][1] }, { x: 50, y: 139, w: 161, h: 250 }, 0.05);
    assert.equal(marker.strokes!.length, 2);
    await k.run("undo", {});
    assert.equal(diff(before, await shot(k)), 0);

    // 没碰到任何笔迹时不产生撤销步
    const depth = (
      await k.run("annotErase", {
        page: 0,
        path: [
          [400, 40],
          [420, 60],
        ],
        radius: 5,
      })
    ).history.depth;
    assert.equal(depth, 3);
    await k.run("annotErase", {
      page: 0,
      path: [
        [40, 100],
        [270, 100],
        [270, 150],
        [40, 150],
        [40, 215],
        [150, 215],
        [270, 225],
        [40, 300],
        [70, 320],
      ],
      radius: 45,
    });
    assert.deepEqual(
      (await list(k)).map((a) => a.type),
      ["square"],
    );
  }
});

test("链接：URI 与页内跳转", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]);
  doc.addPage([300, 300]).setRotation(degrees(90));
  const k = await open(await doc.save({ useObjectStreams: false }));
  const a = (
    await k.run("linkAdd", {
      page: 0,
      rect: { x: 10, y: 20, w: 100, h: 16 },
      target: { uri: "https://example.org/路径?q=(1)" },
    })
  ).id;
  const b = (await k.run("linkAdd", { page: 1, rect: { x: 10, y: 40, w: 50, h: 20 }, target: { page: 0 } })).id;
  let [l] = await list(k);
  assert.equal(l.type, "link");
  near(l.rect, { x: 10, y: 20, w: 100, h: 16 });
  assert.ok(
    "uri" in l.link! && l.link.uri.startsWith("https://example.org/") && l.link.uri.includes("q=(1)"),
    JSON.stringify(l.link),
  );
  near((await list(k, 1))[0].rect, { x: 10, y: 40, w: 50, h: 20 });
  assert.deepEqual((await list(k, 1))[0].link, { page: 0 });

  await k.run("linkUpdate", { page: 0, id: a, target: { page: 1 } });
  [l] = await list(k);
  assert.deepEqual(l.link, { page: 1 });
  const re = await open(await k.run("export", {}));
  assert.deepEqual((await list(re))[0].link, { page: 1 });
  assert.deepEqual((await list(re, 1))[0].link, { page: 0 });
  await k.run("undo", {});
  assert.ok("uri" in (await list(k))[0].link!);
  await k.run("remove", { page: 1, annots: [b] });
  assert.equal((await list(k, 1)).length, 0);
});

function png(w = 60, h = 90): Uint8Array {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const head = (x - w / 2) ** 2 + (y - 30) ** 2 < 15 ** 2;
      const body = (x - w / 2) ** 2 / 4 + (y - 85) ** 2 < 18 ** 2;
      raw.set(head || body ? [70, 90, 130, 255] : [210, 225, 240, 255], y * (w * 4 + 1) + 1 + x * 4);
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

test("Code 128 码表与编码", () => {
  assert.equal(CODE128.length, 107);
  assert.equal(new Set(CODE128).size, 107);
  CODE128.forEach((p, i) => {
    const d = [...p].map(Number);
    assert.equal(
      d.reduce((a, b) => a + b),
      i === 106 ? 13 : 11,
      `符号 ${i}`,
    );
    // 标准性质：条（奇数位）的模块总数为偶数
    if (i < 106) assert.equal((d[0] + d[2] + d[4]) % 2, 0, `符号 ${i} 奇偶`);
  });
  // (104 + Σ 序号×值) mod 103
  assert.deepEqual(code128Symbols("PJJ123C"), [104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
  assert.deepEqual(code128Symbols("123456").slice(0, 4), [105, 12, 34, 56]);
  assert.deepEqual(code128Symbols("AB1234567").slice(0, -2), [104, 33, 34, 17, 99, 23, 45, 67]);
  assert.throws(() => code128Symbols("中文"));
});

/** 沿条码中线读回条空宽度，按码表解码 */
function decode128(b: Bitmap, rect: Rect, scale: number): string {
  const y = Math.round((rect.y + rect.h / 2) * scale);
  const dark: boolean[] = [];
  for (let x = Math.round((rect.x + 2) * scale); x < (rect.x + rect.w - 2) * scale; x++)
    dark.push(b.data[(y * b.width + x) * 4] < 128);
  const runs: number[] = [];
  for (let i = dark.indexOf(true); i <= dark.lastIndexOf(true); ) {
    let j = i;
    while (j < dark.length && dark[j] === dark[i]) j++;
    runs.push(j - i);
    i = j;
  }
  const symbols: number[] = [];
  for (let i = 0; i + 6 <= runs.length; i += 6) {
    const n = runs.length - i === 7 ? 7 : 6;
    const group = runs.slice(i, i + n),
      unit = group.reduce((a, c) => a + c) / (n === 7 ? 13 : 11);
    symbols.push(CODE128.indexOf(group.map((w) => Math.round(w / unit)).join("")));
  }
  assert.ok(
    symbols.every((s) => s >= 0),
    `无法识别的符号 ${symbols}`,
  );
  assert.equal(symbols.at(-1), 106);
  assert.equal(symbols.at(-2), symbols.slice(0, -2).reduce((s, v, k) => s + v * Math.max(1, k), 0) % 103, "校验位");
  let c = symbols[0] === 105,
    out = "";
  for (const s of symbols.slice(1, -2)) {
    if (c && s < 100) out += String(s).padStart(2, "0");
    else if (s === 99) c = true;
    else if (s === 100) c = false;
    else out += String.fromCharCode(s + 32);
  }
  return out;
}

for (const rotate of [0, 90]) {
  test(`新表单控件（Rotate ${rotate}）`, async () => {
    const k = await open(await blank(500, 420, rotate));
    const before = await shot(k, 0, 3);
    const w = async (
      type: Parameters<Engine["run"]>[1] extends never ? never : string,
      rect: Rect,
      extra: object = {},
    ) => (await k.run("widgetAdd", { page: 0, type: type as never, rect, ...extra })).id;
    await w("radio", { x: 20, y: 20, w: 18, h: 18 }, { name: "尺码" });
    await w("radio", { x: 50, y: 20, w: 18, h: 18 }, { name: "尺码" });
    await w("radio", { x: 80, y: 20, w: 18, h: 18 }, { name: "尺码", options: ["XL"] });
    await w("radio", { x: 110, y: 20, w: 18, h: 18 });
    const listId = await w(
      "list",
      { x: 20, y: 50, w: 120, h: 64 },
      { options: ["苹果", "香蕉", "樱桃"], name: "水果" },
    );
    const date = await w("date", { x: 20, y: 125, w: 120, h: 22 }, { name: "日期" });
    const c128 = await w("barcode", { x: 180, y: 20, w: 300, h: 60 }, { name: "条码", barcode: "code128" });
    const qr = await w("barcode", { x: 180, y: 95, w: 90, h: 90 }, { name: "二维码", barcode: "qr" });
    const photo = await w("photo", { x: 20, y: 160, w: 120, h: 140 }, { name: "照片" });
    await w("signature", { x: 180, y: 210, w: 200, h: 60 }, { name: "签名" });
    savePng(await shot(k, 0, 1.6), `ops-widgets-empty-${rotate}.png`);

    let got = await widgets(k);
    assert.deepEqual(
      got.map((x) => x.type),
      ["radio", "radio", "radio", "radio", "list", "date", "barcode", "barcode", "photo", "signature"],
    );
    assert.deepEqual(
      got.slice(0, 4).map((x) => [x.name, x.on, x.value]),
      [
        ["尺码", "1", "Off"],
        ["尺码", "2", "Off"],
        ["尺码", "XL", "Off"],
        ["单选组1", "1", "Off"],
      ],
    );
    assert.equal(got.at(-1)!.signed, false);
    near(got[6].rect, { x: 180, y: 20, w: 300, h: 60 }, 0.01);

    const set = (id: string, value: string) => k.run("widgetSet", { page: 0, id, value });
    await set(got[1].id, "2");
    await set(listId, "香蕉");
    await set(date, "2026-12-31");
    await set(c128, "LM-2026-001234");
    await set(qr, "https://example.org/观测站?id=42");
    await k.run("widgetPhoto", { page: 0, id: photo, bytes: png(), mime: "image/png" });
    const after = await shot(k, 0, 3);
    savePng(await shot(k, 0, 1.6), `ops-widgets-filled-${rotate}.png`);
    got = await widgets(k);
    assert.deepEqual(
      got.slice(0, 3).map((x) => x.value),
      ["2", "2", "2"],
    );
    assert.equal(got[8].value, "image");
    assert.equal(decode128(after, got[6].rect, 3), "LM-2026-001234");

    // 二维码逐模块核对渲染结果
    const m = qrMatrix("https://example.org/观测站?id=42");
    const r = got[7].rect,
      unit = 90 / (m.length + 4),
      x0 = r.x + 2 * unit,
      y0 = r.y + 2 * unit;
    let wrong = 0;
    m.forEach((row, i) =>
      row.forEach((on, j) => {
        const px = Math.floor((x0 + (j + 0.5) * unit) * 3),
          py = Math.floor((y0 + (i + 0.5) * unit) * 3);
        if (after.data[(py * after.width + px) * 4] < 128 !== on) wrong++;
      }),
    );
    assert.equal(wrong, 0);
    await assert.rejects(set(c128, "中文"));

    const bytes = await k.run("export", {});
    const re = await open(bytes);
    assert.equal(diff(after, await shot(re, 0, 3)), 0);
    assert.deepEqual(
      (await widgets(re)).map((x) => [x.type, x.value]),
      got.map((x) => [x.type, x.value]),
    );
    const form = (await PDFDocument.load(bytes)).getForm();
    assert.equal(form.getRadioGroup("尺码").getOptions().length, 3);
    assert.equal(form.getTextField("日期").getText(), "2026-12-31");

    for (let i = 0; i < 16; i++) await k.run("undo", {});
    assert.equal(diff(before, await shot(k, 0, 3)), 0);
    for (let i = 0; i < 16; i++) await k.run("redo", {});
    assert.equal(diff(after, await shot(k, 0, 3)), 0);

    await k.run("widgetUpdate", {
      page: 0,
      id: listId,
      patch: { name: "水果2", options: ["香蕉", "葡萄", "西瓜"], required: true, readOnly: true },
    });
    const lw = (await widgets(k)).find((x) => x.id === listId)!;
    assert.deepEqual(
      [lw.name, lw.required, lw.readOnly, lw.value, lw.options!.length],
      ["水果2", true, true, "香蕉", 3],
    );
    await assert.rejects(set(listId, "葡萄"));
    await assert.rejects(k.run("widgetUpdate", { page: 0, id: listId, patch: { name: "日期" } }));
    savePng(await shot(k, 0, 1.6), `ops-widgets-updated-${rotate}.png`);

    const shown = await shot(k, 0, 1.6);
    await k.run("flatten", { annots: false, forms: true, layers: false });
    assert.equal((await widgets(k)).length, 0);
    assert.equal(k.store.root.get(PDFName.of("AcroForm")), undefined);
    const flat = await shot(k, 0, 1.6);
    savePng(flat, `ops-widgets-flat-${rotate}.png`);
    // 只有未签名的签名框不该印进页面
    const sig = { x: 180, y: 210, w: 200, h: 60 };
    let outside = 0;
    for (let y = 0; y < flat.height; y++)
      for (let x = 0; x < flat.width; x++) {
        const px = x / 1.6,
          py = y / 1.6;
        if (px > sig.x - 2 && px < sig.x + sig.w + 2 && py > sig.y - 2 && py < sig.y + sig.h + 2) continue;
        if (Math.abs(flat.data[(y * flat.width + x) * 4] - shown.data[(y * flat.width + x) * 4]) > 40) outside++;
      }
    assert.ok(outside < flat.width * flat.height * 0.002, `框外差异 ${outside}`);
  });
}

test("拼合图层：隐藏层内容从文件里真正删除", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const ctx = doc.context;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const ocg = (name: string) => ctx.register(ctx.obj({ Type: "OCG", Name: PDFName.of(name) }));
  const on = ocg("visible"),
    off = ocg("hidden");
  const ocmd = ctx.register(ctx.obj({ Type: "OCMD", OCGs: [off], P: "AllOff" }));
  const image = await doc.embedPng(png(20, 20));
  await image.embed();
  const form = ctx.register(
    ctx.stream("0 0 1 rg 0 0 60 30 re f", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 60, 30], OC: off }),
  );
  const res = ctx.obj({
    Font: { F1: font.ref },
    XObject: { Im: image.ref, Fm: form },
    Properties: { a: on, b: off, c: ocmd },
  }) as PDFDict;
  page.node.set(PDFName.of("Resources"), res);
  page.node.set(
    PDFName.of("Contents"),
    ctx.register(
      ctx.stream(
        [
          "BT /F1 14 Tf 20 170 Td (always) Tj ET",
          "/OC /a BDC BT /F1 14 Tf 20 150 Td (shown layer) Tj ET EMC",
          "/OC /b BDC 1 0 0 rg 20 100 80 30 re f BT /F1 14 Tf 20 80 Td (SECRETLAYER) Tj ( tail) Tj ET q 40 0 0 40 150 100 cm /Im Do Q EMC",
          "BT /F1 14 Tf 20 60 Td /OC /b BDC (HIDDENINLINE ) Tj EMC (after) Tj ET",
          "/OC /c BDC BT /F1 14 Tf 20 40 Td (all off) Tj ET EMC",
          "q 1 0 0 1 200 20 cm /Fm Do Q",
          "20 20 m 120 20 l S",
        ].join("\n"),
      ),
    ),
  );
  doc.catalog.set(PDFName.of("OCProperties"), ctx.obj({ OCGs: [on, off], D: { OFF: [off] } }));
  const k = await open(await doc.save({ useObjectStreams: false }));
  const before = await shot(k);
  savePng(before, "ops-layers-before.png");
  await k.run("flatten", { annots: false, forms: false, layers: true });
  const after = await shot(k);
  savePng(after, "ops-layers-after.png");
  assert.ok(diff(before, after) < 0.001, `可见内容应当不变：${diff(before, after)}`);
  const bytes = await k.run("export", {});
  const re = await PDFDocument.load(bytes);
  assert.equal(re.catalog.get(PDFName.of("OCProperties")), undefined);
  const m = await open(bytes);
  const texts = (await m.run("content", { page: 0 })).blocks.map((b) => b.text).join("|");
  assert.ok(!/SECRET|HIDDEN|tail/.test(texts), texts);
  assert.ok(/always/.test(texts) && /shown layer/.test(texts) && /after/.test(texts) && /all off/.test(texts), texts);
  const content = (await m.run("inspect", { page: 0 })).content;
  assert.ok(!/\/Im\w* Do|\/Fm\w* Do/.test(content), content);
  assert.equal(diff(after, await shot(m)), 0);
  const types = re.context
    .enumerateIndirectObjects()
    .map(([, o]) => String((o as PDFDict).get?.(PDFName.of("Type")) ?? ""));
  assert.ok(!types.includes("/OCG") && !types.includes("/OCMD"), "图层定义不再留在文件里");
  // 图片与隐藏表单对象不再随文件带出
  const kinds = re.context
    .enumerateIndirectObjects()
    .map(([, o]) => String((o as { dict?: PDFDict }).dict?.get(PDFName.of("Subtype")) ?? ""));
  assert.ok(!kinds.includes("/Image") && !kinds.includes("/Form"), kinds.join());
  await k.run("undo", {});
  assert.equal(diff(before, await shot(k)), 0);
});

export type { AnnotInfo };

test("拖动用的接口：底图隐藏与浮层覆盖到替换组、自由文本和控件", async () => {
  const k = await open(await blank(500, 400, 90));
  const empty = await shot(k);
  for (const init of ALL) await add(k, init);
  const ids = (await list(k)).map((a) => a.id);
  assert.equal(diff(empty, await k.run("render", { page: 0, scale: 1.6, hide: { annots: ids } })), 0);
  const full = await shot(k);
  const lifted = await k.run("lift", { page: 0, scale: 1.6, annots: ids });
  const merged = { ...empty, data: empty.data.slice() };
  const x = Math.round(lifted.rect.x * 1.6),
    y = Math.round(lifted.rect.y * 1.6),
    top = lifted.bitmap;
  for (let j = 0; j < top.height; j++)
    for (let i = 0; i < top.width; i++) {
      const X = i + x,
        Y = j + y;
      if (X < 0 || Y < 0 || X >= merged.width || Y >= merged.height) continue;
      const s = (j * top.width + i) * 4,
        d = (Y * merged.width + X) * 4,
        a = top.data[s + 3] / 255;
      for (let c = 0; c < 3; c++) merged.data[d + c] = top.data[s + c] * a + merged.data[d + c] * (1 - a);
    }
  savePng(merged, "ops-lift.png");
  assert.ok(diff(full, merged) < 0.004, `浮层与原图差异 ${diff(full, merged)}`);
});
