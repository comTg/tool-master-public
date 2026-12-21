import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { PdfPageEdit } from "@/lib/pdf-page-organizer";
import type { PdfDocumentHandle } from "@/lib/pdf-thumbnail";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight, FileText, Loader2, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface PdfSource {
  file: File;
  pageCount: number;
  handle: PdfDocumentHandle | null;
}

// 缩略图按视口懒加载，限制并发数，避免大文件瞬间占满主线程。大图预览单独渲染。
class Semaphore {
  private permits = 3;
  private queue: Array<() => void> = [];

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

const thumbnailSemaphore = new Semaphore();

interface PageImageProps {
  edit: PdfPageEdit;
  source: PdfSource;
  large?: boolean;
}

export function PageImage({ edit, source: { handle }, large = false }: PageImageProps) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const [inView, setInView] = useState(large);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!handle || !container || large) return;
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
  }, [handle, large]);

  useEffect(() => {
    if (!handle || !inView) return;
    let cancelled = false;
    let objectUrl: string | undefined;
    void (async () => {
      if (!large) await thumbnailSemaphore.acquire();
      try {
        if (cancelled) return;
        const edge = large ? 2800 : 420;
        const thumbnail = await handle.renderPage(edit.sourceIndex, edge, edge);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(thumbnail.blob);
        setUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!large) thumbnailSemaphore.release();
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [handle, inView, edit.sourceIndex, large]);

  return (
    <span
      ref={containerRef}
      className="flex size-full items-center justify-center text-muted-foreground [container-type:size]"
    >
      {url ? (
        <img
          src={url}
          alt={`原第 ${edit.sourceIndex + 1} 页`}
          draggable={false}
          className={cn(
            "pointer-events-none max-w-none shrink-0 object-contain",
            edit.rotation % 180 ? "h-[100cqw] w-[100cqh]" : "size-full",
          )}
          style={{ transform: `rotate(${edit.rotation}deg)` }}
        />
      ) : failed || !handle ? (
        large ? (
          "此页无法预览，仍可按页码整理"
        ) : (
          <FileText className="size-8" />
        )
      ) : (
        <Loader2 className="size-5 animate-spin" />
      )}
    </span>
  );
}

interface PagePreviewProps {
  pages: PdfPageEdit[];
  sources: PdfSource[];
  index: number;
  onChange: (index: number | null) => void;
}

export function PagePreview({ pages, sources, index, onChange }: PagePreviewProps) {
  const [zoom, setZoom] = useState(100);
  const viewport = useRef<HTMLDivElement>(null);
  const edit = pages[index];
  const source = sources[edit.sourceId];
  const step = (delta: number) => {
    if (!pages[index + delta]) return;
    setZoom(100);
    onChange(index + delta);
  };
  const changeZoom = (next: number) => {
    const node = viewport.current;
    setZoom(next);
    if (!node) return;
    // 保持视口中心不动，避免放大后跳到纸张左上角。
    const left = ((node.scrollLeft + node.clientWidth / 2) * next) / zoom - node.clientWidth / 2;
    const top = ((node.scrollTop + node.clientHeight / 2) * next) / zoom - node.clientHeight / 2;
    requestAnimationFrame(() => node.scrollTo(left, top));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onChange(null)}>
      <DialogContent
        className="h-[94dvh] w-[96vw] max-w-6xl grid-rows-[auto_minmax(0,1fr)_auto] gap-2 rounded-xl p-3 sm:p-4 [&>button]:flex [&>button]:size-9 [&>button]:items-center [&>button]:justify-center"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") step(-1);
          else if (event.key === "ArrowRight") step(1);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="min-w-0 pr-10">
          <DialogTitle className="text-base">
            第 {index + 1} / {pages.length} 页
          </DialogTitle>
          <DialogDescription className="truncate text-xs" title={source.file.name}>
            原第 {edit.sourceIndex + 1} 页 · {source.file.name}
          </DialogDescription>
        </div>
        <div key={edit.id} ref={viewport} className="min-w-0 overflow-auto overscroll-contain rounded-md bg-muted">
          <div style={{ width: `${zoom}%`, height: `${zoom}%` }} className="overflow-hidden p-2">
            <PageImage edit={edit} source={source} large />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="outline" size="icon" aria-label="上一页" disabled={!index} onClick={() => step(-1)}>
            <ChevronLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="缩小"
            disabled={zoom <= 100}
            onClick={() => changeZoom(zoom - 50)}
          >
            <ZoomOut />
          </Button>
          <Button variant="secondary" className="w-16 tabular-nums" title="适应窗口" onClick={() => changeZoom(100)}>
            {zoom}%
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="放大"
            disabled={zoom >= 400}
            onClick={() => changeZoom(zoom + 50)}
          >
            <ZoomIn />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="下一页"
            disabled={index === pages.length - 1}
            onClick={() => step(1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
