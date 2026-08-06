// PDF 内容提取的纯逻辑：把 pdfjs 的「文字碎片 + 坐标」重排回可读的行、段落、标题与表格。
//
// pdfjs 的 getTextContent() 只给出一堆带 transform 矩阵的文字片段，既没有行的概念，
// 也没有段落的概念。直接把 str 拼起来会得到「每行都断开」的结果（中文尤其明显），
// 因此这里的重点全在重排：
//   1. 按 y 坐标聚成行，行内按 x 排序并按字距补空格；
//   2. 按行间距、行尾标点与行宽推断段落边界，软换行需要合并；
//   3. 按字号相对正文的比例推断标题层级；
//   4. 在多页相同位置反复出现的短文本判为页眉页脚并剔除；
//   5. 表格用文字块的 x 坐标聚类推断列边界——尽力而为，导出 CSV 后交给表格清洗工具继续处理。
//
// 全程在浏览器本地完成，文件不上传。

import type { TableData } from "@/lib/csv-json";
import { getPdfjs } from "@/lib/pdf-thumbnail";

export interface TextBox {
  str: string;
  /** 左边界（PDF 用户坐标，原点在左下） */
  x: number;
  /** 基线 y 坐标 */
  y: number;
  width: number;
  fontSize: number;
}

export interface PageLine {
  text: string;
  y: number;
  /** 行左边界 */
  x: number;
  /** 行右边界 */
  endX: number;
  /** 该行的代表字号（取行内最大值，标题行更可靠） */
  fontSize: number;
  items: TextBox[];
}

export interface PageContent {
  /** 1 基页码 */
  pageNumber: number;
  width: number;
  height: number;
  lines: PageLine[];
  charCount: number;
  /** 无文字层（或文字极少）→ 大概率是扫描件，需要走 OCR */
  isLikelyScanned: boolean;
}

export interface ExtractOptions {
  /** 要提取的 1 基页码；为空表示全部 */
  pageNumbers?: number[];
  onProgress?: (done: number, total: number) => void;
}

export interface ExtractResult {
  pages: PageContent[];
  /** 文档总页数（不受 pageNumbers 影响） */
  totalPages: number;
  /** 有文字层的页数 */
  textPages: number;
  scannedPages: number[];
}

// 中日韩文字（含常用汉字、兼容汉字与全角标点）：这些字符之间不补空格。
const CJK_RE = /[⺀-鿿豈-﫿＀-￯]/;

function isCjk(char: string | undefined): boolean {
  return Boolean(char) && CJK_RE.test(char as string);
}

/** 该页文字少于此字符数就认为没有有效文字层（封面页可能只有几个字，阈值不宜太高）。 */
const SCANNED_CHAR_THRESHOLD = 8;

/**
 * 逐页提取文字并重排成行。
 * 处理完一页立即释放该页资源，避免把整本书的 text content 堆在内存里。
 * 加密文档会在 getDocument 阶段抛错，由调用方转成明确提示。
 */
export async function extractPages(bytes: ArrayBuffer, options: ExtractOptions = {}): Promise<ExtractResult> {
  const pdfjs = await getPdfjs();
  const loadingTask = pdfjs.getDocument({ data: bytes });
  let doc: Awaited<typeof loadingTask.promise>;
  try {
    doc = await loadingTask.promise;
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name === "PasswordException") throw new Error("该 PDF 已加密，需要密码，无法提取内容");
    throw new Error("无法打开该 PDF，文件可能已损坏");
  }

  const targets =
    options.pageNumbers && options.pageNumbers.length > 0
      ? options.pageNumbers.filter((page) => page >= 1 && page <= doc.numPages)
      : Array.from({ length: doc.numPages }, (_, index) => index + 1);

  const pages: PageContent[] = [];
  try {
    for (const [order, pageNumber] of targets.entries()) {
      const page = await doc.getPage(pageNumber);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const boxes: TextBox[] = [];
        for (const item of content.items) {
          if (!("str" in item)) continue;
          const transform = item.transform as number[];
          const fontSize = Math.abs(transform[3]) || Math.hypot(transform[2], transform[3]) || item.height || 10;
          if (!item.str) continue;
          boxes.push({
            str: item.str,
            x: transform[4],
            y: transform[5],
            width: item.width ?? 0,
            fontSize,
          });
        }
        const lines = groupIntoLines(boxes);
        const charCount = lines.reduce((sum, line) => sum + line.text.replace(/\s/g, "").length, 0);
        pages.push({
          pageNumber,
          width: viewport.width,
          height: viewport.height,
          lines,
          charCount,
          isLikelyScanned: charCount < SCANNED_CHAR_THRESHOLD,
        });
      } finally {
        page.cleanup();
      }
      options.onProgress?.(order + 1, targets.length);
    }
  } finally {
    void doc.cleanup();
    await loadingTask.destroy();
  }

  return {
    pages,
    totalPages: doc.numPages,
    textPages: pages.filter((page) => !page.isLikelyScanned).length,
    scannedPages: pages.filter((page) => page.isLikelyScanned).map((page) => page.pageNumber),
  };
}

