"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type IdPhotoLayoutOptions,
  type IdPhotoSheet,
  createIdPhotoSheet,
  getIdPhotoCapacity,
} from "@/lib/id-photo-layout";
import { formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Download, FileImage, FileUp, Images, Loader2, Printer, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const PRESETS = [
  { label: "小一寸（22 × 32mm）", width: 22, height: 32 },
  { label: "一寸（25 × 35mm）", width: 25, height: 35 },
  { label: "二寸（35 × 49mm）", width: 35, height: 49 },
  { label: "五寸照片（89 × 127mm）", width: 89, height: 127 },
];

const DEFAULT_OPTIONS: IdPhotoLayoutOptions = {
  photoWidthMm: 25,
  photoHeightMm: 35,
  paperWidthMm: 210,
  paperHeightMm: 297,
  dpi: 300,
  marginMm: 5,
  gapMm: 2,
  copies: 8,
  backgroundColor: "#ffffff",
  outputFormat: "image/jpeg",
};

function isSupportedImage(file: File): boolean {
  return file.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(file.name);
}

export default function IdPhotoLayoutPage() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [result, setResult] = useState<(IdPhotoSheet & { url: string }) | null>(null);
  const [options, setOptions] = useState<IdPhotoLayoutOptions>(DEFAULT_OPTIONS);
  const [working, setWorking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const resultRef = useRef<(IdPhotoSheet & { url: string }) | null>(null);
  const capacity = useMemo(() => getIdPhotoCapacity(options), [options]);

  useEffect(() => {
    previewUrlRef.current = previewUrl;
  }, [previewUrl]);
  useEffect(() => {
    resultRef.current = result;
  }, [result]);
  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      if (resultRef.current) URL.revokeObjectURL(resultRef.current.url);
    },
    [],
  );
  const updateNumber = (
    key: keyof Pick<IdPhotoLayoutOptions, "photoWidthMm" | "photoHeightMm" | "dpi" | "marginMm" | "gapMm" | "copies">,
    value: string,
  ) => setOptions((current) => ({ ...current, [key]: Number(value) || 0 }));
  const selectFile = (nextFile: File) => {
    if (!isSupportedImage(nextFile)) {
      toast.error("请选择 JPEG、PNG 或 WebP 图片");
      return;
    }
    setFile(nextFile);
    setPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return URL.createObjectURL(nextFile);
    });
    setResult((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return null;
    });
  };
  const generate = async () => {
    if (!file) return;
    setWorking(true);
    try {
      const sheet = await createIdPhotoSheet(file, options);
      setResult((previous) => {
        if (previous) URL.revokeObjectURL(previous.url);
        return { ...sheet, url: URL.createObjectURL(sheet.blob) };
      });
      toast.success(`已排版 ${options.copies} 张证件照`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "证件照排版失败");
    } finally {
      setWorking(false);
    }
  };
  const reset = () => {
    setFile(null);
    setPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return null;
    });
    setResult((previous) => {
      if (previous) URL.revokeObjectURL(previous.url);
      return null;
    });
    setOptions(DEFAULT_OPTIONS);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Images className="size-5 sm:size-6" />
            证件照排版
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            将照片按一寸、二寸等尺寸排到 A4 纸，所有裁切和生成均在浏览器本地完成不上传
          </p>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-4">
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
                  const dropped = event.dataTransfer.files?.[0];
                  if (dropped) selectFile(dropped);
                }}
                className={`flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors ${dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
              >
                <FileUp className="size-7 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">上传一张正面照片，或拖拽到这里</span>
                <span className="text-xs text-muted-foreground">照片会以居中覆盖方式裁切，不会拉伸变形</span>
              </button>
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                className="hidden"
                onChange={(event) => {
                  const selected = event.target.files?.[0];
                  if (selected) selectFile(selected);
                  event.target.value = "";
                }}
              />
            </Card>
            {previewUrl && (
              <Card className="p-3 sm:p-4">
                <p className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <FileImage className="size-4" />
                  {file?.name}
                </p>
                <div className="flex max-h-80 items-center justify-center overflow-hidden rounded-md border bg-muted/30 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={previewUrl} alt="待排版照片" className="max-h-80 max-w-full object-contain" />
                </div>
              </Card>
            )}
            {result && (
              <Card className="p-3 sm:p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">A4 排版结果</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {result.width} × {result.height}px · {formatFileSize(result.blob.size)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() =>
                      saveAs(result.blob, `证件照排版.${options.outputFormat === "image/jpeg" ? "jpg" : "png"}`)
                    }
                  >
                    <Download className="size-4" />
                    下载
                  </Button>
                </div>
                <div className="max-h-96 overflow-auto rounded border bg-muted/20 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={result.url} alt="证件照排版结果" className="h-auto w-full" />
                </div>
              </Card>
            )}
          </div>
          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="photo-preset">照片规格</Label>
                  <select
                    id="photo-preset"
                    value={`${options.photoWidthMm}x${options.photoHeightMm}`}
                    disabled={working}
                    onChange={(event) => {
                      const [width, height] = event.target.value.split("x").map(Number);
                      setOptions((current) => ({ ...current, photoWidthMm: width, photoHeightMm: height }));
                    }}
                    className="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                  >
                    {PRESETS.map((preset) => (
                      <option key={`${preset.width}x${preset.height}`} value={`${preset.width}x${preset.height}`}>
                        {preset.label}
                      </option>
                    ))}
                    <option value={`${options.photoWidthMm}x${options.photoHeightMm}`}>自定义当前尺寸</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="photo-width">宽（mm）</Label>
                    <Input
                      id="photo-width"
                      type="number"
                      inputMode="decimal"
                      min={10}
                      max={150}
                      value={options.photoWidthMm}
                      disabled={working}
                      onChange={(event) => updateNumber("photoWidthMm", event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="photo-height">高（mm）</Label>
                    <Input
                      id="photo-height"
                      type="number"
                      inputMode="decimal"
                      min={10}
                      max={200}
                      value={options.photoHeightMm}
                      disabled={working}
                      onChange={(event) => updateNumber("photoHeightMm", event.target.value)}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="photo-copies">排版张数</Label>
                    <Input
                      id="photo-copies"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={capacity.maximum || 1}
                      value={options.copies}
                      disabled={working}
                      onChange={(event) => updateNumber("copies", event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="photo-dpi">DPI</Label>
                    <select
                      id="photo-dpi"
                      value={options.dpi}
                      disabled={working}
                      onChange={(event) => updateNumber("dpi", event.target.value)}
                      className="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                    >
                      <option value={150}>150（预览）</option>
                      <option value={300}>300（打印）</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="photo-margin">页边距（mm）</Label>
                    <Input
                      id="photo-margin"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={30}
                      value={options.marginMm}
                      disabled={working}
                      onChange={(event) => updateNumber("marginMm", event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="photo-gap">照片间距（mm）</Label>
                    <Input
                      id="photo-gap"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={20}
                      value={options.gapMm}
                      disabled={working}
                      onChange={(event) => updateNumber("gapMm", event.target.value)}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="paper-background">纸张底色</Label>
                    <Input
                      id="paper-background"
                      type="color"
                      value={options.backgroundColor}
                      disabled={working}
                      onChange={(event) =>
                        setOptions((current) => ({ ...current, backgroundColor: event.target.value }))
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="photo-output">输出格式</Label>
                    <select
                      id="photo-output"
                      value={options.outputFormat}
                      disabled={working}
                      onChange={(event) =>
                        setOptions((current) => ({
                          ...current,
                          outputFormat: event.target.value as IdPhotoLayoutOptions["outputFormat"],
                        }))
                      }
                      className="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                    >
                      <option value="image/jpeg">JPEG</option>
                      <option value="image/png">PNG</option>
                    </select>
                  </div>
                </div>
                <p className="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                  A4（210 × 297mm）当前最多容纳 {capacity.maximum} 张（{capacity.columns} 列 × {capacity.rows} 行）。
                </p>
              </div>
            </Card>
            <Button
              className="w-full"
              onClick={() => void generate()}
              disabled={!file || working || capacity.maximum === 0}
            >
              {working ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
              {working ? "正在生成排版…" : "生成 A4 排版图"}
            </Button>
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={reset} disabled={working}>
                <RotateCcw className="size-4" />
                重置
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
