"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  type ImageStitchOptions,
  type StitchLayout,
  type StitchOutputFormat,
  stitchImages,
} from "@/lib/image-stitcher";
import { cn, formatFileSize } from "@/lib/utils";
import { DndContext, type DragEndEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { saveAs } from "file-saver";
import { Download, FileUp, GripVertical, Images, Loader2, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

interface StitchItem {
  id: string;
  file: File;
  previewUrl: string;
}

interface StitchResultState {
  blob: Blob;
  url: string;
  width: number;
  height: number;
  fileName: string;
}

const MAX_FILES = 40;

function isSupportedImage(file: File): boolean {
  return ["image/jpeg", "image/png", "image/webp"].includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);
}

function SortableImageItem({
  item,
  index,
  onRemove,
  disabled,
}: { item: StitchItem; index: number; onRemove: (id: string) => void; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("relative overflow-hidden rounded-lg border bg-card", isDragging && "z-10 opacity-60 shadow-lg")}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={item.previewUrl} alt={item.file.name} className="aspect-square w-full object-cover" />
      <span className="absolute left-1 top-1 rounded bg-background/90 px-1.5 py-0.5 text-[11px] font-medium shadow-sm">
        {index + 1}
      </span>
      <button
        type="button"
        className="absolute right-1 top-1 flex size-7 touch-none items-center justify-center rounded bg-background/90 text-muted-foreground shadow-sm hover:text-foreground disabled:opacity-50"
        aria-label={`拖拽调整 ${item.file.name} 的顺序`}
        disabled={disabled}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-4" />
      </button>
      <button
        type="button"
        onClick={() => onRemove(item.id)}
        disabled={disabled}
        aria-label={`移除 ${item.file.name}`}
        className="absolute bottom-1 right-1 flex size-7 items-center justify-center rounded bg-background/90 text-muted-foreground shadow-sm hover:text-destructive disabled:opacity-50"
      >
        <Trash2 className="size-3.5" />
      </button>
      <div className="border-t bg-card px-2 py-1.5">
        <p className="truncate text-xs" title={item.file.name}>
          {item.file.name}
        </p>
        <p className="text-[11px] text-muted-foreground">{formatFileSize(item.file.size)}</p>
      </div>
    </div>
  );
}

