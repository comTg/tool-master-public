// SQL 格式化的纯逻辑：包一层 sql-formatter，并补两个日常高频能力：
//   1. 压缩成单行（sql-formatter 只会美化，不提供 minify）；
//   2. 参数占位符填充——把日志里的 `?` / `$1` / `:name` 按顺序换成实际值，
//      这样从应用日志里拷出来的预编译 SQL 可以直接粘到客户端执行。
// 两者都需要「跳过字符串字面量与注释」，因此共用一个极简扫描器。
// 全程在浏览器本地完成，SQL 不上传。

import { format as formatSqlText } from "sql-formatter";

export type SqlDialect = "sql" | "mysql" | "mariadb" | "postgresql" | "sqlite" | "transactsql" | "plsql";

export interface DialectMeta {
  label: string;
  hint: string;
}

export const SQL_DIALECTS: Record<SqlDialect, DialectMeta> = {
  sql: { label: "标准 SQL", hint: "通用 SQL:2011 语法" },
  mysql: { label: "MySQL", hint: "反引号标识符、LIMIT" },
  mariadb: { label: "MariaDB", hint: "与 MySQL 接近" },
  postgresql: { label: "PostgreSQL", hint: "$1 占位符、::类型转换" },
  sqlite: { label: "SQLite", hint: "轻量嵌入式方言" },
  transactsql: { label: "T-SQL", hint: "SQL Server，[标识符]、TOP" },
  plsql: { label: "Oracle PL/SQL", hint: "Oracle 方言" },
};

export type KeywordCase = "preserve" | "upper" | "lower";

export interface SqlFormatOptions {
  dialect: SqlDialect;
  /** 缩进空格数 */
  tabWidth: number;
  keywordCase: KeywordCase;
  /** 逻辑运算符（AND / OR）换行放在行首 */
  logicalOperatorNewline: boolean;
  /** 多条语句之间的空行数 */
  linesBetweenQueries: number;
}

export const DEFAULT_SQL_FORMAT_OPTIONS: SqlFormatOptions = {
  dialect: "mysql",
  tabWidth: 2,
  keywordCase: "upper",
  logicalOperatorNewline: true,
  linesBetweenQueries: 1,
};

export type SqlOutcome = { ok: true; text: string } | { ok: false; message: string };

export function formatSql(sql: string, options: SqlFormatOptions): SqlOutcome {
  if (!sql.trim()) return { ok: true, text: "" };
  try {
    return {
      ok: true,
      text: formatSqlText(sql, {
        language: options.dialect,
        tabWidth: Math.max(1, options.tabWidth),
        keywordCase: options.keywordCase,
        logicalOperatorNewline: options.logicalOperatorNewline ? "before" : "after",
        linesBetweenQueries: Math.max(0, options.linesBetweenQueries),
      }),
    };
  } catch (error) {
    // sql-formatter 遇到无法词法分析的内容会抛错，原文照抛太晦涩，这里补一句可操作的提示。
    const message = error instanceof Error ? error.message : "格式化失败";
    return { ok: false, message: `${message}（可尝试切换方言，或先检查引号是否配对）` };
  }
}

// ---------------------------------------------------------------- 扫描器

type SegmentKind = "code" | "string" | "comment";

interface Segment {
  kind: SegmentKind;
  text: string;
}

/**
 * 把 SQL 切成「代码 / 字符串字面量 / 注释」三类片段。
 * 只需要区分这三类就够了：压缩与占位符替换都只能作用在 code 片段上，
 * 否则会把字符串里的 `?` 或 `--` 当成语法元素处理。
 */
export function splitSqlSegments(sql: string): Segment[] {
  const segments: Segment[] = [];
  let buffer = "";
  let index = 0;

  const flush = () => {
    if (buffer) segments.push({ kind: "code", text: buffer });
    buffer = "";
  };

  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];

    // 行注释：-- 或 #（MySQL）
    if ((char === "-" && next === "-") || char === "#") {
      flush();
      const end = sql.indexOf("\n", index);
      const stop = end < 0 ? sql.length : end;
      segments.push({ kind: "comment", text: sql.slice(index, stop) });
      index = stop;
      continue;
    }
    // 块注释
    if (char === "/" && next === "*") {
      flush();
      const end = sql.indexOf("*/", index + 2);
      const stop = end < 0 ? sql.length : end + 2;
      segments.push({ kind: "comment", text: sql.slice(index, stop) });
      index = stop;
      continue;
    }
    // 字符串 / 引号标识符：'...'、"..."、`...`；内部的 '' 与 \' 都算转义
    if (char === "'" || char === '"' || char === "`") {
      flush();
      let cursor = index + 1;
      while (cursor < sql.length) {
        if (sql[cursor] === "\\" && char !== "`") {
          cursor += 2;
          continue;
        }
        if (sql[cursor] === char) {
          if (sql[cursor + 1] === char) {
            cursor += 2;
            continue;
          }
          cursor += 1;
          break;
        }
        cursor += 1;
      }
      segments.push({ kind: "string", text: sql.slice(index, cursor) });
      index = cursor;
      continue;
    }

    buffer += char;
    index += 1;
  }

  flush();
  return segments;
}

