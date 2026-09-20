// 下载本地 AI 模型（抠图 / 去水印修复）到 public/noprecache/models/ 下
//（与 ffmpeg / heic 运行时同样不进 git、不进 PWA 预缓存）。
//
// 为什么是「下载」而不是「从 node_modules 复制」：模型权重不在 npm 上，只能从 Hugging Face 取。
// 为什么不提交进仓库：42MB 的二进制会把每次 clone 都拖慢，且与仓库既有约定（大文件一律
// 由 `pnpm assets` 在 dev/build 前生成）不一致。
//
// 网络不可达时**不会让构建失败**：只打印醒目警告并跳过，站点仍可部署，
// 只有依赖模型的那几个工具（去背景 / 去水印 / 图片放大）在运行时报「模型资源未就绪」。
// 这比整站构建失败更划算。
//
// 国内网络可用镜像：BG_MODEL_BASE_URL=https://hf-mirror.com pnpm bg:models

import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseUrl = (process.env.BG_MODEL_BASE_URL ?? "https://huggingface.co").replace(/\/$/, "");
const targetDir = path.join(rootDir, "public", "noprecache", "models");

// 文件名与体积必须与 src/lib/bg-removal.ts 的 BG_MODELS / src/lib/inpaint.ts 的 INPAINT_MODEL 一致；
// 体积用于校验下载是否完整
// （HF 偶尔会返回一个 HTML 错误页，不校验体积的话会得到一个「能下载但加载失败」的坏文件）。
const MODELS = [
  {
    name: "rmbg-1.4-int8.onnx",
    url: `${baseUrl}/briaai/RMBG-1.4/resolve/main/onnx/model_quantized.onnx`,
    size: 44403226,
  },
  {
    name: "modnet-int8.onnx",
    url: `${baseUrl}/Xenova/modnet/resolve/main/onnx/model_quantized.onnx`,
    size: 6632188,
  },
  {
    // 涂抹去水印（inpainting）。pipeline v2 把预处理 / 后处理都编进了图内，见 src/lib/inpaint.ts
    name: "migan-pipeline-v2.onnx",
    url: `${baseUrl}/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx`,
    size: 28079181,
  },
  {
    // 图片放大（超分）。输入形状是动态的，因此可以分块推理，见 src/lib/upscale-engine.ts。
    // 注意：这个模型只在 WebGPU 下实用——实测 WASM 单线程跑一个 128×128 的块要 17 秒，
    // 切上百块等于让用户等半小时，所以没有 WebGPU 时界面会引导去用传统重采样。
    name: "realesrgan-x4.onnx",
    url: `${baseUrl}/wide-video/real-esrgan-v1.0.0/resolve/main/real_esrgan_x4.onnx`,
    size: 69539503,
  },
];

async function download(model) {
  const target = path.join(targetDir, model.name);
  const existing = await stat(target).catch(() => null);
  if (existing && existing.size === model.size) return "ready";

  // 先写临时文件再改名，避免中断留下半个模型被当成已就绪
  const temporary = `${target}.downloading`;
  const response = await fetch(model.url, { redirect: "follow" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== model.size) {
    throw new Error(`体积不符：期望 ${model.size} 字节，实际 ${bytes.byteLength} 字节`);
  }
  await writeFile(temporary, bytes);
  await rename(temporary, target);
  return "downloaded";
}

await mkdir(targetDir, { recursive: true });

let downloaded = 0;
let failed = 0;
for (const model of MODELS) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      if ((await download(model)) === "downloaded") downloaded += 1;
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) {
    failed += 1;
    console.warn(`[bg:models] 下载 ${model.name} 失败（${lastError.message}），已重试 3 次。`);
  }
}

if (failed) {
  console.warn(
    `[bg:models] 有 ${failed} 个模型未就绪，对应工具（图片去背景 / 图片去水印）会在运行时提示模型缺失。` +
      "国内网络可试：BG_MODEL_BASE_URL=https://hf-mirror.com pnpm bg:models",
  );
} else {
  console.log(
    downloaded ? `Downloaded ${downloaded} background-removal model(s).` : "Background-removal models are ready.",
  );
}
