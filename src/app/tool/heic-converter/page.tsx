"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  DEFAULT_HEIC_OPTIONS,
  HEIC_FORMAT_LABELS,
  HEIC_RUNTIME_SIZE_HINT,
  type HeicConvertOptions,
  type HeicConvertResult,
  type HeicOutputFormat,
  convertHeicFile,
  loadHeicRuntime,
  looksLikeHeic,
} from "@/lib/heic";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import JSZip from "jszip";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  Image as ImageIcon,
  Info,
  LoaderCircle,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type ItemStatus = "pending" | "running" | "done" | "error";

interface Item {
  id: string;
  file: File;
  status: ItemStatus;
  result?: HeicConvertResult;
  previewUrl?: string;
  error?: string;
}

const MAX_EDGE_PRESETS: { value: number | null; label: string }[] = [
  { value: null, label: "原始尺寸" },
  { value: 4096, label: "4096px" },
  { value: 2560, label: "2560px" },
  { value: 1600, label: "1600px" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export default function HeicConverterPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [options, setOptions] = useState<HeicConvertOptions>(DEFAULT_HEIC_OPTIONS);
  const [busy, setBusy] = useState(false);
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [dragging, setDragging] = useState(false);
  const seq = useRef(0);
  // 预览用的 objectURL 要在替换与卸载时统一回收，避免大图内存一直挂着
  const urlsRef = useRef<string[]>([]);

  useEffect(
    () => () => {
      for (const url of urlsRef.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const addFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const accepted: Item[] = [];
    let rejected = 0;
    for (const file of fileList) {
      if (!looksLikeHeic(file)) {
        rejected += 1;
        continue;
      }
      seq.current += 1;
      accepted.push({ id: `${seq.current}-${file.name}`, file, status: "pending" });
    }
    if (rejected > 0) toast.error(`已跳过 ${rejected} 个非 HEIC/HEIF 文件`);
    if (accepted.length === 0) return;
    setItems((prev) => [...prev, ...accepted]);
  };

  const clearAll = () => {
    for (const url of urlsRef.current) URL.revokeObjectURL(url);
    urlsRef.current = [];
    setItems([]);
  };

  const convertAll = async () => {
    if (items.length === 0) return;
    setBusy(true);
    try {
      await loadHeicRuntime();
      setRuntimeReady(true);
    } catch (error) {
      setBusy(false);
      toast.error(error instanceof Error ? error.message : "解码器加载失败");
      return;
    }

    // 逐张串行处理：HEIC 解码是 CPU 与内存密集型，并发只会更容易 OOM
    for (const item of items) {
      setItems((prev) => prev.map((one) => (one.id === item.id ? { ...one, status: "running" } : one)));
      try {
        const result = await convertHeicFile(item.file, options);
        const previewUrl = URL.createObjectURL(result.blob);
        urlsRef.current.push(previewUrl);
        setItems((prev) =>
          prev.map((one) =>
            one.id === item.id ? { ...one, status: "done", result, previewUrl, error: undefined } : one,
          ),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "转换失败";
        setItems((prev) => prev.map((one) => (one.id === item.id ? { ...one, status: "error", error: message } : one)));
      }
    }
    setBusy(false);
    toast.success("转换完成");
  };

  const done = items.filter((item) => item.status === "done" && item.result);
  const failed = items.filter((item) => item.status === "error");

  const downloadZip = async () => {
    if (done.length === 0) return;
    const zip = new JSZip();
    const used = new Map<string, number>();
    for (const item of done) {
      if (!item.result) continue;
      // 同名文件（不同目录选进来的）加序号，避免 ZIP 里互相覆盖
      const count = used.get(item.result.name) ?? 0;
      used.set(item.result.name, count + 1);
      const name = count === 0 ? item.result.name : item.result.name.replace(/(\.[^.]+)$/, `-${count + 1}$1`);
      zip.file(name, item.result.blob);
    }
    const blob = await zip.generateAsync({ type: "blob" });
    saveAs(blob, "HEIC转换.zip");
    toast.success(`已打包 ${done.length} 张`);
  };

  const setFormat = (format: HeicOutputFormat) => setOptions((prev) => ({ ...prev, format }));

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <ImageIcon className="size-5 sm:size-6" />
            HEIC 转换
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            iPhone 拍的 HEIC / HEIF 批量转 JPEG / PNG / WebP，可保留拍摄时间，纯浏览器本地处理不上传
          </p>
        </div>

        <Card
          className={cn("p-3 transition-colors sm:p-4", dragging && "border-primary bg-primary/5")}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            addFiles(event.dataTransfer.files);
          }}
        >
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <Upload className="size-6 text-muted-foreground" />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" asChild>
                <label className="cursor-pointer">
                  选择 HEIC 文件
                  <input
                    type="file"
                    accept=".heic,.heif,.hif,image/heic,image/heif"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      addFiles(event.target.files);
                      event.target.value = "";
                    }}
                  />
                </label>
              </Button>
              <span className="text-xs text-muted-foreground">可多选，或直接拖进来</span>
            </div>
            {!runtimeReady && (
              <p className="text-[11px] leading-4 text-muted-foreground">
                首次转换需下载解码器（{HEIC_RUNTIME_SIZE_HINT}），之后由浏览器缓存，不再重复下载。
              </p>
            )}
          </div>
        </Card>

        <Card className="p-3 sm:p-4">
          <div className="space-y-3">
            <div className="space-y-2">
              <Label className="text-xs">输出格式</Label>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(HEIC_FORMAT_LABELS) as HeicOutputFormat[]).map((format) => (
                  <button
                    key={format}
                    type="button"
                    aria-pressed={options.format === format}
                    title={HEIC_FORMAT_LABELS[format].hint}
                    onClick={() => setFormat(format)}
                    className={cn(
                      "min-h-9 rounded-md border px-3 text-xs transition-colors",
                      options.format === format ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {HEIC_FORMAT_LABELS[format].label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">{HEIC_FORMAT_LABELS[options.format].hint}</p>
            </div>

            {options.format !== "image/png" && (
              <div className="flex items-center gap-3 border-t pt-3">
                <Label className="shrink-0 text-xs text-muted-foreground">质量</Label>
                <Slider
                  min={0.5}
                  max={1}
                  step={0.02}
                  value={[options.quality]}
                  onValueChange={(next) => setOptions((prev) => ({ ...prev, quality: next[0] }))}
                  className="min-w-0 flex-1"
                />
                <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                  {Math.round(options.quality * 100)}
                </span>
              </div>
            )}

            <div className="space-y-2 border-t pt-3">
              <Label className="text-xs text-muted-foreground">最长边限制</Label>
              <div className="flex flex-wrap gap-1.5">
                {MAX_EDGE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={options.maxEdge === preset.value}
                    onClick={() => setOptions((prev) => ({ ...prev, maxEdge: preset.value }))}
                    className={cn(
                      "min-h-8 rounded-md border px-2.5 text-[11px] transition-colors",
                      options.maxEdge === preset.value
                        ? "border-primary bg-primary/10 text-primary"
                        : "hover:bg-muted/60",
                    )}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">
                手机内存有限，4800 万像素照片解码后接近 200MB；在移动端建议限制到 2560px 以内。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
              <div className="flex items-center gap-2">
                <Label htmlFor="keep-exif" className="text-xs font-normal text-muted-foreground">
                  保留拍摄信息（EXIF）
                </Label>
                <Switch
                  id="keep-exif"
                  disabled={options.format !== "image/jpeg"}
                  checked={options.keepExif && options.format === "image/jpeg"}
                  onCheckedChange={(keepExif) => setOptions((prev) => ({ ...prev, keepExif }))}
                />
              </div>
              {options.keepExif && options.format === "image/jpeg" && (
                <div className="flex items-center gap-2">
                  <Label htmlFor="keep-gps" className="text-xs font-normal text-muted-foreground">
                    同时保留 GPS 定位
                  </Label>
                  <Switch
                    id="keep-gps"
                    checked={options.keepGps}
                    onCheckedChange={(keepGps) => setOptions((prev) => ({ ...prev, keepGps }))}
                  />
                </div>
              )}
              {options.format !== "image/jpeg" && (
                <span className="text-[11px] text-muted-foreground">PNG / WebP 不写入 EXIF，元数据会被完全剥离</span>
              )}
            </div>
          </div>
        </Card>

        {items.length > 0 && (
          <Card className="p-3 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">
                待转换 {items.length} 张{done.length > 0 && ` · 已完成 ${done.length}`}
                {failed.length > 0 && ` · 失败 ${failed.length}`}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => void convertAll()}>
                  {busy ? <LoaderCircle className="size-4 animate-spin" /> : <ImageIcon className="size-4" />}
                  开始转换
                </Button>
                <Button variant="outline" size="sm" disabled={done.length === 0} onClick={() => void downloadZip()}>
                  <FileArchive className="size-4" />
                  打包下载
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={clearAll}>
                  <Trash2 className="size-4" />
                  清空
                </Button>
              </div>
            </div>

            <ul className="space-y-2">
              {items.map((item) => (
                <li key={item.id} className="flex min-w-0 items-center gap-3 rounded-md border p-2">
                  <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded bg-muted">
                    {item.previewUrl ? (
                      /* 本地 objectURL 预览，不走 next/image 优化 */
                      <img src={item.previewUrl} alt={item.file.name} className="size-full object-cover" />
                    ) : item.status === "running" ? (
                      <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
                    ) : (
                      <ImageIcon className="size-4 text-muted-foreground" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{item.file.name}</p>
                    {item.status === "done" && item.result ? (
                      <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                        {item.result.width}×{item.result.height} · {formatBytes(item.result.originalSize)} →{" "}
                        {formatBytes(item.result.blob.size)}
                        {item.result.exifWritten && " · 已写入拍摄信息"}
                        {item.result.resized && " · 已缩放"}
                      </p>
                    ) : item.status === "error" ? (
                      <p className="mt-0.5 break-words text-[11px] leading-4 text-destructive">{item.error}</p>
                    ) : (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {formatBytes(item.file.size)} · {item.status === "running" ? "正在转换…" : "等待转换"}
                      </p>
                    )}
                  </div>
                  {item.status === "done" && item.result && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-9 shrink-0"
                      title="下载"
                      onClick={() => item.result && saveAs(item.result.blob, item.result.name)}
                    >
                      <Download className="size-4" />
                    </Button>
                  )}
                  {item.status === "done" && <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />}
                  {item.status === "error" && <AlertTriangle className="size-4 shrink-0 text-destructive" />}
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>照片在当前浏览器内解码与编码，不会上传服务器——这正是转换私人照片时最要紧的一点。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              解码基于 libheif（WASM），首次使用按需下载约 3 MB 且不进 PWA 预缓存。 Live Photo 只会取其中的静帧；HEIF
              序列、10bit HDR 等变体可能解不出来， 这类文件会单独标红并给出原因，不影响同批其他照片。
              「保留拍摄信息」只写回拍摄时间、机型、镜头与曝光参数， GPS 定位默认
              <span className="font-medium">不写入</span>，需要时再单独开启。
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
