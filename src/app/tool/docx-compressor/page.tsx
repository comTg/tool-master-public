"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  type DocxCompressOptions,
  type DocxCompressProgress,
  type DocxCompressResult,
  compressOfficeImages,
} from "@/lib/docx-compressor";
import { formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Download, FileArchive, FileUp, Loader2, RotateCcw, Settings2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

interface Preset {
  key: string;
  title: string;
  hint: string;
  maxEdge: number;
  jpegQuality: number;
}

const PRESETS: Preset[] = [
  { key: "hd", title: "高清 / 存档", hint: "最长边 2560px · 质量 88，几乎无损", maxEdge: 2560, jpegQuality: 0.88 },
  {
    key: "recommended",
    title: "推荐",
    hint: "最长边 2048px · 质量 82，清晰且体积明显下降",
    maxEdge: 2048,
    jpegQuality: 0.82,
  },
  { key: "small", title: "更小 / 分享", hint: "最长边 1600px · 质量 72，体积最小", maxEdge: 1600, jpegQuality: 0.72 },
];

const ACCEPT = ".docx,.xlsx,.pptx";
const VALID_EXT = /\.(docx|xlsx|pptx)$/i;

function baseName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function extName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : ".docx";
}

export default function DocxCompressorPage() {
  const [file, setFile] = useState<File | null>(null);
  const [presetKey, setPresetKey] = useState("recommended");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [maxEdge, setMaxEdge] = useState(2048);
  const [jpegQuality, setJpegQuality] = useState(82);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState<DocxCompressProgress | null>(null);
  const [result, setResult] = useState<(DocxCompressResult & { fileName: string }) | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const pickPreset = (preset: Preset) => {
    setPresetKey(preset.key);
    setMaxEdge(preset.maxEdge);
    setJpegQuality(Math.round(preset.jpegQuality * 100));
  };

  const acceptFile = (candidate: File | undefined | null) => {
    if (!candidate) return;
    if (!VALID_EXT.test(candidate.name)) {
      toast.error("请选择 .docx / .xlsx / .pptx 文件");
      return;
    }
    setFile(candidate);
    setResult(null);
  };

  const run = async () => {
    if (!file) return;
    setWorking(true);
    setResult(null);
    setProgress(null);
    try {
      const options: DocxCompressOptions = { maxEdge, jpegQuality: jpegQuality / 100 };
      const output = await compressOfficeImages(file, options, setProgress);
      if (output.compressedSize >= output.originalSize) {
        toast.warning("文档内的图片已接近最优，无法进一步压缩");
      }
      setResult({ ...output, fileName: file.name });
      toast.success(`处理完成，命中 ${output.imagesFound} 张图片`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "压缩失败");
    } finally {
      setWorking(false);
      setProgress(null);
    }
  };

  const download = () => {
    if (!result) return;
    saveAs(result.blob, `${baseName(result.fileName)}-压缩${extName(result.fileName)}`);
  };

  const reset = () => {
    setFile(null);
    setResult(null);
    setProgress(null);
  };

  const savedBytes = result ? result.originalSize - result.compressedSize : 0;
  const savedPercent = result && result.originalSize > 0 ? Math.round((savedBytes / result.originalSize) * 100) : 0;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-3 sm:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <FileArchive className="size-5 sm:size-6" />
            Word / Office 文档压缩
          </h1>
          <p className="mx-auto mt-1 max-w-xl text-xs text-muted-foreground sm:text-sm">
            压缩 docx / xlsx / pptx 内的照片以大幅缩小体积，文字与排版不变。可处理 1GB
            以上的大文档，全程在浏览器本地完成不上传。
          </p>
        </div>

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
              acceptFile(event.dataTransfer.files?.[0]);
            }}
            className={`flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center ${dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
          >
            <FileUp className="size-7 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">选择或拖拽 Word / Excel / PPT 文档</span>
            <span className="text-xs text-muted-foreground">支持 .docx / .xlsx / .pptx，文件不会离开浏览器</span>
          </button>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(event) => {
              acceptFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          {file && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
              <span className="min-w-0 truncate">{file.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(file.size)}</span>
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-3 sm:p-4">
          <div className="text-sm font-medium">压缩强度</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                onClick={() => pickPreset(preset)}
                className={`rounded-lg border p-3 text-left transition ${presetKey === preset.key ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:bg-muted/50"}`}
              >
                <div className="text-sm font-medium">{preset.title}</div>
                <div className="mt-1 text-xs text-muted-foreground">{preset.hint}</div>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((value) => !value)}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <Settings2 className="size-3.5" />
            高级参数
          </button>

          {showAdvanced && (
            <div className="space-y-4 rounded-lg border p-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <Label htmlFor="max-edge">图片最长边上限</Label>
                  <span className="font-medium">{maxEdge}px</span>
                </div>
                <Slider
                  id="max-edge"
                  min={800}
                  max={4000}
                  step={64}
                  value={[maxEdge]}
                  onValueChange={(values) => {
                    setMaxEdge(values[0] || 2048);
                    setPresetKey("custom");
                  }}
                />
                <p className="text-xs text-muted-foreground">超过此像素的照片会等比缩小，越大越清晰、体积越大。</p>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <Label htmlFor="jpeg-quality">JPEG 质量</Label>
                  <span className="font-medium">{jpegQuality}</span>
                </div>
                <Slider
                  id="jpeg-quality"
                  min={50}
                  max={95}
                  step={1}
                  value={[jpegQuality]}
                  onValueChange={(values) => {
                    setJpegQuality(values[0] || 82);
                    setPresetKey("custom");
                  }}
                />
                <p className="text-xs text-muted-foreground">80 以上视觉上接近无损；低于 60 可能出现明显压缩痕迹。</p>
              </div>
            </div>
          )}
        </Card>

        <Button className="w-full" onClick={() => void run()} disabled={!file || working}>
          {working ? <Loader2 className="size-4 animate-spin" /> : <FileArchive className="size-4" />}
          {working ? "正在压缩…" : "开始压缩"}
        </Button>

        {working && progress && (
          <p className="text-center text-xs text-muted-foreground">
            {progress.phase === "scanning" && "正在读取文档结构…"}
            {progress.phase === "processing" && (
              <>
                处理中 {progress.current} / {progress.total}
                {progress.fileName ? `：${progress.fileName}` : ""}
              </>
            )}
            {progress.phase === "packing" && "正在打包输出…"}
          </p>
        )}

        {result && (
          <Card className="space-y-4 p-3 sm:p-4">
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div className="rounded-lg border bg-card p-3">
                <div className="mb-1 text-muted-foreground">原始大小</div>
                <div className="font-medium">{formatFileSize(result.originalSize)}</div>
              </div>
              <div className="rounded-lg border bg-card p-3">
                <div className="mb-1 text-muted-foreground">压缩后</div>
                <div className="font-medium">{formatFileSize(result.compressedSize)}</div>
              </div>
              <div className="rounded-lg border bg-card p-3">
                <div className="mb-1 text-muted-foreground">节省</div>
                <div className="font-medium">
                  {savedBytes > 0 ? `${formatFileSize(savedBytes)}（${savedPercent}%）` : "—"}
                </div>
              </div>
              <div className="rounded-lg border bg-card p-3">
                <div className="mb-1 text-muted-foreground">压缩图片</div>
                <div className="font-medium">
                  {result.imagesShrunk} / {result.imagesFound}
                </div>
              </div>
            </div>
            <Button className="w-full" onClick={download}>
              <Download className="size-4" />
              下载压缩后的文档
            </Button>
          </Card>
        )}

        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={reset} disabled={working}>
            <RotateCcw className="size-4" />
            重置
          </Button>
        </div>
      </div>
    </div>
  );
}
