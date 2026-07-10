"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  type CsvDelimiter,
  type TableData,
  csvRowsToRecords,
  jsonToTable,
  parseCsv,
  serializeCsv,
} from "@/lib/csv-json";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import { ArrowLeftRight, Copy, Download, FileJson, FileUp, RotateCcw, Table } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Direction = "csv-json" | "json-csv";

const EXAMPLE_CSV = '姓名,城市,备注\n张三,上海,"含逗号的备注, 会自动转义"\n李四,北京,第二行';
const EXAMPLE_JSON =
  '[\n  { "姓名": "张三", "城市": "上海", "已订阅": true },\n  { "姓名": "李四", "城市": "北京", "已订阅": false }\n]';

function delimiterLabel(delimiter: CsvDelimiter): string {
  return delimiter === "\t" ? "制表符" : delimiter === ";" ? "分号" : "逗号";
}

function PreviewTable({ table }: { table: TableData | null }) {
  if (!table || table.headers.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground">输入数据后会在这里显示表格预览</p>;
  }
  const shownRows = table.rows.slice(0, 100);
  const rowOccurrences = new Map<string, number>();
  const previewRows = shownRows.map((row) => {
    const content = row.join("\u0001");
    const occurrence = (rowOccurrences.get(content) || 0) + 1;
    rowOccurrences.set(content, occurrence);
    return { row, key: `${content}\u0002${occurrence}` };
  });
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-max text-left text-xs sm:text-sm">
        <thead className="bg-muted/60">
          <tr>
            {table.headers.map((header) => (
              <th key={header} className="whitespace-nowrap border-b px-3 py-2 font-medium">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {previewRows.map(({ row, key }) => (
            <tr key={key} className="border-b last:border-0">
              {table.headers.map((header) => (
                <td key={header} className="max-w-64 px-3 py-2 align-top break-words">
                  {row[table.headers.indexOf(header)]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.rows.length > shownRows.length && (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
          为保证流畅性，仅预览前 100 行；共 {table.rows.length} 行。
        </p>
      )}
    </div>
  );
}

export default function CsvJsonConverterPage() {
  const [direction, setDirection] = useState<Direction>("csv-json");
  const [csvText, setCsvText] = useState("");
  const [jsonText, setJsonText] = useState("");
  const [delimiter, setDelimiter] = useState<CsvDelimiter>(",");
  const [hasHeader, setHasHeader] = useState(true);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const csvResult = useMemo(() => {
    try {
      const parsed = csvRowsToRecords(parseCsv(csvText, delimiter), hasHeader);
      return { output: `${JSON.stringify(parsed.records, null, 2)}\n`, table: parsed.table, error: "" };
    } catch (error) {
      return { output: "", table: null, error: (error as Error).message };
    }
  }, [csvText, delimiter, hasHeader]);

  const jsonResult = useMemo(() => {
    if (!jsonText.trim()) return { output: "", table: null, error: "" };
    try {
      const table = jsonToTable(jsonText);
      return { output: serializeCsv(table, delimiter), table, error: "" };
    } catch (error) {
      return { output: "", table: null, error: (error as Error).message };
    }
  }, [jsonText, delimiter]);

  const activeResult = direction === "csv-json" ? csvResult : jsonResult;
  const outputLabel = direction === "csv-json" ? "JSON 输出" : `CSV 输出（${delimiterLabel(delimiter)}分隔）`;

  const copyOutput = async () => {
    if (!activeResult.output) return;
    try {
      await navigator.clipboard.writeText(activeResult.output);
      toast.success("已复制到剪贴板");
    } catch {
      toast.error("复制失败，请手动选择文本复制");
    }
  };

  const downloadOutput = () => {
    if (!activeResult.output) return;
    const isJson = direction === "csv-json";
    saveAs(
      new Blob([activeResult.output], { type: isJson ? "application/json;charset=utf-8" : "text/csv;charset=utf-8" }),
      `转换结果.${isJson ? "json" : "csv"}`,
    );
  };

  const importFile = async (file: File) => {
    try {
      const content = await file.text();
      if (file.name.toLowerCase().endsWith(".json") || file.type.includes("json")) {
        setDirection("json-csv");
        setJsonText(content);
      } else {
        setDirection("csv-json");
        setCsvText(content);
      }
      toast.success(`已读取 ${file.name}`);
    } catch {
      toast.error("文件读取失败，请重试");
    }
  };

  const reset = () => {
    setCsvText("");
    setJsonText("");
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="shrink-0 text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <ArrowLeftRight className="size-5 sm:size-6" />
            CSV / JSON 转换
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            CSV 与 JSON 双向转换、表格预览与导出，所有数据仅在浏览器本地处理
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const file = event.dataTransfer.files?.[0];
              if (file) void importFile(file);
            }}
            className={cn(
              "flex cursor-pointer flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-3 text-center transition-colors",
              dragging ? "border-primary bg-primary/5" : "hover:bg-muted/50",
            )}
          >
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <FileUp className="size-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">导入 CSV、TXT 或 JSON 文件，也可以拖拽到这里</span>
            </button>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.txt,.json,text/csv,application/json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importFile(file);
                event.target.value = "";
              }}
            />
          </div>
        </Card>

        <Tabs value={direction} onValueChange={(value) => setDirection(value as Direction)} className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="csv-json" className="flex-1 sm:flex-none">
                <Table className="size-4" />
                CSV → JSON
              </TabsTrigger>
              <TabsTrigger value="json-csv" className="flex-1 sm:flex-none">
                <FileJson className="size-4" />
                JSON → CSV
              </TabsTrigger>
            </TabsList>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={reset}>
                <RotateCcw className="size-4" />
                清空
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => (direction === "csv-json" ? setCsvText(EXAMPLE_CSV) : setJsonText(EXAMPLE_JSON))}
              >
                示例数据
              </Button>
            </div>
          </div>

          <TabsContent value="csv-json" className="mt-3 sm:mt-4">
            <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
              <Card className="p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="csv-source">CSV 输入</Label>
                  <span className="text-xs text-muted-foreground">支持带引号的逗号、换行与双引号</span>
                </div>
                <textarea
                  id="csv-source"
                  value={csvText}
                  onChange={(event) => setCsvText(event.target.value)}
                  placeholder="姓名,城市\n张三,上海"
                  spellCheck={false}
                  className="min-h-72 w-full resize-y rounded-md border bg-transparent p-3 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:text-sm"
                />
              </Card>
              <Card className="p-3 sm:p-4">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="csv-delimiter">分隔符</Label>
                    <select
                      id="csv-delimiter"
                      value={delimiter}
                      onChange={(event) => setDelimiter(event.target.value as CsvDelimiter)}
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                    >
                      <option value=",">逗号 (,)</option>
                      <option value=";">分号 (;)</option>
                      <option value="\t">制表符 (Tab)</option>
                    </select>
                  </div>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={hasHeader}
                      onChange={(event) => setHasHeader(event.target.checked)}
                      className="size-4"
                    />
                    首行作为字段名
                  </label>
                  <p className="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                    空白字段名会自动命名为“字段1”；重复字段名会自动加后缀，避免 JSON 键冲突。
                  </p>
                </div>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="json-csv" className="mt-3 sm:mt-4">
            <Card className="p-3 sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="json-source">JSON 输入</Label>
                <span className="text-xs text-muted-foreground">支持单个对象或对象数组</span>
              </div>
              <textarea
                id="json-source"
                value={jsonText}
                onChange={(event) => setJsonText(event.target.value)}
                placeholder='[{ "姓名": "张三", "城市": "上海" }]'
                spellCheck={false}
                className="min-h-72 w-full resize-y rounded-md border bg-transparent p-3 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:text-sm"
              />
            </Card>
          </TabsContent>
        </Tabs>

        <div className="grid min-w-0 grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="converted-output">{outputLabel}</Label>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => void copyOutput()} disabled={!activeResult.output}>
                  <Copy className="size-4" />
                  复制
                </Button>
                <Button size="sm" onClick={downloadOutput} disabled={!activeResult.output}>
                  <Download className="size-4" />
                  下载
                </Button>
              </div>
            </div>
            {activeResult.error ? (
              <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                {activeResult.error}
              </p>
            ) : (
              <textarea
                id="converted-output"
                readOnly
                value={activeResult.output}
                placeholder="转换结果会显示在这里"
                className="min-h-72 w-full resize-y rounded-md border bg-muted/30 p-3 font-mono text-xs outline-none sm:text-sm"
              />
            )}
          </Card>
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-sm font-medium">表格预览</p>
              {activeResult.table && (
                <span className="text-xs text-muted-foreground">
                  {activeResult.table.rows.length} 行 · {activeResult.table.headers.length} 列
                </span>
              )}
            </div>
            <PreviewTable table={activeResult.table} />
          </Card>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          提示：JSON 中的嵌套对象或数组会保留为单元格中的 JSON 文本，转换过程不会联网或上传数据。
        </p>
      </div>
    </div>
  );
}
