// 数据格式互转的纯逻辑：YAML / TOML / JSON / .env 统一走「解析成 JS 值 → 再序列化」的中间表示。
//
// 设计要点：
//   - 解析错误一律带行列号返回，不抛异常（三个库的错误结构各不相同，这里统一成一种）；
//   - 转换是有损的（注释、YAML 锚点、TOML 日期类型都会丢），因此显式给出提示清单；
//   - .env 只做单向 → JSON：把任意结构写回 .env 会丢掉嵌套层级，没有实用价值。
// 全程在浏览器本地完成，内容不上传。

import { parse as parseTomlText, stringify as stringifyTomlValue } from "smol-toml";
import { parse as parseYamlText, stringify as stringifyYamlValue } from "yaml";

export type DataFormat = "json" | "yaml" | "toml" | "env";

export interface FormatMeta {
  label: string;
  extension: string;
  /** 能否作为转换目标 */
  canWrite: boolean;
  hint: string;
}

export const FORMAT_META: Record<DataFormat, FormatMeta> = {
  json: { label: "JSON", extension: "json", canWrite: true, hint: "标准 JSON，不支持注释" },
  yaml: { label: "YAML", extension: "yaml", canWrite: true, hint: "支持注释与多文档，转换后注释会丢失" },
  toml: { label: "TOML", extension: "toml", canWrite: true, hint: "顶层必须是键值表，不支持 null" },
  env: { label: ".env", extension: "env", canWrite: false, hint: "只支持解析为 JSON，不作为输出格式" },
};

export const SOURCE_FORMATS: DataFormat[] = ["json", "yaml", "toml", "env"];
export const TARGET_FORMATS: DataFormat[] = ["json", "yaml", "toml"];

export interface ParseFailure {
  message: string;
  /** 1 基行号 */
  line?: number;
  /** 1 基列号 */
  column?: number;
}

export type ParseOutcome = { ok: true; value: unknown } | ({ ok: false } & ParseFailure);

/** 由字符偏移量反推 1 基行列号（JSON.parse 只给偏移量）。 */
export function offsetToLineColumn(text: string, offset: number): { line: number; column: number } {
  const safe = Math.max(0, Math.min(offset, text.length));
  const before = text.slice(0, safe);
  const line = before.split("\n").length;
  const column = safe - (before.lastIndexOf("\n") + 1) + 1;
  return { line, column };
}

function parseJson(text: string): ParseOutcome {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "JSON 解析失败";
    // V8 的报错形如 "... in JSON at position 42 (line 3 column 5)"，两种写法都兜住。
    const lineColumn = message.match(/line (\d+) column (\d+)/);
    if (lineColumn) {
      return { ok: false, message, line: Number(lineColumn[1]), column: Number(lineColumn[2]) };
    }
    const position = message.match(/position (\d+)/);
    if (position) {
      const { line, column } = offsetToLineColumn(text, Number(position[1]));
      return { ok: false, message, line, column };
    }
    // 短文本时 V8 只回显片段、不给位置。JSON 基本是 YAML 的子集，
    // 借 YAML 解析器定位一次（只取行列，报错文案仍用 JSON 的），拿不到就算了。
    const fallback = parseYaml(text);
    if (!fallback.ok && fallback.line) {
      return { ok: false, message, line: fallback.line, column: fallback.column };
    }
    return { ok: false, message };
  }
}

function parseYaml(text: string): ParseOutcome {
  try {
    // 多文档（--- 分隔）时 parse 只取第一份，下面的有损提示里会说明。
    return { ok: true, value: parseYamlText(text) ?? null };
  } catch (error) {
    const detail = error as { message?: string; linePos?: { line: number; col: number }[] };
    const position = detail.linePos?.[0];
    return {
      ok: false,
      message: detail.message ?? "YAML 解析失败",
      line: position?.line,
      column: position?.col,
    };
  }
}

function parseToml(text: string): ParseOutcome {
  try {
    return { ok: true, value: parseTomlText(text) };
  } catch (error) {
    const detail = error as { message?: string; line?: number; column?: number };
    return {
      ok: false,
      message: detail.message ?? "TOML 解析失败",
      line: detail.line,
      column: detail.column,
    };
  }
}

/**
 * .env 解析：逐行读 `KEY=VALUE`，兼容 `export ` 前缀、`#` 注释与引号包裹。
 * 双引号内的 \n \t 会转义，单引号内按字面量处理（与 dotenv 的行为一致）。
 */
export function parseEnv(text: string, coerce = true): ParseOutcome {
  const result: Record<string, unknown> = {};
  const lines = text.replace(/\r\n?/g, "\n").split("\n");

  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/);
    if (!match) {
      return {
        ok: false,
        message: `第 ${index + 1} 行不是合法的 KEY=VALUE：「${line.slice(0, 30)}」`,
        line: index + 1,
      };
    }

    const key = match[1];
    const raw = match[2];
    const quoted = raw.trim();
    let value: string;
    if (quoted.startsWith('"') && quoted.endsWith('"') && quoted.length >= 2) {
      value = quoted.slice(1, -1).replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"');
    } else if (quoted.startsWith("'") && quoted.endsWith("'") && quoted.length >= 2) {
      value = quoted.slice(1, -1);
    } else {
      // 未加引号时剔除行尾注释：`#` 前必须是行首或空白，否则视为值的一部分（如 URL 的 #fragment）。
      value = raw.replace(/(^|\s)#.*$/, "").trim();
    }
    result[key] = coerce ? coerceScalar(value) : value;
  }

  return { ok: true, value: result };
}

