// 字幕处理的纯逻辑：SRT / VTT / ASS 解析，SRT / VTT 序列化，时间轴偏移与缩放，
// 双语合并与批量清洗。时间统一用「整数毫秒」表示，避免浮点累积误差。
// 不引入 React，仅用到浏览器的 TextDecoder（用于编码识别）。

export type SubtitleFormat = "srt" | "vtt" | "ass";

export interface SubtitleCue {
  /** 起始时间，毫秒 */
  start: number;
  /** 结束时间，毫秒 */
  end: number;
  /** 字幕文本，多行用 \n 分隔 */
  text: string;
}

export interface ParseResult {
  format: SubtitleFormat;
  cues: SubtitleCue[];
  /** 解析中跳过或修正的情况，用于在界面上如实告知 */
  warnings: string[];
}

// ---------------------------------------------------------------- 编码识别

export type SubtitleEncoding = "utf-8" | "gbk" | "utf-16le" | "utf-16be";

export const ENCODING_LABELS: Record<SubtitleEncoding, string> = {
  "utf-8": "UTF-8",
  gbk: "GBK / GB18030",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};

export interface DecodedSubtitle {
  text: string;
  encoding: SubtitleEncoding;
  /** 是否按 BOM 判定（BOM 判定可信度最高，界面上不必再提示可切换） */
  fromBom: boolean;
}

/**
 * 解码字幕文件字节。
 * 顺序：先看 BOM → 再按严格 UTF-8 试解 → 失败或出现大量替换字符时回退 GBK。
 * 国内字幕组的 SRT 大量是 GBK，直接按 UTF-8 解会整篇乱码，因此必须做回退。
 */
export function decodeSubtitle(bytes: Uint8Array): DecodedSubtitle {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: decodeWith(bytes.subarray(2), "utf-16le"), encoding: "utf-16le", fromBom: true };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: decodeWith(bytes.subarray(2), "utf-16be"), encoding: "utf-16be", fromBom: true };
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: decodeWith(bytes.subarray(3), "utf-8"), encoding: "utf-8", fromBom: true };
  }

  try {
    const strict = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: strict, encoding: "utf-8", fromBom: false };
  } catch {
    return { text: decodeWith(bytes, "gbk"), encoding: "gbk", fromBom: false };
  }
}

export function decodeWith(bytes: Uint8Array, encoding: SubtitleEncoding): string {
  try {
    return new TextDecoder(encoding).decode(bytes).replace(/^﻿/, "");
  } catch {
    // 个别浏览器可能不支持 gbk 之类的旧编码，退回 UTF-8 有损解码总比空白好。
    return new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
  }
}

// ---------------------------------------------------------------- 时间戳

/**
 * 解析时间戳，兼容：
 *   `HH:MM:SS,mmm`（SRT）、`HH:MM:SS.mmm`（VTT）、`MM:SS.mmm`、`H:MM:SS.cc`（ASS 百分秒）。
 * 小数位按「0.xxx 秒」折算，因此 2 位（百分秒）与 3 位（毫秒）都能正确处理。
 */
export function parseTimestamp(input: string): number | null {
  const text = input.trim();
  const match = text.match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (!match) return null;
  const [, h, m, s, frac] = match;
  const seconds = Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s);
  const millis = frac ? Math.round(Number(`0.${frac}`) * 1000) : 0;
  return seconds * 1000 + millis;
}

function pad(value: number, size: number): string {
  return String(value).padStart(size, "0");
}

function splitTime(ms: number): { h: number; m: number; s: number; ms: number } {
  const safe = Math.max(0, Math.round(ms));
  return {
    h: Math.floor(safe / 3_600_000),
    m: Math.floor((safe % 3_600_000) / 60_000),
    s: Math.floor((safe % 60_000) / 1000),
    ms: safe % 1000,
  };
}

/** `HH:MM:SS,mmm`（SRT 用逗号分隔毫秒） */
export function formatSrtTime(ms: number): string {
  const t = splitTime(ms);
  return `${pad(t.h, 2)}:${pad(t.m, 2)}:${pad(t.s, 2)},${pad(t.ms, 3)}`;
}

/** `HH:MM:SS.mmm`（VTT 用点号分隔毫秒） */
export function formatVttTime(ms: number): string {
  const t = splitTime(ms);
  return `${pad(t.h, 2)}:${pad(t.m, 2)}:${pad(t.s, 2)}.${pad(t.ms, 3)}`;
}

/** 界面展示用的短时间（含毫秒，便于核对偏移结果） */
export function formatDisplayTime(ms: number): string {
  return formatVttTime(ms);
}

