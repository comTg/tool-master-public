import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Engine } from "../../src/lib/pdf-editor/engine/kernel";
import type { Bitmap } from "../../src/lib/pdf-editor/protocol";
import { SAMPLE, diff, donorDeps, fontFile, pdfiumWasm, savePng } from "./util";

const sample = () => new Uint8Array(readFileSync(SAMPLE));
const engine = () =>
  Engine.create({
    ...donorDeps,
    wasm: pdfiumWasm(),
    fontSync: fontFile,
  });
const S = 1.5;

/** 把浮层贴到底图上 */
function over(base: Bitmap, top: Bitmap, x: number, y: number): Bitmap {
  const out = { ...base, data: base.data.slice() };
  for (let j = 0; j < top.height; j++)
    for (let i = 0; i < top.width; i++) {
      const X = i + x,
        Y = j + y;
      if (X < 0 || Y < 0 || X >= base.width || Y >= base.height) continue;
      const s = (j * top.width + i) * 4,
        d = (Y * base.width + X) * 4,
        a = top.data[s + 3] / 255;
      for (let c = 0; c < 3; c++) out.data[d + c] = top.data[s + c] * a + out.data[d + c] * (1 - a);
    }
  return out;
}

test("文字：打开会话时叠加层与原图重合，提交结果与预览一致", async () => {
  const k = await engine();
  await k.run("open", { bytes: sample() });
  const orig = await k.run("render", { page: 0, scale: S });
  const c = await k.run("content", { page: 0 });
  for (const b of c.blocks.filter((x) => x.editable)) {
    const m = await k.run("textOpen", { page: 0, block: b.id, scale: S });
    assert.equal(m.text, b.text);
    const under = await k.run("render", { page: 0, scale: S, hide: { blocks: [b.id] } });
    const mix = over(under, m.preview!.bitmap, Math.round(m.preview!.rect.x * S), Math.round(m.preview!.rect.y * S));
    const d = diff(orig, mix);
    if (d > 0.0006) savePng(mix, `kernel-open-${b.id}.png`);
    assert.ok(d < 0.0006, `块 ${b.id} ${b.text.slice(0, 20)} 差异 ${d}`);
    await k.run("textCancel", { sid: m.sid });
  }
  const b = c.blocks.find((x) => x.text.startsWith("本年度"))!;
  let m = await k.run("textOpen", { page: 0, block: b.id, scale: S });
  const at = m.text.indexOf("全年");
  m = await k.run("textEdit", { sid: m.sid, start: at, end: at + 4, insert: "自一月一日零时起不间断", scale: S });
  const under = await k.run("render", { page: 0, scale: S, hide: { blocks: [b.id] } });
  const mix = over(under, m.preview!.bitmap, Math.round(m.preview!.rect.x * S), Math.round(m.preview!.rect.y * S));
  const st = await k.run("textCommit", { sid: m.sid });
  assert.deepEqual(st.dirty, [0]);
  const after = await k.run("render", { page: 0, scale: S });
  savePng(after, "kernel-text.png");
  assert.ok(diff(after, mix) < 0.0006, `预览与成品差异 ${diff(after, mix)}`);
  await k.run("undo", {});
  assert.equal(diff(orig, await k.run("render", { page: 0, scale: S })), 0);
});

