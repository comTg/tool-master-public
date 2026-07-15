"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { readPdfMeta } from "@/lib/pdf-merge";
import { type PdfMarkPosition, type PdfWatermarkOptions, addPdfWatermark } from "@/lib/pdf-watermark";
import { formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Download, FileText, FileUp, Loader2, RotateCcw, Stamp } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

const POSITIONS: Array<{ value: PdfMarkPosition; label: string }> = [
  { value: "top-left", label: "左上" },
  { value: "top-center", label: "顶部居中" },
  { value: "top-right", label: "右上" },
  { value: "center", label: "正中" },
  { value: "bottom-left", label: "左下" },
  { value: "bottom-center", label: "底部居中" },
  { value: "bottom-right", label: "右下" },
];

const DEFAULT_OPTIONS: PdfWatermarkOptions = {
  showWatermark: true,
  watermarkText: "CONFIDENTIAL",
  watermarkPosition: "center",
  watermarkFontSize: 42,
  watermarkOpacity: 0.2,
  watermarkRotation: 45,
  watermarkColor: "#dc2626",
  showPageNumbers: true,
  pageNumberPosition: "bottom-center",
  pageNumberFontSize: 10,
  pageNumberColor: "#475569",
};

function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function outputName(name: string): string {
  return `${name.replace(/\.pdf$/i, "") || "document"}-已加水印.pdf`;
}

