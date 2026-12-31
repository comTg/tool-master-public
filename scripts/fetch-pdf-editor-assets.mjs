// 准备「PDF 编辑器」的运行时资源，放到 public/noprecache/pdf-editor/<ASSETS_VERSION>/ 下（不进 git、不进 PWA 预缓存）：
//   fonts/              改字时补字形用的开放许可字体，从 Google Fonts 下载；两款思源字体在这里裁成静态字重。
//                       许可文本 OFL.txt 一起放进去
//   pdfium-LICENSE.txt  渲染用的 pdfium.wasm 由打包器带上，许可文本从这里随站点分发
//
// 思源为什么不直接用原文件：原件是 18MB / 25MB 的可变字体，用户第一次输入中文就得整份下载；
// 裁成常规、粗体两个静态字重后每个 7~11MB，常规那份还能兼作 PDFium 的中文回退字体
//（可变字体的默认字重是 Thin，直接给 PDFium 用会细得看不清）。
//
// 网络不可达时不让构建失败：只打印警告，编辑器仍能打开、批注、整理页面，只是补不了字形。
// 国内网络可换镜像：PDF_EDITOR_FONT_BASE_URL=<与 github.com/google/fonts/raw/main 同结构的地址> pnpm pdf-editor:assets
// PDF_EDITOR_SKIP_FONTS=1 时不准备字体：桌面版改用 Windows 自带的字体，不打包这些。

import { copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 与 src/lib/pdf-editor/assets.ts 的 PDF_EDITOR_ASSETS_VERSION 保持一致；
// /noprecache/ 按一年强缓存，换字体时两处一起加一。
const ASSETS_VERSION = "1";
const baseUrl = (process.env.PDF_EDITOR_FONT_BASE_URL ?? "https://github.com/google/fonts/raw/main").replace(/\/$/, "");

const targetDir = path.join(rootDir, "public", "noprecache", "pdf-editor", ASSETS_VERSION);
const fontDir = path.join(targetDir, "fonts");
// 下载的原件和裁好的成品都在这里留一份，删掉 public/noprecache 后不用重下；
// 放 node_modules/.cache，部署平台会在两次构建之间保留它
const cacheDir = path.join(rootDir, "node_modules", ".cache", "pdf-editor-fonts");
const builtDir = path.join(cacheDir, ASSETS_VERSION);
/** 连续这么久没收到数据就放弃这次下载，免得构建挂住 */
const IDLE_TIMEOUT_MS = 30_000;

const PLAIN_FONTS = {
  "Arimo.ttf": "ofl/arimo/Arimo%5Bwght%5D.ttf",
  "Arimo-Italic.ttf": "ofl/arimo/Arimo-Italic%5Bwght%5D.ttf",
};
for (const style of ["Regular", "Bold", "Italic", "BoldItalic"]) {
  PLAIN_FONTS[`Tinos-${style}.ttf`] = `ofl/tinos/Tinos-${style}.ttf`;
  PLAIN_FONTS[`Cousine-${style}.ttf`] = `ofl/cousine/Cousine-${style}.ttf`;
}
const CJK_FONTS = {
  NotoSansSC: "ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf",
  NotoSerifSC: "ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf",
};
const WEIGHTS = [400, 700];
// 这几款字体都是 OFL-1.1，裁剪后的文件里不带许可全文，要随字体附一份：版权行在这里，正文取自上游的 OFL.txt
const OFL_SOURCE = "ofl/arimo/OFL.txt";
const COPYRIGHTS = [
  "Noto Sans SC: (c) 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'.",
  "Noto Serif SC: (c) 2017-2024 Adobe (http://www.adobe.com/).",
  "Arimo: Copyright 2020 The Arimo Project Authors (https://github.com/googlefonts/arimo)",
  "Tinos: Copyright 2026 The Tinos Project Authors (https://github.com/googlefonts/tinos)",
  "Cousine: Copyright 2026 The Cousine Project Authors (https://github.com/googlefonts/cousine)",
];

const exists = (file) =>
  stat(file).then(
    (s) => s.size > 0,
    () => false,
  );

/** 先写临时文件再改名，中断时不会留下半个文件被当成已就绪 */
async function save(file, bytes) {
  await writeFile(`${file}.partial`, bytes);
  await rename(`${file}.partial`, file);
}

async function fetchBytes(url, check) {
  const controller = new AbortController();
  let timer;
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error("下载超时")), IDLE_TIMEOUT_MS);
  };
  try {
    touch();
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const chunks = [];
    for await (const chunk of response.body) {
      touch();
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    // 偶尔会拿到 HTML 错误页
    check(bytes);
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

const isTrueType = (bytes) => {
  if (bytes.length < 4 || bytes.readUInt32BE(0) !== 0x00010000) throw new Error("下载到的不是 TrueType 字体");
};
const isOfl = (bytes) => {
  if (!bytes.includes("SIL OPEN FONT LICENSE")) throw new Error("下载到的不是 OFL 许可文本");
};

async function download(relative, target, check = isTrueType) {
  if (await exists(target)) return;
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await save(target, await fetchBytes(`${baseUrl}/${relative}`, check));
      return;
    } catch (error) {
      lastError = error.cause ?? error;
    }
  }
  throw lastError;
}

/** 从缓存复制到发布目录 */
async function publish(name) {
  await copyFile(path.join(builtDir, name), path.join(fontDir, `${name}.partial`));
  await rename(path.join(fontDir, `${name}.partial`), path.join(fontDir, name));
}

