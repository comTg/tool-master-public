// Markdown 文档的 HTML 模板与样式，供「Markdown 转 HTML / PDF」的下载 HTML、预览与打印导出共用。
//
// 做法照搬 Typora 的导出：把渲染好的正文包进 Typora 的导出模板
// body.typora-export > .typora-export-content > #write，样式按 Typora 的三层顺序叠加：
//   1. base.css    Typora 内置的基础排版与分页规则；
//   2. github.css  Typora 自带的 GitHub 主题；
//   3. 导出设置     纸张、页边距、打印字号，按用户选择生成。
// 屏幕上是 Typora 导出 HTML 的样子；打印（另存为 PDF）时切到 @media print，与 Typora 导出 PDF 一致：
// 正文缩到 13px，上下页边距写在 @page，左右页边距为 0、留白交给 body 的 padding。
// 预览 iframe 的根元素加上 PRINT_PREVIEW_CLASS，在屏幕上按打印效果画出一张纸。

export type PaperSize = "A4" | "A5" | "Letter";

export interface PaperSpec {
  id: PaperSize;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const PAPER_SIZES: PaperSpec[] = [
  { id: "A4", label: "A4", widthMm: 210, heightMm: 297 },
  { id: "A5", label: "A5", widthMm: 148, heightMm: 210 },
  { id: "Letter", label: "Letter", widthMm: 215.9, heightMm: 279.4 },
];

export type PageMargin = "standard" | "narrow" | "wide";

export interface MarginSpec {
  id: PageMargin;
  label: string;
  /** 上下页边距（mm），写进 @page */
  vertical: number;
  /** 左右留白（mm），打印时是 body 的左右 padding */
  horizontal: number;
}

export const PAGE_MARGINS: MarginSpec[] = [
  // Typora 默认：上下 16mm；左右是 body 与 #write 各 30px 的 padding，合计 60px ≈ 15.9mm
  { id: "standard", label: "标准", vertical: 16, horizontal: 15.875 },
  { id: "narrow", label: "窄", vertical: 10, horizontal: 10 },
  { id: "wide", label: "宽", vertical: 25, horizontal: 25 },
];

export interface PageOptions {
  paper: PaperSize;
  margin: PageMargin;
  /** 打印时的正文字号（px）。Typora 的 GitHub 主题打印用 13px，约 9.75pt */
  printFontSize: number;
}

export const DEFAULT_PAGE_OPTIONS: PageOptions = { paper: "A4", margin: "standard", printFontSize: 13 };

/** 预览 iframe 根元素的类名：屏幕上按打印效果显示，纸张的缩放比例由根元素上的 --preview-zoom 控制 */
export const PRINT_PREVIEW_CLASS = "print-preview";

/** 文档里 <style> 的 id，预览时原地替换样式用 */
export const DOC_STYLE_ID = "markdown-doc-style";

export function getPaper(id: PaperSize): PaperSpec {
  return PAPER_SIZES.find((paper) => paper.id === id) ?? PAPER_SIZES[0];
}

export function getMargin(id: PageMargin): MarginSpec {
  return PAGE_MARGINS.find((margin) => margin.id === id) ?? PAGE_MARGINS[0];
}

/** 毫米换算成 CSS 像素（96dpi） */
export function mmToPx(mm: number): number {
  return (mm * 96) / 25.4;
}

// Open Sans 拉丁字符子集的覆盖范围（与 @fontsource/open-sans 一致），中文落到后面的苹方 / 微软雅黑
const LATIN_UNICODE_RANGE =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";

// GitHub 主题的西文字体。Typora 导出时从 Google Fonts 加载（国内常常加载失败），这里用站内的字体文件
function openSansFontFaces(baseUrl: string): string {
  return [400, 700]
    .map(
      (weight) => `@font-face {
  font-family: "Open Sans";
  font-style: normal;
  font-weight: ${weight};
  font-display: swap;
  src: url("${baseUrl}/open-sans-latin-${weight}-normal.woff2") format("woff2");
  unicode-range: ${LATIN_UNICODE_RANGE};
}`,
    )
    .join("\n");
}

const TYPORA_GITHUB_STYLES = `
/* ===== 1. Typora base.css ===== */
:root { --monospace: "Lucida Console", Consolas, "Courier", monospace; }
*, ::before, ::after { box-sizing: border-box; }
html {
  font-size: 14px;
  color: #333;
  background-color: #fff;
  font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
}
body { margin: 0; padding: 0; font-size: 1rem; line-height: 1.42857143; background: inherit; }
body.typora-export { padding-left: 30px; padding-right: 30px; }
#write {
  margin: 0 auto;
  padding-top: 36px;
  position: relative;
  white-space: normal;
  word-break: normal;
  word-wrap: break-word;
}
/* 标题保留源码里的连续空格：Typora 写的简历常靠空格和 &nbsp; 把头像推到标题右边 */
h1, h2, h3, h4, h5 { white-space: pre-wrap; }
/* 分页：标题不和下文分到两页、本身不断开；段落在页底至少留 4 行 */
h1, h2, h3, h4, h5, h6 { break-after: avoid-page; break-inside: avoid; orphans: 4; }
p { line-height: inherit; orphans: 4; }
h1, h2, h3, h4, h5, h6, p { margin-top: 1rem; margin-bottom: 1rem; }
img { max-width: 100%; vertical-align: middle; image-orientation: from-image; }
p > img:only-child { display: block; margin: auto; }
figure { margin: 1.2em 0; padding: 0; max-width: calc(100% + 16px); overflow-x: auto; }
figure > table { margin: 0; }
table { width: 100%; border-collapse: collapse; border-spacing: 0; text-align: left; break-inside: auto; }
/* 表格行不跨页断开，跨页时表头在新页重复 */
thead, tr { break-inside: avoid; break-after: auto; }
thead { display: table-header-group; }
table tr th { border-bottom: 0; }
li { margin: 0; position: relative; }
/* 列表项内容包在 <p> 里，条目之间靠这个边距隔开 */
li p { margin: 0.5rem 0; }
blockquote { margin: 1rem 0; }
blockquote > :first-child, li > :first-child { margin-top: 0; }
blockquote > :last-child { margin-bottom: 0; }
code, pre, samp, tt, kbd { font-family: var(--monospace); }
pre { white-space: pre-wrap; }
mark { background: #ff0; color: #000; }
kbd {
  margin: 0 0.1em;
  padding: 0.1em 0.6em;
  font-size: 0.8em;
  color: #242729;
  background: #fff;
  border: 1px solid #adb3b9;
  border-radius: 3px;
  box-shadow: 0 1px 0 rgba(12, 13, 14, 0.2), 0 0 0 2px #fff inset;
  white-space: nowrap;
  vertical-align: middle;
}
/* 任务列表的勾选框放在项目符号的位置 */
.task-list-item { list-style-type: none; }
.task-list-item input[type="checkbox"] { position: absolute; left: 0; margin: 0.35em 0 0 -1.3em; }
.footnotes { margin-top: 2em; padding-top: 0.5em; border-top: 1px solid #e7e7e7; font-size: 0.9rem; opacity: 0.8; }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
@media print {
  /* 透明边框阻止首个标题的外边距穿透出页面；高度 99% 避免末尾多出一张空白页 */
  html, body {
    border: 1px solid transparent;
    height: 99%;
    break-before: avoid;
    break-after: avoid;
    font-variant-ligatures: no-common-ligatures;
  }
  #write { margin-top: 0; padding-top: 0 !important; padding-bottom: 0 !important; }
  /* 表头底色、分割线这类背景色照常打印，不依赖打印对话框里的「背景图形」 */
  .typora-export * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  #write > p:first-child { margin-top: 0; }
  figure { overflow-x: visible; }
  pre { break-inside: avoid; }
}

/* ===== 2. Typora github.css ===== */
html { font-size: 16px; }
body {
  /* 主题原本只列了西文字体，中文靠系统回退；这里显式补上苹方（macOS）和微软雅黑（Windows） */
  font-family: "Open Sans", "Clear Sans", "Helvetica Neue", Helvetica, Arial, "PingFang SC", "Microsoft YaHei",
    "Segoe UI Emoji", sans-serif;
  color: rgb(51, 51, 51);
  line-height: 1.6;
}
#write { max-width: 860px; margin: 0 auto; padding: 30px; padding-bottom: 100px; }
a { color: #4183c4; }
h1, h2, h3, h4, h5, h6 { margin-top: 1rem; margin-bottom: 1rem; font-weight: bold; line-height: 1.4; }
h1 { font-size: 2.25em; line-height: 1.2; border-bottom: 1px solid #eee; }
h2 { font-size: 1.75em; line-height: 1.225; border-bottom: 1px solid #eee; }
h3 { font-size: 1.5em; line-height: 1.43; }
h4 { font-size: 1.25em; }
h5 { font-size: 1em; }
h6 { font-size: 1em; color: #777; }
p, blockquote, ul, ol, dl, table { margin: 0.8em 0; }
li > ol, li > ul { margin: 0; }
hr {
  height: 2px;
  padding: 0;
  margin: 16px 0;
  background-color: #e7e7e7;
  border: 0 none;
  overflow: hidden;
  box-sizing: content-box;
}
ul, ol { padding-left: 30px; }
ul:first-child, ol:first-child { margin-top: 0; }
ul:last-child, ol:last-child { margin-bottom: 0; }
blockquote { border-left: 4px solid #dfe2e5; padding: 0 15px; color: #777777; }
table tr { border: 1px solid #dfe2e5; }
table tr:nth-child(2n), thead { background-color: #f8f8f8; }
table th { font-weight: bold; border: 1px solid #dfe2e5; border-bottom: 0; padding: 6px 13px; }
table td { border: 1px solid #dfe2e5; padding: 6px 13px; }
code { border: 1px solid #e7eaed; border-radius: 3px; background-color: #f3f4f4; padding: 0 2px; font-size: 0.9em; }
pre {
  border: 1px solid #e7eaed;
  border-radius: 3px;
  background-color: #f8f8f8;
  margin: 15px 0;
  padding: 8px 4px 6px;
  font-size: 0.9em;
}
pre code { border: 0; background: none; padding: 0; font-size: inherit; }
`;

/**
 * 整套样式：Typora base.css + GitHub 主题 + 按导出设置生成的打印与预览规则。
 * fontBaseUrl 是 Open Sans 字体文件所在目录；不传就不内嵌字体，交给系统里的同名字体或回退字体。
 *
 * Typora 打印时还会给没有边框的标题（本主题是 h3~h6）注入
 * ::after { content: ""; display: block; height: 100px; margin-bottom: -100px; }，
 * 让标题下方至少留出 100px 才不换页。这里没有照搬：break-after: avoid-page 已能保证标题不落在页尾，
 * 加上它反而常在页底留下大块空白。
 */
export function buildDocumentStyles(options: PageOptions, fontBaseUrl?: string): string {
  const paper = getPaper(options.paper);
  const margin = getMargin(options.margin);
  const fontSize = `${options.printFontSize}px`;
  return `${fontBaseUrl ? openSansFontFaces(fontBaseUrl) : ""}
${TYPORA_GITHUB_STYLES}
/* ===== 3. 导出设置 ===== */
@page { size: ${paper.id}; margin: ${margin.vertical}mm 0; }
@media print {
  html { font-size: ${fontSize}; }
  body.typora-export { padding-left: ${margin.horizontal}mm; padding-right: ${margin.horizontal}mm; }
  #write { max-width: none; padding-left: 0; padding-right: 0; }
}
/*
 * 预览：屏幕上按打印效果画出一张纸。打印时 html、body 各有 1px 透明边框，这里同样扣掉，保证换行位置一致。
 * 只缩放 body（纸张）：缩放加在 html 上时，灰色底只铺满缩放后的区域，露出 iframe 自己的底色
 */
html.${PRINT_PREVIEW_CLASS} { font-size: ${fontSize}; background: #e5e7eb; }
html.${PRINT_PREVIEW_CLASS} body.typora-export {
  zoom: var(--preview-zoom, 1);
  width: calc(${paper.widthMm}mm - 2px);
  min-height: ${paper.heightMm}mm;
  margin: 12px auto;
  padding: ${margin.vertical}mm ${margin.horizontal}mm;
  border: 1px solid transparent;
  background: #fff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
}
html.${PRINT_PREVIEW_CLASS} #write { max-width: none; padding: 0; }
html.${PRINT_PREVIEW_CLASS} a { pointer-events: none; }
`;
}

export interface HtmlDocumentOptions {
  title: string;
  page: PageOptions;
  /** Open Sans 字体文件所在目录，见 buildDocumentStyles */
  fontBaseUrl?: string;
  /** 用作预览：根元素加上 PRINT_PREVIEW_CLASS */
  preview?: boolean;
}

/** 把渲染好的正文包进 Typora 的导出模板，得到可以独立打开、也可以直接打印的完整 HTML。 */
export function buildHtmlDocument(
  bodyHtml: string,
  { title, page, fontBaseUrl, preview = false }: HtmlDocumentOptions,
) {
  return `<!DOCTYPE html>
<html lang="zh-CN"${preview ? ` class="${PRINT_PREVIEW_CLASS}"` : ""}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style id="${DOC_STYLE_ID}">${buildDocumentStyles(page, fontBaseUrl)}</style>
</head>
<body class="typora-export">
<div class="typora-export-content">
<div id="write">
${bodyHtml}
</div>
</div>
</body>
</html>`;
}

/** remark 插件处理的 mdast 节点，只声明这里用到的字段 */
interface MdastNode {
  type: string;
  value?: string;
  spread?: boolean | null;
  children?: MdastNode[];
}

/**
 * remark 插件：段落里的单个换行输出为 <br>，对应 Typora 的「保留单换行」。
 * CommonMark 把单个换行当作软换行、显示成空格；中文文档和简历常用单换行分行，合并后会挤成一行。
 */
export function remarkPreserveLineBreaks() {
  return (tree: MdastNode) => splitSoftBreaks(tree);
}

function splitSoftBreaks(node: MdastNode): void {
  if (!node.children) return;
  const children: MdastNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && child.value && /[\r\n]/.test(child.value)) {
      child.value.split(/\r\n|\r|\n/).forEach((part, index) => {
        if (index > 0) children.push({ type: "break" });
        if (part) children.push({ type: "text", value: part });
      });
    } else {
      splitSoftBreaks(child);
      children.push(child);
    }
  }
  node.children = children;
}

