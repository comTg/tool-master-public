export interface CsvQrRow {
  index: number;
  value: string;
  label: string;
}

/**
 * 解析常见 CSV：支持双引号、转义双引号与 Windows/Unix 换行。
 * CSV 仅在浏览器内读取，不会发送到服务端。
 */
export function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < content.length; index++) {
    const char = content[index];
    if (char === '"') {
      if (quoted && content[index + 1] === '"') {
        cell += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && content[index + 1] === "\n") index++;
      row.push(cell);
      if (row.some((item) => item.trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((item) => item.trim())) rows.push(row);
  return rows;
}

/** 将选中的列转为二维码任务；首行可按需作为表头跳过。 */
export function getCsvQrRows(rows: string[][], columnIndex: number, hasHeader: boolean): CsvQrRow[] {
  const start = hasHeader ? 1 : 0;
  return rows
    .slice(start)
    .map((row, index) => ({
      index: index + 1,
      value: (row[columnIndex] ?? "").trim(),
      label: (row[0] ?? "").trim(),
    }))
    .filter((row) => Boolean(row.value));
}

/** 生成可用于 ZIP 内文件名的稳定安全名称。 */
export function safeQrFileName(value: string, index: number): string {
  const compact = value
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "-")
    .slice(0, 48)
    .replace(/^-+|-+$/g, "");
  return `${String(index).padStart(3, "0")}-${compact || "qrcode"}.png`;
}
