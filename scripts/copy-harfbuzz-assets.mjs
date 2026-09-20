// 把 harfbuzzjs 的子集化 WASM（harfbuzz-subset.wasm，约 600KB）复制到
// public/noprecache/harfbuzz/ 下。
//
// 与 ffmpeg core / ort 同理：打进 webpack 产物会被 next-pwa 写进 Service Worker
// 预缓存清单，等于让所有访客白下 600KB；放在 public/noprecache/ 下由
// src/lib/font-subset.ts 在用到时才 fetch。
//
// 这个 wasm 的 imports 是空的（自包含，不需要 emscripten 胶水层），
// 所以直接 WebAssembly.instantiate 即可，不必再复制任何 .js。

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
const target = path.join(targetDir, "harfbuzz-subset.wasm");

await mkdir(targetDir, { recursive: true });
const sourceStat = await stat(source);
const targetStat = await stat(target).catch(() => null);
if (!targetStat || targetStat.size !== sourceStat.size) {
  await copyFile(source, target);
  console.log("Copied harfbuzz-subset.wasm.");
} else {
  console.log("harfbuzz assets are ready.");
}
