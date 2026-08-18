// 把 onnxruntime-web 的浏览器运行时（WebGPU bundle + jsep WASM，约 21MB）复制到
// public/noprecache/ort/<version>/ 下。
//
// 为什么不用 `import("onnxruntime-web/webgpu")` 直接打包：
//   与 ffmpeg core / heic-to 同理——webpack 产物会进 .next/static，而 next-pwa 会把
//   .next/static 写进 Service Worker 预缓存清单，等于让所有访客白下几十 MB。
//   放在 public/noprecache/（next-pwa 默认 publicExcludes 会排除该目录）下，
//   由 src/lib/bg-removal.ts 用 `import(/* webpackIgnore: true */ url)` 运行时按需加载。
//
// 选 ort.webgpu.bundle.min.mjs 而不是 ort.webgpu.min.mjs：bundle 版把主入口的依赖打进了一个文件。
// 注意 jsep（WebGPU）后端**仍会**在运行时按 wasmPaths 去取 ort-wasm-simd-threaded.jsep.mjs
// 与同名 .wasm——少复制那个 .mjs 会 404，且 ORT 不会 reject，表现为界面一直卡在「初始化」。
// 三个文件必须齐。

import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 与 src/lib/bg-removal.ts 的 ORT_VERSION 保持一致；升级依赖时两处一起改。
const EXPECTED_VERSION = "1.22.0";

// onnxruntime-web 的 exports 字段没有暴露 package.json，只能从主入口（dist/ort.node.min.js）回推包根目录。
const packageDir = path.resolve(path.dirname(require.resolve("onnxruntime-web")), "..");
const installed = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8")).version;

if (installed !== EXPECTED_VERSION) {
  console.warn(
    `[ort:assets] 已安装 onnxruntime-web@${installed}，但脚本与 src/lib/bg-removal.ts 期望 ${EXPECTED_VERSION}。` +
      "请同步更新两处的版本号，否则运行时会 404。",
  );
}

const sourceDir = path.join(packageDir, "dist");
const targetDir = path.join(rootDir, "public", "noprecache", "ort", EXPECTED_VERSION);
const assets = ["ort.webgpu.bundle.min.mjs", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"];

await mkdir(targetDir, { recursive: true });

let copied = 0;
for (const asset of assets) {
  const source = path.join(sourceDir, asset);
  const target = path.join(targetDir, asset);
  const sourceStat = await stat(source);
  const targetStat = await stat(target).catch(() => null);

  if (!targetStat || targetStat.size !== sourceStat.size) {
    await copyFile(source, target);
    copied += 1;
  }
}

console.log(copied ? `Copied ${copied} onnxruntime-web asset(s).` : "onnxruntime-web assets are ready.");