/**
 * 压缩成单行：去注释、折叠空白，字符串字面量原样保留。
 * 折叠只在 code 片段内做——若对拼接后的整段文本做正则，
 * 会把字符串里的连续空格也一起吃掉（`'a  b'` → `'a b'`），那是改数据不是压缩。
 */
export function compressSql(sql: string): string {
  let output = "";
  for (const segment of splitSqlSegments(sql)) {
    let piece =
      segment.kind === "string"
        ? segment.text
        : segment.kind === "comment"
          ? " "
          : segment.text
              .replace(/\s+/g, " ")
              .replace(/\s+([,;)])/g, "$1")
              .replace(/\(\s+/g, "(");
    // 片段拼接处可能出现两个空格（注释被替换成空格时最常见），去掉一个。
    if (segment.kind !== "string" && output.endsWith(" ") && piece.startsWith(" ")) piece = piece.slice(1);
    output += piece;
  }
  return output.trim();
}

// ---------------------------------------------------------------- 占位符填充

export type PlaceholderStyle = "question" | "dollar" | "named";

export interface PlaceholderInfo {
  style: PlaceholderStyle;
  /** 出现的占位符个数（`?` 按出现次数计，`$n` / :name 按去重后的个数计） */
  count: number;
  /** 命名占位符的名字列表（按首次出现顺序） */
  names: string[];
}

const DOLLAR_RE = /\$\d+/g;
const NAMED_RE = /[:@][A-Za-z_][A-Za-z0-9_]*/g;

/** 探测 SQL 里用的是哪种占位符风格，只统计代码片段。 */
export function detectPlaceholders(sql: string): PlaceholderInfo {
  const code = splitSqlSegments(sql)
    .filter((segment) => segment.kind === "code")
    .map((segment) => segment.text)
    .join(" ");

  const dollars = [...new Set(code.match(DOLLAR_RE) ?? [])];
  if (dollars.length > 0) {
    // $2 在前、$1 在后也照样按编号排序，保证与传入值的顺序一致
    const sorted = dollars.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    return { style: "dollar", count: sorted.length, names: sorted };
  }

  const named = [...new Set(code.match(NAMED_RE) ?? [])];
  const questions = (code.match(/\?/g) ?? []).length;
  if (named.length > 0 && questions === 0) {
    return { style: "named", count: named.length, names: named };
  }
  return { style: "question", count: questions, names: [] };
}

/** 把单个值转成 SQL 字面量：数字 / 布尔 / NULL 原样，其余按单引号字符串转义。 */
export function toSqlLiteral(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "") return "''";
  if (/^null$/i.test(trimmed)) return "NULL";
  if (/^(true|false)$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(trimmed)) return trimmed;
  // 已经自己带引号的直接放行，避免出现 '''x'''
  if (/^'.*'$/.test(trimmed)) return trimmed;
  return `'${trimmed.replace(/'/g, "''")}'`;
}

export interface FillResult {
  text: string;
  /** 实际替换掉的占位符个数 */
  replaced: number;
  /** 占位符比值多（缺值）时的提示 */
  warning?: string;
}

/**
 * 按顺序把占位符替换成给定值。
 * 只在代码片段里替换，字符串字面量与注释中的 `?`、`:name` 保持原样。
 * 值不够时保留剩下的占位符并给出提示，而不是塞进 undefined。
 */
export function fillPlaceholders(sql: string, values: string[]): FillResult {
  const info = detectPlaceholders(sql);
  const literals = values.map(toSqlLiteral);
  let replaced = 0;

  const output = splitSqlSegments(sql)
    .map((segment) => {
      if (segment.kind !== "code") return segment.text;
      if (info.style === "question") {
        return segment.text.replace(/\?/g, () => {
          const literal = literals[replaced];
          if (literal === undefined) return "?";
          replaced += 1;
          return literal;
        });
      }
      if (info.style === "dollar") {
        return segment.text.replace(DOLLAR_RE, (match) => {
          // $n 直接按编号取第 n 个值，重复引用同一个参数也能正确展开
          const literal = literals[Number(match.slice(1)) - 1];
          if (literal === undefined) return match;
          replaced += 1;
          return literal;
        });
      }
      return segment.text.replace(NAMED_RE, (match) => {
        const position = info.names.indexOf(match);
        const literal = position >= 0 ? literals[position] : undefined;
        if (literal === undefined) return match;
        replaced += 1;
        return literal;
      });
    })
    .join("");

  const expected = info.count;
  const warning =
    values.length < expected
      ? `检测到 ${expected} 个占位符，只填入了 ${values.length} 个值，其余保持原样`
      : values.length > expected && expected > 0
        ? `检测到 ${expected} 个占位符，多出的 ${values.length - expected} 个值被忽略`
        : undefined;

  return { text: output, replaced, warning };
}

/** 一行一个值的输入框内容 → 值数组（保留空行为空字符串会更容易误用，故直接过滤纯空行）。 */
export function parseParamLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export const SQL_SAMPLE = `select u.id,u.name,o.total from users u left join orders o on o.user_id=u.id
where u.status='active' and o.created_at >= ? and o.total > ? order by o.total desc limit 20;`;
