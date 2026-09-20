// PDF 放置坐标的回归验证：pdf-geometry 的 /Rotate 换算对不对。
//
// 跑法（需要 Node 22+，用 --experimental-strip-types 直接吃 TS 源码）：
//   node --experimental-strip-types --import ./scripts/register-ts.mjs scripts/verify-pdf-geometry.mjs
//   （或 pnpm verify:pdf-geometry）
//
// 为什么非要有这个脚本：「预览里放对了、导出后跑到别处」是 PDF 签章类工具最典型的
// 缺陷，而且只在带 /Rotate 的页面上暴露，肉眼抽查很容易漏。这里做完整闭环：
//   1. 用 placeOnPage 算参数，pdf-lib 真的把图画进内容流；
//   2. pdfjs 解析该 PDF 的操作列表，跟踪变换矩阵，还原图像在用户空间的四角；
//   3. 用 pdfjs 的 viewport（已应用 /Rotate，正是预览图的坐标系）转成视觉坐标；
//   4. 比对「视觉坐标」是否等于当初输入的归一化矩形。
// 第 3 步是关键：预览图是什么样，viewport 就是什么样，所以这条链路等价于
// 「预览里放的位置 == 导出后看到的位置」。
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// fileURLToPath 而不是 .pathname：仓库路径里有空格时 .pathname 会给出 %20，require 解析不了
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(`${ROOT}package.json`);
const { PDFDocument, degrees } = require("pdf-lib");
const sharp = require("sharp");
const pdfjs = await import(`${ROOT}node_modules/pdfjs-dist/legacy/build/pdf.mjs`);
const { placeOnPage, readPageGeometry, visualPageSize } =
  await import(`${ROOT}src/lib/pdf-geometry.ts`);

// 产物落系统临时目录：写进项目目录会触发 next dev 的 HMR，扰乱正在跑的验证
const OUT = await mkdtemp(join(tmpdir(), "pdf-geometry-"));

const mul = (a, b) => [
  a[0]*b[0] + a[2]*b[1], a[1]*b[0] + a[3]*b[1],
  a[0]*b[2] + a[2]*b[3], a[1]*b[2] + a[3]*b[3],
  a[0]*b[4] + a[2]*b[5] + a[4], a[1]*b[4] + a[3]*b[5] + a[5],
];
const apply = (m, x, y) => [m[0]*x + m[2]*y + m[4], m[1]*x + m[3]*y + m[5]];

const stamp = await sharp({ create: { width: 200, height: 100, channels: 4, background: { r: 220, g: 30, b: 30, alpha: 1 } } }).png().toBuffer();

// 四个不同位置 × 四种旋转，覆盖角落与非对称情形
const RECTS = [
  { name: "左上", nx: 0.04, ny: 0.04, nw: 0.25, nh: 0.12 },
  { name: "右下", nx: 0.60, ny: 0.80, nw: 0.30, nh: 0.10 },
  { name: "居中", nx: 0.35, ny: 0.45, nw: 0.20, nh: 0.08 },
];
let pass = 0, total = 0;

for (const rot of [0, 90, 180, 270]) {
  for (const want of RECTS) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([420, 700]);       // 非正方形，旋转才检验得出来
    page.setRotation(degrees(rot));
    const png = await doc.embedPng(stamp);
    const { box, rotation } = readPageGeometry(page);
    const r = placeOnPage(box, rotation, want);
    page.drawImage(png, { x: r.x, y: r.y, width: r.width, height: r.height, rotate: degrees(r.rotate) });
    const bytes = await doc.save();
    const name = `rot${rot}-${want.name}`;
    await writeFile(`${OUT}/${name}.pdf`, bytes);

    // --- pdfjs 侧：还原图像实际落点 ---
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
    const pdf = await task.promise;
    const p = await pdf.getPage(1);
    const viewport = p.getViewport({ scale: 1 });
    const ops = await p.getOperatorList();
    const OPS = pdfjs.OPS;
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    let imageCtm = null;
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], args = ops.argsArray[i];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject) { imageCtm = ctm.slice(); break; }
    }
    await task.destroy();
    if (!imageCtm) { console.log(`✗ ${name}: 没在操作列表里找到图像`); total += 1; continue; }

    // 图像空间是单位正方形 [0,1]²；四角经 CTM 到用户空间，再经 viewport 到视觉坐标
    const corners = [[0,0],[1,0],[0,1],[1,1]]
      .map(([ux, uy]) => apply(imageCtm, ux, uy))
      .map(([x, y]) => viewport.convertToViewportPoint(x, y));
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
    const vis = visualPageSize(box, rotation);
    const got = {
      nx: Math.min(...xs) / vis.width, ny: Math.min(...ys) / vis.height,
      nw: (Math.max(...xs) - Math.min(...xs)) / vis.width,
      nh: (Math.max(...ys) - Math.min(...ys)) / vis.height,
    };
    const tol = 0.004;
    const ok = ["nx","ny","nw","nh"].every((k) => Math.abs(got[k] - want[k]) < tol);
    total += 1; if (ok) pass += 1;
    console.log(`${ok ? "✓" : "✗"} /Rotate ${String(rot).padStart(3)} ${want.name}  期望(${want.nx},${want.ny},${want.nw},${want.nh}) 实得(${got.nx.toFixed(3)},${got.ny.toFixed(3)},${got.nw.toFixed(3)},${got.nh.toFixed(3)})`);
  }
}
await rm(OUT, { recursive: true, force: true });

// ---------------------------------------------------------------------------
// 第二部分：水印的九宫格在旋转页面上也必须指「看起来的」位置。
// pdf-watermark 改造前直接用 page.getSize() 算，旋转页上会跑到相邻边并躺倒。
// ---------------------------------------------------------------------------
const { addPdfWatermark } = await import(`${ROOT}src/lib/pdf-watermark.ts`);
{
  const doc = await PDFDocument.create();
  for (const rot of [0, 90, 180, 270]) doc.addPage([420, 700]).setRotation(degrees(rot));
  const src = await doc.save();
  const out = await addPdfWatermark(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength), {
    showWatermark: true, watermarkText: "CONFIDENTIAL", watermarkPosition: "top-right",
    watermarkFontSize: 18, watermarkOpacity: 1, watermarkRotation: 0, watermarkColor: "#ff0000",
    showPageNumbers: false, pageNumberPosition: "bottom-center", pageNumberFontSize: 10, pageNumberColor: "#000000",
  });
  const task = pdfjs.getDocument({ data: new Uint8Array(out.bytes) });
  const pdf = await task.promise;
  for (const [i, rot] of [0, 90, 180, 270].entries()) {
    const p = await pdf.getPage(i + 1);
    const viewport = p.getViewport({ scale: 1 });
    const item = (await p.getTextContent()).items.find((it) => it.str.includes("CONFIDENTIAL"));
    total += 1;
    if (!item) { console.log(`✗ 水印 /Rotate ${rot}: 没找到文字`); continue; }
    const [vx, vy] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    const nx = vx / viewport.width, ny = vy / viewport.height;
    const ok = nx > 0.5 && ny < 0.2;   // top-right：视觉上靠右靠上
    if (ok) pass += 1;
    console.log(`${ok ? "✓" : "✗"} 水印 top-right /Rotate ${String(rot).padStart(3)}  视觉页 ${Math.round(viewport.width)}×${Math.round(viewport.height)}  nx=${nx.toFixed(3)} ny=${ny.toFixed(3)}`);
  }
  await task.destroy();
}

console.log(`\n${pass}/${total} 通过`);
process.exitCode = pass === total ? 0 : 1;
