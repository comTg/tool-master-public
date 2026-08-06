"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { serializeCsv } from "@/lib/csv-json";
import { type OcrLanguage, recognizeImageText } from "@/lib/local-ocr";
import {
  DEFAULT_MARKDOWN_OPTIONS,
  type ExtractResult,
  type MarkdownOptions,
  extractPages,
  extractTable,
  rowsToTable,
  toMarkdown,
  toPlainText,
} from "@/lib/pdf-extract";
import { renderPdfToImages } from "@/lib/pdf-image";
import { parsePageRanges } from "@/lib/pdf-split";
import { openPdfDocument } from "@/lib/pdf-thumbnail";
import { tableToXlsxBlob } from "@/lib/table-cleaner";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Copy, Download, FileText, FileUp, Info, Loader2, ScanText, ShieldCheck, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

type ExtractMode = "text" | "markdown" | "table";

const MODE_OPTIONS: { value: ExtractMode; label: string; hint: string }[] = [
  { value: "text", label: "纯文本", hint: "段落重排后的可读文本" },
  { value: "markdown", label: "Markdown", hint: "按字号推断标题与列表" },
  { value: "table", label: "表格", hint: "按列坐标聚类，尽力而为" },
];

const OCR_LANGUAGES: { value: OcrLanguage; label: string }[] = [
  { value: "chi_sim+eng", label: "中文 + 英文" },
  { value: "eng", label: "英文" },
  { value: "jpn+eng", label: "日文 + 英文" },
];

/** 扫描页 OCR 的渲染分辨率：低于 150dpi 识别率会明显下降，过高则内存吃紧。 */
const OCR_DPI = 200;
/** 单次 OCR 的页数上限，避免一次点下去跑几十分钟。 */
const OCR_PAGE_LIMIT = 20;

