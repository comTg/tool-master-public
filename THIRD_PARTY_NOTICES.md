# 第三方许可声明

## Markdown 转 HTML / PDF

预览与打印导出用到的西文字体随仓库分发在 `public/fonts/open-sans/`，许可证全文见同目录的 `OFL.txt`：

| 组件 | 版本 | 许可证 | 上游 |
| --- | --- | --- | --- |
| Open Sans（拉丁子集，常规与粗体，取自 `@fontsource/open-sans`） | 5.3.0 | OFL-1.1 | <https://github.com/googlefonts/opensans> |

## 视频提取音频工具

本项目的视频提取音频工具使用以下第三方软件：

| 软件包 | 版本 | 许可证 | 上游源码 |
| --- | --- | --- | --- |
| `@ffmpeg/ffmpeg` | 0.12.15 | MIT | <https://github.com/ffmpegwasm/ffmpeg.wasm> |
| `@ffmpeg/core` | 0.12.10 | GPL-2.0-or-later | <https://github.com/ffmpegwasm/ffmpeg.wasm/releases/tag/core-v0.12.10> |

`@ffmpeg/core` 包含由 WebAssembly 编译的 FFmpeg。发布或再分发本项目时，请保留本声明，并根据 GPL-2.0-or-later 的要求提供相应许可证文本与对应源码获取方式。部署到生产环境前应由项目维护者完成最终许可证合规确认。

## 图片去背景工具

本项目的「图片去背景」工具使用以下第三方运行时与模型权重（均由 `pnpm assets` 在构建前放入 `public/noprecache/`，不随仓库分发）：

| 组件 | 版本 | 许可证 | 上游 |
| --- | --- | --- | --- |
| `onnxruntime-web` | 1.22.0 | MIT | <https://github.com/microsoft/onnxruntime> |
| BRIA RMBG-1.4（`rmbg-1.4-int8.onnx`） | 1.4 | bria-rmbg-1.4，**仅限非商业用途** | <https://huggingface.co/briaai/RMBG-1.4> |
| MODNet（`modnet-int8.onnx`） | Xenova ONNX 导出版 | Apache-2.0 | <https://huggingface.co/Xenova/modnet> |
| MI-GAN（`migan-pipeline-v2.onnx`，图片去水印） | pipeline v2，论文一作 ONNX 导出版 | MIT | <https://github.com/Picsart-AI-Research/MI-GAN> · <https://huggingface.co/andraniksargsyan/migan> |

> ⚠️ **RMBG-1.4 的许可仅覆盖非商业用途**（许可全文见 <https://bria.ai/bria-huggingface-model-license-agreement/>）。
> 若本站将来引入广告、付费或其他商业化形式，必须改为向 BRIA 购买商业授权，或把「通用 · 高精度」档换成许可宽松的替代模型
> （候选：Apache-2.0 的 U²-Net 全量版自行 int8 量化；MIT 的 BiRefNet_lite 实测 fp16 权重在 WASM 后端跑不起来，只能走 WebGPU）。
> 模型清单集中在 `src/lib/bg-removal.ts` 的 `BG_MODELS` 与 `scripts/fetch-bg-models.mjs`，替换时只改这两处。