/** .env 的值都是字符串，按需把 true/false/数字/空值还原成 JSON 类型。 */
export function coerceScalar(value: string): unknown {
  if (value === "") return "";
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null") return null;
  if (/^-?\d+$/.test(value)) {
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : value;
  }
  if (/^-?\d*\.\d+$/.test(value)) return Number(value);
  return value;
}

export function parseData(text: string, format: DataFormat): ParseOutcome {
  if (!text.trim()) return { ok: true, value: null };
  if (format === "json") return parseJson(text);
  if (format === "yaml") return parseYaml(text);
  if (format === "toml") return parseToml(text);
  return parseEnv(text);
}

export interface StringifyOptions {
  /** JSON / YAML 的缩进空格数 */
  indent: number;
}

export type StringifyOutcome = { ok: true; text: string } | { ok: false; message: string };

/** TOML 不支持 null，也不接受顶层标量/数组，这些情况给出可操作的提示而不是抛异常。 */
export function stringifyData(value: unknown, format: DataFormat, options: StringifyOptions): StringifyOutcome {
  try {
    if (format === "json") return { ok: true, text: `${JSON.stringify(value, null, options.indent)}\n` };
    if (format === "yaml")
      return { ok: true, text: stringifyYamlValue(value, { indent: Math.max(1, options.indent) }) };
    if (format === "toml") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return { ok: false, message: "TOML 的顶层必须是键值表，当前内容是数组或标量，无法直接输出" };
      }
      return { ok: true, text: stringifyTomlValue(value as Record<string, unknown>) };
    }
    return { ok: false, message: ".env 只能作为输入格式" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "序列化失败";
    if (format === "toml" && /null|undefined/i.test(message)) {
      return { ok: false, message: `TOML 不支持 null 值，请先移除或改成空字符串（${message}）` };
    }
    return { ok: false, message };
  }
}

/** 递归判断结构里是否含 null，用于 JSON/YAML → TOML 的提前提示。 */
export function containsNull(value: unknown): boolean {
  if (value === null) return true;
  if (Array.isArray(value)) return value.some(containsNull);
  if (value && typeof value === "object") return Object.values(value).some(containsNull);
  return false;
}

/**
 * 列出这次转换会丢失的信息。既有按格式对固定成立的（注释一定丢），
 * 也有从源文本里探测到的（YAML 锚点、多文档、TOML 日期）。
 */
export function collectLossNotes(source: string, from: DataFormat, to: DataFormat, value: unknown): string[] {
  const notes: string[] = [];

  if (from === "yaml") {
    if (/^\s*---\s*$/m.test(source.replace(/^---\s*$/m, ""))) notes.push("源文件含多个 YAML 文档，只会转换第一份");
    if (/(^|\s)[&*][A-Za-z0-9_-]+/.test(source)) notes.push("YAML 锚点 / 别名会被展开成重复内容");
    if (/#/.test(source)) notes.push("YAML 注释不会保留");
  }
  if (from === "toml" && /=\s*\d{4}-\d{2}-\d{2}/.test(source)) {
    notes.push("TOML 的日期 / 时间类型会转成字符串或 ISO 文本");
  }
  if (from === "toml" && /#/.test(source)) notes.push("TOML 注释不会保留");
  if (from === "env") notes.push(".env 的值默认按 true/false/数字还原类型，注释不会保留");

  if (to === "toml" && containsNull(value)) notes.push("内容里含 null，TOML 无法表示，这些键会被直接丢弃");
  if (to === "json" && from !== "json") notes.push("JSON 不支持注释，输出为纯数据");

  return notes;
}

export interface ConvertResult {
  text: string;
  warnings: string[];
  error?: ParseFailure;
}

/** 一次完整转换：解析源文本 → 序列化到目标格式，同时收集有损提示。 */
export function convertData(
  source: string,
  from: DataFormat,
  to: DataFormat,
  options: StringifyOptions,
): ConvertResult {
  const parsed = parseData(source, from);
  if (!parsed.ok) {
    return { text: "", warnings: [], error: { message: parsed.message, line: parsed.line, column: parsed.column } };
  }
  const written = stringifyData(parsed.value, to, options);
  if (!written.ok) {
    return { text: "", warnings: [], error: { message: written.message } };
  }
  return { text: written.text, warnings: collectLossNotes(source, from, to, parsed.value) };
}

/** 按内容特征猜测输入格式，用于粘贴后自动切换源格式。 */
export function guessFormat(text: string): DataFormat {
  const trimmed = text.trim();
  if (!trimmed) return "json";
  if (/^[[{]/.test(trimmed)) return "json";
  if (/^\[[^\]\n]+\]\s*$/m.test(trimmed) && /^\s*[A-Za-z0-9_."-]+\s*=/m.test(trimmed)) return "toml";
  if (/^(?:export\s+)?[A-Z][A-Z0-9_]*\s*=/m.test(trimmed) && !/^\s*[A-Za-z0-9_-]+:\s/m.test(trimmed)) return "env";
  if (/^\s*[A-Za-z0-9_."-]+\s*=/m.test(trimmed) && !/:\s/.test(trimmed)) return "toml";
  return "yaml";
}

export const SAMPLE_TEXT: Record<DataFormat, string> = {
  json: `{
  "name": "tool-master",
  "port": 3000,
  "features": ["pdf", "video"],
  "database": { "host": "localhost", "ssl": false }
}
`,
  yaml: `# 应用配置
name: tool-master
port: 3000
features:
  - pdf
  - video
database:
  host: localhost
  ssl: false
`,
  toml: `name = "tool-master"
port = 3000
features = ["pdf", "video"]

[database]
host = "localhost"
ssl = false
`,
  env: `# 应用配置
NAME=tool-master
PORT=3000
DATABASE_HOST=localhost
DATABASE_SSL=false
`,
};
