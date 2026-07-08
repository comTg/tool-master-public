import { useEffect, useRef, useState } from "react";
import { Check, FileText, Loader2 } from "lucide-react";
import type { PdfDocumentHandle, Thumbnail } from "@/lib/pdf-thumbnail";
import { cn } from "@/lib/utils";

// 限制并发渲染数：pdfjs 同一文档可并行渲染多页，但一次几十上百页并发会拖垮页面。
// 页面网格随滚动懒加载，这里再加一道并发闸，保证大文档也顺滑。
class Semaphore {
  private queue: Array<() => void> = [];
  private permits: number;

  constructor(max: number) {
    this.permits = max;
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
    if (next) {
      next(); // 直接把配额交给下一个等待者
    } else {
      this.permits += 1;
    }
  }
}

interface PdfPageGridProps {
  handle: PdfDocumentHandle;
  numPages: number;
  selected: Set<number>;
  onToggle: (index: number) => void;
}

export function PdfPageGrid({ handle, numPages, selected, onToggle }: PdfPageGridProps) {
  // 每个文档对应一个并发闸，随 handle 重建。
  const semaphoreRef = useRef<Semaphore | null>(null);
  const handleRef = useRef<PdfDocumentHandle | null>(null);
  if (handleRef.current !== handle) {
    handleRef.current = handle;
    semaphoreRef.current = new Semaphore(3);
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
      {Array.from({ length: numPages }, (_, index) => (
        <PdfPageCard
          key={index}
          index={index}
          handle={handle}
          semaphore={semaphoreRef.current!}
          selected={selected.has(index)}
          onToggle={onToggle}
        />
      ))}
    </div>
  );
}

interface PdfPageCardProps {
  index: number;
  handle: PdfDocumentHandle;
  semaphore: Semaphore;
  selected: boolean;
  onToggle: (index: number) => void;
}

function PdfPageCard({ index, handle, semaphore, selected, onToggle }: PdfPageCardProps) {
  const containerRef = useRef<HTMLButtonElement>(null);
  const [inView, setInView] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // 进入视口一次即触发渲染（带预取边距）。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inView) {
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;

    (async () => {
      await semaphore.acquire();
      if (cancelled) {
        semaphore.release();
        return;
      }
      try {
        const thumb: Thumbnail = await handle.renderPage(index, 180);
        if (cancelled) {
          return;
        }
        createdUrl = URL.createObjectURL(thumb.blob);
        setUrl(createdUrl);
      } catch {
        if (!cancelled) {
          setFailed(true);
        }
      } finally {
        semaphore.release();
      }
    })();

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [inView, index, handle, semaphore]);

  return (
    <button
      ref={containerRef}
      type="button"
      onClick={() => onToggle(index)}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-lg border bg-card text-left transition",
        selected ? "border-primary ring-2 ring-primary" : "hover:border-foreground/30",
      )}
      aria-pressed={selected}
    >
      <div
        className={cn(
          "absolute left-1.5 top-1.5 z-10 flex size-5 items-center justify-center rounded-md border transition",
          selected
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-background/80 text-transparent group-hover:border-foreground/40",
        )}
      >
        <Check className="size-3.5" />
      </div>

      <div className="flex aspect-[3/4] items-center justify-center bg-muted">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={`第 ${index + 1} 页`}
            className="pointer-events-none max-h-full max-w-full object-contain"
          />
        ) : failed ? (
          <FileText className="size-7 text-muted-foreground" />
        ) : (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        )}
      </div>

      <div className="border-t px-2 py-1 text-center text-xs text-muted-foreground">
        {index + 1}
      </div>
    </button>
  );
}
