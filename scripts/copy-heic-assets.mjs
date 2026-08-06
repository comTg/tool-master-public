// 把 heic-to 的 IIFE 构建（内含 libheif 的 WASM，约 3MB）复制到 public/noprecache/ 下。
//
// 为什么不用 `import("heic-to")` 直接打包：
//   那样会生成一个 3MB 的 webpack chunk，而 next-pwa 会把 .next/static 里的产物写进
//   Service Worker 预缓存清单——所有访客都会被动下载这 3MB，即使从不用 HEIC 转换。
// 放在 public/noprecache/ 下用 <script> 运行时按需加载，与 ffmpeg core 的处理方式一致。

import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 与 src/lib/heic.ts 的 HEIC_RUNTIME_VERSION 保持一致；升级依赖时两处一起改。
const EXPECTED_VERSION = "1.5.2";

// heic-to 的 exports 字段没有暴露 package.json，只能从主入口（dist/heic-to.js）回推包根目录。
const packageDir = path.resolve(path.dirname(require.resolve("heic-to")), "..");
const installed = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8")).version;

if (installed !== EXPECTED_VERSION) {
  console.warn(
    `[heic:assets] 已安装 heic-to@${installed}，但脚本与 src/lib/heic.ts 期望 ${EXPECTED_VERSION}。` +
      "请同步更新两处的版本号，否则运行时会 404。",
  );
}

const source = path.join(packageDir, "dist", "iife", "heic-to.js");
const targetDir = path.join(rootDir, "public", "noprecache", "heic-to", EXPECTED_VERSION);
const target = path.join(targetDir, "heic-to.js");

await mkdir(targetDir, { recursive: true });

const sourceStat = await stat(source);
const targetStat = await stat(target).catch(() => null);

if (!targetStat || targetStat.size !== sourceStat.size) {
  await copyFile(source, target);
  console.log(`Copied heic-to runtime (${(sourceStat.size / 1024 / 1024).toFixed(1)} MB).`);
} else {
  console.log("heic-to runtime is ready.");
}