test("对象：变换、样式、层叠、删除、替换与撤销", async () => {
  const k = await engine();
  await k.run("open", { bytes: sample() });
  const orig = await k.run("render", { page: 1, scale: S });
  let c = await k.run("content", { page: 1 });
  const img = c.objects.find((o) => o.kind === "image")!;
  await k.run("transform", { page: 1, objects: [img.id], delta: [0.6, 0.15, -0.15, 0.6, 60, 120] });
  let shot = await k.run("render", { page: 1, scale: S });
  savePng(shot, "kernel-image.png");
  c = await k.run("content", { page: 1 });
  const img2 = c.objects.find((o) => o.kind === "image")!;
  assert.ok(Math.abs(img2.m[0] - img.m[0] * 0.6) < 0.5, JSON.stringify([img.m, img2.m]));
  // 浮层与成品一致
  const lift = await k.run("lift", { page: 1, scale: S, objects: [img2.id] });
  savePng(lift.bitmap, "kernel-lift.png");
  const px = await k.run("extractImage", { page: 1, object: img2.id });
  assert.ok(px.width > 200);
  const bar = c.objects.filter((o) => o.kind === "path" && o.fill && o.rect.h > 60 && o.rect.w < 40);
  assert.ok(bar.length > 3);
  await k.run("objectStyle", {
    page: 1,
    objects: bar.map((b) => b.id),
    patch: { fill: [0.2, 0.4, 0.8], opacity: 0.5 },
  });
  c = await k.run("content", { page: 1 });
  await k.run("objectOrder", { page: 1, objects: [c.objects.find((o) => o.kind === "image")!.id], to: "back" });
  shot = await k.run("render", { page: 1, scale: S });
  savePng(shot, "kernel-objects.png");
  c = await k.run("content", { page: 1 });
  await k.run("remove", {
    page: 1,
    objects: [c.objects.find((o) => o.kind === "image")!.id],
    blocks: [c.blocks.find((b) => b.text === "PRELIMINARY")!.id],
  });
  c = await k.run("content", { page: 1 });
  assert.ok(!c.objects.some((o) => o.kind === "image") && !c.blocks.some((b) => b.text === "PRELIMINARY"));
  for (let i = 0; i < 4; i++) await k.run("undo", {});
  assert.equal(diff(orig, await k.run("render", { page: 1, scale: S })), 0);
});

test("块变换：平移旋转缩放后仍可继续编辑", async () => {
  const k = await engine();
  await k.run("open", { bytes: sample() });
  let c = await k.run("content", { page: 0 });
  const b = c.blocks.find((x) => x.text.startsWith("The observatory"))!;
  const s = 0.8,
    t = 0.2;
  await k.run("transform", {
    page: 0,
    blocks: [b.id],
    delta: [s * Math.cos(t), s * Math.sin(t), -s * Math.sin(t), s * Math.cos(t), 160, 40],
  });
  c = await k.run("content", { page: 0 });
  const b2 = c.blocks.find((x) => x.text.startsWith("The observatory"))!;
  assert.equal(b2.text, b.text);
  assert.ok(Math.abs(b2.angle - t) < 1e-3 && Math.abs(b2.w - b.w * s) < 0.5);
  savePng(await k.run("render", { page: 0, scale: S }), "kernel-block.png");
});

test("查找替换与涂黑：旧内容不残留", async () => {
  const k = await engine();
  await k.run("open", { bytes: sample() });
  const hits = await k.run("find", { query: "tidal" });
  assert.ok(hits.length >= 3);
  const r = await k.run("replace", { hits, text: "Coastal" });
  assert.equal(r.replaced, hits.length);
  assert.equal((await k.run("find", { query: "tidal" })).length, 0);
  savePng(await k.run("render", { page: 0, scale: S }), "kernel-replace.png");
  const c = await k.run("content", { page: 0 });
  const img = c.objects.find((o) => o.kind === "image")!;
  const word = (await k.run("find", { query: "35,040" }))[0];
  await k.run("annotAdd", { page: 0, init: { type: "redact", rects: word.rects } });
  await k.run("annotAdd", {
    page: 0,
    init: { type: "redact", rects: [{ x: img.rect.x + 40, y: img.rect.y + 30, w: 120, h: 60 }] },
  });
  const done = await k.run("redactApply", {});
  assert.ok(done.report.glyphs >= 6 && done.report.images === 1, JSON.stringify(done.report));
  savePng(await k.run("render", { page: 0, scale: S }), "kernel-redact.png");
  const out = await k.run("export", {});
  const k2 = await engine();
  await k2.run("open", { bytes: out });
  assert.equal((await k2.run("find", { query: "35,040" })).length, 0);
  assert.equal((await k2.run("find", { query: "tidal" })).length, 0);
  assert.equal(diff(await k.run("render", { page: 0, scale: S }), await k2.run("render", { page: 0, scale: S })), 0);
});