export default function PdfExtractPage() {
  const [file, setFile] = useState<File | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [rangeText, setRangeText] = useState("");
  const [mode, setMode] = useState<ExtractMode>("text");
  const [options, setOptions] = useState<MarkdownOptions>(DEFAULT_MARKDOWN_OPTIONS);

  const [result, setResult] = useState<ExtractResult | null>(null);
  const [working, setWorking] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [dragging, setDragging] = useState(false);

  const [tablePage, setTablePage] = useState(0);
  const [ocrLanguage, setOcrLanguage] = useState<OcrLanguage>("chi_sim+eng");
  const [ocrText, setOcrText] = useState("");
  const [ocrWorking, setOcrWorking] = useState(false);

  const ranges = useMemo(() => parsePageRanges(rangeText, totalPages || 1), [rangeText, totalPages]);
  const pageNumbers = rangeText.trim() && !ranges.error ? ranges.indices.map((index) => index + 1) : [];

  const output = useMemo(() => {
    if (!result || result.pages.length === 0) return "";
    if (mode === "markdown") return toMarkdown(result.pages, options);
    if (mode === "text") return toPlainText(result.pages, options);
    return "";
  }, [result, mode, options]);

  const tables = useMemo(() => {
    if (!result || mode !== "table") return [];
    return result.pages
      .map((page) => ({ pageNumber: page.pageNumber, rows: extractTable(page) }))
      .filter((item) => item.rows.length >= 2);
  }, [result, mode]);

  const activeTable = tables[Math.min(tablePage, Math.max(0, tables.length - 1))];

  const selectFile = async (nextFile: File) => {
    if (!/\.pdf$/i.test(nextFile.name) && nextFile.type !== "application/pdf") {
      toast.error("请选择 PDF 文件");
      return;
    }
    setFile(nextFile);
    setResult(null);
    setOcrText("");
    setRangeText("");
    setTotalPages(0);

    try {
      // 先只读页数，用于校验页码范围；随后立即释放文档句柄。
      const handle = await openPdfDocument(await nextFile.arrayBuffer());
      setTotalPages(handle.numPages);
      await handle.destroy();
    } catch {
      toast.error("无法读取该 PDF，文件可能已加密或损坏");
      setFile(null);
    }
  };

  const extract = async () => {
    if (!file || working) return;
    if (ranges.error) {
      toast.error(ranges.error);
      return;
    }

    setWorking(true);
    setResult(null);
    setOcrText("");
    setProgressText("正在解析文字层…");
    try {
      const extracted = await extractPages(await file.arrayBuffer(), {
        pageNumbers,
        onProgress: (done, total) => setProgressText(`正在解析第 ${done} / ${total} 页`),
      });
      setResult(extracted);
      setTablePage(0);
      if (extracted.textPages === 0) {
        toast.warning("这些页面没有文字层，需要走下方的 OCR 识别");
      } else if (extracted.scannedPages.length > 0) {
        toast.success(`提取完成，其中 ${extracted.scannedPages.length} 页疑似扫描件`);
      } else {
        toast.success(`提取完成，共 ${extracted.pages.length} 页`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "提取失败，请重试");
    } finally {
      setWorking(false);
      setProgressText("");
    }
  };

  /** 扫描页分支：先把页面渲染成图片，再逐页交给本地 OCR。两者都在浏览器内完成。 */
  const runOcr = async () => {
    if (!file || !result || ocrWorking) return;
    const targets = result.scannedPages.slice(0, OCR_PAGE_LIMIT);
    if (targets.length === 0) return;

    setOcrWorking(true);
    setOcrText("");
    setProgressText("正在把扫描页渲染成图片…");
    try {
      const rendered = await renderPdfToImages(await file.arrayBuffer(), {
        format: "png",
        dpi: OCR_DPI,
        pageNumbers: targets,
        onProgress: (done, total) => setProgressText(`正在渲染第 ${done} / ${total} 页`),
      });

      const parts: string[] = [];
      for (const [index, page] of rendered.entries()) {
        setProgressText(`正在识别第 ${index + 1} / ${rendered.length} 页文字`);
        const image = new File([page.blob], page.name, { type: "image/png" });
        const recognized = await recognizeImageText(image, ocrLanguage);
        parts.push(`【第 ${targets[index]} 页】\n${recognized.text}`);
        setOcrText(parts.join("\n\n"));
      }
      toast.success(`OCR 完成，识别了 ${rendered.length} 页`);
      if (result.scannedPages.length > OCR_PAGE_LIMIT) {
        toast.info(`本次只处理了前 ${OCR_PAGE_LIMIT} 页扫描页，其余请分批提取`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "OCR 失败，请重试");
    } finally {
      setOcrWorking(false);
      setProgressText("");
    }
  };

  const baseName = (file?.name ?? "文档").replace(/\.[^.]+$/, "");

  const copyText = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("已复制到剪贴板");
    } catch {
      toast.error("复制失败，请改用下载");
    }
  };

  const downloadText = (text: string, extension: string) => {
    if (!text) return;
    saveAs(new Blob([text], { type: "text/plain;charset=utf-8" }), `${baseName}-提取.${extension}`);
  };

  const downloadCsv = () => {
    if (!activeTable) return;
    const csv = serializeCsv(rowsToTable(activeTable.rows), ",");
    // 加 BOM，Excel 打开 UTF-8 CSV 才不会把中文显示成乱码。
    saveAs(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }), `${baseName}-第${activeTable.pageNumber}页.csv`);
  };

  const downloadXlsx = async () => {
    if (!activeTable) return;
    try {
      const blob = await tableToXlsxBlob(rowsToTable(activeTable.rows));
      saveAs(blob, `${baseName}-第${activeTable.pageNumber}页.xlsx`);
    } catch {
      toast.error("导出 Excel 失败，请改用 CSV");
    }
  };

  const toggleOption = (key: keyof MarkdownOptions) => (checked: boolean) =>
    setOptions((current) => ({ ...current, [key]: checked }));

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <ScanText className="size-5 sm:size-6" />
            PDF 内容提取
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            把 PDF 里的文字取出来：段落重排、Markdown 标题推断、表格转 CSV，扫描件可转 OCR，纯浏览器本地处理不上传
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-4">
          <div className="min-w-0 space-y-3 sm:space-y-4">
            {!file ? (
              <Card className="p-3 sm:p-4">
                <button
                  type="button"
                  onClick={() => document.getElementById("pdf-extract-input")?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    const dropped = event.dataTransfer.files?.[0];
                    if (dropped) void selectFile(dropped);
                  }}
                  className={cn(
                    "flex min-h-52 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <FileUp className="size-8 text-muted-foreground" />
                  <span className="text-sm font-medium">点击选择 PDF，或拖拽到这里</span>
                  <span className="text-xs text-muted-foreground">加密的 PDF 需要先解除密码才能提取</span>
                </button>
              </Card>
            ) : (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={file.name}>
                      {file.name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatFileSize(file.size)}
                      {totalPages > 0 ? ` · 共 ${totalPages} 页` : ""}
                      {result ? ` · 已提取 ${result.pages.length} 页` : ""}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFile(null);
                      setResult(null);
                      setOcrText("");
                    }}
                    disabled={working || ocrWorking}
                  >
                    重新选择
                  </Button>
                </div>
              </Card>
            )}

            {result && mode !== "table" && (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">{mode === "markdown" ? "Markdown 结果" : "纯文本结果"}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => void copyText(output)}>
                      <Copy className="size-4" />
                      复制
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => downloadText(output, mode === "markdown" ? "md" : "txt")}
                    >
                      <Download className="size-4" />
                      下载 {mode === "markdown" ? ".md" : ".txt"}
                    </Button>
                  </div>
                </div>
                <Textarea
                  value={output}
                  readOnly
                  spellCheck={false}
                  className="min-h-[24rem] w-full resize-y font-mono text-xs leading-5"
                />
                <p className="mt-2 text-[11px] text-muted-foreground">
                  共 {output.length} 字符。段落合并、页眉页脚剔除等开关在右侧，改完即时生效，无需重新解析。
                </p>
              </Card>
            )}

            {result && mode === "table" && (
              <Card className="min-w-0 p-3 sm:p-4">
                {tables.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    这些页面里没识别出结构化的表格。表格识别依赖文字的列坐标对齐，图片型表格请先走 OCR。
                  </p>
                ) : (
                  <>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">识别到表格的页：</span>
                        {tables.map((item, index) => (
                          <button
                            key={item.pageNumber}
                            type="button"
                            aria-pressed={activeTable?.pageNumber === item.pageNumber}
                            onClick={() => setTablePage(index)}
                            className={cn(
                              "min-h-7 rounded-md border px-2 text-xs tabular-nums transition-colors",
                              activeTable?.pageNumber === item.pageNumber
                                ? "border-primary bg-primary/10 text-primary"
                                : "hover:bg-muted/60",
                            )}
                          >
                            P{item.pageNumber}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" onClick={downloadCsv}>
                          <Download className="size-4" />
                          CSV
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => void downloadXlsx()}>
                          <Table2 className="size-4" />
                          Excel
                        </Button>
                      </div>
                    </div>
                    <div className="max-h-[26rem] overflow-auto rounded-md border">
                      <table className="w-full text-xs">
                        <tbody>
                          {activeTable?.rows.map((row, rowIndex) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: 表格行没有稳定 id，行序即身份。
                            <tr key={rowIndex} className={cn("border-t", rowIndex === 0 && "bg-muted/60 font-medium")}>
                              {row.map((cell, cellIndex) => (
                                // biome-ignore lint/suspicious/noArrayIndexKey: 同上，单元格以列序为身份。
                                <td key={cellIndex} className="whitespace-pre-wrap break-words border-l px-2 py-1.5">
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      表格识别是「尽力而为」：合并单元格、跨页表格、无框线排版都可能错位。导出 CSV 后可用「Excel / CSV
                      表格清洗」继续整理。
                    </p>
                  </>
                )}
              </Card>
            )}

            {result && result.scannedPages.length > 0 && (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">检测到 {result.scannedPages.length} 页疑似扫描件</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      第 {result.scannedPages.slice(0, 12).join("、")}
                      {result.scannedPages.length > 12 ? " 等" : ""} 页没有文字层，只能靠 OCR 识别。
                    </p>
                  </div>
                  <Button size="sm" onClick={() => void runOcr()} disabled={ocrWorking}>
                    {ocrWorking ? <Loader2 className="size-4 animate-spin" /> : <ScanText className="size-4" />}转 OCR
                    识别
                  </Button>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">识别语言</span>
                  {OCR_LANGUAGES.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={ocrLanguage === option.value}
                      disabled={ocrWorking}
                      onClick={() => setOcrLanguage(option.value)}
                      className={cn(
                        "min-h-8 rounded-md border px-2 text-xs transition-colors disabled:opacity-60",
                        ocrLanguage === option.value
                          ? "border-primary bg-primary/10 text-primary"
                          : "hover:bg-muted/60",
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {ocrText && (
                  <>
                    <Textarea
                      value={ocrText}
                      readOnly
                      spellCheck={false}
                      className="mt-3 min-h-[16rem] w-full resize-y font-mono text-xs leading-5"
                    />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" onClick={() => void copyText(ocrText)}>
                        <Copy className="size-4" />
                        复制 OCR 结果
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => downloadText(ocrText, "txt")}>
                        <Download className="size-4" />
                        下载 .txt
                      </Button>
                    </div>
                  </>
                )}
                <p className="mt-2 text-[11px] text-muted-foreground">
                  首次使用 OCR 会下载语言数据（约 10~20 MB）并缓存在浏览器；单次最多处理 {OCR_PAGE_LIMIT} 页。
                </p>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="pdf-range" className="text-xs">
                    页码范围（留空为全部）
                  </Label>
                  <Input
                    id="pdf-range"
                    value={rangeText}
                    placeholder={totalPages > 0 ? `如 1-3,5（共 ${totalPages} 页）` : "如 1-3,5"}
                    inputMode="numeric"
                    disabled={!file || working}
                    onChange={(event) => setRangeText(event.target.value)}
                    className="h-9"
                  />
                  {ranges.error && <p className="text-[11px] text-destructive">{ranges.error}</p>}
                </div>

                <div className="space-y-2">
                  <Label className="text-xs">提取模式</Label>
                  <div className="grid grid-cols-1 gap-2">
                    {MODE_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={mode === option.value}
                        onClick={() => setMode(option.value)}
                        className={cn(
                          "rounded-md border p-2 text-left transition-colors",
                          mode === option.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        <span className="block text-xs font-medium">{option.label}</span>
                        <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{option.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {mode !== "table" && (
                  <div className="space-y-3">
                    <Label className="text-xs">重排选项</Label>
                    {(
                      [
                        ["mergeSoftWrap", "合并软换行（推荐，中文必开）"],
                        ["removeRunningHeads", "剔除页眉页脚"],
                        ["pageSeparator", "标注页码分隔"],
                      ] as [keyof MarkdownOptions, string][]
                    ).map(([key, label]) => (
                      <div key={key} className="flex items-center justify-between gap-2">
                        <Label htmlFor={`opt-${key}`} className="text-xs font-normal text-muted-foreground">
                          {label}
                        </Label>
                        <Switch id={`opt-${key}`} checked={Boolean(options[key])} onCheckedChange={toggleOption(key)} />
                      </div>
                    ))}
                    {mode === "markdown" && (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="opt-headings" className="text-xs font-normal text-muted-foreground">
                            按字号推断标题层级
                          </Label>
                          <Switch
                            id="opt-headings"
                            checked={options.detectHeadings}
                            onCheckedChange={toggleOption("detectHeadings")}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="opt-lists" className="text-xs font-normal text-muted-foreground">
                            识别列表符号
                          </Label>
                          <Switch
                            id="opt-lists"
                            checked={options.detectLists}
                            onCheckedChange={toggleOption("detectLists")}
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}

                <Button className="h-10 w-full" onClick={() => void extract()} disabled={!file || working}>
                  {working ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
                  {working ? "提取中…" : "开始提取"}
                </Button>
                {(working || ocrWorking) && progressText && (
                  <p className="text-center text-[11px] text-muted-foreground">{progressText}</p>
                )}
              </div>
            </Card>

            <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
              <div className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <p>PDF 只在当前浏览器中解析，逐页处理逐页释放，不会上传到服务器。</p>
              </div>
              <div className="mt-2 flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                <p>
                  文字提取依赖 PDF 自带的文字层。没有文字层的扫描件会被自动识别出来，可在左侧转
                  OCR；识别结果的准确度取决于扫描质量。
                </p>
              </div>
            </Card>
          </div>
        </div>

        <input
          id="pdf-extract-input"
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) void selectFile(selected);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
