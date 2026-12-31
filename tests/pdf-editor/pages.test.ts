import assert from "node:assert/strict";
import test from "node:test";
import { PDFDict, PDFDocument, PDFName } from "@cantoo/pdf-lib";
import { addAnnot, listAnnots } from "../../src/lib/pdf-editor/engine/annots";
import { DonorEmbeds, DonorLib } from "../../src/lib/pdf-editor/engine/donor";
import { listWidgets, setWidget } from "../../src/lib/pdf-editor/engine/forms";
import { interpret } from "../../src/lib/pdf-editor/engine/interp";
import {
  deletePages,
  duplicatePage,
  extractPages,
  insertPage,
  mergePages,
  movePages,
  pageInfos,
  rotatePages,
} from "../../src/lib/pdf-editor/engine/pages";
import { FontCache } from "../../src/lib/pdf-editor/engine/pdffont";
import { Store } from "../../src/lib/pdf-editor/engine/store";
import { diff, donorDeps, savePng, shot } from "./util";

/** 每页写上标签；每页一个文本框和一个指向下一页的链接 */
async function doc(prefix: string, n: number, fields = true): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const form = d.getForm();
  for (let i = 0; i < n; i++) {
    const page = d.addPage([200, 200]);
    page.drawText(`${prefix}${i + 1}`, { x: 60, y: 90, size: 48 });
    if (fields) form.createTextField(`f${i + 1}`).addToPage(page, { x: 20, y: 20, width: 160, height: 24 });
  }
  const pages = d.getPages();
  for (let i = 0; i < n; i++) {
    const link = d.context.register(
      d.context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [0, 170, 50, 200],
        Dest: [pages[(i + 1) % n].ref, "Fit"],
      }),
    );
    pages[i].node.addAnnot(link);
  }
  return d.save({ useObjectStreams: false });
}

/** 按顺序取每页的文字 */
function labels(store: Store): string[] {
  const fonts = new FontCache(store.ctx);
  return store.pageRefs.map((_, i) =>
    interpret(store, fonts, i)
      .items.flatMap((it) => (it.kind === "text" ? it.glyphs.map((g) => g.ch) : []))
      .join(""),
  );
}

const tx = async (store: Store, fn: () => unknown) => {
  store.begin("op");
  await fn();
  return store.end();
};

test("旋转、插入、移动、删除，并可撤销重做", async () => {
  const store = await Store.open(await doc("A", 4));
  const before = await Promise.all([0, 1, 2, 3].map((i) => shot(store, i)));
  await tx(store, () => movePages(store, [0, 2], 2));
  assert.deepEqual(labels(store), ["A2", "A4", "A1", "A3"]);
  await tx(store, () => movePages(store, [3], 0));
  assert.deepEqual(labels(store), ["A3", "A2", "A4", "A1"]);
  await tx(store, () => rotatePages(store, [1], -90));
  assert.equal(pageInfos(store)[1].rotate, 270);
  await tx(store, () => insertPage(store, 2));
  assert.deepEqual(labels(store), ["A3", "A2", "", "A4", "A1"]);
  assert.deepEqual([pageInfos(store)[2].w, pageInfos(store)[2].h], [200, 200]);
  await tx(store, () => deletePages(store, [0, 2]));
  assert.deepEqual(labels(store), ["A2", "A4", "A1"]);
  store.begin("all");
  assert.throws(() => deletePages(store, [0, 1, 2]));
  store.abort();

  const out = await PDFDocument.load(store.export());
  assert.equal(out.getPageCount(), 3);
  // 删掉页面上的字段一起摘掉
  assert.deepEqual(
    out
      .getForm()
      .getFields()
      .map((f) => f.getName())
      .sort(),
    ["f1", "f2", "f4"],
  );

  for (let i = 0; i < 5; i++) store.undo();
  assert.deepEqual(labels(store), ["A1", "A2", "A3", "A4"]);
  for (let i = 0; i < 4; i++) assert.equal(diff(before[i], await shot(store, i)), 0);
  for (let i = 0; i < 5; i++) store.redo();
  assert.deepEqual(labels(store), ["A2", "A4", "A1"]);
});

