// 缩略图渲染独立成文件，隔离 pdfjs-dist 的动态加载与 worker 配置。
// pdfjs-dist 仅用于「只读渲染」生成首页预览图，真正的合并/写出由 pdf-lib 负责。
// 该模块只在浏览器端调用（页面为 "use client"），并且是尽力而为：
// 渲染失败不影响合并功能，调用方应捕获异常并降级为占位图标。

import type { PDFDocumentLoadingTask } from "pdfjs-dist";

type PdfjsModule = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfjsModule> | null = null;

async function getPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((lib) => {
      // webpack 会将该 worker 文件作为静态资源发出，并把 URL 重写为最终产物地址。
      lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      return lib;
    });
  }
  return pdfjsPromise;
}

/**
 * 打开 PDF 的统一入口，所有调用方都应走这里，不要直接用 pdfjs.getDocument：
 * 不带下面这些资源路径时，未嵌入字体的中文、JBIG2 / JPEG 2000 扫描图会被画成空白，而且不报错。
 * 资源由 scripts/copy-pdfjs-assets.mjs 按已安装的版本号落盘。
 *
 * 注意：pdfjs 会「转移」传入的 ArrayBuffer（detach），之后还要用的话请传独立副本。
 */
export async function loadPdfDocument(data: ArrayBuffer): Promise<PDFDocumentLoadingTask> {
  const pdfjs = await getPdfjs();
  const base = new URL(`/noprecache/pdfjs/${pdfjs.version}/`, window.location.href).href;
  return pdfjs.getDocument({
    data,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  });
}

export interface Thumbnail {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * 渲染 PDF 首页为 PNG 缩略图。
 * 注意：pdfjs 的 getDocument 会「转移」传入的 ArrayBuffer（detach），
 * 因此调用方需传入一份不会被复用的独立副本（例如 buffer.slice(0)）。
 */
export async function renderFirstPageThumbnail(bytes: ArrayBuffer, maxWidth = 240): Promise<Thumbnail> {
  const loadingTask = await loadPdfDocument(bytes);
  const doc = await loadingTask.promise;

  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(maxWidth / base.width, 2);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);

    await page.render({ canvas, viewport }).promise;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("缩略图生成失败"))), "image/png");
    });

    return { blob, width: canvas.width, height: canvas.height };
  } finally {
    // 释放文档与 worker 资源（PDFDocumentProxy 无 destroy，需通过 loadingTask）。
    void doc.cleanup();
    await loadingTask.destroy();
  }
}

/**
 * 打开一个 PDF 文档句柄，可按需渲染任意页缩略图。
 * 适用于「页面网格」这类需要保持文档常驻、随滚动懒加载渲染的场景，
 * 避免为每一页重复解析整个文档。用完务必调用 destroy() 释放资源。
 *
 * 注意：getDocument 会「转移」传入的 ArrayBuffer（detach），调用方须传入独立副本。
 */
export interface PdfDocumentHandle {
  numPages: number;
  /** pageIndex 为 0 基页码；指定 maxHeight 时同时限制宽高，可用于高分辨率预览。 */
  renderPage(pageIndex: number, maxWidth?: number, maxHeight?: number): Promise<Thumbnail>;
  destroy(): Promise<void>;
}

export async function openPdfDocument(bytes: ArrayBuffer): Promise<PdfDocumentHandle> {
  const loadingTask = await loadPdfDocument(bytes);
  const doc = await loadingTask.promise.catch(async (error) => {
    await loadingTask.destroy();
    throw error;
  });

  return {
    numPages: doc.numPages,
    async renderPage(pageIndex: number, maxWidth = 200, maxHeight?: number): Promise<Thumbnail> {
      const page = await doc.getPage(pageIndex + 1); // pdfjs 页码从 1 开始
      try {
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(maxWidth / base.width, maxHeight ? maxHeight / base.height : 2);
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        await page.render({ canvas, viewport }).promise;

        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("缩略图生成失败"))), "image/png");
        });

        return { blob, width: canvas.width, height: canvas.height };
      } finally {
        page.cleanup();
      }
    },
    // destroy 会一并取消在途渲染并释放文档；并发调用 cleanup 可能在渲染中报错。
    async destroy() {
      await loadingTask.destroy();
    },
  };
}
