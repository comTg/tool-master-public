// docx → HTML / Markdown 的纯逻辑。
//
// 分工：**mammoth 负责读 docx 并还原语义结构**（标题层级、列表、表格、加粗斜体），
// 本文件负责两件 mammoth 不做的事：
//   1. 图片落地策略（内联 Data URL / 抽成 ZIP 附件 / 直接丢弃）；
//   2. HTML → Markdown 的转换（自己写而不引 turndown：需要控制中文文本的转义力度，
//      turndown 默认会把中文里出现的 `_` `*` 全部转义，读起来很脏）。
//
// mammoth 只保留语义、丢弃视觉样式（字体、字号、颜色、分栏、文本框），
// 因此复杂排版的文档转换后会「变朴素」——这是设计取舍，不是 bug，UI 需要说明。
// 与 docx-compressor（只压缩不转换）互补，两者都在浏览器本地读 docx，文件不上传。

export type DocxImageMode = "dataUrl" | "zip" | "strip";

export interface DocxImage {
  /** ZIP 内的相对路径，同时作为 HTML/Markdown 里的 src */
  name: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface DocxConvertOptions {
  imageMode: DocxImageMode;
  /** 忽略 Word 里大量的空段落（多数文档里是排版占位，不是内容） */
  ignoreEmptyParagraphs: boolean;
}

export const DEFAULT_DOCX_CONVERT_OPTIONS: DocxConvertOptions = {
  imageMode: "zip",
  ignoreEmptyParagraphs: true,
};

export interface DocxConvertResult {
  html: string;
  markdown: string;
  images: DocxImage[];
  /** mammoth 的告警（不支持的样式等），原样透出便于判断丢了什么 */
  messages: string[];
  headingCount: number;
  tableCount: number;
}

/**
 * 补充中文 Word / WPS 常见的样式名映射。
 * mammoth 默认只认英文样式名（Heading 1、Title…），中文环境下创建的文档
 * 样式名可能就是「标题 1」，不补这一段的话所有标题都会退化成普通段落。
 */
const EXTRA_STYLE_MAP = [
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='标题'] => h1:fresh",
  "p[style-name='标题 1'] => h1:fresh",
  "p[style-name='标题 2'] => h2:fresh",
  "p[style-name='标题 3'] => h3:fresh",
  "p[style-name='标题 4'] => h4:fresh",
  "p[style-name='标题 5'] => h5:fresh",
  "p[style-name='标题 6'] => h6:fresh",
  "p[style-name='Subtitle'] => p:fresh",
  "p[style-name='副标题'] => p:fresh",
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='Intense Quote'] => blockquote:fresh",
  "p[style-name='引用'] => blockquote:fresh",
  "r[style-name='Strong'] => strong",
  "r[style-name='Code'] => code",
];

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/webp": "webp",
  "image/tiff": "tif",
  "image/svg+xml": "svg",
  "image/x-emf": "emf",
  "image/x-wmf": "wmf",
};

function extensionOf(contentType: string): string {
  return EXTENSION_BY_TYPE[contentType.toLowerCase()] ?? "bin";
}

function toDataUrl(image: DocxImage): string {
  let binary = "";
  // 大图一次性 String.fromCharCode(...bytes) 会爆栈，分块拼接
  const chunk = 0x8000;
  for (let offset = 0; offset < image.bytes.length; offset += chunk) {
    binary += String.fromCharCode(...image.bytes.subarray(offset, offset + chunk));
  }
  return `data:${image.contentType};base64,${btoa(binary)}`;
}

type MammothModule = typeof import("mammoth");

let mammothPromise: Promise<MammothModule> | null = null;

/** 懒加载 mammoth（含自带的 zip 解包实现，体积不小，不进首屏包）。 */
async function loadMammoth(): Promise<MammothModule> {
  mammothPromise ??= import("mammoth").then((module) => {
    const candidate = (module as unknown as { default?: unknown }).default ?? module;
    return candidate as MammothModule;
  });
  return mammothPromise;
}

/**
 * 把 docx 转成 HTML + Markdown。
 * 图片先统一收集成附件（`images/img-1.png`），再按 imageMode 决定最终写法，
 * 这样三种策略共用一条转换路径，不会出现「Data URL 分支和 ZIP 分支行为不一致」。
 */
