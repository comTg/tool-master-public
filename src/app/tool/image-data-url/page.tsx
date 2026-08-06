"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_SNIPPET_OPTIONS,
  type DataUrlEncoding,
  type DataUrlResult,
  INLINE_SIZE_WARNING,
  buildCssSnippet,
  buildHtmlSnippet,
  buildMarkdownSnippet,
  fileToDataUrl,
  inflationRatio,
  isSvgFile,
  parseDataUrl,
} from "@/lib/data-url";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { AlertTriangle, Copy, Download, FileUp, Info, Link2, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

type Mode = "encode" | "decode";

export default function ImageDataUrlPage() {
  const [mode, setMode] = useState<Mode>("encode");
  const [file, setFile] = useState<File | null>(null);
  const [encoding, setEncoding] = useState<DataUrlEncoding>("base64");
  const [result, setResult] = useState<DataUrlResult | null>(null);
  const [selector, setSelector] = useState(DEFAULT_SNIPPET_OPTIONS.selector);
  const [alt, setAlt] = useState(DEFAULT_SNIPPET_OPTIONS.alt);
  const [dragging, setDragging] = useState(false);
  const [decodeInput, setDecodeInput] = useState("");

  const snippetOptions = { selector: selector || ".icon", alt };
  const decoded = useMemo(() => (decodeInput.trim() ? parseDataUrl(decodeInput) : null), [decodeInput]);
  const decodedUrl = useMemo(() => {
    if (!decoded?.ok) return null;
    // 预览用的临时 URL 交给 <img>；组件卸载时浏览器会随页面一起回收
    return URL.createObjectURL(new Blob([decoded.value.bytes], { type: decoded.value.mime }));
  }, [decoded]);

  const encode = async (nextFile: File, nextEncoding: DataUrlEncoding) => {
    if (!nextFile.type.startsWith("image/") && !isSvgFile(nextFile)) {
      toast.error("请选择图片文件");
      return;
    }
    try {
      const encoded = await fileToDataUrl(nextFile, nextEncoding);
      setFile(nextFile);
      setResult(encoded);
      setEncoding(encoded.encoding);
      if (encoded.sourceSize > INLINE_SIZE_WARNING) {
        toast.warning("文件偏大，内联到代码里可能拖慢首屏");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "编码失败");
    }
  };

  const switchEncoding = (next: DataUrlEncoding) => {
    setEncoding(next);
    if (file) void encode(file, next);
  };

  const copy = async (text: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`已复制${label}`);
    } catch {
      toast.error("复制失败");
    }
  };

  const snippets = result
    ? [
        { key: "raw", label: "Data URL", text: result.dataUrl },
        { key: "css", label: "CSS background", text: buildCssSnippet(result.dataUrl, snippetOptions) },
        { key: "html", label: "HTML <img>", text: buildHtmlSnippet(result.dataUrl, snippetOptions) },
        { key: "md", label: "Markdown", text: buildMarkdownSnippet(result.dataUrl, snippetOptions) },
      ]
    : [];

  const ratio = result ? inflationRatio(result) : 1;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Link2 className="size-5 sm:size-6" />
            图片转 Data URL
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            图片与 Data URL 双向转换，直接给出 CSS / HTML / Markdown 片段与体积对比，纯浏览器本地处理不上传
          </p>
        </div>

        <Tabs value={mode} onValueChange={(value) => setMode(value as Mode)}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="encode" className="text-xs">
              图片 → Data URL
            </TabsTrigger>
            <TabsTrigger value="decode" className="text-xs">
              Data URL → 图片
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {mode === "encode" ? (
          <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-4">
            <div className="min-w-0 space-y-3 sm:space-y-4">
              <Card className="p-3 sm:p-4">
                <button
                  type="button"
                  onClick={() => document.getElementById("data-url-input")?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    const dropped = event.dataTransfer.files?.[0];
                    if (dropped) void encode(dropped, encoding);
                  }}
                  className={cn(
                    "flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <FileUp className="size-7 text-muted-foreground" />
                  <span className="text-sm font-medium">{file ? "换一张图片" : "点击选择图片，或拖拽到这里"}</span>
                  <span className="text-xs text-muted-foreground">PNG / JPEG / GIF / WebP / SVG / ICO 均可</span>
                </button>

                {result && file && (
                  <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md bg-muted/60 p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={result.dataUrl}
                      alt="预览"
                      className="size-16 shrink-0 rounded border bg-background object-contain"
                    />
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="truncate font-medium" title={file.name}>
                        {file.name}
                      </p>
                      <p className="mt-1 text-muted-foreground">
                        {result.mime} · 原始 {formatFileSize(result.sourceSize)} → 内联{" "}
                        {formatFileSize(result.encodedSize)}（{ratio >= 1 ? "+" : ""}
                        {Math.round((ratio - 1) * 100)}%）
                      </p>
                    </div>
                  </div>
                )}

                {result && result.sourceSize > INLINE_SIZE_WARNING && (
                  <div className="mt-3 flex gap-2 rounded-md bg-amber-50 p-3 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <p>
                      超过 {formatFileSize(INLINE_SIZE_WARNING)} 的图片不建议内联：Base64 无法被单独缓存， 每次都会跟着
                      HTML / CSS 一起下载。
                    </p>
                  </div>
                )}
              </Card>

              {snippets.map((snippet) => (
                <Card key={snippet.key} className="min-w-0 p-3 sm:p-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{snippet.label}</p>
                    <Button variant="outline" size="sm" onClick={() => void copy(snippet.text, snippet.label)}>
                      <Copy className="size-4" />
                      复制
                    </Button>
                  </div>
                  <Textarea
                    value={snippet.text}
                    readOnly
                    spellCheck={false}
                    className={cn(
                      "w-full resize-y break-all font-mono text-xs leading-5",
                      snippet.key === "raw" ? "min-h-[8rem]" : "min-h-[5rem]",
                    )}
                  />
                </Card>
              ))}
            </div>

            <div className="min-w-0 space-y-3 sm:space-y-4">
              <Card className="p-3 sm:p-4">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label className="text-xs">编码方式</Label>
                    <div className="flex flex-wrap gap-2">
                      {(["base64", "url"] as DataUrlEncoding[]).map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={encoding === option}
                          disabled={option === "url" && !(file && isSvgFile(file))}
                          onClick={() => switchEncoding(option)}
                          className={cn(
                            "min-h-9 rounded-md border px-3 text-xs transition-colors disabled:opacity-50",
                            encoding === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                          )}
                        >
                          {option === "base64" ? "Base64" : "URL 编码（SVG）"}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] leading-4 text-muted-foreground">
                      SVG 用 URL 编码通常比 Base64 更小、在 CSS 里也更可读；位图只能用 Base64。
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="css-selector" className="text-xs">
                      CSS 选择器
                    </Label>
                    <Input
                      id="css-selector"
                      value={selector}
                      onChange={(event) => setSelector(event.target.value)}
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="img-alt" className="text-xs">
                      alt 文本
                    </Label>
                    <Input
                      id="img-alt"
                      value={alt}
                      onChange={(event) => setAlt(event.target.value)}
                      className="h-9 text-xs"
                    />
                  </div>
                </div>
              </Card>

              <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
                <div className="flex gap-2">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                  <p>编码在当前浏览器内完成，图片不会上传到服务器。</p>
                </div>
                <div className="mt-2 flex gap-2">
                  <Info className="mt-0.5 size-4 shrink-0" />
                  <p>Base64 会让体积增加约 33%；小图标（&lt; 10 KB）内联收益最大，大图建议照常走 HTTP 请求。</p>
                </div>
              </Card>
            </div>
          </div>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
            <Card className="min-w-0 p-3 sm:p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-sm font-medium">粘贴 Data URL</p>
                <span className="text-[11px] text-muted-foreground">{decodeInput.length} 字符</span>
              </div>
              <Textarea
                value={decodeInput}
                spellCheck={false}
                onChange={(event) => setDecodeInput(event.target.value)}
                placeholder={'data:image/png;base64,iVBORw0K...\n也可以直接粘贴 url("data:...") 整段 CSS 值'}
                className="min-h-[16rem] w-full resize-y break-all font-mono text-xs leading-5"
              />
              {decoded && !decoded.ok && (
                <div className="mt-2 flex gap-2 rounded-md bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <p>{decoded.message}</p>
                </div>
              )}
            </Card>

            <Card className="min-w-0 p-3 sm:p-4">
              <p className="mb-2 text-sm font-medium">还原结果</p>
              {decoded?.ok && decodedUrl ? (
                <div className="space-y-3">
                  <div className="flex justify-center rounded-md border bg-[repeating-conic-gradient(#e5e7eb_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={decodedUrl} alt="还原预览" className="max-h-[16rem] max-w-full object-contain" />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {decoded.value.mime} · {decoded.value.encoding === "base64" ? "Base64" : "URL 编码"} ·{" "}
                    {formatFileSize(decoded.value.bytes.byteLength)}
                  </p>
                  <Button
                    className="h-9 w-full"
                    onClick={() =>
                      saveAs(
                        new Blob([decoded.value.bytes], { type: decoded.value.mime }),
                        `data-url.${decoded.value.extension}`,
                      )
                    }
                  >
                    <Download className="size-4" />
                    下载为文件
                  </Button>
                </div>
              ) : (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  左侧粘贴 Data URL 后，这里会显示图片并可下载成文件。
                </p>
              )}
            </Card>
          </div>
        )}

        <input
          id="data-url-input"
          type="file"
          accept="image/*,.svg,.ico"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) void encode(selected, encoding);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
