import { classHighlighter, highlightTree } from "@lezer/highlight";
import type { Language } from "@codemirror/language";
import {
  javascriptLanguage,
  typescriptLanguage,
  jsxLanguage,
  tsxLanguage,
} from "@codemirror/lang-javascript";
import { htmlLanguage } from "@codemirror/lang-html";
import { cssLanguage } from "@codemirror/lang-css";
import { jsonLanguage } from "@codemirror/lang-json";
import { pythonLanguage } from "@codemirror/lang-python";
import { javaLanguage } from "@codemirror/lang-java";
import { cppLanguage } from "@codemirror/lang-cpp";
import { markdownLanguage } from "@codemirror/lang-markdown";
import type { InlineSegment } from "./diff-engine";

/**
 * 语法高亮：复用已安装的 CodeMirror 语言解析器（Lezer），
 * 把整段文本解析成按行的带样式片段，供 DiffViewer 逐行渲染。
 */

export interface SyntaxSegment {
  text: string;
  /** classHighlighter 产出的 tok-* 类名（空串表示无样式） */
  cls: string;
}

/** 合并语法高亮与差异高亮后的最终渲染片段 */
export interface RenderSegment {
  text: string;
  cls: string;
  changed: boolean;
}

export interface LanguageOption {
  value: string;
  label: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { value: "auto", label: "自动检测" },
  { value: "plaintext", label: "纯文本" },
  { value: "javascript", label: "JavaScript" },
  { value: "typescript", label: "TypeScript" },
  { value: "jsx", label: "JSX" },
  { value: "tsx", label: "TSX" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "json", label: "JSON" },
  { value: "python", label: "Python" },
  { value: "java", label: "Java" },
  { value: "cpp", label: "C/C++" },
  { value: "markdown", label: "Markdown" },
];

const LANGUAGES: Record<string, Language> = {
  javascript: javascriptLanguage,
  typescript: typescriptLanguage,
  jsx: jsxLanguage,
  tsx: tsxLanguage,
  html: htmlLanguage,
  css: cssLanguage,
  json: jsonLanguage,
  python: pythonLanguage,
  java: javaLanguage,
  cpp: cppLanguage,
  markdown: markdownLanguage,
};

/** 超过该长度不做语法高亮，避免大文本解析卡顿 */
const MAX_HIGHLIGHT_LENGTH = 120_000;

/**
 * 把整段文本解析为「每行一个片段数组」。
 * 未知语言、空文本或超长文本时返回纯文本片段。
 */
export function highlightToLines(text: string, lang: string): SyntaxSegment[][] {
  const lines = text.split("\n");
  const language = LANGUAGES[lang];

  if (!language || !text || text.length > MAX_HIGHLIGHT_LENGTH) {
    return lines.map((line) => (line ? [{ text: line, cls: "" }] : []));
  }

  let tree;
  try {
    tree = language.parser.parse(text);
  } catch {
    return lines.map((line) => (line ? [{ text: line, cls: "" }] : []));
  }

  // 每行的起始字符偏移
  const lineStart: number[] = new Array(lines.length);
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStart[i] = offset;
    offset += lines[i].length + 1; // +1 为换行符
  }

  const perLine: SyntaxSegment[][] = lines.map(() => []);
  let cursorLine = 0;

  // 把 [from,to) 区间按行拆分后写入 perLine
  const pushRange = (from: number, to: number, cls: string) => {
    if (to <= from) return;
    while (
      cursorLine < lines.length - 1 &&
      from >= lineStart[cursorLine + 1]
    ) {
      cursorLine++;
    }
    let li = cursorLine;
    let pos = from;
    while (pos < to && li < lines.length) {
      const lineEnd = lineStart[li] + lines[li].length; // 不含换行符
      const segEnd = Math.min(to, lineEnd);
      if (segEnd > pos) {
        perLine[li].push({ text: text.slice(pos, segEnd), cls });
      }
      if (to <= lineEnd) break;
      li++;
      pos = li < lines.length ? lineStart[li] : to;
    }
  };

  let last = 0;
  highlightTree(tree, classHighlighter, (from, to, classes) => {
    if (from > last) pushRange(last, from, "");
    pushRange(from, to, classes);
    last = to;
  });

  return perLine;
}

/**
 * 把某一行的语法片段与差异行内片段按字符对齐合并，
 * 使一个片段同时携带语法样式（前景色）与差异标记（背景高亮）。
 */
export function mergeSyntaxWithDiff(
  syntax: SyntaxSegment[],
  diff: InlineSegment[]
): RenderSegment[] {
  const result: RenderSegment[] = [];
  let ai = 0;
  let bi = 0;
  let aPos = 0;
  let bPos = 0;

  while (ai < syntax.length && bi < diff.length) {
    const a = syntax[ai];
    const b = diff[bi];
    const take = Math.min(a.text.length - aPos, b.text.length - bPos);
    if (take > 0) {
      result.push({
        text: a.text.substr(aPos, take),
        cls: a.cls,
        changed: b.changed,
      });
      aPos += take;
      bPos += take;
    }
    if (aPos >= a.text.length) {
      ai++;
      aPos = 0;
    }
    if (bPos >= b.text.length) {
      bi++;
      bPos = 0;
    }
  }

  // 兜底：若两侧长度不一致，补上差异侧剩余内容（不带语法样式）
  while (bi < diff.length) {
    const b = diff[bi];
    const text = bPos > 0 ? b.text.slice(bPos) : b.text;
    if (text) result.push({ text, cls: "", changed: b.changed });
    bi++;
    bPos = 0;
  }

  return result;
}

/** 根据内容粗略推断语言类型 */
export function detectLanguage(code: string): string {
  const text = code.trim();
  if (!text) return "plaintext";

  if (/^\s*[{[]/.test(text) && /[}\]]\s*$/.test(text)) {
    try {
      JSON.parse(text);
      return "json";
    } catch {
      // 不是合法 JSON，继续其它判断
    }
  }
  if (/<!DOCTYPE html>|<html|<\/[a-z]+>|<[a-z]+[^>]*>/i.test(text) && /<\/?\w+/.test(text)) {
    if (/<\/(div|span|p|a|body|head|section|button)>/i.test(text)) return "html";
  }
  if (/^\s*(import|from)\s+\w+.*\bimport\b|^\s*def\s+\w+\s*\(|:\s*$/m.test(text) && /\bdef\b|\bself\b|\bimport\b/.test(text)) {
    return "python";
  }
  if (/#include\s*[<"]/.test(text) || /\bstd::/.test(text)) return "cpp";
  if (/\b(public|private|protected)\s+(class|static|void)\b/.test(text) || /\bSystem\.out\./.test(text)) {
    return "java";
  }
  if (/^\s*#{1,6}\s+\S|^\s*[-*]\s+\S|\[.+\]\(.+\)/m.test(text)) return "markdown";
  if (/[.#]?[\w-]+\s*\{[^}]*(color|margin|padding|font|background|display)\s*:/.test(text)) {
    return "css";
  }
  if (/\b(interface|type)\s+\w+|:\s*(string|number|boolean|any)\b|<\w+>/.test(text)) {
    return "typescript";
  }
  if (/\b(function|const|let|var|=>|console\.)/.test(text)) return "javascript";

  return "plaintext";
}