export async function convertDocx(file: File, options: DocxConvertOptions): Promise<DocxConvertResult> {
  const mammoth = await loadMammoth();
  const arrayBuffer = await file.arrayBuffer();
  const images: DocxImage[] = [];

  const convertImage = mammoth.images.imgElement(async (image) => {
    const bytes = new Uint8Array(await image.readAsArrayBuffer());
    const name = `images/img-${images.length + 1}.${extensionOf(image.contentType)}`;
    images.push({ name, contentType: image.contentType, bytes });
    return { src: name };
  });

  const result = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      styleMap: EXTRA_STYLE_MAP,
      includeDefaultStyleMap: true,
      ignoreEmptyParagraphs: options.ignoreEmptyParagraphs,
      convertImage,
    },
  );

  const doc = new DOMParser().parseFromString(`<div id="__root">${result.value}</div>`, "text/html");
  const root = doc.getElementById("__root");
  if (!root) {
    return { html: "", markdown: "", images: [], messages: [], headingCount: 0, tableCount: 0 };
  }

  const byName = new Map(images.map((image) => [image.name, image]));
  for (const img of [...root.querySelectorAll("img")]) {
    const src = img.getAttribute("src") ?? "";
    const image = byName.get(src);
    if (options.imageMode === "strip") {
      img.remove();
      continue;
    }
    if (options.imageMode === "dataUrl" && image) {
      img.setAttribute("src", toDataUrl(image));
    }
  }

  const html = root.innerHTML;
  return {
    html,
    markdown: elementToMarkdown(root),
    images: options.imageMode === "zip" ? images : [],
    messages: result.messages.map((message) => message.message),
    headingCount: root.querySelectorAll("h1,h2,h3,h4,h5,h6").length,
    tableCount: root.querySelectorAll("table").length,
  };
}

// ---------------------------------------------------------------- HTML → Markdown

/** 需要转义的 Markdown 记号。刻意不转义 `_`：中文与变量名里太常见，转义后满屏反斜杠。 */
function escapeText(text: string): string {
  return text.replace(/([\\`*[\]])/g, "\\$1");
}

/** 收敛空白：Word 导出的 HTML 里有大量换行与缩进空白，直接拼进 Markdown 会多出空格。 */
function normalizeSpace(text: string): string {
  return text.replace(/\s+/g, " ");
}

/** 行内内容（含加粗、链接、代码等）转 Markdown。 */
function inlineToMarkdown(node: Node): string {
  let output = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      output += escapeText(normalizeSpace(child.textContent ?? ""));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const element = child as Element;
    const tag = element.tagName.toLowerCase();
    const inner = inlineToMarkdown(element);

    switch (tag) {
      case "strong":
      case "b":
        output += inner.trim() ? `**${inner.trim()}**` : "";
        break;
      case "em":
      case "i":
        output += inner.trim() ? `*${inner.trim()}*` : "";
        break;
      case "del":
      case "s":
      case "strike":
        output += inner.trim() ? `~~${inner.trim()}~~` : "";
        break;
      case "code":
        output += `\`${element.textContent ?? ""}\``;
        break;
      case "a": {
        const href = element.getAttribute("href") ?? "";
        output += href ? `[${inner.trim() || href}](${href})` : inner;
        break;
      }
      case "img": {
        const src = element.getAttribute("src") ?? "";
        const alt = element.getAttribute("alt") ?? "";
        output += src ? `![${alt}](${src})` : "";
        break;
      }
      case "br":
        // Markdown 的行内换行：行尾两个空格
        output += "  \n";
        break;
      case "sup":
        output += `^${inner}^`;
        break;
      case "sub":
        output += `~${inner}~`;
        break;
      default:
        output += inner;
    }
  }
  return output;
}

/** 给多行文本统一加前缀（引用块、嵌套列表用）。 */
function prefixLines(text: string, first: string, rest: string): string {
  return text
    .split("\n")
    .map((line, index) => (index === 0 ? `${first}${line}` : `${rest}${line}`))
    .join("\n");
}

function listToMarkdown(list: Element, depth: number): string {
  const ordered = list.tagName.toLowerCase() === "ol";
  const indent = "  ".repeat(depth);
  const items: string[] = [];
  let counter = Number(list.getAttribute("start") ?? 1) || 1;

  for (const item of [...list.children]) {
    const itemTag = item.tagName.toLowerCase();
    // 有些生成器把嵌套列表放成 <ul> 的兄弟节点而不是塞在 <li> 里，两种结构都要认
    if (itemTag === "ul" || itemTag === "ol") {
      items.push(listToMarkdown(item, depth + 1));
      continue;
    }
    if (itemTag !== "li") continue;
    // 拆成「本项文字」与「嵌套子列表」两部分，子列表要额外缩进
    const nested: Element[] = [];
    const clone = item.cloneNode(true) as Element;
    for (const child of [...clone.children]) {
      const tag = child.tagName.toLowerCase();
      if (tag === "ul" || tag === "ol") {
        nested.push(child);
        child.remove();
      }
    }
    const marker = ordered ? `${counter}. ` : "- ";
    counter += 1;
    const body = blocksToMarkdown(clone, depth).trim() || inlineToMarkdown(clone).trim();
    let text = prefixLines(body, `${indent}${marker}`, `${indent}${" ".repeat(marker.length)}`);
    for (const child of nested) text += `\n${listToMarkdown(child, depth + 1)}`;
    items.push(text);
  }
  return items.join("\n");
}

function tableToMarkdown(table: Element): string {
  const rows = [...table.querySelectorAll("tr")].map((row) =>
    [...row.children]
      .filter((cell) => ["td", "th"].includes(cell.tagName.toLowerCase()))
      // 单元格内换行会破坏 Markdown 表格结构，压成一行
      .map((cell) =>
        inlineToMarkdown(cell)
          .replace(/\s*\n\s*/g, " ")
          .replace(/\|/g, "\\|")
          .trim(),
      ),
  );
  if (rows.length === 0) return "";

  const columns = Math.max(...rows.map((row) => row.length));
  const pad = (row: string[]) => [...row, ...Array(Math.max(0, columns - row.length)).fill("")];
  const [header, ...body] = rows;

  const lines = [
    `| ${pad(header).join(" | ")} |`,
    `| ${Array(columns).fill("---").join(" | ")} |`,
    ...body.map((row) => `| ${pad(row).join(" | ")} |`),
  ];
  return lines.join("\n");
}

/** 块级容器的子节点转 Markdown。 */
function blocksToMarkdown(container: Element, depth = 0): string {
  const blocks: string[] = [];

  for (const child of container.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = normalizeSpace(child.textContent ?? "").trim();
      if (text) blocks.push(escapeText(text));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const element = child as Element;
    const tag = element.tagName.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const text = inlineToMarkdown(element).trim();
      if (text) blocks.push(`${"#".repeat(level)} ${text}`);
      continue;
    }

    switch (tag) {
      case "p": {
        const text = inlineToMarkdown(element).trim();
        if (text) blocks.push(text);
        break;
      }
      case "ul":
      case "ol": {
        const text = listToMarkdown(element, depth);
        if (text) blocks.push(text);
        break;
      }
      case "blockquote": {
        const inner = blocksToMarkdown(element, depth).trim();
        if (inner)
          blocks.push(
            inner
              .split("\n")
              .map((line) => (line ? `> ${line}` : ">"))
              .join("\n"),
          );
        break;
      }
      case "pre": {
        const code = element.textContent ?? "";
        blocks.push(`\`\`\`\n${code.replace(/\n+$/, "")}\n\`\`\``);
        break;
      }
      case "table": {
        const text = tableToMarkdown(element);
        if (text) blocks.push(text);
        break;
      }
      case "hr":
        blocks.push("---");
        break;
      case "img": {
        const src = element.getAttribute("src") ?? "";
        if (src) blocks.push(`![${element.getAttribute("alt") ?? ""}](${src})`);
        break;
      }
      case "br":
        break;
      default: {
        // div / section 等透明容器：继续往下走
        const inner = blocksToMarkdown(element, depth).trim();
        if (inner) blocks.push(inner);
      }
    }
  }

  return blocks.join("\n\n");
}

