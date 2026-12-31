import { type CsvDelimiter, type TableData, serializeCsv } from "@/lib/csv-json";
import { decodeText } from "@/lib/text-encoding";
import type { CellObject, WorkSheet } from "xlsx";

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

/**
 * 是否为二进制工作簿：xlsx / xlsb 是 ZIP，xls 是 OLE 复合文档，更老的 xls 直接以 BIFF 记录开头。
 * 看内容而不看扩展名：很多系统导出的「.xls」其实是 CSV 或 HTML 表格。
 */
function isBinaryWorkbook(bytes: Uint8Array): boolean {
  const [first, second] = bytes;
  return (
    (first === 0x50 && second === 0x4b) ||
    (first === 0xd0 && second === 0xcf) ||
    (first === 0x09 && [0x00, 0x02, 0x04, 0x08].includes(second))
  );
}

/** 数字的完整写法：整数逐位写出，小数按 Excel 的 15 位有效数字收敛（0.1+0.2 显示 0.3）。 */
function plainNumber(value: number): string {
  return String(Number.isInteger(value) ? value : Number(value.toPrecision(15)));
}

/**
 * 把会丢信息的显示文本换成完整写法。SheetJS 的显示文本模仿 Excel 窄列里的样子：
 * 12 位以上的订单号变成 2.02401E+14，日期变成月在前的 1/5/24，导出后就找不回来了。
 * 其余格式（千分位、百分比、2024年1月5日 等）是用户自己设的，照原样保留。
 */
function restoreLossyText(XLSX: typeof import("xlsx"), worksheet: WorkSheet, date1904: boolean) {
  for (const [address, cell] of Object.entries(worksheet) as [string, CellObject][]) {
    if (address.startsWith("!") || cell.t !== "n" || typeof cell.v !== "number") continue;
    const format = String(cell.z ?? "General");
    if (format === "General" || /^0(\.0+)?E\+0+$/i.test(format)) cell.w = plainNumber(cell.v);
    // 这两个是跟随系统区域的内置日期格式，SheetJS 固定按美式输出
    else if (format === "m/d/yy") cell.w = XLSX.SSF.format("yyyy-mm-dd", cell.v, { date1904 });
    else if (format === "m/d/yy h:mm") cell.w = XLSX.SSF.format("yyyy-mm-dd hh:mm", cell.v, { date1904 });
  }
}

/** 读取 CSV、XLS 或 XLSX 的首个（或指定）工作表；不会把文件发送到服务器。 */
export async function readSpreadsheetFile(file: File, sheetName?: string): Promise<SpreadsheetImport> {
  const XLSX = await import("xlsx");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const workbook = isBinaryWorkbook(bytes)
    ? XLSX.read(bytes, { type: "array", cellNF: true })
    : // raw：纯文本没有单元格类型，不要去猜，否则「1-2」会变成日期
      XLSX.read(decodeText(bytes).text, { type: "string", raw: true });
  const activeSheet = sheetName && workbook.SheetNames.includes(sheetName) ? sheetName : workbook.SheetNames[0];
  if (!activeSheet) throw new Error("文件中没有可读取的工作表");
  const worksheet = workbook.Sheets[activeSheet];
  restoreLossyText(XLSX, worksheet, workbook.Workbook?.WBProps?.date1904 === true);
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
