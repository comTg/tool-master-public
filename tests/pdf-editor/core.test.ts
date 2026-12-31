import assert from "node:assert/strict";
import test from "node:test";
import { PageEdit } from "../../src/lib/pdf-editor/engine/edit";
import { type TextItem, interpret } from "../../src/lib/pdf-editor/engine/interp";
import { FontCache } from "../../src/lib/pdf-editor/engine/pdffont";
import { Store } from "../../src/lib/pdf-editor/engine/store";
import { diff, rawPdf, savePng, shot } from "./util";

test("删除中间字形后其余文字不移位，撤销后逐像素还原", async () => {
  const store = await Store.open(
    await rawPdf(
      "BT /F1 24 Tf 40 200 Td [(AV)120(ATAR)] TJ ( tail) Tj 0 -40 Td 2 Tc (second line) Tj ET 1 0 0 RG 40 100 m 200 100 l S",
    ),
  );
  const fonts = new FontCache(store.ctx);
  const before = await shot(store);
  savePng(before, "core-before.png");
  const m = interpret(store, fonts, 0);
  const t = m.items.filter((i): i is TextItem => i.kind === "text");
  assert.equal(t.map((i) => i.glyphs.map((g) => g.ch).join("")).join("|"), "AVATAR| tail|second line");
  store.begin("删除");
  const e = new PageEdit(store, m);
  e.removeGlyphs(t[0], new Set([2, 3]));
  e.removeGlyphs(t[2]);
  e.commit();
  store.end();
  const after = await shot(store);
  savePng(after, "core-after.png");
  const m2 = interpret(store, fonts, 0);
  const t2 = m2.items.filter((i): i is TextItem => i.kind === "text");
  assert.equal(t2.map((i) => i.glyphs.map((g) => g.ch).join("")).join("|"), "AVAR| tail");
  assert.ok(Math.abs(t2[1].glyphs[1].x - t[1].glyphs[1].x) < 0.01);
  store.undo();
  assert.equal(diff(before, await shot(store)), 0);
  store.redo();
  assert.equal(diff(after, await shot(store)), 0);
  const re = await Store.open(store.export());
  assert.equal(diff(after, await shot(re)), 0);
});

test("内容里有多余的 Q：编辑后原有内容不移位，追加内容处在默认坐标", async () => {
  for (const body of [
    "1 0 0 1 60 0 cm Q BT /F1 20 Tf 20 200 Td (after stray Q) Tj ET Q 0.5 0 0 0.5 0 0 cm 0 0 1 rg 100 100 80 40 re f",
    "q 1 0 0 1 30 0 cm Q Q Q BT /F1 20 Tf 20 200 Td (balanced then stray) Tj ET 2 0 0 2 0 0 cm",
  ]) {
    const store = await Store.open(await rawPdf(body));
    const fonts = new FontCache(store.ctx);
    const before = await shot(store);
    const m = interpret(store, fonts, 0);
    store.begin("空改写");
    const e = new PageEdit(store, m);
    for (const it of m.items) if (it.kind === "text") e.removeGlyphs(it, new Set());
    e.commit();
    store.end();
    assert.equal(diff(before, await shot(store)), 0, body);
    store.begin("追加");
    const e2 = new PageEdit(store, interpret(store, fonts, 0));
    e2.append("q 1 0 0 rg 300 20 50 50 re f Q");
    e2.commit();
    store.end();
    const s = await shot(store);
    const at = (x: number, y: number) => [
      ...s.data.slice((Math.round(y * 1.5) * s.width + Math.round(x * 1.5)) * 4).slice(0, 3),
    ];
    assert.deepEqual(at(325, 300 - 45), [255, 0, 0], body);
  }
});