/** 把一段 HTML 元素树转成 Markdown 文本。 */
export function elementToMarkdown(root: Element): string {
  const text = blocksToMarkdown(root)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? `${text}\n` : "";
}

/** 独立入口：直接把 HTML 字符串转 Markdown（供其他工具复用）。 */
export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(`<div id="__root">${html}</div>`, "text/html");
  const root = doc.getElementById("__root");
  return root ? elementToMarkdown(root) : "";
}

/** 包成可独立打开的 HTML 文件。 */
export function buildDocxHtmlFile(bodyHtml: string, title: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title.replace(/[<>&]/g, "")}</title>
<style>
  body { margin:0; padding:40px 20px; background:#f5f5f5;
    font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
    color:#24292f; line-height:1.8; }
  .doc { max-width:820px; margin:0 auto; padding:48px; background:#fff; }
  .doc img { max-width:100%; height:auto; }
  .doc table { border-collapse:collapse; width:100%; margin:1em 0; }
  .doc th, .doc td { border:1px solid #d0d7de; padding:6px 12px; }
  .doc blockquote { margin:1em 0; padding:0 1em; border-left:4px solid #d0d7de; color:#57606a; }
</style>
</head>
<body>
<article class="doc">
${bodyHtml}
</article>
</body>
</html>`;
}

/** 输出文件名：沿用源文件主名。 */
export function outputNameOf(fileName: string, extension: string): string {
  const base = fileName.replace(/\.(docx|doc)$/i, "").replace(/[\\/:*?"<>|]/g, "-") || "document";
  return `${base}.${extension}`;
}
