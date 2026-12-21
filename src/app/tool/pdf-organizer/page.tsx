"use client";

import { FileDropOverlay } from "@/components/shared/FileDropOverlay";
import { PageGrid } from "@/components/tool/pdf-organizer/PageGrid";
import { PagePreview, type PdfSource } from "@/components/tool/pdf-organizer/PagePreview";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useFileDrop } from "@/hooks/use-file-drop";
import { normalizeRotation } from "@/lib/pdf-geometry";
import { readPdfMeta } from "@/lib/pdf-merge";
import {
  type PaperSize,
  type PdfPageEdit,
  createPageEdits,
  movePages,
  organizePdfPages,
} from "@/lib/pdf-page-organizer";
import { openPdfDocument } from "@/lib/pdf-thumbnail";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import {
  ArrowRightLeft,
  Download,
  FileCog,
  FilePlus2,
  FileUp,
  Loader2,
  RotateCcw,
  RotateCw,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const paperLabels: Record<PaperSize, string> = {
  original: "保留各页原尺寸",
  first: "统一为整理后第 1 页的尺寸",
  A4: "A4 · 210 × 297 mm",
  A3: "A3 · 297 × 420 mm",
  A5: "A5 · 148 × 210 mm",
  Letter: "Letter · 8.5 × 11 英寸",
};

function originalPages(sources: PdfSource[]) {
  return sources.flatMap(({ pageCount }, id) => createPageEdits(id, pageCount));
}

export default function PdfOrganizerPage() {
  const [sources, setSources] = useState<PdfSource[]>([]);
  const [pages, setPages] = useState<PdfPageEdit[]>([]);
  const [history, setHistory] = useState<PdfPageEdit[][]>([]);
  const [selected, setSelected] = useState(new Set<string>());
  const anchor = useRef<string | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [dialog, setDialog] = useState<"move" | "export" | "clear" | null>(null);
  const [position, setPosition] = useState("");
  const [size, setSize] = useState<PaperSize>("original");
  const [landscape, setLandscape] = useState(false);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const busy = working || loading;
  const input = useRef<HTMLInputElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const session = useRef(0);
  const opened = useRef<PdfSource[]>([]);
  const total = sources.reduce((sum, source) => sum + source.pageCount, 0);
  const maxPosition = pages.length - selected.size + 1;
  const { dragging, dropTarget } = useFileDrop((files) => void appendFiles(files), { busy });

  // 编辑记录只引用来源编号，撤销删除或恢复全部时仍可使用原文档句柄。
  function dispose() {
    session.current++;
    for (const source of opened.current) void source.handle?.destroy();
    opened.current = [];
  }
  useEffect(() => dispose, []);

  function select(ids = new Set<string>()) {
    anchor.current = null;
    setSelected(ids);
  }

  function reset() {
    dispose();
    setSources([]);
    setPages([]);
    setHistory([]);
    select();
    setErrors([]);
    setDialog(null);
    setSize("original");
    setLandscape(false);
  }

  async function appendFiles(files: File[]) {
    if (busy || !files.length) return;
    const token = session.current;
    const added: PdfSource[] = [];
    const warnings: string[] = [];
    setLoading(true);
    setErrors([]);
    for (const file of files) {
      if (session.current !== token) return;
      if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
        warnings.push(`${file.name} 不是 PDF，已跳过`);
        continue;
      }
      try {
        const bytes = await file.arrayBuffer();
        const { pageCount, encrypted } = await readPdfMeta(bytes);
        if (encrypted || !pageCount) {
          warnings.push(`${file.name} ${encrypted ? "已加密，请先去除加密" : "没有可用页面"}，已跳过`);
          continue;
        }
        // 元信息读取完后，字节交给 pdfjs。导出时按需重读 File，避免常驻两份文件。
        const handle = await openPdfDocument(bytes).catch(() => null);
        if (session.current !== token) {
          void handle?.destroy();
          return;
        }
        if (!handle) warnings.push(`${file.name} 无法预览，仍可按页码整理并导出`);
        const source = { file, pageCount, handle };
        opened.current.push(source);
        added.push(source);
      } catch {
        warnings.push(`${file.name} 无法解析，文件可能已损坏或需要密码，已跳过`);
      }
    }
    if (session.current !== token) return;
    if (added.length) {
      const extra = added.flatMap(({ pageCount }, i) => createPageEdits(sources.length + i, pageCount));
      setSources([...sources, ...added]);
      setPages([...pages, ...extra]);
      // 追加来源后撤销此前的编辑时也要保留新文件。
      setHistory(history.map((snapshot) => [...snapshot, ...extra]));
    }
    setErrors(warnings);
    setLoading(false);
  }

  function toggle(index: number, extend: boolean) {
    const id = pages[index].id;
    const next = new Set(selected);
    const from = pages.findIndex((page) => page.id === anchor.current);
    if (extend && from >= 0) {
      for (let i = Math.min(from, index); i <= Math.max(from, index); i++) next.add(pages[i].id);
    } else {
      if (next.has(id)) next.delete(id);
      else next.add(id);
      anchor.current = id;
    }
    setSelected(next);
  }

  function update(next: PdfPageEdit[]) {
    if (next === pages) return;
    setHistory([...history.slice(-19), pages]);
    setPages(next);
  }

  function rotate(ids: Set<string>, delta: number) {
    update(
      pages.map((page) => (ids.has(page.id) ? { ...page, rotation: normalizeRotation(page.rotation + delta) } : page)),
    );
  }

  function remove(ids: Set<string>) {
    update(pages.filter(({ id }) => !ids.has(id)));
    select(new Set([...selected].filter((id) => !ids.has(id))));
  }

  function moveTo(start: number) {
    if (busy) return;
    update(movePages(pages, selected, start - 1));
    setDialog(null);
    // 长文档直接跳转到移动结果，避免用户还要重新滚动查找选中页。
    requestAnimationFrame(() => {
      container.current?.querySelector(`[data-page-position="${start}"]`)?.scrollIntoView({ block: "center" });
    });
  }

  async function download() {
    setWorking(true);
    try {
      const bytes = await organizePdfPages(
        sources.map(({ file }) => file),
        pages,
        { size, landscape },
      );
      const name = sources.length > 1 ? "合并整理" : `${sources[0].file.name.replace(/\.pdf$/i, "")}-整理`;
      saveAs(new Blob([bytes], { type: "application/pdf" }), `${name}.pdf`);
      setDialog(null);
      toast.success(`已导出 ${pages.length} 页 PDF`);
    } catch (error) {
      toast.error((error as Error).message || "导出失败，请重试");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div ref={container} className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <FileCog className="size-5 sm:size-6" />
            PDF 页面整理
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            <span className="hidden md:inline">合并多个 PDF，调整页面顺序、方向和尺寸。 </span>
            仅在浏览器本地处理，文件不会上传
          </p>
        </div>
        <input
          ref={input}
          type="file"
          multiple
          accept="application/pdf,.pdf"
          className="hidden"
          disabled={busy}
          onChange={(event) => {
            void appendFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        {errors.length > 0 && (
          <div
            role="alert"
            className="max-h-36 overflow-auto rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm break-all"
          >
            {errors.map((error, i) => (
              <p key={`${i}-${error}`}>{error}</p>
            ))}
          </div>
        )}
        {!sources.length ? (
          <Card className="p-4 sm:p-6">
            <button
              type="button"
              disabled={busy}
              onClick={() => input.current?.click()}
              className={cn(
                "flex w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-12 text-center hover:bg-muted/50",
                dragging && "border-primary bg-primary/5",
              )}
            >
              {loading ? (
                <Loader2 className="size-8 animate-spin" />
              ) : (
                <FileUp className="size-8 text-muted-foreground" />
              )}
              <span className="text-sm font-medium">{loading ? "正在解析 PDF…" : "点击选择或拖入一个或多个 PDF"}</span>
              <span className="text-xs text-muted-foreground">可以继续追加文件，整理后合并导出</span>
            </button>
          </Card>
        ) : (
          <Card className="min-w-0 gap-3 p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1 basis-44">
                <p className="truncate text-sm font-medium sm:text-base">
                  {sources.length === 1 ? sources[0].file.name : `${sources.length} 个 PDF 文件`}
                </p>
                <p className="text-xs text-muted-foreground">
                  保留 {pages.length} / {total} 页 · {formatFileSize(sources.reduce((sum, s) => sum + s.file.size, 0))}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
                  {loading ? <Loader2 className="animate-spin" /> : <FilePlus2 />} {loading ? "解析中…" : "添加 PDF"}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => setDialog("clear")}>
                  清空
                </Button>
              </div>
            </div>
            {sources.length > 1 && (
              <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                {sources.map(({ file }, id) => (
                  <Button
                    key={`${id}-${file.name}`}
                    variant="secondary"
                    className="max-w-full px-2 text-xs"
                    title={`选择 ${file.name} 的全部保留页`}
                    disabled={busy}
                    onClick={() => select(new Set(pages.filter((page) => page.sourceId === id).map((page) => page.id)))}
                  >
                    <span className="truncate">
                      {id + 1} · {file.name}
                    </span>
                  </Button>
                ))}
              </div>
            )}
            <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-1 border-y bg-card py-2 text-sm">
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant="ghost"
                  className="gap-1 px-1 text-xs sm:px-2 sm:text-sm"
                  aria-label={selected.size ? `取消选择 ${selected.size} 页` : "全选"}
                  disabled={busy || !pages.length}
                  onClick={() => select(selected.size ? new Set() : new Set(pages.map((p) => p.id)))}
                >
                  {selected.size ? (
                    <>
                      <X />
                      已选 {selected.size} 页
                    </>
                  ) : (
                    "全选"
                  )}
                </Button>
                {selected.size > 0 && (
                  <>
                    <Button
                      variant="outline"
                      className="px-2"
                      disabled={busy || maxPosition === 1}
                      onClick={() => {
                        setPosition("");
                        setDialog("move");
                      }}
                    >
                      <ArrowRightLeft className="hidden sm:inline" />
                      移动到
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      aria-label="逆时针旋转选中页"
                      onClick={() => rotate(selected, -90)}
                    >
                      <RotateCcw />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      aria-label="顺时针旋转选中页"
                      onClick={() => rotate(selected, 90)}
                    >
                      <RotateCw />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive hover:text-destructive"
                      disabled={busy}
                      aria-label="删除选中页"
                      onClick={() => remove(selected)}
                    >
                      <Trash2 />
                    </Button>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant="ghost"
                  className="px-2"
                  disabled={busy || !history.length}
                  onClick={() => {
                    setPages(history[history.length - 1]);
                    setHistory(history.slice(0, -1));
                    select();
                  }}
                >
                  <Undo2 />
                  撤销
                </Button>
                <Button
                  variant="ghost"
                  className="px-2"
                  disabled={busy}
                  onClick={() => {
                    update(originalPages(sources));
                    select();
                  }}
                >
                  恢复全部
                </Button>
                <Button disabled={busy || !pages.length} onClick={() => setDialog("export")}>
                  <Download />
                  导出 PDF
                </Button>
              </div>
            </div>
            {pages.length ? (
              <>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  点缩略图放大，勾选左上角可多选。拖动<span className="hidden md:inline">缩略图或</span>
                  右上角手柄到蓝线位置。
                  <span className="hidden md:inline">
                    按住 Shift 连选，Ctrl / ⌘ 点选。{sources.length > 1 && "点击文件名可选中该文件的所有页面。"}
                  </span>
                </p>
                <PageGrid
                  pages={pages}
                  sources={sources}
                  selected={selected}
                  disabled={busy}
                  onSelect={toggle}
                  onPreview={setPreview}
                  onRotate={(id, delta) => rotate(new Set([id]), delta)}
                  onDelete={(id) => remove(new Set([id]))}
                  onMove={(next, ids) => {
                    update(next);
                    if (selected.size && ids !== selected) select();
                  }}
                />
              </>
            ) : (
              <p className="rounded-lg border border-dashed py-14 text-center text-sm text-muted-foreground">
                没有保留的页面，可撤销、恢复全部或添加 PDF。
              </p>
            )}
          </Card>
        )}
        <p className="text-center text-xs text-muted-foreground">导出生成新的副本，不会修改原始 PDF。</p>
      </div>
      {preview !== null && <PagePreview sources={sources} pages={pages} index={preview} onChange={setPreview} />}
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open && !working) setDialog(null);
        }}
      >
        <DialogContent className="max-h-[92dvh] w-[94vw] max-w-md overflow-y-auto rounded-xl p-4 sm:p-6 [&>button.absolute]:size-9 [&>button.absolute]:flex [&>button.absolute]:items-center [&>button.absolute]:justify-center">
          {dialog === "clear" && (
            <>
              <DialogTitle>清空全部文件？</DialogTitle>
              <DialogDescription>
                将移除已添加的 {sources.length} 个 PDF 和所有整理记录。此操作无法撤销。
              </DialogDescription>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setDialog(null)}>
                  取消
                </Button>
                <Button variant="destructive" disabled={busy} onClick={reset}>
                  确认清空
                </Button>
              </DialogFooter>
            </>
          )}
          {dialog === "move" && (
            <>
              <DialogTitle>移动选中的 {selected.size} 页</DialogTitle>
              <DialogDescription>按当前顺序排在一起，输入移动后第一张选中页面的页码。</DialogDescription>
              <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  moveTo(Number(position));
                }}
              >
                <Input
                  aria-label="目标页码"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={maxPosition}
                  required
                  placeholder={`第 1 至 ${maxPosition} 页`}
                  value={position}
                  onChange={(event) => setPosition(event.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => moveTo(1)}>
                    移到开头
                  </Button>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => moveTo(maxPosition)}>
                    移到末尾
                  </Button>
                  <Button type="submit" className="ml-auto" disabled={busy || !position}>
                    移动
                  </Button>
                </div>
              </form>
            </>
          )}
          {dialog === "export" && (
            <>
              <DialogTitle>导出 PDF</DialogTitle>
              <DialogDescription>将全部 {pages.length} 个保留页按当前顺序导出为一个 PDF。</DialogDescription>
              <label className="grid gap-2 text-sm">
                页面大小
                <select
                  className="h-10 w-full rounded-md border bg-background px-2"
                  value={size}
                  disabled={busy}
                  onChange={(event) => setSize(event.target.value as PaperSize)}
                >
                  {Object.entries(paperLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {size !== "original" && (
                <>
                  {size !== "first" && (
                    <div className="flex flex-wrap gap-2">
                      {["纵向", "横向"].map((label, i) => (
                        <Button
                          key={label}
                          variant={landscape === !!i ? "default" : "outline"}
                          aria-pressed={landscape === !!i}
                          disabled={busy}
                          onClick={() => setLandscape(!!i)}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    按比例缩放并居中，页面比例不同时保留白边，不裁剪内容。
                  </p>
                </>
              )}
              <Button disabled={busy} onClick={() => void download()}>
                {working ? <Loader2 className="animate-spin" /> : <Download />}
                {working ? "正在导出…" : "保存 PDF"}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
      <FileDropOverlay show={dragging} target={dropTarget} busy={busy}>
        松开即可添加 PDF
      </FileDropOverlay>
    </div>
  );
}
