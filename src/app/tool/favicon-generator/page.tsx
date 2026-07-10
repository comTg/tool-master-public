"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  FAVICON_SIZES,
  type FaviconSize,
  ICON_STYLE_PRESETS,
  type IconCropTransform,
  type IconFitMode,
  type IconStyleOptions,
  type IconStylePreset,
  constrainIconCropTransform,
  createIco,
  getCropImageBounds,
  getIconStylePreset,
  normalizeIconFileName,
  normalizeIconStyle,
} from "@/lib/favicon-generator";
import { saveAs } from "file-saver";
import JSZip from "jszip";
import { Download, FileArchive, ImagePlus, LoaderCircle, Maximize2, Move, RotateCcw } from "lucide-react";
import { type ChangeEvent, type PointerEvent, type WheelEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type FitMode = IconFitMode;
interface GeneratedIcon {
  size: FaviconSize;
  blob: Blob;
  url: string;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("图像编码失败"))), "image/png"),
  );
}

function fileStem(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "");
}

function outputName(size: FaviconSize): string {
  if (size === 16) return "favicon-16x16.png";
  if (size === 32) return "favicon-32x32.png";
  if (size === 48) return "favicon-48x48.png";
  if (size === 180) return "apple-touch-icon.png";
  if (size === 192) return "android-chrome-192x192.png";
  if (size === 512) return "android-chrome-512x512.png";
  return `icon-${size}x${size}.png`;
}

/** 将颜色选择器的十六进制颜色转为带透明度的 Canvas 阴影颜色。 */
function withOpacity(color: string, opacity: number): string {
  const value = color.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((part) => `${part}${part}`)
          .join("")
      : value;
  if (!/^[\da-f]{6}$/i.test(full)) return `rgba(0, 0, 0, ${opacity / 100})`;
  const number = Number.parseInt(full, 16);
  return `rgba(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255}, ${opacity / 100})`;
}

function drawShapePath(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  options: IconStyleOptions,
) {
  context.beginPath();
  if (options.shape === "circle") {
    context.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    return;
  }
  context.roundRect(x, y, size, size, Math.min(size / 2, (size * options.cornerRadius) / 100));
}

/** 在画布中绘制带背景、圆角、边距与阴影的单个应用图标。 */
function drawStyledIcon(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  canvasSize: number,
  fitMode: FitMode,
  options: IconStyleOptions,
  crop: IconCropTransform,
) {
  const outerMargin = (canvasSize * options.outerMargin) / 100;
  const cardSize = Math.max(1, canvasSize - outerMargin * 2);
  const contentPadding = (cardSize * options.contentPadding) / 100;
  const contentSize = Math.max(1, cardSize - contentPadding * 2);

  // 背景形状单独绘制，阴影才能落在裁剪区域之外。
  if (!options.transparentBackground) {
    context.save();
    if (options.shadow.enabled) {
      context.shadowColor = withOpacity(options.shadow.color, options.shadow.opacity);
      context.shadowBlur = (canvasSize * options.shadow.blur) / 100;
      context.shadowOffsetY = (canvasSize * options.shadow.offsetY) / 100;
    }
    drawShapePath(context, outerMargin, outerMargin, cardSize, options);
    context.fillStyle = options.backgroundColor;
    context.fill();
    context.restore();
  }

  // 背景和原图共用外形裁剪，且原图受内容安全区约束。
  context.save();
  drawShapePath(context, outerMargin, outerMargin, cardSize, options);
  context.clip();
  if (!options.transparentBackground) {
    context.fillStyle = options.backgroundColor;
    context.fillRect(outerMargin, outerMargin, cardSize, cardSize);
  }
  const contentOrigin = outerMargin + contentPadding;
  context.beginPath();
  context.rect(contentOrigin, contentOrigin, contentSize, contentSize);
  context.clip();

  const bounds = getCropImageBounds(image.width, image.height, fitMode, crop.zoom);
  const width = (bounds.width / 100) * contentSize;
  const height = (bounds.height / 100) * contentSize;
  const x = contentOrigin + ((100 - bounds.width) / 2 + crop.offsetX) * (contentSize / 100);
  const y = contentOrigin + ((100 - bounds.height) / 2 + crop.offsetY) * (contentSize / 100);
  context.drawImage(image, x, y, width, height);
  context.restore();
}

