import { CSSProperties } from "react";
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FileText, GripVertical, Loader2, Lock, TriangleAlert, X } from "lucide-react";
import { formatFileSize } from "@/lib/utils";

export type PdfItemStatus = "loading" | "ready" | "error";

export interface PdfListItem {
  id: string;
  name: string;
  size: number;
  status: PdfItemStatus;
  pageCount?: number;
  encrypted?: boolean;
  thumbUrl?: string;
  error?: string;
}

interface PdfFileListProps {
  items: PdfListItem[];
  onRemove: (id: string) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
}

export function PdfFileList({ items, onRemove, onReorder }: PdfFileListProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  if (items.length === 0) {
    return null;
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    const fromIndex = items.findIndex((item) => item.id === active.id);
    const toIndex = items.findIndex((item) => item.id === over.id);
    if (fromIndex !== -1 && toIndex !== -1) {
      onReorder(fromIndex, toIndex);
    }
  };

  return (
    <DndContext
      sensors={sensors}
      onDragEnd={handleDragEnd}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
    >
      <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
        <div className="space-y-2">
          {items.map((item, index) => (
            <SortablePdfItem key={item.id} item={item} index={index} onRemove={onRemove} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

interface SortablePdfItemProps {
  item: PdfListItem;
  index: number;
  onRemove: (id: string) => void;
}

function SortablePdfItem({ item, index, onRemove }: SortablePdfItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });

  // 加密或解析失败的文件不会被合并，视觉上淡化以示区分。
  const blocked = item.encrypted || item.status === "error";
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : blocked ? 0.65 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-3 rounded-lg border bg-card p-3"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        style={{ touchAction: "none" }}
        className="shrink-0 cursor-grab rounded p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground active:cursor-grabbing"
        aria-label="拖拽调整顺序"
      >
        <GripVertical className="size-5" />
      </button>

      <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
        {index + 1}
      </div>

      <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted">
        {item.thumbUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbUrl}
            alt={`${item.name} 首页预览`}
            className="pointer-events-none max-h-full max-w-full object-contain"
          />
        ) : item.status === "loading" ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        ) : (
          <FileText className="size-6 text-muted-foreground" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium" title={item.name}>
          {item.name}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{formatFileSize(item.size)}</span>
          {item.status === "loading" && <span>解析中…</span>}
          {item.status === "ready" && typeof item.pageCount === "number" && (
            <span>{item.pageCount} 页</span>
          )}
          {item.encrypted && (
            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-500">
              <Lock className="size-3" />
              已加密，无法合并
            </span>
          )}
          {item.status === "error" && (
            <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
              <TriangleAlert className="size-3" />
              {item.error || "无法解析"}
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onRemove(item.id)}
        className="shrink-0 rounded-full p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground"
        aria-label="移除此文件"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
