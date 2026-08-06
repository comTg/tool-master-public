"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  type ExportFormat,
  MOSAIC_TYPES,
  type MosaicRegion,
  type MosaicType,
  type Point,
  applyMosaic,
  createOutputName,
  defaultStrength,
  encodeImageData,
} from "@/lib/image-mosaic";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import {
  Brush,
  Download,
  EyeOff,
  FileUp,
  Info,
  Loader2,
  RectangleHorizontal,
  Redo2,
  ShieldCheck,
  Trash2,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type Tool = "rect" | "brush";

/** 超过这个像素总量就拒绝，避免手机上直接把标签页拖崩。 */
const MAX_PIXELS = 30_000_000;

interface DraftRect {
  start: Point;
  current: Point;
}

export default function ImageMosaicPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** 原图像素，任何遮盖都从这份数据重新计算，保证撤销后能完全恢复 */
  const sourceRef = useRef<ImageData | null>(null);
  /** 已应用所有区域的结果，导出与预览都用它 */
  const processedRef = useRef<ImageData | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const draftPointsRef = useRef<Point[]>([]);
  const pointerIdRef = useRef<number | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [regions, setRegions] = useState<MosaicRegion[]>([]);
  const [redoStack, setRedoStack] = useState<MosaicRegion[]>([]);
  const [tool, setTool] = useState<Tool>("rect");
  const [type, setType] = useState<MosaicType>("mosaic");
  const [strength, setStrength] = useState(12);
  const [brushRadius, setBrushRadius] = useState(20);
  const [color, setColor] = useState("#111827");
  const [format, setFormat] = useState<ExportFormat>("png");
  const [draftRect, setDraftRect] = useState<DraftRect | null>(null);
  const [brushing, setBrushing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dragging, setDragging] = useState(false);

  /** 把处理结果画到可见 canvas，并叠加正在拖拽的选框（选框只是视觉提示，不写入像素）。 */
  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const offscreen = offscreenRef.current;
    if (!canvas || !offscreen) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(offscreen, 0, 0);

    if (draftRect) {
      const x = Math.min(draftRect.start.x, draftRect.current.x);
      const y = Math.min(draftRect.start.y, draftRect.current.y);
      const width = Math.abs(draftRect.current.x - draftRect.start.x);
      const height = Math.abs(draftRect.current.y - draftRect.start.y);
      context.save();
      context.strokeStyle = "#2563eb";
      context.lineWidth = Math.max(1, canvas.width / 500);
      context.setLineDash([canvas.width / 100, canvas.width / 100]);
      context.strokeRect(x, y, width, height);
      context.restore();
    }
  }, [draftRect]);

  /** 区域变化时重放一遍全部区域：撤销栈只存区域，不存像素快照。 */
  useEffect(() => {
    const source = sourceRef.current;
    if (!source) return;
    const processed = applyMosaic(source, regions);
    processedRef.current = processed;

    let offscreen = offscreenRef.current;
    if (!offscreen) {
      offscreen = document.createElement("canvas");
      offscreenRef.current = offscreen;
    }
    offscreen.width = processed.width;
    offscreen.height = processed.height;
    offscreen.getContext("2d")?.putImageData(processed, 0, 0);
    redraw();
  }, [regions, redraw]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  const loadImage = async (nextFile: File) => {
    if (!nextFile.type.startsWith("image/")) {
      toast.error("请选择图片文件");
      return;
    }
    try {
      const bitmap = await createImageBitmap(nextFile);
      if (bitmap.width * bitmap.height > MAX_PIXELS) {
        bitmap.close();
        toast.error("图片像素过多，请先压缩后再打码");
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("无法创建绘图上下文");
      context.drawImage(bitmap, 0, 0);
      sourceRef.current = context.getImageData(0, 0, bitmap.width, bitmap.height);
      bitmap.close();

      setFile(nextFile);
      setSize({ width: canvas.width, height: canvas.height });
      setRegions([]);
      setRedoStack([]);
      const suggested = defaultStrength(canvas.width, canvas.height);
      setStrength(suggested);
      setBrushRadius(Math.max(8, suggested * 2));
      // PNG 无损但体积大；照片类原本是 JPEG 的就沿用 JPEG。
      setFormat(/jpe?g/i.test(nextFile.type) ? "jpeg" : "png");
    } catch {
      toast.error("无法读取这张图片，可能格式不受支持");
    }
  };

  /** 屏幕坐标 → 图片像素坐标。canvas 的 CSS 尺寸会随容器缩放，必须按 rect 比例换算。 */
  const toImagePoint = (event: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const pushRegion = (region: MosaicRegion) => {
    setRegions((current) => [...current, region]);
    // 新操作会让「重做」失效，这是所有编辑器的通行约定
    setRedoStack([]);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!sourceRef.current || exporting) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerIdRef.current = event.pointerId;
    const point = toImagePoint(event);
    if (tool === "rect") {
      setDraftRect({ start: point, current: point });
    } else {
      draftPointsRef.current = [point];
      setBrushing(true);
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;
    const point = toImagePoint(event);
    if (tool === "rect") {
      setDraftRect((current) => (current ? { ...current, current: point } : null));
      return;
    }
    if (!brushing) return;
    draftPointsRef.current.push(point);
    // 笔刷边画边落地会导致每次移动都重放全部区域，太重；这里只画一条提示线。
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const points = draftPointsRef.current;
    const previous = points[points.length - 2] ?? point;
    context.save();
    context.strokeStyle = "rgba(37, 99, 235, 0.6)";
    context.lineCap = "round";
    context.lineWidth = brushRadius * 2;
    context.beginPath();
    context.moveTo(previous.x, previous.y);
    context.lineTo(point.x, point.y);
    context.stroke();
    context.restore();
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;
    pointerIdRef.current = null;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (tool === "rect") {
      const draft = draftRect;
      setDraftRect(null);
      if (!draft) return;
      const x = Math.min(draft.start.x, draft.current.x);
      const y = Math.min(draft.start.y, draft.current.y);
      const width = Math.abs(draft.current.x - draft.start.x);
      const height = Math.abs(draft.current.y - draft.start.y);
      // 误触会产生 1~2 像素的框，直接忽略
      if (width < 3 || height < 3) {
        redraw();
        return;
      }
      pushRegion({ id, shape: "rect", x, y, width, height, type, strength, color });
      return;
    }

    setBrushing(false);
    const points = draftPointsRef.current;
    draftPointsRef.current = [];
    if (points.length === 0) return;
    pushRegion({ id, shape: "brush", points, radius: brushRadius, type, strength, color });
  };

  const undo = () => {
    if (regions.length === 0) return;
    const last = regions[regions.length - 1];
    setRegions((current) => current.slice(0, -1));
    setRedoStack((current) => [...current, last]);
  };

  const redo = () => {
    const next = redoStack.at(-1);
    if (!next) return;
    setRedoStack((current) => current.slice(0, -1));
    setRegions((current) => [...current, next]);
  };

  const clearRegions = () => {
    if (regions.length === 0) return;
    setRegions([]);
    setRedoStack([]);
  };

  const exportImage = async () => {
    const processed = processedRef.current;
    if (!processed || !file || exporting) return;
    if (regions.length === 0) {
      toast.error("还没有打码区域，先在图片上框选");
      return;
    }
    setExporting(true);
    try {
      const blob = await encodeImageData(processed, format);
      saveAs(blob, createOutputName(file.name, format));
      toast.success(`已导出 ${formatFileSize(blob.size)}，元数据已剥离`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExporting(false);
    }
  };

  const reset = () => {
    sourceRef.current = null;
    processedRef.current = null;
    offscreenRef.current = null;
    setFile(null);
    setSize(null);
    setRegions([]);
    setRedoStack([]);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <EyeOff className="size-5 sm:size-6" />
            图片打码 / 马赛克
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            框选或涂抹要遮盖的区域，直接改写像素不可还原，并自动剥离 EXIF，纯浏览器本地处理不上传
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-4">
          <div className="min-w-0 space-y-3 sm:space-y-4">
            {!file || !size ? (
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
                    const dropped = event.dataTransfer.files?.[0];
                    if (dropped) void loadImage(dropped);
                  }}
                  className={cn(
                    "flex min-h-52 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <FileUp className="size-8 text-muted-foreground" />
                  <span className="text-sm font-medium">点击选择图片，或拖拽到这里</span>
                  <span className="text-xs text-muted-foreground">支持 PNG、JPEG、WebP 等浏览器可解码的格式</span>
                </button>
              </Card>
            ) : (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={file.name}>
                      {file.name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {size.width} × {size.height} · {formatFileSize(file.size)} · 已打码 {regions.length} 处
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={undo} disabled={regions.length === 0}>
                      <Undo2 className="size-4" />
                      撤销
                    </Button>
                    <Button variant="outline" size="sm" onClick={redo} disabled={redoStack.length === 0}>
                      <Redo2 className="size-4" />
                      重做
                    </Button>
                    <Button variant="outline" size="sm" onClick={reset}>
                      重新选择
                    </Button>
                  </div>
                </div>

                <div className="overflow-hidden rounded-md border bg-[repeating-conic-gradient(#e5e7eb_0%_25%,transparent_0%_50%)] bg-[length:16px_16px]">
                  <canvas
                    ref={canvasRef}
                    width={size.width}
                    height={size.height}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    // touch-action:none 让手指拖拽用于框选而不是滚动页面
                    className="block h-auto w-full cursor-crosshair touch-none select-none"
                  />
                </div>
                <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                  {tool === "rect" ? "按住并拖动框选矩形区域" : "按住并涂抹要遮盖的位置"}
                  ；手机上直接用手指操作即可。
                </p>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-xs">工具</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={tool === "rect"}
                      onClick={() => setTool("rect")}
                      className={cn(
                        "flex min-h-9 items-center justify-center gap-1.5 rounded-md border px-2 text-xs transition-colors",
                        tool === "rect" ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      <RectangleHorizontal className="size-4" />
                      矩形框选
                    </button>
                    <button
                      type="button"
                      aria-pressed={tool === "brush"}
                      onClick={() => setTool("brush")}
                      className={cn(
                        "flex min-h-9 items-center justify-center gap-1.5 rounded-md border px-2 text-xs transition-colors",
                        tool === "brush" ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      <Brush className="size-4" />
                      自由涂抹
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs">遮盖方式</Label>
                  <div className="grid grid-cols-1 gap-2">
                    {(Object.keys(MOSAIC_TYPES) as MosaicType[]).map((option) => (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={type === option}
                        onClick={() => setType(option)}
                        className={cn(
                          "rounded-md border p-2 text-left transition-colors",
                          type === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        <span className="block text-xs font-medium">{MOSAIC_TYPES[option].label}</span>
                        <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                          {MOSAIC_TYPES[option].hint}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {type === "solid" ? (
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="solid-color" className="text-xs font-normal text-muted-foreground">
                      遮盖颜色
                    </Label>
                    <input
                      id="solid-color"
                      type="color"
                      value={color}
                      onChange={(event) => setColor(event.target.value)}
                      className="h-9 w-16 cursor-pointer rounded-md border bg-transparent"
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs">{type === "mosaic" ? "马赛克块大小" : "模糊半径"}</Label>
                      <span className="text-xs tabular-nums text-muted-foreground">{strength} px</span>
                    </div>
                    <Slider
                      value={[strength]}
                      min={4}
                      max={80}
                      step={2}
                      onValueChange={(next) => setStrength(next[0] ?? 12)}
                    />
                  </div>
                )}

                {tool === "brush" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs">笔刷半径</Label>
                      <span className="text-xs tabular-nums text-muted-foreground">{brushRadius} px</span>
                    </div>
                    <Slider
                      value={[brushRadius]}
                      min={4}
                      max={120}
                      step={2}
                      onValueChange={(next) => setBrushRadius(next[0] ?? 20)}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label className="text-xs">导出格式</Label>
                  <div className="flex flex-wrap gap-2">
                    {(["png", "jpeg"] as ExportFormat[]).map((option) => (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={format === option}
                        onClick={() => setFormat(option)}
                        className={cn(
                          "min-h-9 rounded-md border px-3 text-xs uppercase transition-colors",
                          format === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        {option === "jpeg" ? "JPEG" : "PNG"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Button className="h-10 w-full" onClick={() => void exportImage()} disabled={!file || exporting}>
                    {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                    {exporting ? "导出中…" : "导出图片"}
                  </Button>
                  <Button
                    variant="outline"
                    className="h-9 w-full"
                    onClick={clearRegions}
                    disabled={regions.length === 0}
                  >
                    <Trash2 className="size-4" />
                    清除全部打码
                  </Button>
                </div>
              </div>
            </Card>

            <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
              <div className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <p>图片只在当前浏览器内处理，不会上传；打码直接改写像素，导出的文件无法还原被遮盖内容。</p>
              </div>
              <div className="mt-2 flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                <p>
                  遮住敏感信息建议用「纯色遮盖」或大块马赛克：模糊强度不足时，文字仍有被辨认的可能。导出会重新编码，原图的
                  EXIF、GPS 等元数据一并丢弃。
                </p>
              </div>
            </Card>
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) void loadImage(selected);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
