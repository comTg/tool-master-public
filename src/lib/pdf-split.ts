import { PDFDocument } from "pdf-lib";

/**
 * 加载 PDF 并拒绝加密文件。
 * pdf-lib 无法解密内容流，对加密文件做拆分会产出损坏的页面，
 * 因此这里主动抛错，由调用方转成明确的用户提示（与合并工具的策略一致）。
 */
async function loadUnencrypted(bytes: ArrayBuffer): Promise<PDFDocument> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (doc.isEncrypted) {
    throw new Error("该 PDF 已加密，无法拆分。请先去除加密后重试。");
  }
  return doc;
}

export interface ParsedRanges {
  /** 展开后的 0 基页码序列（去重、按输入顺序） */
  indices: number[];
  /** 原始区间（1 基，用于「每段单独导出」的命名与分组） */
  segments: Array<{ from: number; to: number }>;
  error?: string;
}

/**
 * 解析形如 "1-3, 5, 8-10" 的页码表达式。
 * - 支持单页与区间，允许空格，分隔符支持中英文逗号与顿号。
 * - 支持 "5-" 表示到末页、"-3" 表示从首页。
 * - 越界或非法输入通过 error 返回，不抛异常。
 */
export function parsePageRanges(input: string, pageCount: number): ParsedRanges {
  const empty: ParsedRanges = { indices: [], segments: [] };
  const trimmed = input.trim();
  if (!trimmed) {
    return empty;
  }

  const tokens = trimmed
    .split(/[,，、]/)
    .map((token) => token.trim())
    .filter(Boolean);

  const segments: Array<{ from: number; to: number }> = [];
  const seen = new Set<number>();
  const indices: number[] = [];

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d*)\s*[-~]\s*(\d*)$/);
    let from: number;
    let to: number;

    if (rangeMatch) {
      from = rangeMatch[1] ? Number(rangeMatch[1]) : 1;
      to = rangeMatch[2] ? Number(rangeMatch[2]) : pageCount;
    } else if (/^\d+$/.test(token)) {
      from = to = Number(token);
    } else {
      return { ...empty, error: `无法识别的页码：「${token}」` };
    }

    if (from < 1 || to < 1 || from > pageCount || to > pageCount) {
      return { ...empty, error: `页码超出范围（1-${pageCount}）：「${token}」` };
    }
    if (from > to) {
      return { ...empty, error: `区间起止颠倒：「${token}」` };
    }

    segments.push({ from, to });
    for (let page = from; page <= to; page++) {
      const index = page - 1;
      if (!seen.has(index)) {
        seen.add(index);
        indices.push(index);
      }
    }
  }

  return { indices, segments };
}

/** 从源文档按 0 基页码序列提取页面，合并为一个新 PDF。 */
export async function extractPages(bytes: ArrayBuffer, indices: number[]): Promise<Uint8Array> {
  if (indices.length === 0) {
    throw new Error("请先选择要提取的页面");
  }
  const src = await loadUnencrypted(bytes);
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, indices);
  pages.forEach((page) => out.addPage(page));
  return out.save();
}

export interface NamedPdf {
  name: string;
  bytes: Uint8Array;
}

/** 每个 0 基页码分别导出为独立的单页 PDF。 */
export async function splitPagesSeparately(
  bytes: ArrayBuffer,
  indices: number[],
  baseName: string,
): Promise<NamedPdf[]> {
  if (indices.length === 0) {
    throw new Error("请先选择要导出的页面");
  }
  const src = await loadUnencrypted(bytes);
  const pad = String(src.getPageCount()).length;
  const results: NamedPdf[] = [];

  for (const index of indices) {
    const out = await PDFDocument.create();
    const [page] = await out.copyPages(src, [index]);
    out.addPage(page);
    results.push({
      name: `${baseName}-p${String(index + 1).padStart(pad, "0")}.pdf`,
      bytes: await out.save(),
    });
  }
  return results;
}

/** 每 N 页切成一个 PDF。 */
export async function splitEveryNPages(
  bytes: ArrayBuffer,
  size: number,
  baseName: string,
): Promise<NamedPdf[]> {
  if (!Number.isInteger(size) || size < 1) {
    throw new Error("每份页数需为不小于 1 的整数");
  }
  const src = await loadUnencrypted(bytes);
  const total = src.getPageCount();
  const results: NamedPdf[] = [];

  for (let start = 0; start < total; start += size) {
    const end = Math.min(start + size, total);
    const indices = Array.from({ length: end - start }, (_, offset) => start + offset);
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, indices);
    pages.forEach((page) => out.addPage(page));
    results.push({
      name: `${baseName}-${start + 1}-${end}.pdf`,
      bytes: await out.save(),
    });
  }
  return results;
}

/** 按解析出的每个区间各导出一个 PDF。 */
export async function splitBySegments(
  bytes: ArrayBuffer,
  segments: Array<{ from: number; to: number }>,
  baseName: string,
): Promise<NamedPdf[]> {
  if (segments.length === 0) {
    throw new Error("请先填写有效的页码区间");
  }
  const src = await loadUnencrypted(bytes);
  const results: NamedPdf[] = [];

  for (const { from, to } of segments) {
    const indices = Array.from({ length: to - from + 1 }, (_, offset) => from - 1 + offset);
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, indices);
    pages.forEach((page) => out.addPage(page));
    const label = from === to ? `${from}` : `${from}-${to}`;
    results.push({ name: `${baseName}-${label}.pdf`, bytes: await out.save() });
  }
  return results;
}
