// 文本清洗逻辑：按行处理，不依赖 React 或浏览器 API，便于页面与其他工具复用。

export type TextCaseMode = "keep" | "lower" | "upper" | "title";

export interface TextCleanOptions {
  trim: boolean;
  removeEmpty: boolean;
  deduplicate: boolean;
  sort: boolean;
  caseMode: TextCaseMode;
  lineNumberMode: "keep" | "add" | "remove";
  lineNumberStart: number;
}

export interface TextStatistics {
  characters: number;
  charactersWithoutWhitespace: number;
  lines: number;
  nonEmptyLines: number;
  words: number;
}

const LINE_NUMBER_PATTERN = /^\s*\d+\s*(?:[.、:：\-])\s*/;

/** 统计文本中的字符、单词和行数；空文本的行数为 0。 */
export function getTextStatistics(text: string): TextStatistics {
  if (!text) {
    return { characters: 0, charactersWithoutWhitespace: 0, lines: 0, nonEmptyLines: 0, words: 0 };
  }

  const lines = text.split(/\r?\n/);
  return {
    characters: Array.from(text).length,
    charactersWithoutWhitespace: Array.from(text.replace(/\s/g, "")).length,
    lines: lines.length,
    nonEmptyLines: lines.filter((line) => line.trim().length > 0).length,
    // 中文不以空格分词，单词数仅统计以空白分隔的片段。
    words: text.trim() ? text.trim().split(/\s+/).length : 0,
  };
}

function toTitleCase(line: string): string {
  return line.replace(/\b([a-z])/g, (letter) => letter.toUpperCase());
}

/**
 * 依照选项清洗多行文本。去重保留每条文本首次出现的顺序；排序使用中文本地化比较。
 * 行号识别范围为常见的“1. ”、“1、”、“1:”与“1-”前缀，避免误删正文中的数字。
 */
export function cleanText(text: string, options: TextCleanOptions): string {
  let lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

  if (options.lineNumberMode === "remove") {
    lines = lines.map((line) => line.replace(LINE_NUMBER_PATTERN, ""));
  }
  if (options.trim) {
    lines = lines.map((line) => line.trim());
  }

  if (options.caseMode === "lower") lines = lines.map((line) => line.toLocaleLowerCase());
  if (options.caseMode === "upper") lines = lines.map((line) => line.toLocaleUpperCase());
  if (options.caseMode === "title") lines = lines.map(toTitleCase);

  if (options.removeEmpty) lines = lines.filter((line) => line.trim().length > 0);
  if (options.deduplicate) {
    const seen = new Set<string>();
    lines = lines.filter((line) => {
      if (seen.has(line)) return false;
      seen.add(line);
      return true;
    });
  }
  if (options.sort) lines = [...lines].sort((a, b) => a.localeCompare(b, "zh-CN"));

  if (options.lineNumberMode === "add") {
    const start = Number.isFinite(options.lineNumberStart) ? Math.trunc(options.lineNumberStart) : 1;
    lines = lines.map((line, index) => `${start + index}. ${line}`);
  }

  return lines.join("\n");
}