function RangeControl({
  id,
  label,
  value,
  min,
  max,
  unit = "%",
  step = 1,
  disabled = false,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} className={disabled ? "text-muted-foreground" : undefined}>
          {label}
        </Label>
        <span className="text-xs tabular-nums text-muted-foreground">
          {value}
          {unit}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-9 w-full cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50"
      />
    </div>
  );
}

export default function FaviconGeneratorPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [fileName, setFileName] = useState("app-icon");
  const [fitMode, setFitMode] = useState<FitMode>("contain");
  const [presetId, setPresetId] = useState<IconStylePreset>("custom");
  const [style, setStyle] = useState<IconStyleOptions>(() => getIconStylePreset("custom").options);
  const [crop, setCrop] = useState<IconCropTransform>({ zoom: 1, offsetX: 0, offsetY: 0 });
  const [icons, setIcons] = useState<GeneratedIcon[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const dragRef = useRef<DragState | null>(null);

  const cropBounds = useMemo(
    () => (image ? getCropImageBounds(image.width, image.height, fitMode, crop.zoom) : null),
    [crop.zoom, fitMode, image],
  );

  useEffect(
    () => () => {
      icons.forEach((icon) => URL.revokeObjectURL(icon.url));
    },
    [icons],
  );

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast.error("请选择 PNG、JPG、WebP 等图片文件");
    const reader = new FileReader();
    reader.onload = () => {
      const source = new Image();
      source.onload = () => {
        setImage(source);
        setPreviewUrl(String(reader.result));
        setFileName(normalizeIconFileName(fileStem(file.name)));
        setCrop({ zoom: 1, offsetX: 0, offsetY: 0 });
        setIcons([]);
      };
      source.onerror = () => toast.error("图片读取失败，请换一张图片重试");
      source.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const updateStyle = <Key extends keyof IconStyleOptions>(key: Key, value: IconStyleOptions[Key]) => {
    setPresetId("custom");
    setStyle((current) => ({ ...current, [key]: value }));
    setIcons([]);
  };

  const updateShadow = <Key extends keyof IconStyleOptions["shadow"]>(
    key: Key,
    value: IconStyleOptions["shadow"][Key],
  ) => {
    setPresetId("custom");
    setStyle((current) => ({ ...current, shadow: { ...current.shadow, [key]: value } }));
    setIcons([]);
  };

  const applyPreset = (id: IconStylePreset) => {
    const preset = getIconStylePreset(id);
    setPresetId(id);
    setFitMode(preset.fitMode);
    setCrop((current) => (image ? constrainIconCropTransform(current, image, preset.fitMode) : current));
    setStyle(preset.options);
    setIcons([]);
  };

  const changeFitMode = (nextMode: FitMode) => {
    setPresetId("custom");
    setFitMode(nextMode);
    setCrop((current) => (image ? constrainIconCropTransform(current, image, nextMode) : current));
    setIcons([]);
  };

  const changeCropZoom = (zoom: number) => {
    setCrop((current) => (image ? constrainIconCropTransform({ ...current, zoom }, image, fitMode) : current));
    setIcons([]);
  };

  const zoomByWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!image) return;
    event.preventDefault();
    // 触控板与鼠标滚轮均按小步长缩放，避免一次滚动跳过理想位置。
    const nextZoom = Math.round(Math.min(3, Math.max(1, crop.zoom - event.deltaY * 0.002)) * 100) / 100;
    if (nextZoom !== crop.zoom) changeCropZoom(nextZoom);
  };

  const resetCrop = () => {
    setCrop({ zoom: 1, offsetX: 0, offsetY: 0 });
    setIcons([]);
  };

  const startDragging = (event: PointerEvent<HTMLDivElement>) => {
    if (!image) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: crop.offsetX,
      offsetY: crop.offsetY,
    };
    setIcons([]);
  };

  const moveCrop = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!image || !drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const offsetX = drag.offsetX + ((event.clientX - drag.startX) / bounds.width) * 100;
    const offsetY = drag.offsetY + ((event.clientY - drag.startY) / bounds.height) * 100;
    setCrop((current) => constrainIconCropTransform({ ...current, offsetX, offsetY }, image, fitMode));
  };

  const endDragging = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const setTransparentBackground = (transparentBackground: boolean) => {
    setPresetId("custom");
    setStyle((current) => ({
      ...current,
      transparentBackground,
      shadow: { ...current.shadow, enabled: transparentBackground ? false : current.shadow.enabled },
    }));
    setIcons([]);
  };

  const generate = async () => {
    if (!image) return toast.error("请先上传一张图片");
    setIsGenerating(true);
    try {
      const renderStyle = normalizeIconStyle(style);
      const generated = await Promise.all(
        FAVICON_SIZES.map(async (size) => {
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("浏览器不支持 Canvas");
          drawStyledIcon(context, image, size, fitMode, renderStyle, crop);
          const blob = await canvasToBlob(canvas);
          return { size, blob, url: URL.createObjectURL(blob) };
        }),
      );
      setIcons(generated);
      toast.success("已生成 6 种常用尺寸");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "图标生成失败");
    } finally {
      setIsGenerating(false);
    }
  };

  const downloadIcon = (icon: GeneratedIcon) => saveAs(icon.blob, outputName(icon.size));

  const buildIcoBlob = async () => {
    const icoParts = await Promise.all(
      icons
        .filter((icon) => icon.size <= 48)
        .map(async (icon) => ({ size: icon.size, data: new Uint8Array(await icon.blob.arrayBuffer()) })),
    );
    return new Blob([createIco(icoParts)], { type: "image/x-icon" });
  };

  const downloadIco = async () => {
    if (!icons.length) return toast.error("请先生成图标");
    saveAs(await buildIcoBlob(), "favicon.ico");
  };

  const downloadZip = async () => {
    if (!icons.length) return toast.error("请先生成图标");
    const zip = new JSZip();
    icons.forEach((icon) => zip.file(outputName(icon.size), icon.blob));
    zip.file("favicon.ico", await buildIcoBlob());
    zip.file(
      "README.txt",
      "图标由 Tool Master 在浏览器本地生成。favicon.ico 可放置在网站根目录；其余 PNG 可按文件名直接引用。\n",
    );
    saveAs(await zip.generateAsync({ type: "blob" }), `${normalizeIconFileName(fileName)}-icons.zip`);
    toast.success("图标 ZIP 包已开始下载");
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="shrink-0 flex items-center justify-center gap-2">
          <ImagePlus className="h-5 w-5 sm:h-6 sm:w-6" />
          <h1 className="text-lg font-bold sm:text-2xl">Favicon / App 图标生成</h1>
          <span className="hidden text-xs text-muted-foreground md:inline">
            一张图片生成常用 PNG、favicon.ico 和 ZIP，全程本地处理不上传
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-4 xl:grid-cols-[minmax(0,300px)_minmax(0,320px)_minmax(0,1fr)]">
          <Card
            data-testid="icon-crop-panel"
            className="self-start flex w-full flex-col gap-3 p-3 sm:p-4 xl:sticky xl:top-3 xl:col-start-1 xl:row-start-1"
          >
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleFile}
              className="hidden"
            />
            <Button variant="outline" onClick={() => inputRef.current?.click()} className="h-28 border-dashed">
              <span className="flex flex-col items-center gap-2">
                <ImagePlus size={24} />
                上传图片
              </span>
            </Button>
            {previewUrl && cropBounds ? (
              <div className="space-y-3">
                <div
                  role="application"
                  aria-label="图标裁剪定位预览，拖动原图选择生成区域"
                  onPointerDown={startDragging}
                  onPointerMove={moveCrop}
                  onPointerUp={endDragging}
                  onPointerCancel={endDragging}
                  onWheel={zoomByWheel}
                  className="relative mx-auto aspect-square w-full max-w-72 touch-none select-none overflow-hidden rounded-xl border bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%),linear-gradient(-45deg,#e5e7eb_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e5e7eb_75%),linear-gradient(-45deg,transparent_75%,#e5e7eb_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0] cursor-grab active:cursor-grabbing"
                >
                  <img
                    src={previewUrl}
                    alt="可拖动定位的原图"
                    draggable={false}
                    className="pointer-events-none absolute max-w-none select-none"
                    style={{
                      width: `${cropBounds.width}%`,
                      height: `${cropBounds.height}%`,
                      left: `${(100 - cropBounds.width) / 2 + crop.offsetX}%`,
                      top: `${(100 - cropBounds.height) / 2 + crop.offsetY}%`,
                    }}
                  />
                  <div className="pointer-events-none absolute inset-0 border-2 border-primary/80">
                    <span className="absolute bottom-0 left-1/3 top-0 border-l border-primary/50" />
                    <span className="absolute bottom-0 left-2/3 top-0 border-l border-primary/50" />
                    <span className="absolute left-0 right-0 top-1/3 border-t border-primary/50" />
                    <span className="absolute left-0 right-0 top-2/3 border-t border-primary/50" />
                  </div>
                  <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-2 py-1 text-[11px] text-white">
                    拖动原图定位
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Move size={14} /> 1:1 生成区域
                  </span>
                  <Button variant="ghost" size="sm" onClick={resetCrop} className="gap-1.5">
                    <RotateCcw size={14} />
                    重置位置
                  </Button>
                </div>
                <RangeControl
                  id="crop-zoom"
                  label="放大"
                  value={crop.zoom}
                  min={1}
                  max={3}
                  step={0.01}
                  unit="×"
                  onChange={changeCropZoom}
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  拖拽移动；鼠标滚轮或滑杆放大。预览中的正方形区域会直接用于生成所有图标尺寸。
                </p>
              </div>
            ) : (
              <div className="flex aspect-square max-h-56 items-center justify-center rounded-lg border bg-muted/40 text-sm text-muted-foreground">
                上传后预览将在这里显示
              </div>
            )}
          </Card>

          <Card
            data-testid="icon-settings-panel"
            className="self-start flex w-full flex-col gap-4 p-3 sm:p-4 xl:col-start-2 xl:row-start-1"
          >
            <div className="space-y-1.5">
              <Label htmlFor="icon-file-name">下载文件名</Label>
              <Input id="icon-file-name" value={fileName} onChange={(e) => setFileName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fit-mode">图片适配方式</Label>
              <select
                id="fit-mode"
                value={fitMode}
                onChange={(event) => changeFitMode(event.target.value as FitMode)}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="contain">完整保留（透明留白）</option>
                <option value="cover">裁剪填充（铺满画布）</option>
              </select>
            </div>
            <div className="space-y-2 border-t pt-4">
              <Label className="text-sm">风格预设</Label>
              <div className="grid grid-cols-3 gap-2">
                {ICON_STYLE_PRESETS.map((preset) => (
                  <Button
                    key={preset.id}
                    type="button"
                    variant={presetId === preset.id ? "default" : "outline"}
                    onClick={() => applyPreset(preset.id)}
                    className="h-auto min-h-10 whitespace-normal px-1.5 py-2 text-center text-xs"
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {presetId === "custom"
                  ? "自定义：可继续展开高级外观参数微调。"
                  : `当前预设：${ICON_STYLE_PRESETS.find((preset) => preset.id === presetId)?.description}`}
              </p>
            </div>
            <details className="group rounded-lg border px-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm font-medium">
                高级外观与投影
                <span className="text-xs font-normal text-muted-foreground group-open:hidden">按需展开</span>
              </summary>
              <div className="space-y-3 border-t py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label htmlFor="transparent-background">透明背景</Label>
                    <p className="mt-0.5 text-xs text-muted-foreground">启用后不会绘制底色和投影</p>
                  </div>
                  <Switch
                    id="transparent-background"
                    checked={style.transparentBackground}
                    onCheckedChange={setTransparentBackground}
                    aria-label="透明背景"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  <div className="space-y-1.5">
                    <Label htmlFor="icon-shape">外形</Label>
                    <select
                      id="icon-shape"
                      value={style.shape}
                      onChange={(event) => updateStyle("shape", event.target.value as IconStyleOptions["shape"])}
                      className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring"
                    >
                      <option value="rounded">圆角方形</option>
                      <option value="circle">圆形</option>
                    </select>
                  </div>
                  <div className="flex items-end gap-3">
                    <input
                      id="background-color"
                      type="color"
                      value={style.backgroundColor}
                      disabled={style.transparentBackground}
                      onChange={(event) => updateStyle("backgroundColor", event.target.value)}
                      className="h-10 w-12 cursor-pointer rounded border bg-background p-1 disabled:cursor-not-allowed disabled:opacity-50"
                    />
                    <div className="min-w-0 flex-1">
                      <Label htmlFor="background-color">背景颜色</Label>
                      <p className="truncate text-xs text-muted-foreground">
                        {style.transparentBackground ? "透明" : style.backgroundColor}
                      </p>
                    </div>
                  </div>
                </div>
                <RangeControl
                  id="corner-radius"
                  label="圆角"
                  value={style.cornerRadius}
                  min={0}
                  max={50}
                  disabled={style.shape === "circle"}
                  onChange={(value) => updateStyle("cornerRadius", value)}
                />
                <RangeControl
                  id="content-padding"
                  label="内容内边距"
                  value={style.contentPadding}
                  min={0}
                  max={40}
                  onChange={(value) => updateStyle("contentPadding", value)}
                />
                <RangeControl
                  id="outer-margin"
                  label="画布外边距"
                  value={style.outerMargin}
                  min={0}
                  max={24}
                  onChange={(value) => updateStyle("outerMargin", value)}
                />
              </div>
              <div className="space-y-3 border-t py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label htmlFor="icon-shadow">投影</Label>
                    <p className="mt-0.5 text-xs text-muted-foreground">为底色卡片添加柔和阴影</p>
                  </div>
                  <Switch
                    id="icon-shadow"
                    checked={style.shadow.enabled}
                    disabled={style.transparentBackground}
                    onCheckedChange={(enabled) => updateShadow("enabled", enabled)}
                    aria-label="投影"
                  />
                </div>
                {style.shadow.enabled && !style.transparentBackground && (
                  <div className="space-y-3 rounded-lg bg-muted/40 p-3">
                    <div className="flex items-end gap-3">
                      <input
                        id="shadow-color"
                        type="color"
                        value={style.shadow.color}
                        onChange={(event) => updateShadow("color", event.target.value)}
                        className="h-10 w-12 cursor-pointer rounded border bg-background p-1"
                      />
                      <Label htmlFor="shadow-color">阴影颜色</Label>
                    </div>
                    <RangeControl
                      id="shadow-blur"
                      label="模糊"
                      value={style.shadow.blur}
                      min={0}
                      max={30}
                      onChange={(value) => updateShadow("blur", value)}
                    />
                    <RangeControl
                      id="shadow-offset"
                      label="垂直偏移"
                      value={style.shadow.offsetY}
                      min={-12}
                      max={20}
                      onChange={(value) => updateShadow("offsetY", value)}
                    />
                    <RangeControl
                      id="shadow-opacity"
                      label="不透明度"
                      value={style.shadow.opacity}
                      min={0}
                      max={100}
                      onChange={(value) => updateShadow("opacity", value)}
                    />
                  </div>
                )}
              </div>
            </details>
            <Button onClick={generate} disabled={!image || isGenerating} className="gap-1.5">
              {isGenerating ? <LoaderCircle className="animate-spin" size={16} /> : <Maximize2 size={16} />}
              {isGenerating ? "生成中…" : "生成全部图标"}
            </Button>
          </Card>

          <Card
            data-testid="icon-output-panel"
            className="self-start min-w-0 p-3 sm:p-4 lg:col-span-2 xl:col-span-1 xl:col-start-3 xl:row-start-1"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold">生成结果</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  16、32、48、180、192、512 px，保留所选背景、边距与投影
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={downloadIco} disabled={!icons.length} className="gap-1.5">
                  <Download size={16} />
                  下载 favicon.ico
                </Button>
                <Button onClick={downloadZip} disabled={!icons.length} className="gap-1.5">
                  <FileArchive size={16} />
                  下载 ZIP 包
                </Button>
              </div>
            </div>
            {icons.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {icons.map((icon) => (
                  <div key={icon.size} className="flex min-w-0 flex-col items-center gap-2 rounded-lg border p-3">
                    <div className="flex h-24 w-full items-center justify-center rounded bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%),linear-gradient(-45deg,#e5e7eb_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e5e7eb_75%),linear-gradient(-45deg,transparent_75%,#e5e7eb_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0]">
                      <img src={icon.url} alt={`${icon.size} px 图标`} className="max-h-20 max-w-20 object-contain" />
                    </div>
                    <span className="text-sm font-medium">
                      {icon.size} × {icon.size}
                    </span>
                    <Button variant="outline" size="sm" onClick={() => downloadIcon(icon)} className="w-full gap-1">
                      <Download size={14} />
                      PNG
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex min-h-44 items-center justify-center rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                上传图片并点击“生成全部图标”后，在这里查看结果
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
