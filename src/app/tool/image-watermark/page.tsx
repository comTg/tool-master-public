"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  type WatermarkKind,
  type WatermarkOptions,
  type WatermarkOutputFormat,
  type WatermarkPosition,
  addWatermark,
} from "@/lib/image-watermark";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import JSZip from "jszip";
import { Download, FileImage, FileUp, ImageIcon, Loader2, Stamp, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

interface UploadItem {
  id: string;
  file: File;
  previewUrl: string;
}

const POSITIONS: Array<{ value: WatermarkPosition; label: string }> = [
  { value: "top-left", label: "左上" },
  { value: "top-center", label: "顶部居中" },
  { value: "top-right", label: "右上" },
  { value: "center", label: "居中" },
  { value: "bottom-left", label: "左下" },
  { value: "bottom-center", label: "底部居中" },
  { value: "bottom-right", label: "右下" },
];

const MAX_FILES = 50;

function isSupportedImage(file: File): boolean {
  return ["image/jpeg", "image/png", "image/webp"].includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);
}

export default function ImageWatermarkPage() {
  const [files, setFiles] = useState<UploadItem[]>([]);
  const [kind, setKind] = useState<WatermarkKind>("text");
  const [text, setText] = useState("仅供内部使用");
  const [logo, setLogo] = useState<File | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [position, setPosition] = useState<WatermarkPosition>("bottom-right");
  const [opacity, setOpacity] = useState(0.65);
  const [fontSize, setFontSize] = useState(42);
  const [imageScale, setImageScale] = useState(0.18);
  const [color, setColor] = useState("#ffffff");
  const [margin, setMargin] = useState(24);
  const [rotation, setRotation] = useState(0);
  const [outputFormat, setOutputFormat] = useState<WatermarkOutputFormat>("original");
  const [quality, setQuality] = useState(0.92);
  const [dragging, setDragging] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [working, setWorking] = useState(false);
  const [completed, setCompleted] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<UploadItem[]>([]);

  const options = useMemo<WatermarkOptions>(
    () => ({
      kind,
      text,
      imageFile: logo,
      position,
      opacity,
      fontSize,
      imageScale,
      color,
      margin,
      rotation,
      outputFormat,
      quality,
    }),
    [kind, text, logo, position, opacity, fontSize, imageScale, color, margin, rotation, outputFormat, quality],
  );

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  // 仅在工具卸载时兜底回收尚未手动释放的预览 URL，不能把 files 作为
  // cleanup 依赖，否则每次增删文件都会使仍在展示的缩略图失效。
  useEffect(
    () => () => {
      filesRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    },
    [],
  );

  useEffect(() => {
    if (!logo) {
      setLogoUrl(null);
      return;
    }
    const url = URL.createObjectURL(logo);
    setLogoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);

  useEffect(() => {
    const first = files[0]?.file;
    if (!first || (kind === "text" && !text.trim()) || (kind === "image" && !logo)) {
      setPreviewing(false);
      setPreviewUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return null;
      });
      return;
    }

    let cancelled = false;
    setPreviewing(true);
    const timer = window.setTimeout(() => {
      void addWatermark(first, options)
        .then((result) => {
          if (cancelled) return;
          const url = URL.createObjectURL(result.blob);
          setPreviewUrl((previous) => {
            if (previous) URL.revokeObjectURL(previous);
            return url;
          });
        })
        .catch(() => {
          if (!cancelled) setPreviewUrl(null);
        })
        .finally(() => {
          if (!cancelled) setPreviewing(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [files, kind, text, logo, options]);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const addFiles = useCallback((candidates: File[]) => {
    const supported = candidates.filter(isSupportedImage);
    if (supported.length !== candidates.length) toast.warning("已忽略非 JPEG、PNG、WebP 图片");
    if (!supported.length) return;

    setFiles((previous) => {
      const known = new Set(previous.map((item) => `${item.file.name}:${item.file.size}:${item.file.lastModified}`));
      const additions = supported
        .filter((file) => !known.has(`${file.name}:${file.size}:${file.lastModified}`))
        .slice(0, Math.max(0, MAX_FILES - previous.length))
        .map((file) => ({
          id: `${file.name}:${file.size}:${file.lastModified}`,
          file,
          previewUrl: URL.createObjectURL(file),
        }));
      if (supported.length > additions.length && previous.length + additions.length >= MAX_FILES) {
        toast.warning(`一次最多处理 ${MAX_FILES} 张图片`);
      }
      return [...previous, ...additions];
    });
  }, []);

  const clearFiles = () => {
    setFiles((previous) => {
      previous.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      return [];
    });
  };

  const removeFile = (id: string) => {
    setFiles((previous) => {
      const removed = previous.find((item) => item.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      return previous.filter((item) => item.id !== id);
    });
  };

  const processAll = async () => {
    if (!files.length) return;
    if (kind === "text" && !text.trim()) {
      toast.error("请输入水印文字");
      return;
    }
    if (kind === "image" && !logo) {
      toast.error("请选择水印图片");
      return;
    }

    setWorking(true);
    setCompleted(0);
    const zip = new JSZip();
    let successCount = 0;
    let failureCount = 0;
    try {
      for (const [index, item] of files.entries()) {
        try {
          const result = await addWatermark(item.file, options);
          if (files.length === 1) {
            saveAs(result.blob, result.fileName);
          } else {
            zip.file(result.fileName, result.blob);
          }
          successCount += 1;
        } catch {
          failureCount += 1;
        } finally {
          setCompleted(index + 1);
        }
      }
      if (files.length > 1 && successCount > 0) {
        const blob = await zip.generateAsync({ type: "blob" });
        saveAs(blob, "图片水印.zip");
      }
      if (successCount) toast.success(`已处理 ${successCount} 张图片${failureCount ? `，${failureCount} 张失败` : ""}`);
      else toast.error("没有图片处理成功，请检查文件格式后重试");
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="shrink-0 text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Stamp className="size-5 sm:size-6" />
            批量图片水印
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            批量添加文字或图片水印，全程在浏览器本地处理，图片不会上传
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  addFiles(Array.from(event.dataTransfer.files));
                }}
                className={cn(
                  "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors sm:p-8",
                  dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                )}
              >
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="flex w-full flex-col items-center justify-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <FileUp className="size-7 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">点击选择图片，或将多张图片拖拽到此处</span>
                  <span className="text-xs text-muted-foreground">支持 JPEG / PNG / WebP，单次最多 {MAX_FILES} 张</span>
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    addFiles(Array.from(event.target.files || []));
                    event.target.value = "";
                  }}
                />
              </div>
            </Card>

            {files.length > 0 && (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">已选 {files.length} 张图片</p>
                  <Button variant="outline" size="sm" onClick={clearFiles} disabled={working}>
                    <Trash2 className="size-4" />
                    清空
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                  {files.map((item) => (
                    <div key={item.id} className="group relative min-w-0 overflow-hidden rounded-lg border bg-muted/20">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={item.previewUrl} alt={item.file.name} className="aspect-square w-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeFile(item.id)}
                        disabled={working}
                        aria-label={`移除 ${item.file.name}`}
                        className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-full bg-background/90 text-muted-foreground shadow-sm hover:text-destructive disabled:opacity-50"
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
                  ))}
                </div>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="mb-3 flex rounded-lg border p-1">
                <button
                  type="button"
                  onClick={() => setKind("text")}
                  className={cn(
                    "min-h-9 flex-1 rounded-md px-2 text-sm",
                    kind === "text" && "bg-primary text-primary-foreground",
                  )}
                >
                  文字水印
                </button>
                <button
                  type="button"
                  onClick={() => setKind("image")}
                  className={cn(
                    "min-h-9 flex-1 rounded-md px-2 text-sm",
                    kind === "image" && "bg-primary text-primary-foreground",
                  )}
                >
                  图片水印
                </button>
              </div>

              <div className="space-y-4">
                {kind === "text" ? (
                  <div className="space-y-2">
                    <Label htmlFor="watermark-text">水印文字</Label>
                    <Input
                      id="watermark-text"
                      value={text}
                      maxLength={100}
                      onChange={(event) => setText(event.target.value)}
                      placeholder="例如：仅供内部使用"
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label>水印图片</Label>
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => logoInputRef.current?.click()}>
                        <ImageIcon className="size-4" />
                        选择图片
                      </Button>
                      {logoUrl && (
                        <img src={logoUrl} alt="水印图片预览" className="size-9 rounded border object-contain" />
                      )}
                    </div>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) => {
                        setLogo(event.target.files?.[0] || null);
                        event.target.value = "";
                      }}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="watermark-position">位置</Label>
                  <select
                    id="watermark-position"
                    className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                    value={position}
                    onChange={(event) => setPosition(event.target.value as WatermarkPosition)}
                  >
                    {POSITIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
                {kind === "text" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="watermark-font-size">字号</Label>
                      <span className="text-xs text-muted-foreground">{fontSize}</span>
                    </div>
                    <Slider
                      id="watermark-font-size"
                      min={12}
                      max={160}
                      step={1}
                      value={[fontSize]}
                      onValueChange={([value]) => setFontSize(value || 12)}
                    />
                    <p className="text-[11px] text-muted-foreground">按原图分辨率同比例缩放</p>
                  </div>
                )}
                {kind === "image" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="watermark-image-scale">水印宽度</Label>
                      <span className="text-xs text-muted-foreground">{Math.round(imageScale * 100)}%</span>
                    </div>
                    <Slider
                      id="watermark-image-scale"
                      min={0.05}
                      max={0.6}
                      step={0.01}
                      value={[imageScale]}
                      onValueChange={([value]) => setImageScale(value || 0.05)}
                    />
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="watermark-color">颜色</Label>
                    <Input
                      id="watermark-color"
                      type="color"
                      value={color}
                      onChange={(event) => setColor(event.target.value)}
                      disabled={kind === "image"}
                      className="h-9 p-1"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="watermark-margin">边距</Label>
                    <Input
                      id="watermark-margin"
                      type="number"
                      min={0}
                      max={300}
                      inputMode="numeric"
                      value={margin}
                      onChange={(event) => setMargin(Math.max(0, Number(event.target.value) || 0))}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="watermark-opacity">透明度</Label>
                    <span className="text-xs text-muted-foreground">{Math.round(opacity * 100)}%</span>
                  </div>
                  <Slider
                    id="watermark-opacity"
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={[opacity]}
                    onValueChange={([value]) => setOpacity(value || 0.05)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="watermark-rotation">旋转角度</Label>
                    <Input
                      id="watermark-rotation"
                      type="number"
                      min={-180}
                      max={180}
                      inputMode="numeric"
                      value={rotation}
                      onChange={(event) => setRotation(Math.max(-180, Math.min(180, Number(event.target.value) || 0)))}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="watermark-format">输出格式</Label>
                    <select
                      id="watermark-format"
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                      value={outputFormat}
                      onChange={(event) => setOutputFormat(event.target.value as WatermarkOutputFormat)}
                    >
                      <option value="original">保持原格式</option>
                      <option value="image/jpeg">JPG</option>
                      <option value="image/png">PNG</option>
                      <option value="image/webp">WebP</option>
                    </select>
                  </div>
                </div>
                {outputFormat !== "image/png" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="watermark-quality">输出质量</Label>
                      <span className="text-xs text-muted-foreground">{Math.round(quality * 100)}%</span>
                    </div>
                    <Slider
                      id="watermark-quality"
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

            {files[0] && (
              <Card className="overflow-hidden p-3 sm:p-4">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-medium">首张预览</p>
                  {previewing && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
                </div>
                <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded border bg-muted/30">
                  {previewUrl ? (
                    <img src={previewUrl} alt="水印效果预览" className="h-full w-full object-contain" />
                  ) : (
                    <FileImage className="size-8 text-muted-foreground" />
                  )}
                </div>
              </Card>
            )}
            <Button className="w-full" onClick={() => void processAll()} disabled={!files.length || working}>
              <Download className="size-4" />
              {working ? `正在处理 ${completed} / ${files.length}` : files.length > 1 ? "处理并下载 ZIP" : "处理并下载"}
            </Button>
          </div>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          提示：处理后的图片会重新编码并移除元数据；为保护动画内容，暂不支持 GIF。
        </p>
      </div>
    </div>
  );
}
