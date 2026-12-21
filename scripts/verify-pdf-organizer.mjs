// node --experimental-strip-types --import ./scripts/register-ts.mjs scripts/verify-pdf-organizer.mjs
import assert from "node:assert/strict";
import { PDFDocument, PDFName, PageSizes, degrees } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createPageEdits, insertionIndex, movePages, organizePdfPages } from "../src/lib/pdf-page-organizer.ts";

// 逆序点选两张不连续的卡片，前移、后移都以网格顺序为准，而不是点选顺序。
const a = createPageEdits(0, 4);
const b = createPageEdits(1, 2);
const pages = [...a, ...b];
const selected = new Set([b[0].id, a[1].id]);
for (const [gap, order] of [
  [0, [1, 4, 0, 2, 3, 5]],
  [3, [0, 2, 1, 4, 3, 5]],
  [6, [0, 2, 3, 5, 1, 4]],
]) {
  const start = insertionIndex(pages, selected, gap);
  assert.deepEqual(
    movePages(pages, selected, start),
    order.map((i) => pages[i]),
  );
}
assert.equal(movePages(pages, new Set([a[1].id]), 1), pages);

const first = await PDFDocument.create();
for (let i = 0; i < 4; i++) {
  const page = first.addPage([500, 700]);
  page.setCropBox(40, 50, 400, 600);
  page.setRotation(degrees(i * 90));
  page.drawText(`A${i}`, { x: 240, y: 350 });
}
const second = await PDFDocument.create();
const wide = second.addPage([800, 300]);
wide.drawText("B", { x: 400, y: 150 });
wide.node.set(PDFName.of("UserUnit"), second.context.obj(2));
second.addPage([120, 180]); // 空白页没有 Contents
const files = [new Blob([await first.save()]), new Blob([await second.save()])];
const edits = [{ ...a[0], rotation: -90 }, b[0], a[2], b[1], a[3]];
const originalSizes = [
  [600, 400],
  [1600, 600],
  [400, 600],
  [120, 180],
  [600, 400],
];
const text = ["A0", "B", "A2", "", "A3"];
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} ≠ ${expected}`);

// 用 pdfjs 回读导出文件，验证跨文档顺序、删除、原始旋转与新增旋转、非零裁切原点和文字位置。
for (const [size, landscape, dimensions] of [
  ["original", false, null],
  ["first", false, originalSizes[0]],
  ["A4", false, PageSizes.A4],
  ["Letter", true, [...PageSizes.Letter].reverse()],
]) {
  const data = await organizePdfPages(files, edits, { size, landscape });
  const task = getDocument({ data, verbosity: 0 });
  try {
    const pdf = await task.promise;
    assert.equal(pdf.numPages, edits.length);
    for (const [i, label] of text.entries()) {
      const page = await pdf.getPage(i + 1);
      const view = page.getViewport({ scale: 1 });
      const [width, height] = dimensions ?? originalSizes[i];
      near(view.width, width);
      near(view.height, height);
      assert.equal(page.rotate, [270, 0, 180, 0, 270][i]);
      const { items } = await page.getTextContent();
      assert.equal(items.map((item) => item.str).join(""), label);
      if (!label) continue;
      const [, , , , x, y] = items[0].transform;
      const [vx, vy] = view.convertToViewportPoint(x, y);
      near(vx, width / 2);
      near(vy, height / 2);
    }
  } finally {
    await task.destroy();
  }
}
await assert.rejects(organizePdfPages(files, []), /至少保留一页/);
await assert.rejects(organizePdfPages(files, [{ ...a[0], rotation: 45 }]), /旋转角度/);
await assert.rejects(organizePdfPages(files, [{ ...a[0], sourceIndex: 4 }]), /页面数据无效/);
console.log("PDF 整理：多选移动、混排导出、页面尺寸与内容位置验证通过");
