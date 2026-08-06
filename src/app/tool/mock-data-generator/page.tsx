"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ENUM_PRESETS,
  FIELD_TYPES,
  type FieldSpec,
  type FieldType,
  type MockRow,
  createDefaultFields,
  createField,
  generateRows,
  toCsv,
  toJson,
  toSqlInsert,
  toXlsxBlob,
} from "@/lib/mock-data";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import { AlertTriangle, ChevronDown, ChevronUp, Copy, Download, Info, Plus, Table, Trash2, Wand2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

/** 预览只渲染前若干行，导出仍是全量——上万行全渲染会把页面卡住。 */
const PREVIEW_ROWS = 20;
const MAX_ROWS = 20_000;

type ExportFormat = "json" | "csv" | "sql" | "xlsx";

export default function MockDataGeneratorPage() {
  const [fields, setFields] = useState<FieldSpec[]>(() => createDefaultFields());
  const [count, setCount] = useState(20);
  const [tableName, setTableName] = useState("mock_table");
  const [rows, setRows] = useState<MockRow[]>([]);
  const [format, setFormat] = useState<ExportFormat>("json");

  const duplicateNames = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const field of fields) {
      const name = field.name.trim();
      if (!name) continue;
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    return [...duplicates];
  }, [fields]);

  const validFields = fields.filter((field) => field.name.trim().length > 0);

  const preview = useMemo(() => {
    if (format === "csv") return toCsv(rows, validFields);
    if (format === "sql") return toSqlInsert(rows, validFields, tableName);
    if (format === "xlsx") return "";
    return toJson(rows);
    // validFields 由 fields 派生，因此依赖 fields 即可
  }, [rows, format, tableName, validFields]);

  const updateField = (id: string, patch: Partial<FieldSpec>) => {
    setFields((current) => current.map((field) => (field.id === id ? { ...field, ...patch } : field)));
  };

  const moveField = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= fields.length) return;
    setFields((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const generate = () => {
    if (validFields.length === 0) {
      toast.error("请至少配置一个有名字的字段");
      return;
    }
    if (duplicateNames.length > 0) {
      toast.error(`字段名重复：${duplicateNames.join("、")}`);
      return;
    }
    const total = Math.max(1, Math.min(MAX_ROWS, Math.floor(count) || 1));
    setRows(generateRows(validFields, total));
    toast.success(`已生成 ${total} 行数据`);
  };

  const download = async () => {
    if (rows.length === 0) {
      toast.error("请先生成数据");
      return;
    }
    if (format === "xlsx") {
      try {
        saveAs(await toXlsxBlob(rows, validFields), `${tableName || "mock"}.xlsx`);
      } catch {
        toast.error("导出 Excel 失败，请改用 CSV");
      }
      return;
    }
    const extension = format === "sql" ? "sql" : format;
    const mime = format === "csv" ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8";
    // CSV 加 BOM，Excel 打开中文才不会乱码
    const body = format === "csv" ? `﻿${preview}` : preview;
    saveAs(new Blob([body], { type: mime }), `${tableName || "mock"}.${extension}`);
  };

  const copyOutput = async () => {
    if (!preview) return;
    try {
      await navigator.clipboard.writeText(preview);
      toast.success("已复制");
    } catch {
      toast.error("复制失败，请改用下载");
    }
  };

  const previewRows = rows.slice(0, PREVIEW_ROWS);

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Table className="size-5 sm:size-6" />
            Mock 测试数据生成
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            自定义字段生成中文测试数据（身份证含正确校验位），导出 JSON / CSV / Excel / SQL，纯浏览器本地生成不上传
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,420px)_1fr] lg:gap-4">
          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <Label>字段配置</Label>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setFields(createDefaultFields())}>
                    默认字段
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setFields((current) => [...current, createField("name", `field_${current.length + 1}`)])
                    }
                  >
                    <Plus className="size-4" />
                    添加
                  </Button>
                </div>
              </div>

              <div className="space-y-3">
                {fields.map((field, index) => {
                  const meta = FIELD_TYPES[field.type];
                  return (
                    <div key={field.id} className="min-w-0 rounded-md border p-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          value={field.name}
                          placeholder="字段名"
                          onChange={(event) => updateField(field.id, { name: event.target.value })}
                          className="h-9 min-w-0 flex-1 font-mono text-xs"
                        />
                        <select
                          value={field.type}
                          onChange={(event) => {
                            const nextType = event.target.value as FieldType;
                            // 换类型时用 createField 重置参数，避免留下上一个类型的无效配置
                            const replacement = createField(nextType, field.name);
                            updateField(field.id, { ...replacement, id: field.id, name: field.name });
                          }}
                          className="h-9 min-w-0 shrink-0 rounded-md border border-input bg-background px-2 text-xs"
                        >
                          {(Object.keys(FIELD_TYPES) as FieldType[]).map((option) => (
                            <option key={option} value={option}>
                              {FIELD_TYPES[option].label}
                            </option>
                          ))}
                        </select>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            aria-label="上移"
                            onClick={() => moveField(index, -1)}
                            className="rounded border p-1.5 hover:bg-muted/60"
                          >
                            <ChevronUp className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="下移"
                            onClick={() => moveField(index, 1)}
                            className="rounded border p-1.5 hover:bg-muted/60"
                          >
                            <ChevronDown className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="删除字段"
                            onClick={() => setFields((current) => current.filter((item) => item.id !== field.id))}
                            className="rounded border p-1.5 text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">{meta.hint}</p>

                      {meta.params.includes("range") && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <span className="text-[11px] text-muted-foreground">
                            {field.type === "autoId" ? "起始值" : "区间"}
                          </span>
                          <Input
                            value={String(field.min ?? 0)}
                            inputMode="decimal"
                            onChange={(event) => updateField(field.id, { min: Number(event.target.value) || 0 })}
                            className="h-8 w-20 tabular-nums"
                          />
                          {field.type !== "autoId" && (
                            <>
                              <span className="text-[11px] text-muted-foreground">~</span>
                              <Input
                                value={String(field.max ?? 100)}
                                inputMode="decimal"
                                onChange={(event) => updateField(field.id, { max: Number(event.target.value) || 0 })}
                                className="h-8 w-20 tabular-nums"
                              />
                            </>
                          )}
                          {meta.params.includes("decimals") && (
                            <>
                              <span className="text-[11px] text-muted-foreground">小数位</span>
                              <Input
                                value={String(field.decimals ?? 2)}
                                inputMode="numeric"
                                onChange={(event) =>
                                  updateField(field.id, {
                                    decimals: Math.max(0, Math.min(8, Number(event.target.value) || 0)),
                                  })
                                }
                                className="h-8 w-16 tabular-nums"
                              />
                            </>
                          )}
                        </div>
                      )}

                      {meta.params.includes("dateRange") && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <Input
                            type="date"
                            value={field.startDate ?? ""}
                            onChange={(event) => updateField(field.id, { startDate: event.target.value })}
                            className="h-8 w-36 text-xs"
                          />
                          <span className="text-[11px] text-muted-foreground">~</span>
                          <Input
                            type="date"
                            value={field.endDate ?? ""}
                            onChange={(event) => updateField(field.id, { endDate: event.target.value })}
                            className="h-8 w-36 text-xs"
                          />
                        </div>
                      )}

                      {meta.params.includes("enum") && (
                        <div className="mt-2 space-y-1.5">
                          <Textarea
                            value={(field.options ?? []).join("\n")}
                            spellCheck={false}
                            placeholder="每行一个候选值"
                            onChange={(event) =>
                              updateField(field.id, {
                                options: event.target.value
                                  .split("\n")
                                  .map((line) => line.trim())
                                  .filter(Boolean),
                              })
                            }
                            className="min-h-[4.5rem] w-full resize-y text-xs leading-5"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {ENUM_PRESETS.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => updateField(field.id, { options: [...preset.options] })}
                                className="min-h-7 rounded border px-2 text-[11px] hover:bg-muted/60"
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">空值比例</span>
                        <Input
                          value={String(Math.round((field.nullRate ?? 0) * 100))}
                          inputMode="numeric"
                          onChange={(event) =>
                            updateField(field.id, {
                              nullRate: Math.max(0, Math.min(100, Number(event.target.value) || 0)) / 100,
                            })
                          }
                          className="h-8 w-16 tabular-nums"
                        />
                        <span className="text-[11px] text-muted-foreground">%</span>
                      </div>
                    </div>
                  );
                })}
                {fields.length === 0 && (
                  <p className="py-6 text-center text-xs text-muted-foreground">还没有字段，点「添加」开始配置</p>
                )}
              </div>

              {duplicateNames.length > 0 && (
                <div className="mt-3 flex gap-2 rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <p>字段名重复：{duplicateNames.join("、")}，请改成唯一名称</p>
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3">
                <div className="space-y-1.5">
                  <Label htmlFor="row-count" className="text-xs">
                    行数
                  </Label>
                  <Input
                    id="row-count"
                    value={String(count)}
                    inputMode="numeric"
                    onChange={(event) => setCount(Number(event.target.value) || 0)}
                    className="h-9 w-24 tabular-nums"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label htmlFor="table-name" className="text-xs">
                    表名（SQL / 文件名）
                  </Label>
                  <Input
                    id="table-name"
                    value={tableName}
                    onChange={(event) => setTableName(event.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <Button className="h-9" onClick={generate}>
                  <Wand2 className="size-4" />
                  生成
                </Button>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">单次最多 {MAX_ROWS} 行。</p>
            </Card>
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="min-w-0 p-3 sm:p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  数据预览
                  {rows.length > 0 && (
                    <span className="ml-1 text-xs font-normal text-muted-foreground">
                      （前 {Math.min(PREVIEW_ROWS, rows.length)} / {rows.length} 行）
                    </span>
                  )}
                </p>
              </div>
              {rows.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">配置好字段后点「生成」查看数据</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/60 text-muted-foreground">
                      <tr>
                        {validFields.map((field) => (
                          <th key={field.id} className="whitespace-nowrap px-2 py-2 text-left font-medium">
                            {field.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows.map((row, rowIndex) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: 生成的数据没有稳定 id，行序即身份。
                        <tr key={rowIndex} className="border-t">
                          {validFields.map((field) => (
                            <td key={field.id} className="whitespace-nowrap px-2 py-1.5">
                              {row[field.name] === null ? (
                                <span className="text-muted-foreground">null</span>
                              ) : (
                                String(row[field.name])
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card className="min-w-0 p-3 sm:p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  {(["json", "csv", "sql", "xlsx"] as ExportFormat[]).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={format === option}
                      onClick={() => setFormat(option)}
                      className={cn(
                        "min-h-8 rounded-md border px-3 text-xs uppercase transition-colors",
                        format === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      {option === "sql" ? "SQL INSERT" : option === "xlsx" ? "Excel" : option.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {format !== "xlsx" && (
                    <Button variant="outline" size="sm" disabled={!preview} onClick={() => void copyOutput()}>
                      <Copy className="size-4" />
                      复制
                    </Button>
                  )}
                  <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={() => void download()}>
                    <Download className="size-4" />
                    下载
                  </Button>
                </div>
              </div>
              {format === "xlsx" ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  Excel 为二进制格式，点「下载」直接导出。
                </p>
              ) : (
                <Textarea
                  value={preview}
                  readOnly
                  spellCheck={false}
                  placeholder="生成后这里显示可直接复制的文本"
                  className="min-h-[16rem] w-full resize-y font-mono text-xs leading-5"
                />
              )}
            </Card>

            <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
              <div className="flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                <p>
                  生成的均为<strong>随机虚构数据</strong>
                  ，姓名、手机号、身份证号不对应任何真实个人，仅供开发联调与压测使用。
                </p>
              </div>
              <p className="mt-2 rounded-md bg-muted/60 p-2">
                身份证号按 GB 11643（ISO 7064 MOD
                11-2）计算校验位，因此能通过常见的格式校验；地区码取自内置行政区划词表。
              </p>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
