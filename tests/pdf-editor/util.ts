// 引擎测试的公共设施。运行前需要 `pnpm assets`（或至少 harfbuzz:assets、pdf-editor:assets）备好字体与 pdfium。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { type PDFDict, PDFDocument, PDFName } from "@cantoo/pdf-lib";
import { PDF_EDITOR_ASSETS_VERSION } from "../../src/lib/pdf-editor/assets";
import { Renderer } from "../../src/lib/pdf-editor/engine/pdfium";
import type { Store } from "../../src/lib/pdf-editor/engine/store";
import type { Bitmap, Rect } from "../../src/lib/pdf-editor/protocol";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** 渲染图、导出样本等产物都写在系统临时目录，不落进仓库 */
export const OUT = path.join(os.tmpdir(), "pdf-editor-tests");
export const SAMPLE = path.join(ROOT, "tests/pdf-editor/fixtures/sample.pdf");

const ASSETS = path.join(ROOT, "public/noprecache/pdf-editor", PDF_EDITOR_ASSETS_VERSION);
function asset(name: string): Buffer {
  const f = path.join(ASSETS, name);
  if (!existsSync(f)) throw new Error(`缺少编辑器资源 ${name}，先执行 pnpm pdf-editor:assets`);
  return readFileSync(f);
}
export const pdfiumWasm = () => readFileSync(path.join(ROOT, "node_modules/@embedpdf/pdfium/dist/pdfium.wasm"));
export const fontFile = (n: string) => new Uint8Array(asset(`fonts/${n}`));
export const subsetWasm = new WebAssembly.Module(
  readFileSync(path.join(ROOT, "node_modules/harfbuzzjs/dist/harfbuzz-subset.wasm")),
);
export const donorDeps = { font: async (n: string) => fontFile(n), subsetWasm, harfbuzz: await import("harfbuzzjs") };

let r: Promise<Renderer> | undefined;
/** PDFium 只初始化一次；整个测试进程共用 */
export const renderer = () => (r ??= Renderer.create({ wasm: pdfiumWasm(), fontSync: fontFile }));

/** 渲染 Store 的当前状态 */
export async function shot(store: Store, page = 0, scale = 1.5, clip?: Rect): Promise<Bitmap> {
  const d = (await renderer()).open(store.chunks());
  try {
    return d.render(page, scale, clip);
  } finally {
    d.close();
  }
}

/** 存成 PNG 便于肉眼检查（输出到 test/out，不入库） */
export function savePng(b: Bitmap, name: string) {
  const raw = Buffer.alloc((b.width * 4 + 1) * b.height),
    src = Buffer.from(b.data.buffer, b.data.byteOffset, b.data.length);
  for (let y = 0; y < b.height; y++) src.copy(raw, y * (b.width * 4 + 1) + 1, y * b.width * 4, (y + 1) * b.width * 4);
  const chunk = (t: string, d: Buffer) => {
    const o = Buffer.alloc(12 + d.length);
    o.writeUInt32BE(d.length);
    o.write(t, 4, "latin1");
    d.copy(o, 8);
    o.writeUInt32BE(zlib.crc32(o.subarray(4, 8 + d.length)), 8 + d.length);
    return o;
  };
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(b.width);
  ih.writeUInt32BE(b.height, 4);
  ih[8] = 8;
  ih[9] = 6;
  const f = path.join(OUT, name);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(
    f,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ih),
      chunk("IDAT", zlib.deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
  return f;
}

/** 两张图差异像素占比（通道差 > 24 计为不同） */
export function diff(a: Bitmap, b: Bitmap): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      Math.max(
        Math.abs(a.data[i] - b.data[i]),
        Math.abs(a.data[i + 1] - b.data[i + 1]),
        Math.abs(a.data[i + 2] - b.data[i + 2]),
      ) > 24
    )
      n++;
  }
  return n / (a.width * a.height);
}

/** 用一段裸内容流造单页 PDF；fonts 形如 { F1: "Helvetica" } */
export async function rawPdf(
  content: string,
  opts: { w?: number; h?: number; fonts?: Record<string, string>; rotate?: number } = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([opts.w ?? 400, opts.h ?? 300]);
  const { context: ctx } = doc;
  const fonts = ctx.obj({}) as PDFDict;
  for (const [k, v] of Object.entries(opts.fonts ?? { F1: "Helvetica" })) {
    fonts.set(
      PDFName.of(k),
      ctx.register(ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: v, Encoding: "WinAnsiEncoding" })),
    );
  }
  page.node.set(PDFName.of("Resources"), ctx.obj({ Font: fonts }));
  page.node.set(PDFName.of("Contents"), ctx.register(ctx.stream(content)));
  if (opts.rotate) page.node.set(PDFName.of("Rotate"), ctx.obj(opts.rotate));
  return doc.save({ useObjectStreams: false });
}