// ---------------------------------------------------------------- 解析

const TIMING_RE = /(\d{1,3}:)?\d{1,2}:\d{1,2}[.,]\d{1,3}\s*-{2,3}>\s*(\d{1,3}:)?\d{1,2}:\d{1,2}[.,]\d{1,3}/;

/** 根据内容特征判断格式：ASS 有 `[Script Info]`/`Dialogue:`，VTT 以 `WEBVTT` 开头。 */
export function detectFormat(text: string, fileName = ""): SubtitleFormat {
  const head = text.slice(0, 4000);
  if (/^﻿?WEBVTT/.test(text.trimStart()) || /\.vtt$/i.test(fileName)) return "vtt";
  if (/\[Script Info\]/i.test(head) || /^Dialogue:/m.test(head) || /\.(ass|ssa)$/i.test(fileName)) return "ass";
  return "srt";
}

function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/^﻿/, "");
}

/** 按空行切成块，同时容忍 Windows 换行与块间多余空行。 */
function splitBlocks(text: string): string[] {
  return normalizeText(text)
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

function readTimingLine(line: string): { start: number; end: number } | null {
  const parts = line.split(/-{2,3}>/);
  if (parts.length < 2) return null;
  const start = parseTimestamp(parts[0]);
  // VTT 的时间行后面可能跟 `align:start position:10%` 等 cue 设置，取第一段即可。
  const end = parseTimestamp(parts[1].trim().split(/\s+/)[0] ?? "");
  if (start === null || end === null) return null;
  return { start, end };
}

export function parseSrt(text: string): ParseResult {
  const cues: SubtitleCue[] = [];
  const warnings: string[] = [];

  for (const block of splitBlocks(text)) {
    const lines = block.split("\n");
    let cursor = 0;
    // 首行是序号时跳过；有些文件缺序号，直接从时间行开始。
    if (!TIMING_RE.test(lines[cursor] ?? "") && /^\d+$/.test((lines[cursor] ?? "").trim())) cursor += 1;

    const timing = readTimingLine(lines[cursor] ?? "");
    if (!timing) {
      warnings.push(`跳过无法识别时间轴的片段：${block.slice(0, 24)}…`);
      continue;
    }
    const body = lines
      .slice(cursor + 1)
      .join("\n")
      .trim();
    cues.push({ start: timing.start, end: Math.max(timing.end, timing.start), text: body });
  }

  return { format: "srt", cues, warnings };
}

export function parseVtt(text: string): ParseResult {
  const cues: SubtitleCue[] = [];
  const warnings: string[] = [];

  for (const block of splitBlocks(text)) {
    // 跳过头部与注释块
    if (/^WEBVTT/.test(block) || /^(NOTE|STYLE|REGION)\b/.test(block)) continue;

    const lines = block.split("\n");
    let cursor = 0;
    // cue 可能带一行标识符（任意文本），时间行才是必需的。
    if (!TIMING_RE.test(lines[cursor] ?? "")) cursor += 1;

    const timing = readTimingLine(lines[cursor] ?? "");
    if (!timing) {
      warnings.push(`跳过无法识别时间轴的片段：${block.slice(0, 24)}…`);
      continue;
    }
    const body = lines
      .slice(cursor + 1)
      .join("\n")
      .trim();
    cues.push({ start: timing.start, end: Math.max(timing.end, timing.start), text: body });
  }

  return { format: "vtt", cues, warnings };
}

/**
 * 解析 ASS / SSA，只读 `Dialogue:` 行的时间轴与文本（样式、特效一律丢弃）。
 * 字段顺序由 `Format:` 行给出，不能假设固定列位。
 */
export function parseAss(text: string): ParseResult {
  const cues: SubtitleCue[] = [];
  const warnings: string[] = [];
  let fields: string[] = ["Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text"];
  let inEvents = false;

  for (const rawLine of normalizeText(text).split("\n")) {
    const line = rawLine.trim();
    if (/^\[.*\]$/.test(line)) {
      inEvents = /^\[events\]$/i.test(line);
      continue;
    }
    if (!inEvents) continue;

    if (/^Format:/i.test(line)) {
      fields = line
        .slice(line.indexOf(":") + 1)
        .split(",")
        .map((field) => field.trim());
      continue;
    }
    if (!/^Dialogue:/i.test(line)) continue;

    // Text 是最后一列且自身可能含逗号，因此按字段数限制切分。
    const values = splitLimited(line.slice(line.indexOf(":") + 1), ",", fields.length);
    const record = new Map<string, string>();
    fields.forEach((field, index) => record.set(field.toLowerCase(), (values[index] ?? "").trim()));

    const start = parseTimestamp(record.get("start") ?? "");
    const end = parseTimestamp(record.get("end") ?? "");
    if (start === null || end === null) {
      warnings.push("跳过时间轴异常的 Dialogue 行");
      continue;
    }
    const body = (record.get("text") ?? "")
      // 去掉 {\pos(...)}、{\fad(...)} 等样式覆盖标签
      .replace(/\{[^}]*\}/g, "")
      // ASS 用 \N 硬换行、\n 软换行
      .replace(/\\[Nn]/g, "\n")
      .trim();
    cues.push({ start, end: Math.max(end, start), text: body });
  }

  if (cues.length > 0) warnings.push("ASS/SSA 的样式与特效不会保留，导出时会降级为 SRT / VTT");
  return { format: "ass", cues, warnings };
}