test("复制页面：批注归属新页、同名字段同步", async () => {
  const store = await Store.open(await doc("A", 2));
  await tx(store, () => addAnnot(store, 0, { type: "square", rect: { x: 10, y: 60, w: 40, h: 40 } }));
  const before = await shot(store, 0);
  await tx(store, () => duplicatePage(store, 0));
  assert.deepEqual(labels(store), ["A1", "A1", "A2"]);
  assert.equal(diff(before, await shot(store, 1)), 0);
  const [a, b] = [0, 1].map((i) => listAnnots(store, i).find((x) => x.type === "square")!);
  assert.notEqual(a.id, b.id);
  assert.equal(listWidgets(store, 1)[0].name, "f1");

  const lib = new DonorLib(donorDeps),
    embeds = new DonorEmbeds(store, () => {});
  await tx(store, async () =>
    assert.deepEqual(await setWidget(store, lib, embeds, 1, listWidgets(store, 1)[0].id, "两页同步"), [0, 1]),
  );
  assert.equal(listWidgets(store, 0)[0].value, "两页同步");
  savePng(await shot(store, 0), "pages-dup-0.png");
  savePng(await shot(store, 1), "pages-dup-1.png");
  const out = await PDFDocument.load(store.export());
  assert.equal(out.getForm().getTextField("f1").getText(), "两页同步");
  assert.equal(out.getForm().getFields().length, 2);

  // 在复制页上改内容不影响原页
  store.undo();
  store.undo();
  assert.deepEqual(labels(store), ["A1", "A2"]);
  assert.equal(diff(before, await shot(store, 0)), 0);
  assert.equal((await PDFDocument.load(store.export())).getForm().getFields().length, 2);
});

test("合并：页序、批注、表单改名、撤销、导出后重开", async () => {
  const store = await Store.open(await doc("A", 2));
  const other = await Store.open(await doc("B", 3));
  other.begin("b");
  await addAnnot(other, 1, { type: "highlight", rects: [{ x: 55, y: 70, w: 90, h: 45 }], contents: "来自 B" });
  other.end();
  const bShot = await shot(other, 1);
  const before = await shot(store, 1);
  const size0 = store.export().length;

  await tx(store, () => mergePages(store, other, 1));
  assert.deepEqual(labels(store), ["A1", "B1", "B2", "B3", "A2"]);
  assert.equal(diff(bShot, await shot(store, 2)), 0);
  savePng(await shot(store, 2), "pages-merged.png");
  assert.deepEqual(
    listAnnots(store, 2).map((a) => a.type),
    ["link", "highlight"],
  );
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((i) => listWidgets(store, i)[0].name),
    ["f1", "f1_2", "f2_2", "f3", "f2"],
  );

  const re = await Store.open(store.export());
  assert.equal(diff(bShot, await shot(re, 2)), 0);
  assert.equal(listAnnots(re, 2)[1].contents, "来自 B");
  assert.equal((await PDFDocument.load(store.export())).getForm().getFields().length, 5);

  store.undo();
  assert.deepEqual(labels(store), ["A1", "A2"]);
  assert.equal(diff(before, await shot(store, 1)), 0);
  assert.equal(store.export().length, size0);
  store.redo();
  assert.equal(diff(bShot, await shot(store, 2)), 0);
});

test("拆分导出：只带走选中页，不拖入其它页", async () => {
  const store = await Store.open(await doc("A", 5));
  const full = store.export().length;
  const shot3 = await shot(store, 3);
  const version = store.version;
  const bytes = extractPages(store, [3, 1]);
  assert.equal(store.version, version);
  const part = await Store.open(bytes);
  assert.deepEqual(labels(part), ["A2", "A4"]);
  assert.equal(diff(shot3, await shot(part, 1)), 0);
  savePng(await shot(part, 1), "pages-extract.png");
  const loaded = await PDFDocument.load(bytes);
  assert.deepEqual(
    loaded
      .getForm()
      .getFields()
      .map((f) => f.getName()),
    ["f2", "f4"],
  );
  // 链接指向没带走的页面，不能把那些页面的内容拖进来
  const pageObjects = loaded.context
    .enumerateIndirectObjects()
    .filter(([, o]) => o instanceof PDFDict && String(o.get(PDFName.of("Type"))) === "/Page");
  assert.equal(pageObjects.length, 2);
  assert.ok(bytes.length < full * 0.7, `${bytes.length} / ${full}`);
});
