"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { readPdfMeta } from "@/lib/pdf-merge";
import { type PdfPageEdit, organizePdfPages } from "@/lib/pdf-page-organizer";
import { type PdfDocumentHandle, openPdfDocument } from "@/lib/pdf-thumbnail";
import { cn, formatFileSize } from "@/lib/utils";
import { DndContext, type DragEndEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { saveAs } from "file-saver";
import {
  FileCog,
  FileText,
  FileUp,
  GripVertical,
  Loader2,
  Lock,
  RotateCcw,
  RotateCw,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function createPageEdits(pageCount: number): PdfPageEdit[] {
  return Array.from({ length: pageCount }, (_, sourceIndex) => ({
    id: `page-${sourceIndex}`,
    sourceIndex,
    rotation: 0,
  }));
}

// 多页 PDF 的缩略图按视口懒加载，并限制全局同时渲染数量，避免大文件瞬间占满主线程。
class Semaphore {
  private permits: number;
  private queue: Array<() => void> = [];

  constructor(maximum: number) {
    this.permits = maximum;
  }

  async acquire(): Promise<void> {
    if (this.permits > 0) {
      this.permits -= 1;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
  }

  release(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.permits += 1;
  }
}

const thumbnailSemaphore = new Semaphore(3);

function Thumbnail({ handle, pageIndex }: { handle: PdfDocumentHandle | null; pageIndex: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!handle || !container) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [handle]);

  useEffect(() => {
    if (!handle || !inView) return;
    let cancelled = false;
    let objectUrl: string | null = null;

    void (async () => {
      await thumbnailSemaphore.acquire();
      if (cancelled) {
        thumbnailSemaphore.release();
        return;
      }
      try {
        const thumbnail = await handle.renderPage(pageIndex, 190);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(thumbnail.blob);
        setUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        thumbnailSemaphore.release();
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [handle, inView, pageIndex]);

  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <div ref={containerRef} className="flex h-full w-full items-center justify-center">
        <img src={url} alt={`原第 ${pageIndex + 1} 页`} className="pointer-events-none h-full w-full object-contain" />
      </div>
    );
  }
  return (
    <div ref={containerRef} className="flex h-full w-full items-center justify-center">
      {failed || !handle ? (
        <FileText className="size-8 text-muted-foreground" />
      ) : (
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      )}
    </div>
  );
}

interface SortablePageCardProps {
  edit: PdfPageEdit;
  position: number;
  onRotate: (id: string, delta: number) => void;
  onDelete: (id: string) => void;
  handle: PdfDocumentHandle | null;
  disabled: boolean;
}

function SortablePageCard({ edit, position, onRotate, onDelete, handle, disabled }: SortablePageCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: edit.id });
  const style = { transform: CSS.Transform.toString(transform), transition };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "relative overflow-hidden rounded-lg border bg-card shadow-sm transition-shadow",
        isDragging && "z-10 opacity-60 shadow-lg",
      )}
    >
      <div className="relative flex aspect-[3/4] items-center justify-center overflow-hidden bg-muted p-2">
        <div
          className={cn("h-full w-full transition-transform", edit.rotation % 180 !== 0 && "scale-[0.76]")}
          style={{ transform: `rotate(${edit.rotation}deg)` }}
        >
          <Thumbnail handle={handle} pageIndex={edit.sourceIndex} />
        </div>
        <span className="absolute left-1.5 top-1.5 rounded bg-background/90 px-1.5 py-0.5 text-[11px] font-medium shadow-sm">
          {position + 1}
        </span>
        <button
          type="button"
          className="absolute right-1.5 top-1.5 flex size-7 touch-none items-center justify-center rounded bg-background/90 text-muted-foreground shadow-sm hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
          aria-label={`拖拽调整原第 ${edit.sourceIndex + 1} 页的位置`}
          disabled={disabled}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
      </div>
      <div className="border-t p-2">
        <div className="mb-2 text-center text-xs text-muted-foreground">原第 {edit.sourceIndex + 1} 页</div>
        <div className="flex justify-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-8"
            aria-label="逆时针旋转 90 度"
            onClick={() => onRotate(edit.id, -90)}
            disabled={disabled}
          >
            <RotateCcw className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-8"
            aria-label="顺时针旋转 90 度"
            onClick={() => onRotate(edit.id, 90)}
            disabled={disabled}
          >
            <RotateCw className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-8 text-destructive hover:text-destructive"
            aria-label="删除此页"
            onClick={() => onDelete(edit.id)}
            disabled={disabled}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function PdfOrganizerPage() {
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pages, setPages] = useState<PdfPageEdit[]>([]);
  const [handle, setHandle] = useState<PdfDocumentHandle | null>(null);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [encrypted, setEncrypted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const handleRef = useRef<PdfDocumentHandle | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const destroyHandle = useCallback(() => {
    if (handleRef.current) {
      void handleRef.current.destroy();
      handleRef.current = null;
    }
  }, []);

  useEffect(() => destroyHandle, [destroyHandle]);

  const reset = useCallback(() => {
    destroyHandle();
    setFile(null);
    setPageCount(0);
    setPages([]);
    setHandle(null);
    setLoading(false);
    setWorking(false);
    setEncrypted(false);
    setError(null);
  }, [destroyHandle]);

  const readFile = useCallback(
    async (uploaded: File) => {
      if (!isPdfFile(uploaded)) {
        toast.error("请选择 PDF 文件");
        return;
      }

      reset();
      setFile(uploaded);
      setLoading(true);
      try {
        const bytes = await uploaded.arrayBuffer();
        const meta = await readPdfMeta(bytes);
        setPageCount(meta.pageCount);
        setEncrypted(meta.encrypted);
        if (meta.encrypted) return;

        setPages(createPageEdits(meta.pageCount));
        try {
          const opened = await openPdfDocument(bytes.slice(0));
          handleRef.current = opened;
          setHandle(opened);
        } catch {
          toast.warning("页面缩略图生成失败，仍可按页码整理并导出");
        }
      } catch {
        setError("无法解析该 PDF（可能已损坏或带打开密码）");
      } finally {
        setLoading(false);
      }
    },
    [reset],
  );

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const uploaded = event.dataTransfer.files?.[0];
    if (uploaded) void readFile(uploaded);
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setPages((previous) => {
      const from = previous.findIndex((item) => item.id === active.id);
      const to = previous.findIndex((item) => item.id === over.id);
      return from === -1 || to === -1 ? previous : arrayMove(previous, from, to);
    });
  };

  const rotatePage = (id: string, delta: number) => {
    setPages((previous) =>
      previous.map((page) =>
        page.id === id ? { ...page, rotation: (((page.rotation + delta) % 360) + 360) % 360 } : page,
      ),
    );
  };

  const removePage = (id: string) => {
    setPages((previous) => previous.filter((page) => page.id !== id));
  };

  const restoreAll = () => setPages(createPageEdits(pageCount));

  const baseName = useMemo(() => file?.name.replace(/\.pdf$/i, "") || "document", [file]);

  const download = async () => {
    if (!file) return;
    setWorking(true);
    try {
      const bytes = await organizePdfPages(await file.arrayBuffer(), pages);
      saveAs(new Blob([bytes], { type: "application/pdf" }), `${baseName}-整理.pdf`);
      toast.success(`已导出 ${pages.length} 页 PDF`);
    } catch (downloadError) {
      toast.error((downloadError as Error).message || "导出失败，请重试");
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="shrink-0 text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <FileCog className="size-5 sm:size-6" />
            PDF 页面整理
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            拖拽排序、旋转或删除页面，所有处理仅在浏览器本地完成，文件不会上传
          </p>
        </div>

        {!file ? (
          <Card className="p-4 sm:p-6">
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 text-center transition-colors sm:p-12",
                dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
              )}
            >
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FileUp className="size-8 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">点击选择 PDF，或将文件拖拽到此处</span>
              </button>
              <input
                ref={inputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(event) => {
                  const uploaded = event.target.files?.[0];
                  if (uploaded) void readFile(uploaded);
                  event.target.value = "";
                }}
              />
            </div>
          </Card>
        ) : (
          <Card className="min-w-0 p-3 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium sm:text-base" title={file.name}>
                  {file.name}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {loading ? "正在解析…" : `${pageCount} 页 · ${formatFileSize(file.size)}`}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={reset} disabled={working || loading}>
                <Upload className="size-4" />
                重新上传
              </Button>
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
                <Loader2 className="size-5 animate-spin" />
                正在解析 PDF…
              </div>
            ) : error ? (
              <p className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                {error}
              </p>
            ) : encrypted ? (
              <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
                <div className="flex items-center gap-2 font-medium">
                  <Lock className="size-4" />该 PDF 已加密，无法整理
                </div>
                <p className="mt-1">请先使用原应用或浏览器“打印 → 另存为 PDF”生成未加密副本后重试。</p>
              </div>
            ) : (
              <>
                <div className="my-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground sm:text-sm">
                    当前保留 {pages.length} / {pageCount} 页；拖动右上角手柄可调整顺序。
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={restoreAll} disabled={working}>
                      <RotateCcw className="size-4" />
                      恢复全部
                    </Button>
                    <Button size="sm" onClick={() => void download()} disabled={working || pages.length === 0}>
                      {working ? <Loader2 className="size-4 animate-spin" /> : <FileCog className="size-4" />}
                      导出 PDF
                    </Button>
                  </div>
                </div>

                {pages.length === 0 ? (
                  <div className="rounded-lg border border-dashed py-14 text-center text-sm text-muted-foreground">
                    没有保留的页面。点击“恢复全部”可重新开始。
                  </div>
                ) : (
                  <DndContext sensors={sensors} onDragEnd={onDragEnd}>
                    <SortableContext items={pages.map((page) => page.id)} strategy={rectSortingStrategy}>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                        {pages.map((page, position) => (
                          <SortablePageCard
                            key={page.id}
                            edit={page}
                            position={position}
                            handle={handle}
                            disabled={working}
                            onRotate={rotatePage}
                            onDelete={removePage}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                )}
              </>
            )}
          </Card>
        )}

        <p className="shrink-0 text-center text-xs text-muted-foreground">
          提示：导出生成新的副本，不会修改你的原始 PDF。
        </p>
      </div>
    </div>
  );
}
