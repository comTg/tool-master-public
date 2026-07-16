import { copyFile, mkdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const coreEntry = require.resolve("@ffmpeg/core");
const coreDir = path.dirname(coreEntry);
const targetDir = path.join(rootDir, "public", "noprecache", "ffmpeg", "0.12.10");
const assets = ["ffmpeg-core.js", "ffmpeg-core.wasm"];

await mkdir(targetDir, { recursive: true });

let copied = 0;
for (const asset of assets) {
  const source = path.join(coreDir, asset);
  const target = path.join(targetDir, asset);
  const sourceStat = await stat(source);
  const targetStat = await stat(target).catch(() => null);

  if (!targetStat || targetStat.size !== sourceStat.size) {
    await copyFile(source, target);
    copied += 1;
  }
}

console.log(copied ? `Copied ${copied} ffmpeg.wasm core asset(s).` : "ffmpeg.wasm core assets are ready.");
