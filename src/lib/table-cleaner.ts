import { type CsvDelimiter, type TableData, serializeCsv } from "@/lib/csv-json";

export type TableSortDirection = "asc" | "desc";

export interface TableCleanOptions {
  selectedColumns: number[];
  trimCells: boolean;
  removeEmptyRows: boolean;
  removeDuplicateRows: boolean;
  sortColumn: number | null;
  sortDirection: TableSortDirection;
}

/**
 * 按用户配置筛选、修剪、去空行、去重和排序。函数不修改传入的 table，方便预览和回退。
 */
export function cleanTable(table: TableData, options: TableCleanOptions): TableData {
  const selectedColumns = options.selectedColumns.filter((index) => index >= 0 && index < table.headers.length);
  const sourceColumns = selectedColumns.length > 0 ? selectedColumns : table.headers.map((_, index) => index);
  const headers = sourceColumns.map((index) => table.headers[index]);
  let rows = table.rows.map((row) =>
    sourceColumns.map((index) => {
      const value = row[index] ?? "";
      return options.trimCells ? value.trim() : value;
    }),
  );
  if (options.removeEmptyRows) rows = rows.filter((row) => row.some((value) => value !== ""));
  if (options.removeDuplicateRows) {
    const seen = new Set<string>();
    rows = rows.filter((row) => {
      const key = JSON.stringify(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  const sortIndex = options.sortColumn === null ? -1 : sourceColumns.indexOf(options.sortColumn);
  if (sortIndex >= 0) {
    rows = [...rows].sort((left, right) => {
      const order = left[sortIndex].localeCompare(right[sortIndex], "zh-CN", { numeric: true });
      return options.sortDirection === "asc" ? order : -order;
    });
  }
  return { headers, rows };
}

export interface SpreadsheetImport {
  table: TableData;
  sheetNames: string[];
  activeSheet: string;
}

function normalizeHeaders(headers: string[]): string[] {
  const occurrences = new Map<string, number>();
  return headers.map((header, index) => {
    const base = header.trim() || `字段${index + 1}`;
    const count = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, count);
    return count === 1 ? base : `${base}_${count}`;
  });
}

/** 读取 CSV、XLS 或 XLSX 的首个（或指定）工作表；不会把文件发送到服务器。 */
export async function readSpreadsheetFile(file: File, sheetName?: string): Promise<SpreadsheetImport> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
  const activeSheet = sheetName && workbook.SheetNames.includes(sheetName) ? sheetName : workbook.SheetNames[0];
  if (!activeSheet) throw new Error("文件中没有可读取的工作表");
  const worksheet = workbook.Sheets[activeSheet];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: "", raw: false });
  if (rawRows.length === 0) return { table: { headers: [], rows: [] }, sheetNames: workbook.SheetNames, activeSheet };
  const width = Math.max(...rawRows.map((row) => row.length));
  const headers = normalizeHeaders(Array.from({ length: width }, (_, index) => String(rawRows[0]?.[index] ?? "")));
  const rows = rawRows.slice(1).map((row) => Array.from({ length: width }, (_, index) => String(row[index] ?? "")));
  return { table: { headers, rows }, sheetNames: workbook.SheetNames, activeSheet };
}

/** 将清洗后的表格导出成 XLSX Blob，供浏览器直接下载。 */
export async function tableToXlsxBlob(table: TableData): Promise<Blob> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([table.headers, ...table.rows]);
  XLSX.utils.book_append_sheet(workbook, worksheet, "清洗结果");
  const output = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  return new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export function tableToCsv(table: TableData, delimiter: CsvDelimiter): string {
  return serializeCsv(table, delimiter);
}
