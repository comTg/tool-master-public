import { CSSProperties } from "react";
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Download, GripVertical, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatFileSize } from "@/lib/utils";

export interface DetectedSlice {
  url: string;
  blob: Blob;
  width: number;
  height: number;
}

interface ResultGridProps {
  slices: DetectedSlice[];
  onRemove: (index: number) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onDownloadZip: () => void;
  packaging: boolean;
}

export function ResultGrid({ slices, onRemove, onReorder, onDownloadZip, packaging }: ResultGridProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  if (slices.length === 0) {
    return null;
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (!over || active.id === over.id) {
      return;
    }

    const fromIndex = slices.findIndex((slice) => slice.url === active.id);
    const toIndex = slices.findIndex((slice) => slice.url === over.id);

    if (fromIndex !== -1 && toIndex !== -1) {
      onReorder(fromIndex, toIndex);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">
          共检测到 {slices.length} 张切片，可拖拽调整顺序（会影响 ZIP 命名和 GIF 帧序）
        </div>
        <Button onClick={onDownloadZip} disabled={packaging}>
          <Download className="w-4 h-4" />
          {packaging ? "打包中..." : "打包下载 ZIP"}
        </Button>
      </div>

      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <SortableContext items={slices.map((slice) => slice.url)} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {slices.map((slice, index) => (
              <SortableSliceItem key={slice.url} slice={slice} index={index} onRemove={onRemove} />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}

interface SortableSliceItemProps {
  slice: DetectedSlice;
  index: number;
  onRemove: (index: number) => void;
}

function SortableSliceItem({ slice, index, onRemove }: SortableSliceItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: slice.url,
  });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="group relative overflow-hidden rounded-lg border bg-card"
    >
      <button
        type="button"
        onClick={() => onRemove(index)}
        className="absolute right-1 top-1 z-10 rounded-full bg-black/60 p-1 text-white opacity-90 transition hover:bg-black/80 hover:opacity-100"
        aria-label="移除此项"
      >
        <X className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        {...attributes}
        {...listeners}
        style={{ touchAction: "none" }}
        className="absolute left-1 top-1 z-10 cursor-grab rounded-full bg-black/60 p-1 text-white opacity-90 transition hover:bg-black/80 hover:opacity-100 active:cursor-grabbing"
        aria-label="拖拽调整顺序"
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      <div
        className="flex aspect-square items-center justify-center bg-muted"
        style={{
          backgroundImage:
            "linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)",
          backgroundSize: "16px 16px",
          backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
        }}
      >
        <img
          src={slice.url}
          alt={`切片 ${index + 1}`}
          className="pointer-events-none max-h-full max-w-full object-contain"
        />
      </div>
      <div className="flex items-center justify-between px-2 py-1.5 text-xs text-muted-foreground">
        <span>#{index + 1}</span>
        <span>
          {slice.width}×{slice.height} · {formatFileSize(slice.blob.size)}
        </span>
      </div>
    </div>
  );
}