/** 按分隔符切分但最多切出 limit 段，最后一段保留剩余全部内容（含分隔符）。 */
function splitLimited(text: string, separator: string, limit: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (parts.length < limit - 1) {
    const index = rest.indexOf(separator);
    if (index < 0) break;
    parts.push(rest.slice(0, index));
    rest = rest.slice(index + separator.length);
  }
  parts.push(rest);
  return parts;
}

export function parseSubtitle(text: string, format: SubtitleFormat): ParseResult {
  if (format === "vtt") return parseVtt(text);
  if (format === "ass") return parseAss(text);
  return parseSrt(text);
}

// ---------------------------------------------------------------- 序列化

export function serializeSrt(cues: SubtitleCue[]): string {
  return `${cues
    .map((cue, index) => `${index + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.text}`)
    .join("\n\n")}\n`;
}

export function serializeVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map((cue, index) => `${index + 1}\n${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}\n${cue.text}`)
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

/** 纯文本导出：只留台词，方便做逐字稿。 */
export function serializePlainText(cues: SubtitleCue[]): string {
  return `${cues.map((cue) => cue.text.replace(/\n/g, " ")).join("\n")}\n`;
}

export function serialize(cues: SubtitleCue[], format: "srt" | "vtt" | "txt"): string {
  if (format === "vtt") return serializeVtt(cues);
  if (format === "txt") return serializePlainText(cues);
  return serializeSrt(cues);
}

// ---------------------------------------------------------------- 时间轴变换

export interface TimelineResult {
  cues: SubtitleCue[];
  /** 因为不允许负时间而被钳制到 0 的条数 */
  clamped: number;
}

/** 整体偏移。offsetMs 可为负；负时间钳制到 0，并统计受影响条数供界面提示。 */
export function shiftTimeline(cues: SubtitleCue[], offsetMs: number): TimelineResult {
  let clamped = 0;
  const next = cues.map((cue) => {
    const rawStart = cue.start + offsetMs;
    const rawEnd = cue.end + offsetMs;
    if (rawStart < 0 || rawEnd < 0) clamped += 1;
    const start = Math.max(0, rawStart);
    const end = Math.max(start + 100, Math.max(0, rawEnd));
    return { ...cue, start, end };
  });
  return { cues: next, clamped };
}

/** 按倍率缩放（修 23.976 / 25fps 之类的帧率不匹配）。 */
export function scaleTimeline(cues: SubtitleCue[], factor: number): TimelineResult {
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return {
    cues: cues.map((cue) => ({
      ...cue,
      start: Math.max(0, Math.round(cue.start * safeFactor)),
      end: Math.max(0, Math.round(cue.end * safeFactor)),
    })),
    clamped: 0,
  };
}

export interface FpsPreset {
  label: string;
  factor: number;
  hint: string;
}

/**
 * 常见帧率转换倍率。把「按 A 帧率对好的字幕」用到「B 帧率的片源」上时，
 * 时间轴需要整体乘以 A/B。
 */
export const FPS_SCALE_PRESETS: FpsPreset[] = [
  { label: "23.976 → 25", factor: 23.976 / 25, hint: "电影源转 PAL 电视源" },
  { label: "25 → 23.976", factor: 25 / 23.976, hint: "PAL 电视源转电影源" },
  { label: "24 → 25", factor: 24 / 25, hint: "" },
  { label: "25 → 24", factor: 25 / 24, hint: "" },
  { label: "29.97 → 30", factor: 29.97 / 30, hint: "NTSC 微调" },
  { label: "30 → 29.97", factor: 30 / 29.97, hint: "NTSC 微调" },
];

// ---------------------------------------------------------------- 双语合并

export interface MergeResult {
  cues: SubtitleCue[];
  /** 成功配对的条数 */
  matched: number;
  /** 副字幕中没能配对上的条数 */
  unmatched: number;
}

