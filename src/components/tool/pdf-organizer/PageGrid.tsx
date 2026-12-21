import { Button } from "@/components/ui/button";
import { type PdfPageEdit, insertionIndex, movePages } from "@/lib/pdf-page-organizer";
import { cn } from "@/lib/utils";
import {
  type CollisionDetection,
  DndContext,
  DragOverlay,
  PointerSensor,
  useDndContext,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { snapCenterToCursor } from "@dnd-kit/modifiers";
import { Check, Files, GripVertical, RotateCcw, RotateCw, Trash2, ZoomIn } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PageImage, type PdfSource } from "./PagePreview";

// 每张卡片左右各占一半，拖拽过程中网格保持原位，避免相邻卡片反复换位。
function DropZone({ id, gap, after = false }: { id: string; gap: number; after?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: `${id}-${after ? "end" : "start"}`, data: { gap } });
  return (
    <div ref={setNodeRef} className={cn("pointer-events-none absolute inset-y-0 w-1/2", after ? "right-0" : "left-0")}>
      {isOver && (
        <div
          className={cn("absolute inset-y-0 z-10 w-1 rounded-full bg-blue-600", after ? "-right-1.5" : "-left-1.5")}
        />
      )}
    </div>
  );
}

interface GridProps {
  pages: PdfPageEdit[];
  sources: PdfSource[];
  selected: Set<string>;
  disabled: boolean;
  onSelect: (position: number, extend: boolean) => void;
  onPreview: (position: number) => void;
  onRotate: (id: string, delta: number) => void;
  onDelete: (id: string) => void;
  onMove: (pages: PdfPageEdit[], moved: Set<string>) => void;
}

type CardProps = Pick<GridProps, "disabled" | "onSelect" | "onPreview" | "onRotate" | "onDelete"> & {
  edit: PdfPageEdit;
  source: PdfSource;
  position: number;
  selected: boolean;
  moving: boolean;
  multiple: boolean;
};

function PageCard({
  edit,
  source,
  position,
  disabled,
  selected,
  moving,
  multiple,
  onSelect,
  onPreview,
  onRotate,
  onDelete,
}: CardProps) {
  const { setNodeRef, listeners } = useDraggable({ id: edit.id, disabled });
  const label = `第 ${position + 1} 页`;
  return (
    <div ref={setNodeRef} data-page-position={position + 1} className="relative min-w-0">
      <div
        className={cn(
          "overflow-hidden rounded-lg border bg-card shadow-sm transition-colors",
          selected && "border-blue-600 ring-1 ring-blue-600",
          moving && "opacity-40",
        )}
      >
        <div className="relative bg-muted">
          <button
            type="button"
            className="group relative block aspect-[3/4] w-full cursor-grab touch-pan-y overflow-hidden p-2 outline-offset-[-3px] active:cursor-grabbing"
            aria-label={`放大预览${label}`}
            disabled={disabled}
            onPointerDown={(event) => {
              // 触屏只用手柄拖，直接在页面上滑动仍能滚动长文档。
              if (event.pointerType !== "touch") listeners?.onPointerDown(event);
            }}
            onClick={(event) => {
              if (event.shiftKey || event.ctrlKey || event.metaKey) onSelect(position, event.shiftKey);
              else onPreview(position);
            }}
          >
            <PageImage edit={edit} source={source} />
            <span className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/65 p-1.5 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
              <ZoomIn className="size-4" />
            </span>
          </button>
          <button
            type="button"
            aria-label={`选择${label}`}
            aria-pressed={selected}
            onClick={(event) => onSelect(position, event.shiftKey)}
            disabled={disabled}
            className={cn(
              "absolute left-1 top-1 flex h-9 min-w-9 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-semibold shadow-sm",
              selected ? "bg-blue-600 text-white" : "bg-background/95 hover:bg-accent",
            )}
          >
            <span
              className={cn(
                "flex size-4 items-center justify-center rounded border",
                selected ? "border-white" : "border-muted-foreground/60",
              )}
            >
              {selected && <Check className="size-3.5" />}
            </span>
            {position + 1}
          </button>
          <button
            type="button"
            className="absolute right-1 top-1 flex size-9 touch-none cursor-grab items-center justify-center rounded-md bg-background/95 text-muted-foreground shadow-sm hover:text-foreground active:cursor-grabbing"
            aria-label={`拖动${label}排序`}
            disabled={disabled}
            {...listeners}
            onClick={(event) => onSelect(position, event.shiftKey)}
          >
            <GripVertical className="size-4" />
          </button>
        </div>
        <div className="border-t px-1 py-1.5">
          <p
            className="mb-1 flex items-center justify-center gap-1 px-1 text-xs text-muted-foreground"
            title={source.file.name}
          >
            {multiple && (
              <span className="truncate font-medium text-foreground">
                {edit.sourceId + 1} · {source.file.name.replace(/\.pdf$/i, "")}
              </span>
            )}
            <span className="shrink-0">原第 {edit.sourceIndex + 1} 页</span>
          </p>
          <div className="flex flex-wrap justify-center gap-1">
            <Button
              size="icon"
              variant="ghost"
              aria-label={`逆时针旋转${label}`}
              onClick={() => onRotate(edit.id, -90)}
              disabled={disabled}
            >
              <RotateCcw />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label={`顺时针旋转${label}`}
              onClick={() => onRotate(edit.id, 90)}
              disabled={disabled}
            >
              <RotateCw />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              aria-label={`删除${label}`}
              onClick={() => onDelete(edit.id)}
              disabled={disabled}
            >
              <Trash2 />
            </Button>
          </div>
        </div>
      </div>
      <DropZone id={edit.id} gap={position} />
      <DropZone id={edit.id} gap={position + 1} after />
    </div>
  );
}

