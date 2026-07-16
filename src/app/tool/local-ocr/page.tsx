"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { type OcrLanguage, type OcrResult, recognizeImageText } from "@/lib/local-ocr";
import { saveAs } from "file-saver";
import { Copy, Download, FileImage, FileUp, Languages, Loader2, RotateCcw, ScanText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const LANGUAGE_OPTIONS: Array<{ value: OcrLanguage; label: string }> = [
  { value: "chi_sim+eng", label: "简体中文 + English" },
  { value: "eng", label: "English" },
  { value: "jpn+eng", label: "日本語 + English" },
];

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || /\.(avif|bmp|gif|jpe?g|png|webp)$/i.test(file.name);
}

export default function LocalOcrPage() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [language, setLanguage] = useState<OcrLanguage>("chi_sim+eng");
  const [result, setResult] = useState<OcrResult | null>(null);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState({ status: "", value: 0 });
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const selectFile = (nextFile: File) => {
    if (!isImageFile(nextFile)) {
      toast.error("请选择图片文件");
      return;
    }
    setFile(nextFile);
    setPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return URL.createObjectURL(nextFile);
    });
    setResult(null);
    setProgress({ status: "", value: 0 });
  };

  const recognize = async () => {
    if (!file) return;
    setWorking(true);
    setResult(null);
    try {
      const recognized = await recognizeImageText(file, language, (nextProgress) =>
        setProgress({ status: nextProgress.status, value: nextProgress.progress }),
      );
      setResult(recognized);
      toast.success(recognized.text ? "文字识别完成" : "识别完成，但没有检测到文字");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "文字识别失败，请重试");
    } finally {
      setWorking(false);
    }
  };

  const copyText = async () => {
    if (!result?.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      toast.success("识别结果已复制");
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const reset = () => {
    setFile(null);
    setPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return null;
    });
    setResult(null);
    setProgress({ status: "", value: 0 });
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <ScanText className="size-5 sm:size-6" />
            本地 OCR 图片转文字
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            识别在浏览器本地 Worker 内完成，图片不会上传；首次使用语言时会下载对应识别数据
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
                className={`flex min-h-36 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
              >
                <FileUp className="size-7 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">点击选择图片，或拖拽到这里</span>
                <span className="text-xs text-muted-foreground">清晰、正向、对比度高的图片识别效果更好</span>
              </button>
              <input
                ref={inputRef}
                type="file"
                accept="image/*,.avif,.bmp"
                className="hidden"
                onChange={(event) => {
                  const selected = event.target.files?.[0];
                  if (selected) selectFile(selected);
                  event.target.value = "";
                }}
              />
            </Card>
            {previewUrl && (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <FileImage className="size-4" />
                  {file?.name}
                </div>
                <div className="flex max-h-[28rem] justify-center overflow-auto rounded-md border bg-muted/30 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={previewUrl} alt="待识别图片" className="max-w-full object-contain" />
                </div>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ocr-language">识别语言</Label>
                  <select
                    id="ocr-language"
                    value={language}
                    disabled={working}
                    onChange={(event) => setLanguage(event.target.value as OcrLanguage)}
                    className="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                  >
                    {LANGUAGE_OPTIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                  首次识别会初始化本地引擎，耗时会稍长；语言数据会被浏览器缓存，后续使用更快。
                </p>
                <Button className="w-full" onClick={() => void recognize()} disabled={!file || working}>
                  {working ? <Loader2 className="size-4 animate-spin" /> : <Languages className="size-4" />}
                  {working ? "识别中…" : "开始识别文字"}
                </Button>
                {working && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span className="truncate">{progress.status || "初始化识别引擎"}</span>
                      <span>{Math.round(progress.value * 100)}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${Math.round(progress.value * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </Card>
            <Card className="min-w-0 p-3 sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">识别结果</p>
                  {result && (
                    <p className="mt-1 text-xs text-muted-foreground">置信度 {Math.round(result.confidence)}%</p>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => void copyText()} disabled={!result?.text}>
                    <Copy className="size-4" />
                    复制
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      result &&
                      saveAs(new Blob([result.text], { type: "text/plain;charset=utf-8" }), "OCR 识别结果.txt")
                    }
                    disabled={!result?.text}
                  >
                    <Download className="size-4" />
                    下载
                  </Button>
                </div>
              </div>
              <textarea
                readOnly
                value={result?.text ?? ""}
                placeholder="识别出的文字会显示在这里"
                className="min-h-60 w-full resize-y rounded-md border bg-muted/20 p-3 font-mono text-xs outline-none sm:text-sm"
              />
            </Card>
          </div>
        </div>
        <div className="flex justify-center">
          <Button variant="outline" onClick={reset} disabled={working}>
            <RotateCcw className="size-4" />
            重置
          </Button>
        </div>
      </div>
    </div>
  );
}
