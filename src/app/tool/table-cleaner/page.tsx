"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import type { TableData } from "@/lib/csv-json";
import {
  type TableCleanOptions,
  type TableSortDirection,
  cleanTable,
  readSpreadsheetFile,
  tableToCsv,
  tableToXlsxBlob,
} from "@/lib/table-cleaner";
import { saveAs } from "file-saver";
import { Download, FileSpreadsheet, FileUp, Loader2, TableProperties, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const EMPTY_TABLE: TableData = { headers: [], rows: [] };

function PreviewTable({ table }: { table: TableData }) {
  if (table.headers.length === 0)
    return (
      <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
        导入表格后在这里预览清洗结果
      </div>
    );
  const visibleRows = table.rows.slice(0, 100);
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="min-w-full text-left text-xs sm:text-sm">
        <thead className="bg-muted/70">
          <tr>
            {table.headers.map((header) => (
              <th key={header} className="whitespace-nowrap px-3 py-2 font-medium">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row) => (
            <tr key={JSON.stringify(row)} className="border-t">
              {row.map((value, index) => (
                <td key={table.headers[index]} className="max-w-56 px-3 py-2 break-words">
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.rows.length > visibleRows.length && (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">仅预览前 100 行，完整数据可正常导出。</p>
      )}
    </div>
  );
}

export default function TableCleanerPage() {
  const [source, setSource] = useState<TableData>(EMPTY_TABLE);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [activeSheet, setActiveSheet] = useState("");
  const [options, setOptions] = useState<TableCleanOptions>({
    selectedColumns: [],
    trimCells: true,
    removeEmptyRows: true,
    removeDuplicateRows: false,
    sortColumn: null,
    sortDirection: "asc",
  });
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const cleaned = useMemo(() => cleanTable(source, options), [source, options]);

  const applyImported = async (file: File, sheetName?: string) => {
    setLoading(true);
    try {
      const imported = await readSpreadsheetFile(file, sheetName);
      setSourceFile(file);
      setSource(imported.table);
      setSheetNames(imported.sheetNames);
      setActiveSheet(imported.activeSheet);
      setOptions({
        selectedColumns: imported.table.headers.map((_, index) => index),
        trimCells: true,
        removeEmptyRows: true,
        removeDuplicateRows: false,
        sortColumn: null,
        sortDirection: "asc",
      });
      toast.success(
        `已读取 ${imported.activeSheet}：${imported.table.rows.length} 行、${imported.table.headers.length} 列`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "文件读取失败");
    } finally {
      setLoading(false);
    }
  };

  const toggleColumn = (index: number, checked: boolean) =>
    setOptions((current) => ({
      ...current,
      selectedColumns: checked
        ? [...current.selectedColumns, index].sort((left, right) => left - right)
        : current.selectedColumns.filter((item) => item !== index),
    }));
  const toggleAll = (checked: boolean) =>
    setOptions((current) => ({ ...current, selectedColumns: checked ? source.headers.map((_, index) => index) : [] }));
  const exportCsv = () =>
    saveAs(new Blob(["\uFEFF", tableToCsv(cleaned, ",")], { type: "text/csv;charset=utf-8" }), "表格清洗结果.csv");
  const exportXlsx = async () => {
    try {
      saveAs(await tableToXlsxBlob(cleaned), "表格清洗结果.xlsx");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Excel 导出失败");
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <TableProperties className="size-5 sm:size-6" />
            Excel / CSV 表格清洗
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            本地筛选列、去空行、去重、排序，读取和导出均不上传文件
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <label
            htmlFor="table-file-input"
            className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-3 text-center hover:bg-muted/50"
          >
            <FileUp className="size-7 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">选择 CSV、XLS 或 XLSX 文件</p>
            <p className="text-xs text-muted-foreground">默认把首行作为字段名；Excel 支持切换工作表</p>
          </label>
          <input
            ref={inputRef}
            id="table-file-input"
            type="file"
            accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void applyImported(file);
              event.target.value = "";
            }}
          />
          {sourceFile && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <FileSpreadsheet className="size-4 shrink-0" />
                <span className="truncate">{sourceFile.name}</span>
              </span>
              {sheetNames.length > 1 && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  工作表
                  <select
                    value={activeSheet}
                    disabled={loading}
                    onChange={(event) => sourceFile && void applyImported(sourceFile, event.target.value)}
                    className="h-8 rounded-md border bg-transparent px-2 text-sm text-foreground"
                  >
                    {sheetNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
        </Card>

        {source.headers.length > 0 && (
          <>
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,320px)_1fr]">
              <Card className="p-3 sm:p-4">
                <h2 className="mb-3 text-sm font-semibold">清洗规则</h2>
                <div className="space-y-3">
                  <div className="flex min-h-9 items-center gap-2 text-sm">
                    <Checkbox
                      id="trim-cells"
                      checked={options.trimCells}
                      onCheckedChange={(checked) =>
                        setOptions((current) => ({ ...current, trimCells: checked === true }))
                      }
                    />
                    <label htmlFor="trim-cells" className="cursor-pointer">
                      去除单元格首尾空格
                    </label>
                  </div>
                  <div className="flex min-h-9 items-center gap-2 text-sm">
                    <Checkbox
                      id="remove-empty-rows"
                      checked={options.removeEmptyRows}
                      onCheckedChange={(checked) =>
                        setOptions((current) => ({ ...current, removeEmptyRows: checked === true }))
                      }
                    />
                    <label htmlFor="remove-empty-rows" className="cursor-pointer">
                      删除全空行
                    </label>
                  </div>
                  <div className="flex min-h-9 items-center gap-2 text-sm">
                    <Checkbox
                      id="remove-duplicate-rows"
                      checked={options.removeDuplicateRows}
                      onCheckedChange={(checked) =>
                        setOptions((current) => ({ ...current, removeDuplicateRows: checked === true }))
                      }
                    />
                    <label htmlFor="remove-duplicate-rows" className="cursor-pointer">
                      删除完全重复的行
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-xs text-muted-foreground">
                      排序列
                      <select
                        value={options.sortColumn ?? ""}
                        onChange={(event) =>
                          setOptions((current) => ({
                            ...current,
                            sortColumn: event.target.value === "" ? null : Number(event.target.value),
                          }))
                        }
                        className="flex h-9 w-full rounded-md border bg-transparent px-2 text-sm text-foreground"
                      >
                        <option value="">不排序</option>
                        {source.headers.map((header, index) => (
                          <option key={header} value={index}>
                            {header}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs text-muted-foreground">
                      顺序
                      <select
                        value={options.sortDirection}
                        onChange={(event) =>
                          setOptions((current) => ({
                            ...current,
                            sortDirection: event.target.value as TableSortDirection,
                          }))
                        }
                        disabled={options.sortColumn === null}
                        className="flex h-9 w-full rounded-md border bg-transparent px-2 text-sm text-foreground"
                      >
                        <option value="asc">升序</option>
                        <option value="desc">降序</option>
                      </select>
                    </label>
                  </div>
                </div>
              </Card>
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">保留列</h2>
                  <div className="flex min-h-9 items-center gap-2 text-sm">
                    <Checkbox
                      id="select-all-columns"
                      checked={options.selectedColumns.length === source.headers.length}
                      onCheckedChange={(checked) => toggleAll(checked === true)}
                    />
                    <label htmlFor="select-all-columns" className="cursor-pointer">
                      全选
                    </label>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {source.headers.map((header, index) => (
                    <div
                      key={header}
                      className="flex min-h-9 min-w-0 items-center gap-2 rounded-md border px-2 text-sm"
                    >
                      <Checkbox
                        id={`column-${header}`}
                        checked={options.selectedColumns.includes(index)}
                        onCheckedChange={(checked) => toggleColumn(index, checked === true)}
                      />
                      <label htmlFor={`column-${header}`} className="truncate cursor-pointer">
                        {header}
                      </label>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
            <Card className="min-w-0 p-3 sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">清洗结果预览</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {cleaned.rows.length} 行 · {cleaned.headers.length} 列
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={exportCsv} disabled={cleaned.headers.length === 0}>
                    <Download className="size-4" />
                    CSV
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void exportXlsx()}
                    disabled={cleaned.headers.length === 0 || loading}
                  >
                    {loading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}导出 Excel
                  </Button>
                </div>
              </div>
              <PreviewTable table={cleaned} />
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
