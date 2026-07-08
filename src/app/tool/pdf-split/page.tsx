"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { saveAs } from "file-saver";
import JSZip from "jszip";
import { toast } from "sonner";
import { FileUp, Loader2, Lock, Scissors } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PdfPageGrid } from "@/components/tool/pdf-split/PdfPageGrid";
import { readPdfMeta } from "@/lib/pdf-merge";
import { openPdfDocument, type PdfDocumentHandle } from "@/lib/pdf-thumbnail";
import {
  extractPages,
  parsePageRanges,
  splitBySegments,
  splitEveryNPages,
  splitPagesSeparately,
  type NamedPdf,
} from "@/lib/pdf-split";
import { formatFileSize } from "@/lib/utils";

// 拆成过多文件时提示确认，避免误触导致长时间卡顿 / 内存暴涨。
const CONFIRM_FILE_THRESHOLD = 200;

function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

export default function PdfSplitPage() {
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [encrypted, setEncrypted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [handle, setHandle] = useState<PdfDocumentHandle | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [rangeText, setRangeText] = useState("");
  const [chunkSize, setChunkSize] = useState(1);
  const [working, setWorking] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const handleRef = useRef<PdfDocumentHandle | null>(null);

  const destroyHandle = useCallback(() => {
    if (handleRef.current) {
      void handleRef.current.destroy();
      handleRef.current = null;
    }
  }, []);

  useEffect(() => destroyHandle, [destroyHandle]);

  const baseName = useMemo(() => (file ? file.name.replace(/\.pdf$/i, "") : "document"), [file]);

  const resetState = useCallback(() => {
    destroyHandle();
    setHandle(null);
    setSelected(new Set());
    setRangeText("");
    setChunkSize(1);
    setError(null);
  }, [destroyHandle]);

  const handleUpload = useCallback(
    async (uploaded: File) => {
      if (!isPdfFile(uploaded)) {
        toast.error("请选择 PDF 文件");
        return;
      }

      resetState();
      setLoading(true);
      setFile(uploaded);
      setPageCount(0);
      setEncrypted(false);

      let buffer: ArrayBuffer;
      try {
        buffer = await uploaded.arrayBuffer();
      } catch {
        setError("文件读取失败，请重试");
        setLoading(false);
        return;
      }

      try {
        const meta = await readPdfMeta(buffer);
        setPageCount(meta.pageCount);
        setEncrypted(meta.encrypted);
        if (meta.encrypted) {
          setLoading(false);
          return; // 加密文件不提供拆分 UI
        }
      } catch {
        setError("无法解析该 PDF（可能已损坏或带打开密码）");
        setLoading(false);
        return;
      }

      // 打开 pdfjs 文档句柄用于页面网格缩略图，尽力而为：失败则仅隐藏可视化选择。
      try {
        const opened = await openPdfDocument(buffer.slice(0));
        handleRef.current = opened;
        setHandle(opened);
      } catch {
        // 忽略：按范围/批量拆分仍可用
      } finally {
        setLoading(false);
      }
    },
    [resetState],
  );

  const onFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const uploaded = event.target.files?.[0];
      if (uploaded) {
        void handleUpload(uploaded);
      }
      event.target.value = "";
    },
    [handleUpload],
  );

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setIsDragging(false);
      const uploaded = event.dataTransfer.files?.[0];
      if (uploaded) {
        void handleUpload(uploaded);
      }
    },
    [handleUpload],
  );

  const clearAll = useCallback(() => {
    resetState();
    setFile(null);
    setPageCount(0);
    setEncrypted(false);
  }, [resetState]);

  const togglePage = useCallback((index: number) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelected(new Set(Array.from({ length: pageCount }, (_, index) => index)));
  }, [pageCount]);

  const invertSelection = useCallback(() => {
    setSelected((previous) => {
      const next = new Set<number>();
      for (let index = 0; index < pageCount; index++) {
        if (!previous.has(index)) {
          next.add(index);
        }
      }
      return next;
    });
  }, [pageCount]);

  const clearSelection = useCallback(() => setSelected(new Set()), []);

  const readFreshBytes = useCallback(async () => {
    if (!file) {
      throw new Error("请先选择 PDF 文件");
    }
    return file.arrayBuffer();
  }, [file]);

  const downloadZip = useCallback(async (files: NamedPdf[], zipName: string) => {
    const zip = new JSZip();
    files.forEach((item) => zip.file(item.name, item.bytes));
    const blob = await zip.generateAsync({ type: "blob" });
    saveAs(blob, zipName);
  }, []);

  // 统一包裹：置忙、错误 toast、大批量确认。
  const run = useCallback(
    async (action: () => Promise<void>, expectedFiles?: number) => {
      if (
        typeof expectedFiles === "number" &&
        expectedFiles > CONFIRM_FILE_THRESHOLD &&
        !window.confirm(`本次将生成 ${expectedFiles} 个文件，可能较慢并占用较多内存，确定继续吗？`)
      ) {
        return;
      }
      setWorking(true);
      try {
        await action();
      } catch (actionError) {
        toast.error((actionError as Error).message || "操作失败，请重试");
      } finally {
        setWorking(false);
      }
    },
    [],
  );

  const selectedIndices = useMemo(() => Array.from(selected).sort((a, b) => a - b), [selected]);

  const parsed = useMemo(() => parsePageRanges(rangeText, pageCount), [rangeText, pageCount]);

  const extractSelected = () =>
    run(async () => {
      const bytes = await extractPages(await readFreshBytes(), selectedIndices);
      saveAs(new Blob([bytes], { type: "application/pdf" }), `${baseName}-提取.pdf`);
      toast.success(`已提取 ${selectedIndices.length} 页`);
    });

  const exportSelectedSeparately = () =>
    run(async () => {
      const files = await splitPagesSeparately(await readFreshBytes(), selectedIndices, baseName);
      await downloadZip(files, `${baseName}-拆分.zip`);
      toast.success(`已导出 ${files.length} 个单页 PDF`);
    }, selectedIndices.length);

  const extractRanges = () =>
    run(async () => {
      if (parsed.error) {
        throw new Error(parsed.error);
      }
      const bytes = await extractPages(await readFreshBytes(), parsed.indices);
      saveAs(new Blob([bytes], { type: "application/pdf" }), `${baseName}-提取.pdf`);
      toast.success(`已提取 ${parsed.indices.length} 页`);
    });

  const exportRangesSeparately = () =>
    run(async () => {
      if (parsed.error) {
        throw new Error(parsed.error);
      }
      const files = await splitBySegments(await readFreshBytes(), parsed.segments, baseName);
      await downloadZip(files, `${baseName}-分段.zip`);
      toast.success(`已按 ${files.length} 段导出`);
    }, parsed.segments.length);

  const splitToSinglePages = () =>
    run(async () => {
      const all = Array.from({ length: pageCount }, (_, index) => index);
      const files = await splitPagesSeparately(await readFreshBytes(), all, baseName);
      await downloadZip(files, `${baseName}-单页.zip`);
      toast.success(`已拆分为 ${files.length} 个单页 PDF`);
    }, pageCount);

  const splitByChunk = () =>
    run(async () => {
      const files = await splitEveryNPages(await readFreshBytes(), chunkSize, baseName);
      await downloadZip(files, `${baseName}-每${chunkSize}页.zip`);
      toast.success(`已拆分为 ${files.length} 个文件`);
    }, Math.ceil(pageCount / Math.max(1, chunkSize)));

  return (
    <div className="mx-auto p-6 py-8 max-w-5xl">
      <h1 className="text-3xl font-bold mb-2 text-center flex items-center justify-center gap-2">
        <Scissors className="size-7" />
        PDF 拆分
      </h1>
      <p className="text-center text-muted-foreground text-sm mb-6">
        提取指定页面、按范围切分或拆成单页，全程在浏览器本地处理，文件不上传服务端
      </p>

      {!file ? (
        <Card>
          <CardContent className="pt-6">
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={onDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-10 cursor-pointer transition-colors ${
                isDragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
              }`}
            >
              <FileUp className="size-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">点击选择 PDF，或将文件拖拽到此处</p>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={onFileInputChange}
              />
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle className="truncate" title={file.name}>
                  {file.name}
                </CardTitle>
                <CardDescription className="mt-1">
                  {loading ? "解析中…" : `${pageCount} 页`} · {formatFileSize(file.size)}
                </CardDescription>
              </div>
              <Button variant="outline" size="sm" onClick={clearAll} disabled={working}>
                重新上传
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
                <Loader2 className="size-5 animate-spin" />
                正在解析 PDF…
              </div>
            ) : error ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
                {error}
              </div>
            ) : encrypted ? (
              <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-400">
                <div className="flex items-center gap-2 font-medium">
                  <Lock className="size-4" />
                  该 PDF 已加密，无法拆分
                </div>
                <p className="text-amber-700/90 dark:text-amber-400/90">
                  浏览器端处理库无法解密内容。可先用浏览器打开该 PDF，再「打印 → 另存为 PDF」生成未加密副本后重试。
                </p>
              </div>
            ) : (
              <Tabs defaultValue="select" className="w-full">
                <TabsList className="mb-4">
                  <TabsTrigger value="select">选择页面</TabsTrigger>
                  <TabsTrigger value="range">按范围</TabsTrigger>
                  <TabsTrigger value="batch">批量拆分</TabsTrigger>
                </TabsList>

                <TabsContent value="select" className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" onClick={selectAll}>
                        全选
                      </Button>
                      <Button variant="outline" size="sm" onClick={invertSelection}>
                        反选
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={clearSelection}
                        disabled={selected.size === 0}
                      >
                        清空
                      </Button>
                      <span className="text-sm text-muted-foreground">
                        已选 {selected.size} / {pageCount} 页
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={exportSelectedSeparately}
                        disabled={working || selected.size === 0}
                      >
                        每页单独导出 ZIP
                      </Button>
                      <Button onClick={extractSelected} disabled={working || selected.size === 0}>
                        {working ? <Loader2 className="size-4 animate-spin" /> : <Scissors className="size-4" />}
                        提取为一个 PDF
                      </Button>
                    </div>
                  </div>

                  {handle ? (
                    <PdfPageGrid
                      handle={handle}
                      numPages={pageCount}
                      selected={selected}
                      onToggle={togglePage}
                    />
                  ) : (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      页面预览不可用，请改用「按范围」或「批量拆分」。
                    </p>
                  )}
                </TabsContent>

                <TabsContent value="range" className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="range-input">页码范围</Label>
                    <Input
                      id="range-input"
                      value={rangeText}
                      onChange={(event) => setRangeText(event.target.value)}
                      placeholder="例如：1-3, 5, 8-10"
                    />
                    <div className="text-xs text-muted-foreground">
                      支持单页与区间，逗号分隔；<code>5-</code> 表示到末页，<code>-3</code> 表示从首页。共 {pageCount} 页。
                    </div>
                    {rangeText.trim() &&
                      (parsed.error ? (
                        <div className="text-xs text-red-600 dark:text-red-400">{parsed.error}</div>
                      ) : (
                        <div className="text-xs text-emerald-600 dark:text-emerald-500">
                          将提取 {parsed.indices.length} 页（{parsed.segments.length} 段）
                        </div>
                      ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      onClick={exportRangesSeparately}
                      disabled={working || !!parsed.error || parsed.segments.length === 0}
                    >
                      每段单独导出 ZIP
                    </Button>
                    <Button
                      onClick={extractRanges}
                      disabled={working || !!parsed.error || parsed.indices.length === 0}
                    >
                      {working ? <Loader2 className="size-4 animate-spin" /> : <Scissors className="size-4" />}
                      提取为一个 PDF
                    </Button>
                  </div>
                </TabsContent>

                <TabsContent value="batch" className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
                    <div>
                      <div className="text-sm font-medium">拆分为单页</div>
                      <div className="text-xs text-muted-foreground">
                        每页导出一个 PDF，共 {pageCount} 个文件，打包为 ZIP
                      </div>
                    </div>
                    <Button variant="outline" onClick={splitToSinglePages} disabled={working}>
                      {working && <Loader2 className="size-4 animate-spin" />}
                      拆分为单页
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
                    <div className="flex items-center gap-3">
                      <div className="text-sm font-medium">按固定页数拆分</div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">每</span>
                        <Input
                          type="number"
                          min={1}
                          max={pageCount}
                          value={chunkSize}
                          onChange={(event) =>
                            setChunkSize(Math.max(1, Number(event.target.value) || 1))
                          }
                          className="w-20"
                        />
                        <span className="text-xs text-muted-foreground">页一个文件</span>
                      </div>
                    </div>
                    <Button variant="outline" onClick={splitByChunk} disabled={working}>
                      {working && <Loader2 className="size-4 animate-spin" />}
                      按页数拆分
                    </Button>
                  </div>
                </TabsContent>
              </Tabs>
            )}
          </CardContent>
        </Card>
      )}

      <p className="mt-4 text-center text-xs text-muted-foreground">
        提示：拆分不会修改原文件；导出多个文件时会自动打包为 ZIP。
      </p>
    </div>
  );
}