/** GBK 全部汉字（含基本区 20902 字，繁体也在内）加常用拉丁、符号、假名、全角标点 */
function charset() {
  const set = new Set();
  const range = (from, to) => {
    for (let c = from; c < to; c += 1) set.add(c);
  };
  range(0x20, 0x250);
  range(0x2000, 0x2700);
  range(0x3000, 0x3130);
  range(0xff00, 0xfff0);
  const decoder = new TextDecoder("gbk");
  for (let high = 0x81; high <= 0xfe; high += 1) {
    for (let low = 0x40; low <= 0xfe; low += 1) {
      const text = decoder.decode(Uint8Array.of(high, low));
      if (text.length === 1 && text !== "\ufffd") set.add(text.charCodeAt(0));
    }
  }
  return set;
}

const tag = (name) => [...name].reduce((n, c) => (n << 8) | c.charCodeAt(0), 0);

function tableSize(bytes, name) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let i = 0; i < view.getUint16(4); i += 1) {
    if (view.getUint32(12 + i * 16) === tag(name) >>> 0) return view.getUint32(12 + i * 16 + 12);
  }
  return 0;
}

/** 用 hb-subset 固定字重并按字符集裁剪 */
async function instantiate(module, source, weight) {
  const hb = (await WebAssembly.instantiate(module, {})).exports;
  hb._initialize?.();
  const pointer = hb.malloc(source.length);
  if (!pointer) throw new Error("字体超出 hb-subset 的内存上限");
  new Uint8Array(hb.memory.buffer).set(source, pointer);
  const face = hb.hb_face_create(hb.hb_blob_create(pointer, source.length, 2, 0, 0), 0);
  const input = hb.hb_subset_input_create_or_fail();
  const unicodes = hb.hb_subset_input_unicode_set(input);
  for (const c of charset()) hb.hb_set_add(unicodes, c);
  // 汉字用不上排版特性表，去掉能省几 MB
  const dropped = hb.hb_subset_input_set(input, 3 /* HB_SUBSET_SETS_DROP_TABLE_TAG */);
  for (const name of ["GSUB", "GPOS", "GDEF", "vhea", "vmtx", "VORG", "BASE"]) hb.hb_set_add(dropped, tag(name));
  hb.hb_subset_input_pin_axis_location(input, face, tag("wght"), weight);
  const result = hb.hb_subset_or_fail(face, input);
  if (!result) throw new Error("hb-subset 执行失败");
  const blob = hb.hb_face_reference_blob(result);
  const lengthPointer = hb.malloc(4);
  const data = hb.hb_blob_get_data(blob, lengthPointer);
  const length = new DataView(hb.memory.buffer).getUint32(lengthPointer, true);
  const bytes = new Uint8Array(hb.memory.buffer).slice(data, data + length);
  // 内存不足时 hb-subset 会静默丢掉字形表、仍然报告成功，必须自己核对
  if (tableSize(bytes, "glyf") < 1e6) throw new Error("产物缺少字形数据（多半是内存不足）");
  return bytes;
}

async function prepareFonts() {
  await mkdir(fontDir, { recursive: true });
  await mkdir(builtDir, { recursive: true });

  const failures = [];
  const attempt = (name, run) => run().catch((error) => failures.push(`${name}（${error.message}）`));

  await Promise.all([
    attempt("OFL.txt", async () => {
      const target = path.join(fontDir, "OFL.txt");
      if (await exists(target)) return;
      const source = path.join(builtDir, "OFL.source.txt");
      await download(OFL_SOURCE, source, isOfl);
      const text = await readFile(source, "utf8");
      await save(target, `${COPYRIGHTS.join("\n")}\n\n${text.slice(text.indexOf("This Font Software is licensed"))}`);
    }),
    ...Object.entries(PLAIN_FONTS).map(([name, url]) =>
      attempt(name, async () => {
        if (await exists(path.join(fontDir, name))) return;
        await download(url, path.join(builtDir, name));
        await publish(name);
      }),
    ),
    ...Object.entries(CJK_FONTS).map(([family, url]) =>
      attempt(family, async () => {
        const missing = [];
        for (const weight of WEIGHTS) {
          const name = `${family}-${weight}.ttf`;
          if (!(await exists(path.join(fontDir, name)))) missing.push({ name, weight });
        }
        const uncached = [];
        for (const item of missing) {
          if (!(await exists(path.join(builtDir, item.name)))) uncached.push(item);
        }
        if (uncached.length) {
          const original = path.join(cacheDir, `${family}.ttf`);
          await download(url, original);
          const source = await readFile(original);
          const module = await WebAssembly.compile(
            await readFile(require.resolve("harfbuzzjs/dist/harfbuzz-subset.wasm")),
          );
          for (const { name, weight } of uncached)
            await save(path.join(builtDir, name), await instantiate(module, source, weight));
        }
        for (const { name } of missing) await publish(name);
      }),
    ),
  ]);

  if (failures.length) {
    console.warn(
      `[pdf-editor:assets] 有字体未就绪：${failures.join("、")}。PDF 编辑器补不了对应的字形，其余功能不受影响。\n国内网络可设 PDF_EDITOR_FONT_BASE_URL 换镜像后重跑。`,
    );
  }
}

await mkdir(targetDir, { recursive: true });

// pdfium.wasm 由打包器带上，这里只补它的许可文本
await copyFile(
  path.join(path.dirname(require.resolve("@embedpdf/pdfium/pdfium.wasm")), "..", "LICENSE.pdfium"),
  path.join(targetDir, "pdfium-LICENSE.txt"),
);

if (!process.env.PDF_EDITOR_SKIP_FONTS) await prepareFonts();
console.log("pdf-editor assets are ready.");
