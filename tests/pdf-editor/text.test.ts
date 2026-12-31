import assert from "node:assert/strict";
import test from "node:test";
import { PageEdit } from "../../src/lib/pdf-editor/engine/edit";
import { Session } from "../../src/lib/pdf-editor/engine/session";
import { Store } from "../../src/lib/pdf-editor/engine/store";
import { host } from "./host";
import { diff, rawPdf, savePng, shot } from "./util";

const PARA = `q 0.9 0.95 1 rg 30 120 340 150 re f Q
BT /F1 12 Tf 0.1 0.1 0.4 rg 14.4 TL 40 250 Td (The quick brown fox jumps over the lazy dog while) Tj
T* [(k)20(erning )-30(stays exactly where it w)10(as in the original)] TJ T* (paragraph, line after line until the end.) Tj ET
BT /F2 18 Tf 40 90 Td (Heading below) Tj ET
0 0 0 RG 1 w 40 80 m 200 80 l S`;

async function commit(h: Awaited<ReturnType<typeof host>>, s: Session, page = 0) {
  await s.relayout();
  h.store.begin("t");
  const e = new PageEdit(h.store, h.model(page));
  s.write(e);
  e.commit();
  h.store.end();
}

test("原样写回：段落重写后渲染几乎不变", async () => {
  const store = await Store.open(await rawPdf(PARA, { fonts: { F1: "Helvetica", F2: "Helvetica-Bold" } }));
  const h = await host(store);
  const bl = h.blocks(0);
  assert.deepEqual(
    bl.map((b) => b.text),
    [
      "The quick brown fox jumps over the lazy dog while kerning stays exactly where it was in the original paragraph, line after line until the end.",
      "Heading below",
    ],
  );
  const before = await shot(store);
  const s = new Session(h, 1, 0, bl[0]);
  await commit(h, s);
  const after = await shot(store);
  savePng(before, "text-a.png");
  savePng(after, "text-b.png");
  assert.ok(diff(before, after) < 0.0005, `差异 ${diff(before, after)}`);
  // 重新切分后结构不变
  assert.equal(h.blocks(0).find((b) => b.tag)?.text, bl[0].text);
});

test("插入中文后重排、预览与提交一致、可再次打开", async () => {
  const store = await Store.open(await rawPdf(PARA, { fonts: { F1: "Helvetica", F2: "Helvetica-Bold" } }));
  const h = await host(store);
  const s = new Session(h, 1, 0, h.blocks(0)[0]);
  await s.relayout();
  s.edit(4, 9, "敏捷的“棕色”", undefined);
  await s.relayout();
  s.style(0, 3, { bold: true, color: [0.8, 0, 0], underline: true });
  await s.relayout();
  const m = s.model(1.5);
  assert.equal(m.missing.length, 0);
  savePng(m.preview!.bitmap, "text-preview.png");
  await commit(h, s);
  savePng(await shot(store), "text-edited.png");
  const b = h.blocks(0).find((x) => x.tag)!;
  assert.equal(b.text, m.text);
  assert.ok(b.cells[0].st.underline && b.cells[0].st.bold && !b.cells[5].st.underline);
  // 第二次编辑：在同一块里再加字
  const s2 = new Session(h, 2, 0, b);
  s2.edit(b.text.length, b.text.length, "\n\n新的一段。");
  await commit(h, s2);
  savePng(await shot(store), "text-edited2.png");
  assert.equal(h.blocks(0).find((x) => x.tag)!.text, m.text + "\n\n新的一段。");
  const re = await Store.open(store.export());
  assert.ok(diff(await shot(store), await shot(re)) === 0);
  const h2 = await host(re);
  assert.equal(h2.blocks(0).find((x) => x.tag)!.text, m.text + "\n\n新的一段。");
  store.undo();
  store.undo();
  assert.ok(h.blocks(0)[0].text.startsWith("The quick brown fox"));
});

test("一次输入法组合算一步撤销", async () => {
  const store = await Store.open(await rawPdf(PARA, { fonts: { F1: "Helvetica", F2: "Helvetica-Bold" } }));
  const h = await host(store);
  const s = new Session(h, 1, 0, h.blocks(0)[1]);
  s.edit(0, 0, "A");
  s.edit(1, 1, "B");
  let n = 0;
  for (const t of ["z", "zh", "zho ng", "中文"]) {
    s.edit(2, 2 + n, t, undefined, 1);
    n = t.length;
  }
  assert.equal(s.text, "AB中文Heading below");
  s.undo();
  assert.equal(s.text, "ABHeading below");
  s.undo();
  assert.equal(s.text, "Heading below");
  s.redo();
  s.redo();
  assert.equal(s.text, "AB中文Heading below");
});
