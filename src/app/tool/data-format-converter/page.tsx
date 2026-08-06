"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  type DataFormat,
  FORMAT_META,
  SAMPLE_TEXT,
  SOURCE_FORMATS,
  TARGET_FORMATS,
  convertData,
  guessFormat,
} from "@/lib/data-format";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import { AlertTriangle, ArrowLeftRight, Copy, Download, FileCode2, Info, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

const INDENT_OPTIONS = [2, 4];

export default function DataFormatConverterPage() {
  const [source, setSource] = useState(SAMPLE_TEXT.yaml);
  const [from, setFrom] = useState<DataFormat>("yaml");
  const [to, setTo] = useState<DataFormat>("json");
  const [indent, setIndent] = useState(2);
  const [autoDetect, setAutoDetect] = useState(true);

  const result = useMemo(() => convertData(source, from, to, { indent }), [source, from, to, indent]);

  const onSourceChange = (text: string) => {
    setSource(text);
    if (!autoDetect || !text.trim()) return;
    const guessed = guessFormat(text);
    if (guessed !== from) setFrom(guessed);
  };

  const swap = () => {
    // .env 不能作为输出格式，此时只交换到「源 = 上次的目标」并保留输出格式。
    if (!FORMAT_META[from].canWrite) {
      toast.info(".env 只能作为输入格式，无法互换");
      return;
    }
    if (result.error) {
      toast.error("当前内容无法转换，先修好再互换");
      return;
    }
    setSource(result.text);
    setFrom(to);
    setTo(from);
  };

  const copyOutput = async () => {
    if (!result.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      toast.success("已复制转换结果");
    } catch {
      toast.error("复制失败，请改用下载");
    }
  };

  const download = () => {
    if (!result.text) return;
    saveAs(new Blob([result.text], { type: "text/plain;charset=utf-8" }), `converted.${FORMAT_META[to].extension}`);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <FileCode2 className="size-5 sm:size-6" />
            数据格式转换
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            YAML / TOML / JSON / .env 互转，实时校验并定位错误行列，纯浏览器本地处理不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0 space-y-2">
              <Label className="text-xs">源格式</Label>
              <div className="flex flex-wrap gap-2">
                {SOURCE_FORMATS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={from === option}
                    onClick={() => setFrom(option)}
                    title={FORMAT_META[option].hint}
                    className={cn(
                      "min-h-9 rounded-md border px-3 text-xs transition-colors",
                      from === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {FORMAT_META[option].label}
                  </button>
                ))}
              </div>
            </div>

            <Button variant="outline" size="sm" className="h-9 self-start lg:self-end" onClick={swap}>
              <ArrowLeftRight className="size-4" />
              互换
            </Button>

            <div className="min-w-0 space-y-2">
              <Label className="text-xs">目标格式</Label>
              <div className="flex flex-wrap gap-2">
                {TARGET_FORMATS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={to === option}
                    onClick={() => setTo(option)}
                    title={FORMAT_META[option].hint}
                    className={cn(
                      "min-h-9 rounded-md border px-3 text-xs transition-colors",
                      to === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {FORMAT_META[option].label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
            <div className="flex items-center gap-2">
              <Label className="text-xs text-muted-foreground">缩进</Label>
              {INDENT_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={indent === option}
                  onClick={() => setIndent(option)}
                  className={cn(
                    "min-h-8 rounded-md border px-2 text-xs tabular-nums transition-colors",
                    indent === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                  )}
                >
                  {option} 空格
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="auto-detect" className="text-xs font-normal text-muted-foreground">
                粘贴时自动识别源格式
              </Label>
              <Switch id="auto-detect" checked={autoDetect} onCheckedChange={setAutoDetect} />
            </div>
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              <Button variant="outline" size="sm" onClick={() => setSource(SAMPLE_TEXT[from])}>
                载入示例
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSource("")}>
                <Trash2 className="size-4" />
                清空
              </Button>
            </div>
          </div>
        </Card>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-medium">输入 · {FORMAT_META[from].label}</p>
              <span className="text-[11px] text-muted-foreground">{source.length} 字符</span>
            </div>
            <Textarea
              value={source}
              spellCheck={false}
              onChange={(event) => onSourceChange(event.target.value)}
              placeholder={`粘贴 ${FORMAT_META[from].label} 内容`}
              className="min-h-[18rem] w-full resize-y font-mono text-xs leading-5 lg:min-h-[26rem]"
            />
            {result.error && (
              <div className="mt-2 flex gap-2 rounded-md bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <p className="min-w-0 break-words">
                  {result.error.line ? `第 ${result.error.line} 行` : ""}
                  {result.error.column ? ` 第 ${result.error.column} 列：` : result.error.line ? "：" : ""}
                  {result.error.message}
                </p>
              </div>
            )}
          </Card>

          <Card className="min-w-0 p-3 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">输出 · {FORMAT_META[to].label}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={!result.text} onClick={() => void copyOutput()}>
                  <Copy className="size-4" />
                  复制
                </Button>
                <Button variant="outline" size="sm" disabled={!result.text} onClick={download}>
                  <Download className="size-4" />
                  下载
                </Button>
              </div>
            </div>
            <Textarea
              value={result.text}
              readOnly
              spellCheck={false}
              placeholder="转换结果会实时显示在这里"
              className="min-h-[18rem] w-full resize-y font-mono text-xs leading-5 lg:min-h-[26rem]"
            />
            {result.warnings.length > 0 && (
              <ul className="mt-2 space-y-1 rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                {result.warnings.map((warning) => (
                  <li key={warning}>· {warning}</li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>转换全部在当前浏览器内完成，配置内容不会上传到服务器。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>转换只保留数据本身：注释、YAML 锚点与多文档、TOML 日期类型都会有损。.env 只支持转出，不作为输出格式。</p>
          </div>
        </Card>
      </div>
    </div>
  );
}