export function PageGrid({ pages, sources, selected, onMove, ...actions }: GridProps) {
  const grid = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState<Set<string> | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  // 用指针而非拖动卡片的中心判定落点。留出网格间距，末行未填满的空白也可拖到末尾。
  const detect: CollisionDetection = ({ pointerCoordinates: pointer, droppableRects }) => {
    const bounds = grid.current?.getBoundingClientRect();
    if (
      !pointer ||
      !bounds ||
      pointer.x < bounds.left - 12 ||
      pointer.x > bounds.right + 12 ||
      pointer.y < bounds.top - 16 ||
      pointer.y > bounds.bottom + 24
    )
      return [];
    let nearest = Number.POSITIVE_INFINITY;
    let target: string | number | undefined;
    for (const [id, rect] of droppableRects) {
      if (pointer.y < rect.top - 16 || pointer.y > rect.bottom + 24) continue;
      const distance =
        Math.abs(pointer.x - rect.left - rect.width / 2) + Math.abs(pointer.y - rect.top - rect.height / 2);
      if (distance < nearest) {
        nearest = distance;
        target = id;
      }
    }
    return target === undefined ? [] : [{ id: target }];
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={detect}
      autoScroll={{ threshold: { x: 0, y: 0.16 } }}
      onDragStart={({ active }) => {
        const id = String(active.id);
        setMoving(selected.has(id) ? selected : new Set([id]));
      }}
      onDragCancel={() => setMoving(null)}
      onDragEnd={({ over }) => {
        setMoving(null);
        const gap = over?.data.current?.gap;
        if (!moving || typeof gap !== "number") return;
        const start = insertionIndex(pages, moving, gap);
        onMove(movePages(pages, moving, start), moving);
      }}
    >
      <div
        ref={grid}
        className="grid select-none grid-cols-[repeat(auto-fill,minmax(min(100%,145px),1fr))] gap-2 sm:gap-3"
      >
        {pages.map((edit, position) => (
          <PageCard
            key={edit.id}
            edit={edit}
            source={sources[edit.sourceId]}
            multiple={sources.length > 1}
            selected={selected.has(edit.id)}
            moving={!!moving?.has(edit.id)}
            position={position}
            {...actions}
          />
        ))}
      </div>
      {moving && <MoveHint pages={pages} moving={moving} />}
    </DndContext>
  );
}

function MoveHint({ pages, moving }: { pages: PdfPageEdit[]; moving: Set<string> }) {
  const { over } = useDndContext();
  const gap = over?.data.current?.gap;
  let hint = "松开取消移动";
  if (typeof gap === "number") {
    const first = insertionIndex(pages, moving, gap) + 1;
    const range = moving.size === 1 ? first : `${first}–${first + moving.size - 1}`;
    hint = `移至第 ${range} 页`;
  }
  return createPortal(
    <DragOverlay
      dropAnimation={null}
      modifiers={[snapCenterToCursor]}
      className="pointer-events-none flex items-center justify-center"
    >
      <div className="flex -translate-y-7 items-center gap-1.5 whitespace-nowrap rounded-full bg-blue-600 px-3 py-2 text-sm font-medium text-white shadow-lg">
        <Files className="size-4" />
        {hint}
      </div>
    </DragOverlay>,
    document.body,
  );
}
