"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveAs } from "file-saver";
import { arrayMove } from "@dnd-kit/sortable";
import { FilePlus2, FileStack, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PdfFileList, type PdfListItem } from "@/components/tool/pdf-merge/PdfFileList";
import { mergePdfs, readPdfMeta } from "@/lib/pdf-merge";
import { renderFirstPageThumbnail } from "@/lib/pdf-thumbnail";
import { formatFileSize, generateId } from "@/lib/utils";

interface PdfEntry extends PdfListItem {
  file: File;
}

function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

export default function PdfMergePage() {
  const [entries, setEntries] = useState<PdfEntry[]>([]);
  const [merging, setMerging] = useState(false);
  const [outputName, setOutputName] = useState("merged");
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 组件卸载时释放所有缩略图 object URL，避免内存泄漏。
  const entriesRef = useRef<PdfEntry[]>([]);
  entriesRef.current = entries;
  useEffect(() => {
    return () => {
      entriesRef.current.forEach((entry) => {
        if (entry.thumbUrl) {
          URL.revokeObjectURL(entry.thumbUrl);
        }
      });
    };
  }, []);

  const updateEntry = useCallback((id: string, patch: Partial<PdfEntry>) => {
    setEntries((previous) =>
      previous.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    );
  }, []);

  const processEntry = useCallback(
    async (id: string, file: File) => {
      let buffer: ArrayBuffer;
      try {
        buffer = await file.arrayBuffer();
      } catch {
        updateEntry(id, { status: "error", error: "文件读取失败" });
        return;
      }

      // 1) 用 pdf-lib 读取页数与加密状态（可靠，不依赖 worker）。
      try {
        const meta = await readPdfMeta(buffer);
        updateEntry(id, {
          status: "ready",
          pageCount: meta.pageCount,
          encrypted: meta.encrypted,
        });
      } catch {
        updateEntry(id, {
          status: "error",
          error: "无法解析（可能已加密或文件损坏）",
        });
        return;
      }

      // 2) 用 pdfjs 渲染首页缩略图，尽力而为，失败不影响合并。
      try {
        const thumb = await renderFirstPageThumbnail(buffer.slice(0));
        const thumbUrl = URL.createObjectURL(thumb.blob);
        // 若该条目在渲染期间已被移除，则立即回收，避免泄漏。
        if (!entriesRef.current.some((entry) => entry.id === id)) {
          URL.revokeObjectURL(thumbUrl);
          return;
        }
        updateEntry(id, { thumbUrl });
      } catch {
        // 静默降级为占位图标。
      }
    },
    [updateEntry],
  );

  const addFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      const pdfFiles = files.filter(isPdfFile);
      const rejected = files.length - pdfFiles.length;

      if (rejected > 0) {
        toast.error(`已忽略 ${rejected} 个非 PDF 文件`);
      }
      if (pdfFiles.length === 0) {
        return;
      }

      const newEntries: PdfEntry[] = pdfFiles.map((file) => ({
        id: generateId(),
        name: file.name,
        size: file.size,
        status: "loading",
        file,
      }));

      setEntries((previous) => [...previous, ...newEntries]);
      newEntries.forEach((entry) => {
        void processEntry(entry.id, entry.file);
      });
    },
    [processEntry],
  );

  const onFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      if (event.target.files?.length) {
        addFiles(event.target.files);
      }
      event.target.value = "";
    },
    [addFiles],
  );

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setIsDragging(false);
      if (event.dataTransfer.files?.length) {
        addFiles(event.dataTransfer.files);
      }
    },
    [addFiles],
  );

  const handleRemove = useCallback((id: string) => {
    setEntries((previous) => {
      const target = previous.find((entry) => entry.id === id);
      if (target?.thumbUrl) {
        URL.revokeObjectURL(target.thumbUrl);
      }
      return previous.filter((entry) => entry.id !== id);
    });
  }, []);

  const handleReorder = useCallback((fromIndex: number, toIndex: number) => {
    setEntries((previous) => arrayMove(previous, fromIndex, toIndex));
  }, []);

  const clearAll = useCallback(() => {
    setEntries((previous) => {
      previous.forEach((entry) => {
        if (entry.thumbUrl) {
          URL.revokeObjectURL(entry.thumbUrl);
        }
      });
      return [];
    });
  }, []);

  const handleMerge = useCallback(async () => {
    // 只合并可合并项：解析成功且未加密（pdf-lib 无法解密加密文件，合并会损坏内容）。
    const mergeableEntries = entries.filter(
      (entry) => entry.status === "ready" && !entry.encrypted,
    );
    if (mergeableEntries.length < 2) {
      toast.error("请至少添加两个可合并的 PDF 文件");
      return;
    }

    setMerging(true);
    try {
      const inputs = await Promise.all(
        mergeableEntries.map(async (entry) => ({
          name: entry.name,
          bytes: await entry.file.arrayBuffer(),
        })),
      );

      const result = await mergePdfs(inputs);
      const name = outputName.trim() || "merged";
      saveAs(
        new Blob([result.bytes], { type: "application/pdf" }),
        `${name.replace(/\.pdf$/i, "")}.pdf`,
      );

      if (result.failed.length > 0) {
        toast.warning(
          `合并完成（共 ${result.pageCount} 页），但有 ${result.failed.length} 个文件被跳过：${result.failed.join("、")}`,
        );
      } else {
        toast.success(`合并完成，共 ${result.pageCount} 页`);
      }
    } catch (error) {
      toast.error((error as Error).message || "合并失败，请重试");
    } finally {
      setMerging(false);
    }
  }, [entries, outputName]);

  const mergeable = entries.filter((entry) => entry.status === "ready" && !entry.encrypted);
  const blockedCount = entries.length - mergeable.length;
  const totalPages = mergeable.reduce((sum, entry) => sum + (entry.pageCount ?? 0), 0);
  const totalSize = entries.reduce((sum, entry) => sum + entry.size, 0);
  const stillParsing = entries.some((entry) => entry.status === "loading");

  return (
    <div className="mx-auto p-6 py-8 max-w-3xl">
      <h1 className="text-3xl font-bold mb-2 text-center flex items-center justify-center gap-2">
        <FileStack className="size-7" />
        PDF 合并
      </h1>
      <p className="text-center text-muted-foreground text-sm mb-6">
        把多个 PDF 按任意顺序合并为一个文件，拖拽调整顺序，全程在浏览器本地处理，文件不上传服务端
      </p>

      <Card>
        <CardHeader>
          <CardTitle>选择 PDF 文件</CardTitle>
          <CardDescription>
            可一次选择多个文件，或将文件拖拽到下方区域。添加后可拖动调整合并顺序。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 cursor-pointer transition-colors ${
              isDragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
            }`}
          >
            <FilePlus2 className="size-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">点击选择 PDF，或将文件拖拽到此处</p>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              className="hidden"
              onChange={onFileInputChange}
            />
          </div>

          {entries.length > 0 && (
            <>
              <PdfFileList items={entries} onRemove={handleRemove} onReorder={handleReorder} />

              <div className="flex flex-col gap-4 border-t pt-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="space-y-1.5">
                  <div className="text-xs text-muted-foreground">
                    共 {entries.length} 个文件
                    {blockedCount > 0 && ` · ${mergeable.length} 个可合并`}
                    {!stillParsing && ` · ${totalPages} 页`} · {formatFileSize(totalSize)}
                  </div>
                  {blockedCount > 0 && (
                    <div className="text-xs text-amber-600 dark:text-amber-500">
                      {blockedCount} 个文件已加密或无法解析，将被跳过
                    </div>
                  )}
                  <div className="flex items-end gap-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="output-name" className="text-xs text-muted-foreground">
                        输出文件名
                      </Label>
                      <div className="flex items-center gap-1">
                        <Input
                          id="output-name"
                          value={outputName}
                          onChange={(event) => setOutputName(event.target.value)}
                          placeholder="merged"
                          className="w-44"
                        />
                        <span className="text-sm text-muted-foreground">.pdf</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <Button variant="ghost" onClick={clearAll} disabled={merging}>
                    <Trash2 className="size-4" />
                    清空
                  </Button>
                  <Button onClick={handleMerge} disabled={merging || mergeable.length < 2}>
                    {merging ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        合并中…
                      </>
                    ) : (
                      <>
                        <FileStack className="size-4" />
                        合并并下载
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <p className="mt-4 text-center text-xs text-muted-foreground">
        提示：加密 PDF（含仅带权限限制的文件）无法直接合并，因为浏览器端合并库不解密内容。
        可先用浏览器打开该 PDF，再「打印 → 另存为 PDF」生成未加密副本后重试。
      </p>
    </div>
  );
}
