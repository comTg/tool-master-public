"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  type BatchImageConvertOptions,
  type BatchImageOutputFormat,
  type ConvertedImage,
  convertImageFile,
  getConvertedFileName,
} from "@/lib/batch-image-converter";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import JSZip from "jszip";
import { Download, FileImage, FileUp, Images, Loader2, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

interface ImageJob {
  id: string;
  file: File;
  result?: ConvertedImage;
  error?: string;
}

const FORMAT_LABEL: Record<BatchImageOutputFormat, string> = {
  "image/jpeg": "JPEG (.jpg)",
  "image/png": "PNG (.png)",
  "image/webp": "WebP (.webp)",
};

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || /\.(avif|bmp|gif|heic|heif|jpe?g|png|webp)$/i.test(file.name);
}

export default function BatchImageConverterPage() {
  const [jobs, setJobs] = useState<ImageJob[]>([]);
  const [format, setFormat] = useState<BatchImageOutputFormat>("image/webp");
  const [maxEdge, setMaxEdge] = useState("1920");
  const [quality, setQuality] = useState(0.9);
  const [jpegBackground, setJpegBackground] = useState("#ffffff");
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = (fileList: FileList | File[]) => {
    const accepted = Array.from(fileList).filter(isImageFile);
    if (accepted.length === 0) {
      toast.error("未找到可处理的图片文件");
      return;
    }
    setJobs((current) => [
      ...current,
      ...accepted.map((file) => ({ id: `${file.name}-${file.lastModified}-${crypto.randomUUID()}`, file })),
    ]);
    if (accepted.length < fileList.length) toast.message(`已忽略 ${fileList.length - accepted.length} 个非图片文件`);
  };

  const convertAll = async () => {
    if (jobs.length === 0) return;
    const parsedMaxEdge = maxEdge.trim() ? Number(maxEdge) : undefined;
    if (parsedMaxEdge !== undefined && (!Number.isInteger(parsedMaxEdge) || parsedMaxEdge < 1)) {
      toast.error("最大边长需为正整数，或留空保留原尺寸");
      return;
    }
    const options: BatchImageConvertOptions = { outputFormat: format, maxEdge: parsedMaxEdge, quality, jpegBackground };
    setProcessing(true);
    for (const job of jobs) {
      try {
        const result = await convertImageFile(job.file, options);
        setJobs((current) =>
          current.map((item) => (item.id === job.id ? { ...item, result, error: undefined } : item)),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : "转换失败";
        setJobs((current) =>
          current.map((item) => (item.id === job.id ? { ...item, result: undefined, error: message } : item)),
        );
      }
    }
    setProcessing(false);
    toast.success("批量转换完成");
  };

  const downloadZip = async () => {
    const completed = jobs.filter((job): job is ImageJob & { result: ConvertedImage } => Boolean(job.result));
    if (completed.length === 0) return;
    const zip = new JSZip();
    const usedNames = new Set<string>();
    for (const job of completed) {
      const baseName = getConvertedFileName(job.file.name, format);
      let name = baseName;
      let suffix = 2;
      while (usedNames.has(name)) {
        name = baseName.replace(/(\.[^.]+)$/, ` (${suffix})$1`);
        suffix += 1;
      }
      usedNames.add(name);
      zip.file(name, job.result.blob);
    }
    saveAs(await zip.generateAsync({ type: "blob" }), "批量图片转换结果.zip");
  };

  const completedCount = jobs.filter((job) => job.result).length;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Images className="size-5 sm:size-6" />
            批量图片转换
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            多图批量转 JPEG、PNG、WebP，统一缩放并 ZIP 打包，全程本地处理不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1.5 text-sm font-medium">
              输出格式
              <select
                value={format}
                onChange={(event) => setFormat(event.target.value as BatchImageOutputFormat)}
                disabled={processing}
                className="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm"
              >
                {Object.entries(FORMAT_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="space-y-1.5 text-sm font-medium">
              <label htmlFor="max-edge">最大边长（px）</label>
              <Input
                id="max-edge"
                type="number"
                inputMode="numeric"
                min={1}
                value={maxEdge}
                onChange={(event) => setMaxEdge(event.target.value)}
                disabled={processing}
                placeholder="留空保留原尺寸"
              />
            </div>
            <label className="space-y-1.5 text-sm font-medium">
              质量 {Math.round(quality * 100)}%
              <input
                className="h-9 w-full accent-primary"
                type="range"
                min="0.1"
                max="1"
                step="0.05"
                value={quality}
                onChange={(event) => setQuality(Number(event.target.value))}
                disabled={processing || format === "image/png"}
              />
            </label>
            <div className="space-y-1.5 text-sm font-medium">
              <label htmlFor="jpeg-background">JPEG 透明底色</label>
              <Input
                id="jpeg-background"
                type="color"
                value={jpegBackground}
                onChange={(event) => setJpegBackground(event.target.value)}
                disabled={processing || format !== "image/jpeg"}
              />
            </div>
          </div>
        </Card>

        <Card className="p-3 sm:p-4">
          <label
            htmlFor="image-file-input"
            className={cn(
              "flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center transition-colors",
              dragging ? "border-primary bg-primary/5" : "hover:bg-muted/50",
            )}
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
            <FileUp className="size-7 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">选择多张图片，或直接拖拽到这里</p>
            <p className="text-xs text-muted-foreground">大图会逐张处理，避免一次占用过多内存</p>
          </label>
          <input
            ref={inputRef}
            id="image-file-input"
            type="file"
            multiple
            accept="image/*,.heic,.heif"
            className="hidden"
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </Card>

        {jobs.length > 0 && (
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">待处理文件 · {jobs.length} 张</p>
              <Button variant="outline" size="sm" onClick={() => setJobs([])} disabled={processing}>
                <Trash2 className="size-4" />
                清空
              </Button>
            </div>
            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {jobs.map((job) => (
                <div
                  key={job.id}
                  className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border p-2 text-sm"
                >
                  <FileImage className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{job.file.name}</span>
                  <span className="text-xs text-muted-foreground">{formatFileSize(job.file.size)}</span>
                  {job.result && (
                    <span className="text-xs text-emerald-600">
                      {job.result.width} × {job.result.height} · {formatFileSize(job.result.blob.size)}
                    </span>
                  )}
                  {job.error && <span className="text-xs text-destructive">{job.error}</span>}
                  {job.result && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => job.result && saveAs(job.result.blob, getConvertedFileName(job.file.name, format))}
                    >
                      <Download className="size-3.5" />
                      下载
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Card>
        )}

        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => void convertAll()} disabled={jobs.length === 0 || processing}>
            {processing ? <Loader2 className="size-4 animate-spin" /> : <Images className="size-4" />}
            {processing ? "转换中…" : `开始转换${jobs.length ? `（${jobs.length}）` : ""}`}
          </Button>
          <Button variant="outline" onClick={() => void downloadZip()} disabled={completedCount === 0 || processing}>
            <Download className="size-4" />
            下载 ZIP（{completedCount}）
          </Button>
        </div>
      </div>
    </div>
  );
}