/**
 * 按 y 坐标把文字碎片聚成行：同一行的碎片基线接近（容差取字号的 40%），
 * 行内按 x 排序，相邻碎片间距超过字距阈值时补一个空格。
 * 中日韩文字之间不补空格，否则每个字都会被空格隔开。
 */
export function groupIntoLines(boxes: TextBox[]): PageLine[] {
  if (boxes.length === 0) return [];

  const sorted = [...boxes].sort((a, b) => b.y - a.y || a.x - b.x);
  const buckets: TextBox[][] = [];
  for (const box of sorted) {
    const current = buckets.at(-1);
    const reference = current?.[0];
    const tolerance = Math.max(1.5, (reference?.fontSize ?? box.fontSize) * 0.4);
    if (current && reference && Math.abs(reference.y - box.y) <= tolerance) current.push(box);
    else buckets.push([box]);
  }

  const lines: PageLine[] = [];
  for (const bucket of buckets) {
    const items = bucket.sort((a, b) => a.x - b.x);
    let text = "";
    let cursor = Number.NEGATIVE_INFINITY;
    for (const item of items) {
      const gap = item.x - cursor;
      const previousChar = text.at(-1);
      const nextChar = item.str[0];
      const needsSpace =
        text.length > 0 &&
        gap > item.fontSize * 0.3 &&
        !/\s$/.test(text) &&
        !/^\s/.test(item.str) &&
        !(isCjk(previousChar) && isCjk(nextChar));
      text += needsSpace ? ` ${item.str}` : item.str;
      cursor = item.x + item.width;
    }
    const trimmed = text.replace(/\s+/g, " ").trim();
    if (!trimmed) continue;
    lines.push({
      text: trimmed,
      y: items[0].y,
      x: items[0].x,
      endX: Math.max(...items.map((item) => item.x + item.width)),
      fontSize: Math.max(...items.map((item) => item.fontSize)),
      items,
    });
  }
  return lines;
}

// ---------------------------------------------------------------- 页眉页脚

/**
 * 页眉页脚识别：把靠近页顶/页底的短文本做「数字归一化」后跨页计数，
 * 在半数以上页面重复出现的判为页眉页脚。这样「第 3 页」「第 4 页」会被视为同一模式。
 */
export function detectRunningHeads(pages: PageContent[]): Set<string> {
  const result = new Set<string>();
  if (pages.length < 3) return result;

  const counter = new Map<string, number>();
  for (const page of pages) {
    const margin = page.height * 0.08;
    for (const line of page.lines) {
      const nearTop = line.y >= page.height - margin;
      const nearBottom = line.y <= margin;
      if (!nearTop && !nearBottom) continue;
      if (line.text.length > 60) continue;
      counter.set(normalizeRunningHead(line.text), (counter.get(normalizeRunningHead(line.text)) ?? 0) + 1);
    }
  }

  const threshold = Math.max(2, Math.ceil(pages.length * 0.5));
  for (const [key, count] of counter) {
    if (count >= threshold) result.add(key);
  }
  return result;
}

