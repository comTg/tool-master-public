// 把 harfbuzzjs 的运行时复制到 public/noprecache/harfbuzz/ 下：
//   harfbuzz-subset.wasm（约 600KB）            字体子集化，「字体子集化」与「PDF 编辑器」共用
//   index.mjs + harfbuzz.js + harfbuzz.wasm      文字整形，「PDF 编辑器」的 Worker 用动态 import 直接加载
//
// 与 ffmpeg core / ort 同理：打进 webpack 产物会被 next-pwa 写进 Service Worker
// 预缓存清单，等于让所有访客白下 600KB；放在 public/noprecache/ 下由
// src/lib/font-subset.ts 在用到时才 fetch。
//
// 子集化的 wasm imports 是空的（自包含，不需要 emscripten 胶水层），直接 WebAssembly.instantiate 即可。
// 整形库则要连胶水层一起放：它按自身模块地址找同目录的 wasm，且含一段只给 Node 用的 import("module")，
// 交给 webpack 打包会解析失败。

import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 与 src/lib/font-subset.ts 的 HARFBUZZ_VERSION 保持一致；升级依赖时两处一起改。
const EXPECTED_VERSION = "1.6.1";

// harfbuzzjs 的 exports 不暴露 package.json，只暴露 ./dist/*.wasm，从它回推包根目录
const source = require.resolve("harfbuzzjs/dist/harfbuzz-subset.wasm");
const packageDir = path.resolve(path.dirname(source), "..");
const installed = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8")).version;
if (installed !== EXPECTED_VERSION) {
  console.warn(
    `[harfbuzz:assets] 已安装 harfbuzzjs@${installed}，但脚本与 src/lib/font-subset.ts 期望 ${EXPECTED_VERSION}。` +
      "请同步更新两处版本号，否则运行时会 404。",
  );
}

const targetDir = path.join(rootDir, "public", "noprecache", "harfbuzz", EXPECTED_VERSION);
await mkdir(targetDir, { recursive: true });

let copied = 0;
for (const name of ["harfbuzz-subset.wasm", "index.mjs", "harfbuzz.js", "harfbuzz.wasm"]) {
  const from = path.join(packageDir, "dist", name);
  const target = path.join(targetDir, name);
  const sourceStat = await stat(from);
  const targetStat = await stat(target).catch(() => null);
  if (targetStat?.size === sourceStat.size) continue;
  await copyFile(from, target);
  copied += 1;
}
console.log(copied ? `Copied ${copied} harfbuzz asset(s).` : "harfbuzz assets are ready.");
