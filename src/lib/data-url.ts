// 图片 ↔ Data URL 的纯逻辑：编码、反解、代码片段生成与体积对比。
//
// 两个容易被忽略的点：
//   1. SVG 不必走 Base64。用「URL 编码」形式（data:image/svg+xml,%3Csvg...）通常比
//      Base64 还小，且在 CSS 里可读性更好，因此对 SVG 额外提供这一种输出；
//   2. Base64 会让体积膨胀约 33%，内联超过一定大小反而拖慢首屏——需要显式提示阈值。
// 全程在浏览器本地完成，图片不上传。

export type DataUrlEncoding = "base64" | "url";

/** 超过这个字节数就不建议内联（HTTP 缓存的收益已经大于省一个请求）。 */
export const INLINE_SIZE_WARNING = 100 * 1024;

export interface DataUrlResult {
  dataUrl: string;
  mime: string;
  encoding: DataUrlEncoding;
  /** 原始文件字节数 */
  sourceSize: number;
  /** Data URL 的字符数（≈ 内联后占用的字节数） */
  encodedSize: number;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

/**
 * SVG 的 URL 编码形式：只转义在 CSS / HTML 属性里会出问题的字符，
 * 其余（包括中文与空格）保持可读。双引号统一换成单引号，方便外层用双引号包裹。
 */
export function encodeSvgDataUrl(svg: string): string {
  const compact = svg
    .replace(/<\?xml[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/>\s+</g, "><")
    .replace(/"/g, "'")
    .trim();
  const escaped = compact
    .replace(/%/g, "%25")
    .replace(/#/g, "%23")
    .replace(/&/g, "%26")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/\{/g, "%7B")
    .replace(/\}/g, "%7D")
    .replace(/\|/g, "%7C")
    .replace(/\\/g, "%5C")
    .replace(/\^/g, "%5E")
    .replace(/`/g, "%60")
    .replace(/\[/g, "%5B")
    .replace(/\]/g, "%5D")
    .replace(/\n/g, "%0A");
  return `data:image/svg+xml,${escaped}`;
}

export function isSvgFile(file: File): boolean {
  return file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
}

/** 把文件编码为 Data URL。SVG 且 encoding=url 时走 URL 编码，其余一律 Base64。 */
export async function fileToDataUrl(file: File, encoding: DataUrlEncoding = "base64"): Promise<DataUrlResult> {
  if (encoding === "url" && isSvgFile(file)) {
    const svg = await file.text();
    const dataUrl = encodeSvgDataUrl(svg);
    return {
      dataUrl,
      mime: "image/svg+xml",
      encoding: "url",
      sourceSize: file.size,
      encodedSize: dataUrl.length,
    };
  }

  const dataUrl = await readAsDataUrl(file);
  return {
    dataUrl,
    mime: file.type || guessMimeFromName(file.name),
    encoding: "base64",
    sourceSize: file.size,
    encodedSize: dataUrl.length,
  };
}

export function guessMimeFromName(name: string): string {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  const table: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    avif: "image/avif",
    svg: "image/svg+xml",
    ico: "image/x-icon",
    bmp: "image/bmp",
  };
  return table[extension] ?? "application/octet-stream";
}

// ---------------------------------------------------------------- 代码片段

export interface SnippetOptions {
  /** CSS 选择器 */
  selector: string;
  /** img 的 alt 文本 */
  alt: string;
}

export const DEFAULT_SNIPPET_OPTIONS: SnippetOptions = { selector: ".icon", alt: "图片" };

export function buildCssSnippet(dataUrl: string, options: SnippetOptions): string {
  return `${options.selector} {\n  background-image: url("${dataUrl}");\n  background-repeat: no-repeat;\n  background-size: contain;\n}`;
}

export function buildHtmlSnippet(dataUrl: string, options: SnippetOptions): string {
  return `<img src="${dataUrl}" alt="${options.alt.replace(/"/g, "&quot;")}" />`;
}

export function buildMarkdownSnippet(dataUrl: string, options: SnippetOptions): string {
  return `![${options.alt.replace(/[[\]]/g, "")}](${dataUrl})`;
}

// ---------------------------------------------------------------- 反向解析

export interface ParsedDataUrl {
  mime: string;
  encoding: DataUrlEncoding;
  bytes: Uint8Array;
  /** 推荐的下载文件名扩展名 */
  extension: string;
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
  "image/bmp": "bmp",
};

/**
 * 反解 Data URL 为字节。兼容 Base64 与 URL 编码两种形式，
 * 也容忍从 CSS 里直接粘进来的 `url("data:...")` 包裹与首尾空白。
 */
export function parseDataUrl(input: string): { ok: true; value: ParsedDataUrl } | { ok: false; message: string } {
  const text = input
    .trim()
    .replace(/^url\(\s*["']?/i, "")
    .replace(/["']?\s*\)\s*;?$/, "")
    .replace(/\s/g, (match) => (match === "\n" ? "" : match))
    .trim();

  const match = text.match(/^data:([^;,]*)((?:;[^,]*)*),([\s\S]*)$/i);
  if (!match) return { ok: false, message: "不是合法的 Data URL（应以 data: 开头）" };

  const mime = match[1] || "application/octet-stream";
  const isBase64 = /;base64/i.test(match[2]);
  const payload = match[3];

  try {
    if (isBase64) {
      const binary = atob(payload.replace(/\s/g, ""));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
      return { ok: true, value: { mime, encoding: "base64", bytes, extension: MIME_EXTENSIONS[mime] ?? "bin" } };
    }
    const decoded = decodeURIComponent(payload);
    return {
      ok: true,
      value: {
        mime,
        encoding: "url",
        bytes: new TextEncoder().encode(decoded),
        extension: MIME_EXTENSIONS[mime] ?? "txt",
      },
    };
  } catch {
    return { ok: false, message: "内容解码失败，Base64 或转义字符可能不完整" };
  }
}

/** Base64 相对原文件的膨胀比例（如 1.33 表示 +33%）。 */
export function inflationRatio(result: DataUrlResult): number {
  if (result.sourceSize <= 0) return 1;
  return result.encodedSize / result.sourceSize;
}