export function normalizeRunningHead(text: string): string {
  return text.replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------- 段落重排

export interface ReflowOptions {
  /** 剔除页眉页脚 */
  removeRunningHeads: boolean;
  /** 合并软换行（同一段落内被物理换行拆开的行） */
  mergeSoftWrap: boolean;
  /** 在页与页之间插入分隔标记 */
  pageSeparator: boolean;
}

export const DEFAULT_REFLOW_OPTIONS: ReflowOptions = {
  removeRunningHeads: true,
  mergeSoftWrap: true,
  pageSeparator: false,
};

export interface Paragraph {
  text: string;
  /** 代表字号，供 Markdown 推断标题层级 */
  fontSize: number;
  pageNumber: number;
  /** 行数：单行且字号偏大才可能是标题 */
  lineCount: number;
}

/** 文档正文字号：按「字符数加权的众数」估计，比取平均更稳（标题、页码都是少数）。 */
export function estimateBodyFontSize(pages: PageContent[]): number {
  const weights = new Map<number, number>();
  for (const page of pages) {
    for (const line of page.lines) {
      const key = Math.round(line.fontSize * 2) / 2;
      weights.set(key, (weights.get(key) ?? 0) + line.text.length);
    }
  }
  let best = 10;
  let bestWeight = -1;
  for (const [size, weight] of weights) {
    if (weight > bestWeight) {
      bestWeight = weight;
      best = size;
    }
  }
  return best;
}

const SENTENCE_END_RE = /[。．！？!?；;:：」』”"')\]】]$/;

/**
 * 行 → 段落。判定段落边界的依据（任一成立即分段）：
 *   - 行间距明显大于正常行高（> 1.6 倍）；
 *   - 上一行以句末标点结束；
 *   - 上一行明显没写满（右边界离页面正文右界差一个以上字宽），说明是段末；
 *   - 字号发生变化（标题与正文不该合并）。
 * 否则视为软换行：中文直接拼接，西文用空格拼接，行尾连字符去掉后拼接。
 */
export function buildParagraphs(pages: PageContent[], options: ReflowOptions): Paragraph[] {
  const runningHeads = options.removeRunningHeads ? detectRunningHeads(pages) : new Set<string>();
  const paragraphs: Paragraph[] = [];

  for (const page of pages) {
    const lines = page.lines.filter((line) => !runningHeads.has(normalizeRunningHead(line.text)));
    if (lines.length === 0) continue;
    const rightEdge = Math.max(...lines.map((line) => line.endX));

    let current: { text: string; fontSize: number; lineCount: number } | null = null;
    let previous: PageLine | null = null;

    for (const line of lines) {
      const startsNew =
        !current ||
        !options.mergeSoftWrap ||
        !previous ||
        previous.y - line.y > Math.max(previous.fontSize, line.fontSize) * 1.6 ||
        SENTENCE_END_RE.test(previous.text) ||
        previous.endX < rightEdge - Math.max(previous.fontSize, line.fontSize) * 1.2 ||
        Math.abs(previous.fontSize - line.fontSize) > 0.6 ||
        isListItem(line.text);

      if (startsNew) {
        if (current) paragraphs.push({ ...current, pageNumber: page.pageNumber });
        current = { text: line.text, fontSize: line.fontSize, lineCount: 1 };
      } else if (current) {
        current.text = joinSoftWrap(current.text, line.text);
        current.lineCount += 1;
        current.fontSize = Math.max(current.fontSize, line.fontSize);
      }
      previous = line;
    }
    if (current) paragraphs.push({ ...current, pageNumber: page.pageNumber });
  }

  return paragraphs;
}

/** 软换行拼接：西文补空格、断词连字符去掉、中文直接相连。 */
export function joinSoftWrap(left: string, right: string): string {
  if (/[A-Za-z]-$/.test(left)) return left.slice(0, -1) + right;
  const previousChar = left.at(-1);
  const nextChar = right[0];
  if (isCjk(previousChar) || isCjk(nextChar)) return left + right;
  return `${left} ${right}`;
}

const LIST_RE = /^\s*(?:[•·▪◦●○*+-]|\(?\d{1,3}[.)、]|[一二三四五六七八九十]{1,3}[、.)])\s*/;

export function isListItem(text: string): boolean {
  return LIST_RE.test(text);
}

// ---------------------------------------------------------------- 输出

export function toPlainText(pages: PageContent[], options: ReflowOptions): string {
  if (!options.pageSeparator) {
    return `${buildParagraphs(pages, options)
      .map((paragraph) => paragraph.text)
      .join("\n\n")}\n`;
  }
  return `${pages
    .map((page) => {
      const body = buildParagraphs([page], options)
        .map((paragraph) => paragraph.text)
        .join("\n\n");
      return `【第 ${page.pageNumber} 页】\n${body}`;
    })
    .join("\n\n")}\n`;
}

export interface MarkdownOptions extends ReflowOptions {
  /** 是否按字号推断标题层级 */
  detectHeadings: boolean;
  /** 是否保留列表符号并转成 Markdown 列表 */
  detectLists: boolean;
}

export const DEFAULT_MARKDOWN_OPTIONS: MarkdownOptions = {
  ...DEFAULT_REFLOW_OPTIONS,
  detectHeadings: true,
  detectLists: true,
};

/**
 * 转 Markdown：标题层级按字号相对正文的比例推断，
 * 只有「单行 + 字号更大 + 长度较短」才判为标题，避免把大字号的引言整段变成标题。
 */
export function toMarkdown(pages: PageContent[], options: MarkdownOptions): string {
  const bodySize = estimateBodyFontSize(pages);
  const paragraphs = buildParagraphs(pages, options);
  const blocks: string[] = [];
  let lastPage = -1;

  for (const paragraph of paragraphs) {
    if (options.pageSeparator && paragraph.pageNumber !== lastPage) {
      blocks.push(`<!-- 第 ${paragraph.pageNumber} 页 -->`);
      lastPage = paragraph.pageNumber;
    }

    const level = options.detectHeadings ? headingLevel(paragraph, bodySize) : 0;
    if (level > 0) {
      blocks.push(`${"#".repeat(level)} ${paragraph.text}`);
      continue;
    }
    if (options.detectLists && isListItem(paragraph.text)) {
      blocks.push(`- ${paragraph.text.replace(LIST_RE, "")}`);
      continue;
    }
    blocks.push(paragraph.text);
  }

  return `${blocks.join("\n\n")}\n`;
}

export function headingLevel(paragraph: Paragraph, bodySize: number): number {
  if (paragraph.lineCount > 2 || paragraph.text.length > 80) return 0;
  const ratio = paragraph.fontSize / (bodySize || 1);
  if (ratio >= 1.7) return 1;
  if (ratio >= 1.38) return 2;
  if (ratio >= 1.15) return 3;
  return 0;
}

// ---------------------------------------------------------------- 表格

export interface TableExtractOptions {
  /** 列边界聚类容差（pt），越大越容易把相邻列合并 */
  tolerance?: number;
  /** 一个候选列至少要在多少比例的行里出现才算真列 */
  minColumnCoverage?: number;
  removeRunningHeads?: boolean;
}

/**
 * 按文字块 x 坐标聚类推断列边界，再把每行的文字块分桶到对应列。
 * 这是「尽力而为」的实现：合并单元格、跨页表格、无框线的松散排版都可能出错，
 * 结果建议导出 CSV 后交给表格清洗工具继续处理。
 */
export function extractTable(page: PageContent, options: TableExtractOptions = {}): string[][] {
  const tolerance = options.tolerance ?? 12;
  const coverage = options.minColumnCoverage ?? 0.4;
  const lines = page.lines.filter((line) => line.items.length > 0);
  if (lines.length < 2) return [];

  // 1. 收集所有文字块左边界，聚类成候选列
  const clusters: { center: number; hits: Set<number> }[] = [];
  lines.forEach((line, lineIndex) => {
    for (const item of line.items) {
      if (!item.str.trim()) continue;
      const found = clusters.find((cluster) => Math.abs(cluster.center - item.x) <= tolerance);
      if (found) {
        found.center = (found.center * found.hits.size + item.x) / (found.hits.size + 1);
        found.hits.add(lineIndex);
      } else {
        clusters.push({ center: item.x, hits: new Set([lineIndex]) });
      }
    }
  });

  const columns = clusters
    .filter((cluster) => cluster.hits.size >= Math.max(2, Math.ceil(lines.length * coverage)))
    .map((cluster) => cluster.center)
    .sort((a, b) => a - b);
  if (columns.length < 2) return [];

  // 2. 每行按列分桶
  const rows: string[][] = [];
  for (const line of lines) {
    const cells = new Array<string>(columns.length).fill("");
    for (const item of line.items) {
      if (!item.str.trim()) continue;
      const index = nearestColumn(columns, item.x);
      cells[index] = cells[index] ? joinCell(cells[index], item.str) : item.str.trim();
    }
    if (cells.some((cell) => cell.trim())) rows.push(cells.map((cell) => cell.trim()));
  }
  return rows;
}

function nearestColumn(columns: number[], x: number): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  columns.forEach((center, index) => {
    const distance = Math.abs(center - x);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });
  return best;
}

function joinCell(left: string, right: string): string {
  const previousChar = left.at(-1);
  const nextChar = right.trim()[0];
  if (isCjk(previousChar) || isCjk(nextChar)) return left + right.trim();
  return `${left} ${right.trim()}`;
}

/** 表格行 → TableData（首行当表头），便于复用已有的 CSV / XLSX 导出。 */
export function rowsToTable(rows: string[][]): TableData {
  if (rows.length === 0) return { headers: [], rows: [] };
  const width = Math.max(...rows.map((row) => row.length));
  const pad = (row: string[]) => Array.from({ length: width }, (_, index) => row[index] ?? "");
  return { headers: pad(rows[0]), rows: rows.slice(1).map(pad) };
}
