"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  type CleanOptions,
  DEFAULT_CLEAN_OPTIONS,
  ENCODING_LABELS,
  FPS_SCALE_PRESETS,
  type SubtitleCue,
  type SubtitleEncoding,
  type SubtitleFormat,
  cleanCues,
  decodeSubtitle,
  decodeWith,
  detectFormat,
  formatDisplayTime,
  mergeBilingual,
  normalizeCues,
  parseSubtitle,
  scaleTimeline,
  serialize,
  shiftTimeline,
  subtitleStats,
} from "@/lib/subtitle";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Captions, Copy, Download, FileUp, Info, Languages, RotateCcw, ShieldCheck, Undo2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

/** 表格最多渲染的行数：字幕动辄数千条，全量渲染会明显拖慢交互。 */
const PREVIEW_LIMIT = 300;

const ENCODING_OPTIONS: SubtitleEncoding[] = ["utf-8", "gbk", "utf-16le", "utf-16be"];
const FORMAT_LABELS: Record<SubtitleFormat, string> = { srt: "SRT", vtt: "WebVTT", ass: "ASS / SSA" };
const EXPORT_FORMATS: { value: "srt" | "vtt" | "txt"; label: string; hint: string }[] = [
  { value: "srt", label: "SRT", hint: "通用性最好" },
  { value: "vtt", label: "VTT", hint: "网页 <track> 用" },
  { value: "txt", label: "纯文本", hint: "只导出台词" },
];

interface LoadedFile {
  name: string;
  bytes: Uint8Array;
}

