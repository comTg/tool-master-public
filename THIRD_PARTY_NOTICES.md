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

## PDF 编辑器

「PDF 编辑器」使用以下第三方运行时、库与数据。运行时与字体由 `pnpm assets` 在构建前放入 `public/noprecache/`，不随仓库分发。部署站点会带上它们；桌面版安装包只带运行时，字体改用用户系统里已有的，不再分发。

| 组件 | 版本 | 许可证 | 上游 |
| --- | --- | --- | --- |
| `@embedpdf/pdfium`（PDFium 的 WebAssembly 封装） | 2.15.1 | MIT | <https://github.com/embedpdf/embed-pdf-viewer> |
| PDFium（随上一项分发的 `pdfium.wasm`） | 同上 | BSD-3-Clause，部分 Apache-2.0 | <https://pdfium.googlesource.com/pdfium/> |
| `@cantoo/pdf-lib` | 2.11.1 | MIT | <https://github.com/cantoo-scribe/pdf-lib> |
| `harfbuzzjs` | 1.6.1 | MIT | <https://github.com/harfbuzz/harfbuzzjs> |
| `node-forge`（双许可，本项目选用 BSD-3-Clause） | 1.7.0 | BSD-3-Clause | <https://github.com/digitalbazaar/forge> |
| `qrcode-generator` | 2.0.4 | MIT | <https://github.com/kazuhikoarase/qrcode-generator> |
| Adobe Glyph List（`src/lib/pdf-editor/engine/glyphlist.json` 由它生成，随仓库分发） | — | BSD-3-Clause | <https://github.com/adobe-type-tools/agl-aglfn> |

PDFium 的许可全文随资源发布为 `pdfium-LICENSE.txt`。`pdfium.wasm` 还静态链接了 PDFium 自带的第三方库（FreeType、OpenJPEG、libpng、zlib 等），各自的声明见 PDFium 源码的 `third_party/`。
Portions of this software are copyright © The FreeType Project (<https://freetype.org>). All rights reserved.
This software is based in part on the work of the Independent JPEG Group.

### 补字字体

改字时补字形用的字体取自 [Google Fonts](https://github.com/google/fonts)，全部是 OFL-1.1；版权声明与许可全文随字体发布为 `fonts/OFL.txt`。

| 字体 | 版权 | 是否改动 |
| --- | --- | --- |
| Noto Sans SC | © 2014-2021 Adobe，保留字体名 `Source` | 裁为常规、粗体两个静态字重，只保留 GBK 汉字与常用符号 |
| Noto Serif SC | © 2017-2024 Adobe | 同上 |
| Arimo | © 2020 The Arimo Project Authors | 原样 |
| Tinos | © 2026 The Tinos Project Authors | 原样 |
| Cousine | © 2026 The Cousine Project Authors | 原样 |

### Adobe Glyph List 许可

```
Copyright 2002-2019 Adobe (http://www.adobe.com/).

Redistribution and use in source and binary forms, with or without modification, are permitted provided
that the following conditions are met:

Redistributions of source code must retain the above copyright notice, this list of conditions and the
following disclaimer.

Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the
following disclaimer in the documentation and/or other materials provided with the distribution.

Neither the name of Adobe nor the names of its contributors may be used to endorse or promote products
derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED
WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF
ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
