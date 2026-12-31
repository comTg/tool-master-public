import { HARFBUZZ_VERSION } from "../font-subset";

// 编辑器运行时要用的大体积资源，由 scripts/fetch-pdf-editor-assets.mjs 放进 public/noprecache/pdf-editor/。
// /noprecache/ 下的文件按一年强缓存，内容变了就要换目录名。

/** 与 scripts/fetch-pdf-editor-assets.mjs 的 ASSETS_VERSION 保持一致 */
export const PDF_EDITOR_ASSETS_VERSION = "1";
export const PDF_EDITOR_ASSETS_BASE = `/noprecache/pdf-editor/${PDF_EDITOR_ASSETS_VERSION}`;

/** HarfBuzz 整形库（ES 模块，同目录带着自己的 wasm），由 scripts/copy-harfbuzz-assets.mjs 复制 */
export const HARFBUZZ_SHAPER_URL = `/noprecache/harfbuzz/${HARFBUZZ_VERSION}/index.mjs`;
export const pdfEditorFontUrl = (name: string) => `${PDF_EDITOR_ASSETS_BASE}/fonts/${name}`;