export default function PdfWatermarkPage() {
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [options, setOptions] = useState<PdfWatermarkOptions>(DEFAULT_OPTIONS);
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const update = <K extends keyof PdfWatermarkOptions>(key: K, value: PdfWatermarkOptions[K]) => {
    setOptions((current) => ({ ...current, [key]: value }));
  };

  const pickFile = async (nextFile: File) => {
    if (!isPdfFile(nextFile)) {
      toast.error("请选择 PDF 文件");
      return;
    }
    try {
      const meta = await readPdfMeta(await nextFile.arrayBuffer());
      if (meta.encrypted) {
        toast.error("该 PDF 已加密，暂不支持添加水印");
        return;
      }
      setFile(nextFile);
      setPageCount(meta.pageCount);
      toast.success(`已载入 ${nextFile.name}`);
    } catch {
      toast.error("无法读取该 PDF，请确认文件完整有效");
    }
  };

  const exportPdf = async () => {
    if (!file) return;
    setProcessing(true);
    try {
      const result = await addPdfWatermark(await file.arrayBuffer(), options);
      saveAs(new Blob([result.bytes], { type: "application/pdf" }), outputName(file.name));
      toast.success(`已处理 ${result.pageCount} 页 PDF`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "PDF 处理失败，请重试");
    } finally {
      setProcessing(false);
    }
  };

  const reset = () => {
    setFile(null);
    setPageCount(0);
    setOptions(DEFAULT_OPTIONS);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="shrink-0 text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Stamp className="size-5 sm:size-6" />
            PDF 水印 / 页码
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            为 PDF 批量添加文字水印和页码，纯浏览器本地处理不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <label
            htmlFor="pdf-file-input"
            className={`flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-3 text-center transition-colors ${
              dragging ? "border-primary bg-primary/5" : "hover:bg-muted/50"
            }`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const dropped = event.dataTransfer.files?.[0];
              if (dropped) void pickFile(dropped);
            }}
          >
            <FileUp className="size-7 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">点击选择 PDF，或拖拽文件到这里</p>
            {file && (
              <p className="flex flex-wrap items-center justify-center gap-x-2 text-sm font-medium">
                <FileText className="size-4" />
                {file.name}
                <span className="text-muted-foreground">
                  {formatFileSize(file.size)} · {pageCount} 页
                </span>
              </p>
            )}
          </label>
          <input
            ref={inputRef}
            id="pdf-file-input"
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(event) => {
              const selected = event.target.files?.[0];
              if (selected) void pickFile(selected);
              event.target.value = "";
            }}
          />
        </Card>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-4 flex min-h-9 items-center gap-2">
              <Checkbox
                id="show-watermark"
                checked={options.showWatermark}
                onCheckedChange={(checked) => update("showWatermark", checked === true)}
              />
              <Label htmlFor="show-watermark" className="cursor-pointer text-base font-semibold">
                文字水印
              </Label>
            </div>
            <div className="space-y-3" aria-disabled={!options.showWatermark}>
              <div className="space-y-1.5">
                <Label htmlFor="watermark-text">水印文字</Label>
                <Input
                  id="watermark-text"
                  value={options.watermarkText}
                  disabled={!options.showWatermark}
                  onChange={(event) => update("watermarkText", event.target.value)}
                  placeholder="CONFIDENTIAL"
                />
                <p className="text-xs leading-5 text-muted-foreground">
                  内置 PDF 字体支持英文、数字和常见符号；中文文字请先制作为图片水印。
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1.5 text-sm font-medium">
                  位置
                  <select
                    value={options.watermarkPosition}
                    disabled={!options.showWatermark}
                    onChange={(event) => update("watermarkPosition", event.target.value as PdfMarkPosition)}
                    className="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                  >
                    {POSITIONS.map((position) => (
                      <option key={position.value} value={position.value}>
                        {position.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="space-y-1.5 text-sm font-medium">
                  <Label htmlFor="watermark-font-size">字号（pt）</Label>
                  <Input
                    id="watermark-font-size"
                    type="number"
                    min={8}
                    max={180}
                    inputMode="numeric"
                    value={options.watermarkFontSize}
                    disabled={!options.showWatermark}
                    onChange={(event) => update("watermarkFontSize", Number(event.target.value) || 8)}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5 text-sm font-medium">
                  <Label htmlFor="watermark-color">颜色</Label>
                  <Input
                    id="watermark-color"
                    type="color"
                    value={options.watermarkColor}
                    disabled={!options.showWatermark}
                    onChange={(event) => update("watermarkColor", event.target.value)}
                  />
                </div>
                <div className="space-y-1.5 text-sm font-medium">
                  <Label htmlFor="watermark-rotation">旋转角度</Label>
                  <Input
                    id="watermark-rotation"
                    type="number"
                    min={-180}
                    max={180}
                    inputMode="numeric"
                    value={options.watermarkRotation}
                    disabled={!options.showWatermark}
                    onChange={(event) => update("watermarkRotation", Number(event.target.value) || 0)}
                  />
                </div>
              </div>
              <label className="block space-y-1.5 text-sm font-medium">
                不透明度 {Math.round(options.watermarkOpacity * 100)}%
                <input
                  type="range"
                  min="0.05"
                  max="1"
                  step="0.05"
                  value={options.watermarkOpacity}
                  disabled={!options.showWatermark}
                  onChange={(event) => update("watermarkOpacity", Number(event.target.value))}
                  className="w-full accent-primary"
                />
              </label>
            </div>
          </Card>

          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-4 flex min-h-9 items-center gap-2">
              <Checkbox
                id="show-pages"
                checked={options.showPageNumbers}
                onCheckedChange={(checked) => update("showPageNumbers", checked === true)}
              />
              <Label htmlFor="show-pages" className="cursor-pointer text-base font-semibold">
                页码
              </Label>
            </div>
            <div className="space-y-3">
              <p className="rounded-md bg-muted/60 p-3 text-sm text-muted-foreground">
                页码以 <code className="font-mono">1 / {pageCount || "总页数"}</code> 的形式标注在每一页。
              </p>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1.5 text-sm font-medium">
                  位置
                  <select
                    value={options.pageNumberPosition}
                    disabled={!options.showPageNumbers}
                    onChange={(event) => update("pageNumberPosition", event.target.value as PdfMarkPosition)}
                    className="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                  >
                    {POSITIONS.map((position) => (
                      <option key={position.value} value={position.value}>
                        {position.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="space-y-1.5 text-sm font-medium">
                  <Label htmlFor="page-number-font-size">字号（pt）</Label>
                  <Input
                    id="page-number-font-size"
                    type="number"
                    min={6}
                    max={36}
                    inputMode="numeric"
                    value={options.pageNumberFontSize}
                    disabled={!options.showPageNumbers}
                    onChange={(event) => update("pageNumberFontSize", Number(event.target.value) || 6)}
                  />
                </div>
              </div>
              <div className="space-y-1.5 text-sm font-medium">
                <Label htmlFor="page-number-color">颜色</Label>
                <Input
                  id="page-number-color"
                  type="color"
                  value={options.pageNumberColor}
                  disabled={!options.showPageNumbers}
                  onChange={(event) => update("pageNumberColor", event.target.value)}
                />
              </div>
            </div>
          </Card>
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" onClick={reset} disabled={processing}>
            <RotateCcw className="size-4" />
            重置
          </Button>
          <Button
            onClick={() => void exportPdf()}
            disabled={!file || processing || (!options.showWatermark && !options.showPageNumbers)}
          >
            {processing ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            {processing ? "处理中…" : "生成并下载 PDF"}
          </Button>
        </div>
      </div>
    </div>
  );
}