/**
 * remark 插件：所有列表都按松散列表输出，列表项内容包进 <p>。
 * Typora 导出的列表项总在 <p> 里，GitHub 主题靠 li p 的上下边距拉开条目；紧凑列表不输出 <p>，条目会挤在一起。
 */
export function remarkLooseLists() {
  return (tree: MdastNode) => markListsLoose(tree);
}

function markListsLoose(node: MdastNode): void {
  if (node.type === "list") node.spread = true;
  node.children?.forEach(markListsLoose);
}

// 网络图片、内嵌和临时地址不需要本地文件
const NON_LOCAL_URL = /^(?:https?:|data:|blob:|\/\/)/i;

/**
 * 从图片地址里取出文件名（小写），用来和用户选中的图片文件对上。
 * 支持 ./head.jpg、assets/head.jpg、C:\Users\me\head.jpg、file:///… 这类本地路径，只按文件名匹配；
 * 网络、data、blob 地址返回 null。
 */
export function localImageName(src: string): string | null {
  const value = src.trim();
  if (!value || NON_LOCAL_URL.test(value)) return null;
  let path = value.replace(/^file:\/*/i, "").split(/[?#]/)[0];
  try {
    path = decodeURI(path);
  } catch {
    // 不是合法的百分号编码，按原样匹配
  }
  const name = path.split(/[\\/]/).pop();
  return name ? name.toLowerCase() : null;
}

// 盘符（C:\、C:/）或网络共享（\\server）开头的 Windows 绝对路径
const WINDOWS_ABSOLUTE_PATH = /^(?:[a-z]:[\\/]|\\\\)/i;

/**
 * 把图片地址解析成用户打开的文件夹里的路径（相对文件夹根目录、以 / 分隔），用来从文件夹里读出图片。
 * docPath 是 Markdown 文件在文件夹里的路径，为 null 时按它就在根目录处理；folderName 是文件夹名。
 * - ./head.jpg、head.jpg、assets\head.jpg、../images/a.png：相对 Markdown 文件所在的目录，反斜杠也算分隔符；
 * - D:\resume\head.jpg、file:///D:/resume/head.jpg、/Users/me/resume/head.jpg 这类绝对路径：
 *   路径里有打开的文件夹名（resume）时取它后面的部分，指向别处的读不到；
 * - /assets/head.jpg 里没有文件夹名时按文件夹根目录解析，与 GitHub 显示仓库里的 Markdown 一致；
 * - 网络、data、blob 地址，以及 .. 越出了文件夹的，返回 null。
 * 路径里的百分号编码会解开：Typora 插入带空格、中文的文件名时会写成 %20 这类编码。
 */
export function resolveFolderPath(src: string, docPath: string | null, folderName: string): string | null {
  const value = src.trim();
  if (!value || NON_LOCAL_URL.test(value)) return null;
  const path = value.replace(/^file:\/*/i, "").split(/[?#]/)[0];
  const segments = path.split(/[\\/]/).map(decodeSegment);
  const absolute = /^file:/i.test(value) || WINDOWS_ABSOLUTE_PATH.test(path);
  if (absolute || /^[\\/]/.test(path)) {
    const index = segments.map((segment) => segment.toLowerCase()).lastIndexOf(folderName.toLowerCase());
    if (index >= 0) return joinPath([], segments.slice(index + 1));
    return absolute ? null : joinPath([], segments);
  }
  return joinPath(docPath ? docPath.split("/").slice(0, -1) : [], segments);
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    // 不是合法的百分号编码，按原样
    return segment;
  }
}

/** 从 base 目录依次走过 segments，处理 . 和 ..；越出根目录或什么都没剩下时返回 null */
function joinPath(base: string[], segments: string[]): string | null {
  const parts = [...base];
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") parts.push(segment);
    else if (parts.pop() === undefined) return null;
  }
  return parts.length > 0 ? parts.join("/") : null;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
