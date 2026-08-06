"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_DOCX_CONVERT_OPTIONS,
  type DocxConvertResult,
  type DocxImageMode,
  buildDocxHtmlFile,
  convertDocx,
  outputNameOf,
} from "@/lib/docx-convert";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import JSZip from "jszip";
import {
  AlertTriangle,
  Copy,
  Download,
  FileArchive,
  FileText,
  FileType2,
  Info,
  LoaderCircle,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const IMAGE_MODES: { value: DocxImageMode; label: string; hint: string }[] = [
  { value: "zip", label: "打包成 ZIP", hint: "图片抽成 images/ 目录，Markdown 里保留相对路径引用" },
  { value: "dataUrl", label: "内联 Data URL", hint: "图片转 Base64 直接写进文本，单文件可用但体积膨胀约 33%" },
  { value: "strip", label: "丢弃图片", hint: "只要文字，图片全部移除" },
];

type OutputTab = "markdown" | "html";

/** 超过这个体积就先提醒一句：mammoth 需要把整个 docx 读进内存。 */
const SIZE_WARN = 30 * 1024 * 1024;

export default function DocxToMarkdownPage() {
  const [file, setFile] = useState<File | null>(null);
  const [imageMode, setImageMode] = useState<DocxImageMode>(DEFAULT_DOCX_CONVERT_OPTIONS.imageMode);
  const [ignoreEmpty, setIgnoreEmpty] = useState(DEFAULT_DOCX_CONVERT_OPTIONS.ignoreEmptyParagraphs);
  const [result, setResult] = useState<DocxConvertResult | null>(null);
  const [tab, setTab] = useState<OutputTab>("markdown");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const run = async (target: File, mode: DocxImageMode, ignore: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const next = await convertDocx(target, { imageMode: mode, ignoreEmptyParagraphs: ignore });
      setResult(next);
      toast.success(`转换完成：${next.headingCount} 个标题、${next.tableCount} 个表格`);
    } catch (err) {
      setResult(null);
      const message = err instanceof Error ? err.message : "转换失败";
      // 最常见的失败是拿到了老版 .doc 或加密文档
      setError(
        /zip|end of central directory|corrupt/i.test(message)
          ? "无法解析该文件：可能是老版 .doc 格式或已加密的文档，请先用 Word 另存为 .docx"
          : message,
      );
    } finally {
      setBusy(false);
    }
  };

  const pick = (next: File | undefined) => {
    if (!next) return;
    if (!/\.docx$/i.test(next.name)) {
      toast.error("请选择 .docx 文件（老版 .doc 需先用 Word 另存为 .docx）");
      return;
    }
    if (next.size > SIZE_WARN) toast.warning("文档较大，转换过程可能需要几十秒，请勿关闭页面");
    setFile(next);
    void run(next, imageMode, ignoreEmpty);
  };

  const changeImageMode = (mode: DocxImageMode) => {
    setImageMode(mode);
    if (file) void run(file, mode, ignoreEmpty);
  };

  const changeIgnoreEmpty = (value: boolean) => {
    setIgnoreEmpty(value);
    if (file) void run(file, imageMode, value);
  };

  const text = tab === "markdown" ? (result?.markdown ?? "") : (result?.html ?? "");

  const copyText = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(tab === "markdown" ? "已复制 Markdown" : "已复制 HTML");
    } catch {
      toast.error("复制失败，请改用下载");
    }
  };

  const downloadText = () => {
    if (!result || !file) return;
    const extension = tab === "markdown" ? "md" : "html";
    const content = tab === "markdown" ? result.markdown : buildDocxHtmlFile(result.html, file.name);
    saveAs(
      new Blob([content], { type: `${tab === "markdown" ? "text/markdown" : "text/html"};charset=utf-8` }),
      outputNameOf(file.name, extension),
    );
  };

  const downloadZip = async () => {
    if (!result || !file) return;
    const zip = new JSZip();
    zip.file(outputNameOf(file.name, "md"), result.markdown);
    zip.file(outputNameOf(file.name, "html"), buildDocxHtmlFile(result.html, file.name));
    for (const image of result.images) zip.file(image.name, image.bytes);
    const blob = await zip.generateAsync({ type: "blob" });
    saveAs(blob, outputNameOf(file.name, "zip"));
    toast.success(`已打包，含 ${result.images.length} 张图片`);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <FileType2 className="size-5 sm:size-6" />
            Word 转 Markdown / HTML
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            docx 提取标题、列表、表格与图片转成 Markdown 或 HTML，纯浏览器本地处理不上传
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
            pick(event.dataTransfer.files?.[0]);
          }}
        >
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <Upload className="size-6 text-muted-foreground" />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" asChild>
                <label className="cursor-pointer">
                  选择 .docx 文件
                  <input
                    type="file"
                    accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="hidden"
                    onChange={(event) => {
                      pick(event.target.files?.[0]);
                      event.target.value = "";
                    }}
                  />
                </label>
              </Button>
              <span className="text-xs text-muted-foreground">或直接把文件拖到这里</span>
            </div>
            {file && (
              <p className="text-xs text-muted-foreground">
                {file.name} · {(file.size / 1024 / 1024).toFixed(2)} MB
              </p>
            )}
          </div>
        </Card>

        <Card className="p-3 sm:p-4">
          <div className="space-y-3">
            <div className="space-y-2">
              <Label className="text-xs">图片处理</Label>
              <div className="flex flex-wrap gap-2">
                {IMAGE_MODES.map((mode) => (
                  <button
                    key={mode.value}
                    type="button"
                    aria-pressed={imageMode === mode.value}
                    title={mode.hint}
                    onClick={() => changeImageMode(mode.value)}
                    className={cn(
                      "min-h-9 rounded-md border px-3 text-xs transition-colors",
                      imageMode === mode.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">
                {IMAGE_MODES.find((mode) => mode.value === imageMode)?.hint}
              </p>
            </div>
            <div className="flex items-center gap-2 border-t pt-3">
              <Label htmlFor="ignore-empty" className="text-xs font-normal text-muted-foreground">
                忽略空段落（Word 里常用空行排版）
              </Label>
              <Switch id="ignore-empty" checked={ignoreEmpty} onCheckedChange={changeIgnoreEmpty} />
            </div>
          </div>
        </Card>

        {error && (
          <Card className="border-destructive/40 p-3 sm:p-4">
            <div className="flex gap-2 text-xs leading-5 text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <p className="min-w-0 break-words">{error}</p>
            </div>
          </Card>
        )}

        <Card className="flex min-w-0 flex-col p-3 sm:p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {(["markdown", "html"] as OutputTab[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={tab === option}
                  onClick={() => setTab(option)}
                  className={cn(
                    "min-h-8 rounded-md border px-3 text-xs transition-colors",
                    tab === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                  )}
                >
                  {option === "markdown" ? "Markdown" : "HTML"}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={!text} onClick={() => void copyText()}>
                <Copy className="size-4" />
                复制
              </Button>
              <Button variant="outline" size="sm" disabled={!text} onClick={downloadText}>
                <Download className="size-4" />
                下载 {tab === "markdown" ? ".md" : ".html"}
              </Button>
              <Button
                size="sm"
                disabled={!result || imageMode !== "zip"}
                title={imageMode === "zip" ? undefined : "切换到「打包成 ZIP」后可用"}
                onClick={() => void downloadZip()}
              >
                <FileArchive className="size-4" />
                打包下载
              </Button>
            </div>
          </div>

          {busy ? (
            <div className="flex min-h-[16rem] items-center justify-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              正在解析文档…
            </div>
          ) : (
            <Textarea
              value={text}
              readOnly
              spellCheck={false}
              placeholder="上传 docx 后，转换结果会显示在这里"
              className="min-h-[18rem] w-full resize-y font-mono text-xs leading-5 lg:min-h-[26rem]"
            />
          )}

          {result && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1">
                <FileText className="size-3.5" />
                {result.markdown.length} 字符
              </span>
              <span>{result.headingCount} 个标题</span>
              <span>{result.tableCount} 个表格</span>
              {imageMode === "zip" && <span>{result.images.length} 张图片待打包</span>}
            </div>
          )}

          {result && result.messages.length > 0 && (
            <div className="mt-2 max-h-32 overflow-y-auto rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="mb-1 font-medium">解析提示（未能完整还原的部分）</p>
              {result.messages.slice(0, 30).map((message, index) => (
                <p key={`${index}-${message}`} className="break-words">
                  · {message}
                </p>
              ))}
              {result.messages.length > 30 && <p>…其余 {result.messages.length - 30} 条已省略</p>}
            </div>
          )}
        </Card>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>docx 在当前浏览器内解包与解析，文档内容与图片都不会上传服务器。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              转换只保留<span className="font-medium">语义结构</span>
              （标题层级、列表、表格、加粗斜体、链接、图片），字体字号颜色、分栏、文本框、页眉页脚、批注与
              域代码等视觉排版会丢失；复杂排版文档转换后会明显变朴素，属正常结果。 只想缩小体积而不改内容，请用
              <span className="font-medium">Word / Office 文档压缩</span>工具。
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