export default function SubtitleToolPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const secondaryInputRef = useRef<HTMLInputElement>(null);

  const [source, setSource] = useState<LoadedFile | null>(null);
  const [encoding, setEncoding] = useState<SubtitleEncoding>("utf-8");
  const [format, setFormat] = useState<SubtitleFormat>("srt");
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [history, setHistory] = useState<SubtitleCue[][]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  const [offsetText, setOffsetText] = useState("0");
  const [factorText, setFactorText] = useState("1");
  const [cleanOptions, setCleanOptions] = useState<CleanOptions>(DEFAULT_CLEAN_OPTIONS);
  const [secondaryName, setSecondaryName] = useState<string | null>(null);
  const [secondaryCues, setSecondaryCues] = useState<SubtitleCue[]>([]);
  const [secondaryFirst, setSecondaryFirst] = useState(false);
  const [exportFormat, setExportFormat] = useState<"srt" | "vtt" | "txt">("srt");
  const [withBom, setWithBom] = useState(true);

  const stats = useMemo(() => subtitleStats(cues), [cues]);
  const preview = cues.slice(0, PREVIEW_LIMIT);

  const applyCues = (next: SubtitleCue[], message: string) => {
    setHistory((current) => [...current.slice(-19), cues]);
    setCues(next);
    toast.success(message);
  };

  const loadBytes = (name: string, bytes: Uint8Array) => {
    const decoded = decodeSubtitle(bytes);
    const detected = detectFormat(decoded.text, name);
    const parsed = parseSubtitle(decoded.text, detected);
    if (parsed.cues.length === 0) {
      toast.error("没能从这个文件里解析出字幕条目，请确认格式");
      return;
    }
    setSource({ name, bytes });
    setEncoding(decoded.encoding);
    setFormat(detected);
    setCues(normalizeCues(parsed.cues));
    setHistory([]);
    setWarnings(parsed.warnings.slice(0, 5));
    toast.success(
      `已载入 ${parsed.cues.length} 条字幕（${FORMAT_LABELS[detected]} · ${ENCODING_LABELS[decoded.encoding]}）`,
    );
  };

  const readFile = async (file: File, target: "primary" | "secondary") => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (target === "primary") {
      loadBytes(file.name, bytes);
      return;
    }
    const decoded = decodeSubtitle(bytes);
    const parsed = parseSubtitle(decoded.text, detectFormat(decoded.text, file.name));
    if (parsed.cues.length === 0) {
      toast.error("副字幕没能解析出条目");
      return;
    }
    setSecondaryName(file.name);
    setSecondaryCues(normalizeCues(parsed.cues));
    toast.success(`副字幕已载入 ${parsed.cues.length} 条`);
  };

  /** 编码识别偶尔会判错（GBK 文本恰好是合法 UTF-8 序列），允许手动切换后重新解析。 */
  const switchEncoding = (next: SubtitleEncoding) => {
    if (!source) return;
    const text = decodeWith(source.bytes, next);
    const parsed = parseSubtitle(text, detectFormat(text, source.name));
    setEncoding(next);
    setCues(normalizeCues(parsed.cues));
    setHistory([]);
    setWarnings(parsed.warnings.slice(0, 5));
    toast.success(`已按 ${ENCODING_LABELS[next]} 重新解析`);
  };

  const applyOffset = (deltaMs: number) => {
    if (cues.length === 0 || deltaMs === 0) return;
    const result = shiftTimeline(cues, deltaMs);
    applyCues(
      result.cues,
      result.clamped > 0
        ? `已偏移 ${deltaMs > 0 ? "+" : ""}${deltaMs} ms，其中 ${result.clamped} 条因出现负时间被钳制到 0`
        : `已偏移 ${deltaMs > 0 ? "+" : ""}${deltaMs} ms`,
    );
  };

  const applyScale = (factor: number) => {
    if (cues.length === 0) return;
    if (!Number.isFinite(factor) || factor <= 0) {
      toast.error("倍率必须是大于 0 的数字");
      return;
    }
    applyCues(scaleTimeline(cues, factor).cues, `已按 ${factor.toFixed(4)} 倍缩放时间轴`);
  };

  const applyClean = () => {
    if (cues.length === 0) return;
    const result = cleanCues(cues, cleanOptions);
    applyCues(result.cues, result.removed > 0 ? `清洗完成，减少 ${result.removed} 条` : "清洗完成");
  };

  const applyMerge = () => {
    if (cues.length === 0 || secondaryCues.length === 0) return;
    const result = mergeBilingual(cues, secondaryCues, 1200, secondaryFirst);
    applyCues(
      result.cues,
      result.unmatched > 0
        ? `已配对 ${result.matched} 条，副字幕有 ${result.unmatched} 条未匹配到（已忽略）`
        : `已配对 ${result.matched} 条`,
    );
  };

  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory((current) => current.slice(0, -1));
    setCues(previous);
    toast.info("已撤销上一步");
  };

  const buildOutput = (): string => {
    const text = serialize(normalizeCues(cues), exportFormat);
    // 部分 Windows 播放器不认无 BOM 的 UTF-8 SRT，默认补上 BOM。
    return withBom && exportFormat !== "vtt" ? `﻿${text}` : text;
  };

  const download = () => {
    if (cues.length === 0) return;
    const base = (source?.name ?? "字幕").replace(/\.[^.]+$/, "");
    const ext = exportFormat === "txt" ? "txt" : exportFormat;
    saveAs(new Blob([buildOutput()], { type: "text/plain;charset=utf-8" }), `${base}-处理后.${ext}`);
  };

  const copyOutput = async () => {
    if (cues.length === 0) return;
    try {
      await navigator.clipboard.writeText(serialize(normalizeCues(cues), exportFormat));
      toast.success("已复制到剪贴板");
    } catch {
      toast.error("复制失败，请改用下载");
    }
  };

  const reset = () => {
    setSource(null);
    setCues([]);
    setHistory([]);
    setWarnings([]);
    setSecondaryCues([]);
    setSecondaryName(null);
    setOffsetText("0");
    setFactorText("1");
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Captions className="size-5 sm:size-6" />
            字幕工具
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            SRT / VTT / ASS 互转、时间轴偏移与帧率缩放、双语合并与批量清洗，纯浏览器本地处理不上传
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-4">
          <div className="min-w-0 space-y-3 sm:space-y-4">
            {!source ? (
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
                    if (dropped) void readFile(dropped, "primary");
                  }}
                  className={cn(
                    "flex min-h-52 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <FileUp className="size-8 text-muted-foreground" />
                  <span className="text-sm font-medium">点击选择字幕文件，或拖拽到这里</span>
                  <span className="text-xs text-muted-foreground">
                    支持 .srt / .vtt / .ass / .ssa，自动识别 GBK 与 UTF-8
                  </span>
                </button>
              </Card>
            ) : (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={source.name}>
                      {source.name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {FORMAT_LABELS[format]} · {stats.count} 条 · 总时长 {formatDisplayTime(stats.duration)} ·{" "}
                      {stats.characters} 字
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={undo} disabled={history.length === 0}>
                      <Undo2 className="size-4" />
                      撤销
                    </Button>
                    <Button variant="outline" size="sm" onClick={reset}>
                      重新选择
                    </Button>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Label className="text-xs text-muted-foreground">识别到的编码</Label>
                  {ENCODING_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={encoding === option}
                      onClick={() => switchEncoding(option)}
                      className={cn(
                        "min-h-8 rounded-md border px-2 text-xs transition-colors",
                        encoding === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      {ENCODING_LABELS[option]}
                    </button>
                  ))}
                </div>

                {warnings.length > 0 && (
                  <ul className="mt-3 space-y-1 rounded-md bg-amber-50 p-3 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    {warnings.map((warning) => (
                      <li key={warning}>· {warning}</li>
                    ))}
                  </ul>
                )}

                <div className="mt-3 overflow-x-auto rounded-md border">
                  <table className="w-full min-w-[520px] text-xs">
                    <thead className="bg-muted/60 text-muted-foreground">
                      <tr>
                        <th className="w-12 px-2 py-2 text-left font-medium">#</th>
                        <th className="w-28 px-2 py-2 text-left font-medium">开始</th>
                        <th className="w-28 px-2 py-2 text-left font-medium">结束</th>
                        <th className="px-2 py-2 text-left font-medium">文本</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((cue, index) => (
                        <tr key={`${cue.start}-${index}`} className="border-t align-top">
                          <td className="px-2 py-1.5 tabular-nums text-muted-foreground">{index + 1}</td>
                          <td className="px-2 py-1.5 tabular-nums">{formatDisplayTime(cue.start)}</td>
                          <td className="px-2 py-1.5 tabular-nums">{formatDisplayTime(cue.end)}</td>
                          <td className="whitespace-pre-wrap break-words px-2 py-1.5">{cue.text}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {cues.length > PREVIEW_LIMIT && (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    表格仅预览前 {PREVIEW_LIMIT} 条（共 {cues.length} 条），导出时包含全部内容。
                  </p>
                )}
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-3">
                <Label>时间轴偏移</Label>
                <div className="flex flex-wrap gap-2">
                  {[-1000, -500, -100, 100, 500, 1000].map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      disabled={cues.length === 0}
                      onClick={() => applyOffset(delta)}
                      className="min-h-8 rounded-md border px-2 text-xs tabular-nums transition-colors hover:bg-muted/60 disabled:opacity-50"
                    >
                      {delta > 0 ? "+" : ""}
                      {delta / 1000}s
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Input
                    value={offsetText}
                    inputMode="numeric"
                    disabled={cues.length === 0}
                    onChange={(event) => setOffsetText(event.target.value)}
                    className="h-9 min-w-0 flex-1 tabular-nums"
                    aria-label="自定义偏移毫秒"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 shrink-0"
                    disabled={cues.length === 0}
                    onClick={() => {
                      const value = Number(offsetText);
                      if (!Number.isFinite(value)) {
                        toast.error("请输入毫秒数，可为负数");
                        return;
                      }
                      applyOffset(Math.round(value));
                    }}
                  >
                    偏移 ms
                  </Button>
                </div>
              </div>
            </Card>

            <Card className="p-3 sm:p-4">
              <div className="space-y-3">
                <Label>帧率 / 倍率缩放</Label>
                <div className="grid grid-cols-2 gap-2">
                  {FPS_SCALE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      title={preset.hint}
                      disabled={cues.length === 0}
                      onClick={() => applyScale(preset.factor)}
                      className="min-h-9 rounded-md border px-2 text-xs tabular-nums transition-colors hover:bg-muted/60 disabled:opacity-50"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Input
                    value={factorText}
                    inputMode="decimal"
                    disabled={cues.length === 0}
                    onChange={(event) => setFactorText(event.target.value)}
                    className="h-9 min-w-0 flex-1 tabular-nums"
                    aria-label="自定义缩放倍率"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 shrink-0"
                    disabled={cues.length === 0}
                    onClick={() => applyScale(Number(factorText))}
                  >
                    按倍率缩放
                  </Button>
                </div>
              </div>
            </Card>

            <Card className="p-3 sm:p-4">
              <div className="space-y-3">
                <Label>批量清洗</Label>
                {(
                  [
                    ["stripTags", "去除 HTML / ASS 标签"],
                    ["dropEmpty", "删除空白条目"],
                    ["dedupeAdjacent", "合并相邻重复台词"],
                    ["collapseLines", "多行合并为一行"],
                  ] as [keyof CleanOptions, string][]
                ).map(([key, label]) => (
                  <div key={key} className="flex items-center justify-between gap-2">
                    <Label htmlFor={`clean-${key}`} className="text-xs font-normal text-muted-foreground">
                      {label}
                    </Label>
                    <Switch
                      id={`clean-${key}`}
                      checked={Boolean(cleanOptions[key])}
                      onCheckedChange={(checked) => setCleanOptions((current) => ({ ...current, [key]: checked }))}
                    />
                  </div>
                ))}
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="clean-merge-short" className="text-xs font-normal text-muted-foreground">
                    过短条目并入下一条（毫秒，0 关闭）
                  </Label>
                  <Input
                    id="clean-merge-short"
                    value={String(cleanOptions.mergeShorterThan)}
                    inputMode="numeric"
                    onChange={(event) =>
                      setCleanOptions((current) => ({
                        ...current,
                        mergeShorterThan: Math.max(0, Number(event.target.value) || 0),
                      }))
                    }
                    className="h-9 w-20 shrink-0 tabular-nums"
                  />
                </div>
                <Button variant="outline" className="h-9 w-full" disabled={cues.length === 0} onClick={applyClean}>
                  执行清洗
                </Button>
              </div>
            </Card>

            <Card className="p-3 sm:p-4">
              <div className="space-y-3">
                <Label>双语合并</Label>
                <p className="text-[11px] leading-4 text-muted-foreground">
                  再传一份字幕，按时间轴就近配对后输出上下两行。以当前字幕的时间轴为基准。
                </p>
                <Button
                  variant="outline"
                  className="h-9 w-full"
                  disabled={cues.length === 0}
                  onClick={() => secondaryInputRef.current?.click()}
                >
                  <Languages className="size-4" />
                  {secondaryName ? "更换副字幕" : "选择副字幕"}
                </Button>
                {secondaryName && (
                  <>
                    <p className="truncate text-[11px] text-muted-foreground" title={secondaryName}>
                      副字幕：{secondaryName}（{secondaryCues.length} 条）
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="secondary-first" className="text-xs font-normal text-muted-foreground">
                        副字幕放在上面一行
                      </Label>
                      <Switch id="secondary-first" checked={secondaryFirst} onCheckedChange={setSecondaryFirst} />
                    </div>
                    <Button variant="outline" className="h-9 w-full" onClick={applyMerge}>
                      合并为双语
                    </Button>
                  </>
                )}
              </div>
            </Card>

            <Card className="p-3 sm:p-4">
              <div className="space-y-3">
                <Label>导出</Label>
                <div className="flex flex-wrap gap-2">
                  {EXPORT_FORMATS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={exportFormat === option.value}
                      onClick={() => setExportFormat(option.value)}
                      title={option.hint}
                      className={cn(
                        "min-h-9 rounded-md border px-3 text-xs transition-colors",
                        exportFormat === option.value
                          ? "border-primary bg-primary/10 text-primary"
                          : "hover:bg-muted/60",
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {exportFormat !== "vtt" && (
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="with-bom" className="text-xs font-normal text-muted-foreground">
                      加 UTF-8 BOM（兼容旧播放器）
                    </Label>
                    <Switch id="with-bom" checked={withBom} onCheckedChange={setWithBom} />
                  </div>
                )}
                <div className="flex gap-2">
                  <Button className="h-9 min-w-0 flex-1" disabled={cues.length === 0} onClick={download}>
                    <Download className="size-4" />
                    下载
                  </Button>
                  <Button
                    variant="outline"
                    className="h-9 shrink-0"
                    disabled={cues.length === 0}
                    onClick={() => void copyOutput()}
                  >
                    <Copy className="size-4" />
                    复制
                  </Button>
                </div>
                {cues.length > 0 && (
                  <Button variant="ghost" className="h-8 w-full text-xs" onClick={reset}>
                    <RotateCcw className="size-3.5" />
                    清空重来
                  </Button>
                )}
              </div>
            </Card>

            <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
              <div className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <p>字幕仅在当前浏览器中解析处理，不会上传到服务器。</p>
              </div>
              <div className="mt-2 flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                <p>ASS / SSA 只读取时间轴与台词，样式、定位与特效不会保留，导出时降级为 SRT / VTT。</p>
              </div>
            </Card>
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".srt,.vtt,.ass,.ssa,.txt,text/plain"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) void readFile(selected, "primary");
            event.target.value = "";
          }}
        />
        <input
          ref={secondaryInputRef}
          type="file"
          accept=".srt,.vtt,.ass,.ssa,.txt,text/plain"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) void readFile(selected, "secondary");
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
