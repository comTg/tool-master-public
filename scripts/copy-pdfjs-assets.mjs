// 把 pdfjs-dist 的运行时资源（约 4MB，按需逐个加载）复制到 public/noprecache/pdfjs/<version>/ 下。
//
// 缺了它们 pdfjs 不会报错，只在控制台告警，然后把对应内容画成空白：
//   cmaps/          预定义字符映射。未嵌入字体的中文 PDF 靠它把编码换成文字，缺了整段文字消失
//   standard_fonts/ 14 种标准字体的替代字形
//   wasm/           JBIG2 / JPEG 2000 解码器（扫描件常用），以及 ICC 颜色转换
//   iccs/           CMYK 转换用的颜色配置
//
// 放在 public/noprecache/ 下的原因与 ffmpeg core 相同：不进 PWA 预缓存清单。
// 目录名取实际安装的版本，运行时由 src/lib/pdf-thumbnail.ts 用 pdfjs 自报的 version 拼路径，
// 升级 pdfjs-dist 时两边自动一致，不需要手改版本号。

import { copyFile, mkdir, readFile, readdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const packageDir = path.dirname(require.resolve("pdfjs-dist/package.json"));
const { version } = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8"));
const targetDir = path.join(rootDir, "public", "noprecache", "pdfjs", version);

// quickjs 只用来跑 PDF 里内嵌的脚本，本项目不启用，不复制
const directories = ["cmaps", "standard_fonts", "wasm", "iccs"];
const isNeeded = (name) => !/quickjs/i.test(name);

let copied = 0;
for (const directory of directories) {
  const sourceDir = path.join(packageDir, directory);
  await mkdir(path.join(targetDir, directory), { recursive: true });
  for (const name of (await readdir(sourceDir)).filter(isNeeded)) {
    const source = path.join(sourceDir, name);
    const target = path.join(targetDir, directory, name);
    const sourceStat = await stat(source);
    const targetStat = await stat(target).catch(() => null);
    if (!targetStat || targetStat.size !== sourceStat.size) {
      await copyFile(source, target);
      copied += 1;
    }
  }
}

console.log(copied ? `Copied ${copied} pdfjs asset(s).` : "pdfjs assets are ready.");