export default function ImageStitcherPage() {
  const [items, setItems] = useState<StitchItem[]>([]);
  const [layout, setLayout] = useState<StitchLayout>("vertical");
  const [gap, setGap] = useState(12);
  const [backgroundColor, setBackgroundColor] = useState("#ffffff");
  const [gridColumns, setGridColumns] = useState(2);
  const [outputFormat, setOutputFormat] = useState<StitchOutputFormat>("image/png");
  const [quality, setQuality] = useState(0.92);
  const [dragging, setDragging] = useState(false);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<StitchResultState | null>(null);
  const itemsRef = useRef<StitchItem[]>([]);
  const resultRef = useRef<StitchResultState | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const options = useMemo<ImageStitchOptions>(
    () => ({ layout, gap, backgroundColor, gridColumns, outputFormat, quality }),
    [layout, gap, backgroundColor, gridColumns, outputFormat, quality],
  );

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(() => {
    resultRef.current = result;
  }, [result]);
  useEffect(
    () => () => {
      itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      resultRef.current && URL.revokeObjectURL(resultRef.current.url);
    },
    [],
  );

  const replaceResult = (next: StitchResultState | null) => {
    setResult((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return next;
    });
  };

  const addItems = (files: File[]) => {
    const supported = files.filter(isSupportedImage);
    if (supported.length !== files.length) toast.warning("已忽略非 JPEG、PNG、WebP 图片");
    if (!supported.length) return;
    setItems((previous) => {
      const known = new Set(previous.map((item) => item.id));
      const available = Math.max(0, MAX_FILES - previous.length);
      const added = supported
        .filter((file) => !known.has(`${file.name}:${file.size}:${file.lastModified}`))
        .slice(0, available)
        .map((file) => ({
          id: `${file.name}:${file.size}:${file.lastModified}`,
          file,
          previewUrl: URL.createObjectURL(file),
        }));
      if (added.length < supported.length) toast.warning(`一次最多拼接 ${MAX_FILES} 张图片`);
      return [...previous, ...added];
    });
    replaceResult(null);
  };

  const removeItem = (id: string) => {
    setItems((previous) => {
      const removed = previous.find((item) => item.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      return previous.filter((item) => item.id !== id);
    });
    replaceResult(null);
  };

  const clearItems = () => {
    setItems((previous) => {
      previous.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      return [];
    });
    replaceResult(null);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setItems((previous) => {
      const from = previous.findIndex((item) => item.id === active.id);
      const to = previous.findIndex((item) => item.id === over.id);
      return from === -1 || to === -1 ? previous : arrayMove(previous, from, to);
    });
    replaceResult(null);
  };

  const combine = async () => {
    if (items.length < 2) {
      toast.error("请至少选择两张图片");
      return;
    }
    setWorking(true);
    try {
      const output = await stitchImages(
        items.map((item) => item.file),
        options,
      );
      replaceResult({
        blob: output.blob,
        url: URL.createObjectURL(output.blob),
        width: output.width,
        height: output.height,
        fileName: output.fileName,
      });
      toast.success(`已拼接 ${items.length} 张图片`);
    } catch (error) {
      toast.error((error as Error).message || "图片拼接失败，请重试");
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="shrink-0 text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Images className="size-5 sm:size-6" />
            图片拼接 / 长图
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            拖拽排序后横向、纵向或网格拼接，图片全程在浏览器本地处理，不会上传
          </p>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  addItems(Array.from(event.dataTransfer.files));
                }}
                className={cn(
                  "flex w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-8",
                  dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                )}
              >
                <FileUp className="size-7 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">点击选择图片，或将多张图片拖拽到此处</span>
                <span className="text-xs text-muted-foreground">支持 JPEG / PNG / WebP，单次最多 {MAX_FILES} 张</span>
              </button>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                className="hidden"
                onChange={(event) => {
                  addItems(Array.from(event.target.files || []));
                  event.target.value = "";
                }}
              />
            </Card>
            {items.length > 0 && (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">已选 {items.length} 张图片</p>
                  <div className="flex gap-2">
                    <span className="hidden text-xs text-muted-foreground sm:inline">拖动手柄调整拼接顺序</span>
                    <Button variant="outline" size="sm" onClick={clearItems} disabled={working}>
                      <Trash2 className="size-4" />
                      清空
                    </Button>
                  </div>
                </div>
                <DndContext sensors={sensors} onDragEnd={onDragEnd}>
                  <SortableContext items={items.map((item) => item.id)} strategy={rectSortingStrategy}>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                      {items.map((item, index) => (
                        <SortableImageItem
                          key={item.id}
                          item={item}
                          index={index}
                          onRemove={removeItem}
                          disabled={working}
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
              </Card>
            )}
          </div>
          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>拼接方向</Label>
                  <div className="grid grid-cols-3 rounded-lg border p-1">
                    {(
                      [
                        ["vertical", "纵向"],
                        ["horizontal", "横向"],
                        ["grid", "网格"],
                      ] as Array<[StitchLayout, string]>
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setLayout(value)}
                        className={cn(
                          "min-h-9 rounded-md px-2 text-sm",
                          layout === value && "bg-primary text-primary-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {layout === "grid" && (
                  <div className="space-y-2">
                    <Label htmlFor="grid-columns">每行图片数</Label>
                    <Input
                      id="grid-columns"
                      type="number"
                      min={1}
                      max={12}
                      inputMode="numeric"
                      value={gridColumns}
                      onChange={(event) => setGridColumns(Math.max(1, Math.min(12, Number(event.target.value) || 1)))}
                    />
                  </div>
                )}
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <Label htmlFor="stitch-gap">图片间距</Label>
                    <span className="text-xs text-muted-foreground">{gap}px</span>
                  </div>
                  <Slider
                    id="stitch-gap"
                    min={0}
                    max={120}
                    step={1}
                    value={[gap]}
                    onValueChange={([value]) => setGap(value || 0)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="stitch-background">背景色</Label>
                    <Input
                      id="stitch-background"
                      type="color"
                      value={backgroundColor}
                      onChange={(event) => setBackgroundColor(event.target.value)}
                      className="h-9 p-1"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="stitch-format">输出格式</Label>
                    <select
                      id="stitch-format"
                      value={outputFormat}
                      onChange={(event) => setOutputFormat(event.target.value as StitchOutputFormat)}
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                    >
                      <option value="image/png">PNG</option>
                      <option value="image/jpeg">JPG</option>
                      <option value="image/webp">WebP</option>
                    </select>
                  </div>
                </div>
                {outputFormat !== "image/png" && (
                  <div className="space-y-2">
                    <div className="flex justify-between">
                      <Label htmlFor="stitch-quality">输出质量</Label>
                      <span className="text-xs text-muted-foreground">{Math.round(quality * 100)}%</span>
                    </div>
                    <Slider
                      id="stitch-quality"
                      min={0.4}
                      max={1}
                      step={0.01}
                      value={[quality]}
                      onValueChange={([value]) => setQuality(value || 0.4)}
                    />
                  </div>
                )}
              </div>
            </Card>
            <Button className="w-full" onClick={() => void combine()} disabled={items.length < 2 || working}>
              {working ? <Loader2 className="size-4 animate-spin" /> : <Images className="size-4" />}
              {working ? "正在拼接…" : "生成拼接图片"}
            </Button>
            {result && (
              <Card className="overflow-hidden p-3 sm:p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">拼接结果</p>
                  <span className="text-xs text-muted-foreground">
                    {result.width} × {result.height}
                  </span>
                </div>
                <div className="flex max-h-80 items-center justify-center overflow-hidden rounded border bg-muted/30">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={result.url} alt="图片拼接结果" className="max-h-80 max-w-full object-contain" />
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{formatFileSize(result.blob.size)}</span>
                  <Button size="sm" onClick={() => saveAs(result.blob, result.fileName)}>
                    <Download className="size-4" />
                    下载
                  </Button>
                </div>
              </Card>
            )}
          </div>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          提示：默认保持原图像素，不会拉伸图片；不同尺寸在横向/纵向模式会自动居中留白。
        </p>
      </div>
    </div>
  );
}
