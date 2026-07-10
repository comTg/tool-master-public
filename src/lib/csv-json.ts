export type CsvDelimiter = "," | ";" | "\t";

export interface TableData {
  headers: string[];
  rows: string[][];
}

function normalizeHeaders(headers: string[]): string[] {
  const used = new Map<string, number>();
  return headers.map((header, index) => {
    const base = header.trim() || `字段${index + 1}`;
    const count = (used.get(base) || 0) + 1;
    used.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
}

/**
 * 解析 RFC 4180 风格 CSV：支持 CRLF、字段内换行，以及用两个双引号表示字面引号。
 * delimiter 仅允许单字符分隔符，避免把多字符文本误当作 CSV 结构。
 */
export function parseCsv(text: string, delimiter: CsvDelimiter = ","): string[][] {
  if (delimiter.length !== 1) throw new Error("CSV 分隔符必须为单个字符");
  const source = text.replace(/^\uFEFF/, "");
  if (!source) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '"') {
      if (quoted && source[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }

    if (!quoted && char === delimiter) {
      row.push(value);
      value = "";
      continue;
    }

    if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
      continue;
    }

    value += char;
  }

  if (quoted) throw new Error("CSV 中存在未闭合的双引号");
  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}

function scalarToText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function escapeCsvCell(value: string, delimiter: CsvDelimiter): string {
  return value.includes('"') || value.includes(delimiter) || value.includes("\n") || value.includes("\r")
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}

/** 把表格数据序列化为 CSV，始终输出表头并使用 CRLF，便于 Excel 识别。 */
export function serializeCsv(table: TableData, delimiter: CsvDelimiter = ","): string {
  const lines = [table.headers, ...table.rows].map((row) =>
    row.map((value) => escapeCsvCell(value, delimiter)).join(delimiter),
  );
  return lines.join("\r\n");
}

/** 以首行作为表头（或自动生成字段名）将 CSV 行转换为 JSON 记录。 */
export function csvRowsToRecords(
  rows: string[][],
  hasHeader = true,
): { table: TableData; records: Record<string, string>[] } {
  if (rows.length === 0) return { table: { headers: [], rows: [] }, records: [] };

  const maxColumns = Math.max(...rows.map((row) => row.length));
  const headers = hasHeader
    ? normalizeHeaders(rows[0].concat(Array(Math.max(0, maxColumns - rows[0].length)).fill("")))
    : Array.from({ length: maxColumns }, (_, index) => `字段${index + 1}`);
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const normalizedRows = dataRows
    .filter((row) => row.some((value) => value !== ""))
    .map((row) => headers.map((_, index) => row[index] ?? ""));

  return {
    table: { headers, rows: normalizedRows },
    records: normalizedRows.map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index]]))),
  };
}

/**
 * 把 JSON 对象数组转换为表格。嵌套对象与数组会作为 JSON 字符串保存在单元格中，
 * 这样不会丢失结构，同时仍可被 CSV 使用者按需再解析。
 */
export function jsonToTable(text: string): TableData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("JSON 格式无效，请检查逗号、引号和括号");
  }

  const records = Array.isArray(parsed) ? parsed : [parsed];
  if (!records.every((record) => record !== null && typeof record === "object" && !Array.isArray(record))) {
    throw new Error("JSON 顶层应为对象，或由对象组成的数组");
  }

  const typedRecords = records as Record<string, unknown>[];
  const headers = Array.from(new Set(typedRecords.flatMap((record) => Object.keys(record))));
  if (headers.length === 0) throw new Error("JSON 中没有可转换的字段");
  return {
    headers,
    rows: typedRecords.map((record) => headers.map((header) => scalarToText(record[header]))),
  };
}