/**
 * 双语合并：以主字幕的时间轴为基准，为每条主字幕找「重叠最多」的副字幕，
 * 没有重叠时退化为「起始时间最近且在容差内」。输出主文本在上、副文本在下。
 */
export function mergeBilingual(
  primary: SubtitleCue[],
  secondary: SubtitleCue[],
  toleranceMs = 1200,
  secondaryFirst = false,
): MergeResult {
  const used = new Set<number>();
  let matched = 0;

  const cues = primary.map((cue) => {
    let bestIndex = -1;
    let bestScore = 0;
    let bestDistance = Number.POSITIVE_INFINITY;

    secondary.forEach((other, index) => {
      const overlap = Math.min(cue.end, other.end) - Math.max(cue.start, other.start);
      if (overlap > bestScore) {
        bestScore = overlap;
        bestIndex = index;
        return;
      }
      if (bestScore <= 0) {
        const distance = Math.abs(other.start - cue.start);
        if (distance < bestDistance && distance <= toleranceMs) {
          bestDistance = distance;
          bestIndex = index;
        }
      }
    });

    if (bestIndex < 0) return cue;
    used.add(bestIndex);
    matched += 1;
    const other = secondary[bestIndex].text;
    const text = secondaryFirst ? `${other}\n${cue.text}` : `${cue.text}\n${other}`;
    return { ...cue, text: text.trim() };
  });

  return { cues, matched, unmatched: secondary.length - used.size };
}

// ---------------------------------------------------------------- 批量清洗

export interface CleanOptions {
  /** 去除 `<i>`、`{\an8}` 等标签 */
  stripTags: boolean;
  /** 删除文本为空的条目 */
  dropEmpty: boolean;
  /** 合并与上一条文本完全相同且首尾相接的条目 */
  dedupeAdjacent: boolean;
  /** 把多行台词合并成一行 */
  collapseLines: boolean;
  /** 时长短于该毫秒数的条目与下一条合并，0 表示不处理 */
  mergeShorterThan: number;
}

export const DEFAULT_CLEAN_OPTIONS: CleanOptions = {
  stripTags: true,
  dropEmpty: true,
  dedupeAdjacent: true,
  collapseLines: false,
  mergeShorterThan: 0,
};

export interface CleanResult {
  cues: SubtitleCue[];
  /** 与输入相比减少的条数 */
  removed: number;
}

/** 批量清洗。各步骤都是幂等的，可反复应用。 */
export function cleanCues(cues: SubtitleCue[], options: CleanOptions): CleanResult {
  let result = cues.map((cue) => {
    let text = cue.text;
    if (options.stripTags) {
      text = text
        .replace(/<[^>]*>/g, "")
        .replace(/\{[^}]*\}/g, "")
        .replace(/&nbsp;/gi, " ");
    }
    text = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join(options.collapseLines ? " " : "\n")
      .trim();
    return { ...cue, text };
  });

  if (options.dropEmpty) result = result.filter((cue) => cue.text.length > 0);

  if (options.dedupeAdjacent) {
    const merged: SubtitleCue[] = [];
    for (const cue of result) {
      const previous = merged.at(-1);
      // 相邻且文本相同（常见于逐帧重复输出的机器字幕）合并成一条，间隔容差 200ms。
      if (previous && previous.text === cue.text && cue.start - previous.end <= 200) {
        previous.end = Math.max(previous.end, cue.end);
        continue;
      }
      merged.push({ ...cue });
    }
    result = merged;
  }

  if (options.mergeShorterThan > 0) {
    const merged: SubtitleCue[] = [];
    for (const cue of result) {
      const previous = merged.at(-1);
      if (previous && previous.end - previous.start < options.mergeShorterThan && cue.start - previous.end <= 400) {
        previous.end = cue.end;
        previous.text = `${previous.text} ${cue.text}`.trim();
        continue;
      }
      merged.push({ ...cue });
    }
    result = merged;
  }

  return { cues: result, removed: cues.length - result.length };
}

/** 按时间排序并修正 end < start 的条目，导出前统一整理一次。 */
export function normalizeCues(cues: SubtitleCue[]): SubtitleCue[] {
  return [...cues]
    .map((cue) => ({ ...cue, end: Math.max(cue.end, cue.start + 100) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

export function subtitleStats(cues: SubtitleCue[]): { count: number; duration: number; characters: number } {
  return {
    count: cues.length,
    duration: cues.length > 0 ? Math.max(...cues.map((cue) => cue.end)) : 0,
    characters: cues.reduce((sum, cue) => sum + cue.text.replace(/\s/g, "").length, 0),
  };
}
