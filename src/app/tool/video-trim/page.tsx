"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  FFMPEG_CORE_SIZE_HINT,
  FFmpegTaskCancelledError,
  type FFmpegTaskPhase,
  FFmpegTaskRuntime,
  parseDurationFromLogs,
} from "@/lib/ffmpeg-task-runtime";
import { cn, formatFileSize } from "@/lib/utils";
import {
  TRIM_MODE_PROFILES,
  type TrimMode,
  buildTrimArgs,
  createTrimOutputName,
  estimateTrimSize,
  formatTimecode,
  getTrimOutputExtension,
  normalizeRange,
  parseTimecode,
} from "@/lib/video-trim";
import { saveAs } from "file-saver";
import { AlertTriangle, Download, FileUp, Info, Loader2, RotateCcw, Scissors, ShieldCheck, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const MEBIBYTE = 1024 * 1024;
const DESKTOP_LIMIT = 800 * MEBIBYTE;
const MOBILE_LIMIT = 200 * MEBIBYTE;

const PHASE_TEXT: Record<FFmpegTaskPhase, string> = {
  loading: `正在加载本地处理引擎（首次${FFMPEG_CORE_SIZE_HINT}）`,
  probing: "正在读取视频信息",
  running: "正在裁剪片段",
  reading: "正在生成输出文件",
};

const CRF_OPTIONS = [
  { value: 28, label: "省空间" },
  { value: 23, label: "推荐" },
  { value: 20, label: "高画质" },
];

function isVideoFile(file: File): boolean {
  return (
    file.type.startsWith("video/") ||
    /\.(3gp|asf|avi|flv|m2ts|m4v|mkv|mov|mp4|mpeg|mpg|mts|ogv|rm|rmvb|ts|vob|webm|wmv)$/i.test(file.name)
  );
}

function getFileLimit(): number {
  const likelyMobile = navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches;
  return likelyMobile ? MOBILE_LIMIT : DESKTOP_LIMIT;
}

export default function VideoTrimPage() {
  const runtimeRef = useRef<FFmpegTaskRuntime | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [startText, setStartText] = useState("00:00:00.000");
  const [endText, setEndText] = useState("00:00:00.000");
  const [mode, setMode] = useState<TrimMode>("copy");
  const [crf, setCrf] = useState(23);
  const [dropAudio, setDropAudio] = useState(false);

  const [result, setResult] = useState<{ blob: Blob; fileName: string } | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<FFmpegTaskPhase>("loading");
  const [progress, setProgress] = useState(0);
  const [working, setWorking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [dragging, setDragging] = useState(false);

  if (!runtimeRef.current) runtimeRef.current = new FFmpegTaskRuntime();

  useEffect(() => () => runtimeRef.current?.dispose(), []);
  useEffect(
    () => () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    },
    [sourceUrl],
  );
  useEffect(
    () => () => {
      if (outputUrl) URL.revokeObjectURL(outputUrl);
    },
    [outputUrl],
  );

  const applyRange = (next: [number, number], total = duration) => {
    const normalized = normalizeRange(next[0], next[1], total);
    setRange([normalized.start, normalized.end]);
    setStartText(formatTimecode(normalized.start));
    setEndText(formatTimecode(normalized.end));
  };

  const selectFile = (nextFile: File) => {
    if (!isVideoFile(nextFile)) {
      toast.error("请选择视频文件");
      return;
    }
    const limit = getFileLimit();
    if (nextFile.size > limit) {
      toast.error(`当前设备建议处理不超过 ${formatFileSize(limit)} 的视频`);
      return;
    }

    setFile(nextFile);
    setSourceUrl(URL.createObjectURL(nextFile));
    setPreviewFailed(false);
    setDuration(0);
    setRange([0, 0]);
    setStartText("00:00:00.000");
    setEndText("00:00:00.000");
    setResult(null);
    setOutputUrl(null);
    setProgress(0);
  };

  const onMetadataLoaded = () => {
    const total = videoRef.current?.duration ?? 0;
    if (!Number.isFinite(total) || total <= 0) return;
    setDuration(total);
    applyRange([0, total], total);
  };

  /** 浏览器解不出的容器（MKV/MTS 等）拿不到 duration，用本地引擎读一次媒体信息兜底。 */
  const probeDuration = async () => {
    if (!file || working) return;
    setWorking(true);
    setProgress(0.02);
    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const logs = await runtime.probe(file, { onPhase: setPhase });
      const total = parseDurationFromLogs(logs);
      if (!total) throw new Error("未能从文件中读到时长，请手动填写起止时间");
      setDuration(total);
      applyRange([0, total], total);
      toast.success(`已读取时长 ${formatTimecode(total, false)}`);
    } catch (error) {
      if (error instanceof FFmpegTaskCancelledError) toast.info("已取消");
      else toast.error(error instanceof Error ? error.message : "读取失败");
    } finally {
      setWorking(false);
      setProgress(0);
    }
  };

  const commitTimeText = (which: "start" | "end", text: string) => {
    const parsed = parseTimecode(text);
    if (parsed === null) {
      toast.error("时间格式无法识别，请用 秒 或 分:秒 或 时:分:秒");
      applyRange(range);
      return;
    }
    applyRange(which === "start" ? [parsed, range[1]] : [range[0], parsed]);
  };

  const useCurrentTime = (which: "start" | "end") => {
    const current = videoRef.current?.currentTime;
    if (current === undefined || !Number.isFinite(current)) return;
    applyRange(which === "start" ? [current, range[1]] : [range[0], current]);
  };

  const trim = async () => {
    if (!file || working) return;
    if (range[1] - range[0] < 0.1) {
      toast.error("请选择至少 0.1 秒的片段");
      return;
    }

    setWorking(true);
    setCancelling(false);
    setResult(null);
    setOutputUrl(null);
    setProgress(0);

    const options = { start: range[0], end: range[1], mode, crf, dropAudio };
    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const ext = getTrimOutputExtension(file.name, mode);
      const output = await runtime.run(
        [file],
        (inputPaths, workDir) => ({
          passes: [{ args: buildTrimArgs(inputPaths[0], `${workDir}/output.${ext}`, options), label: "裁剪" }],
          outputPath: `${workDir}/output.${ext}`,
          mimeType: ext === "webm" ? "video/webm" : ext === "mkv" ? "video/x-matroska" : "video/mp4",
        }),
        {
          onPhase: (nextPhase) => {
            setPhase(nextPhase);
            setProgress((current) => Math.max(current, nextPhase === "loading" ? 0.02 : 0.05));
          },
          onProgress: (value) => setProgress((current) => Math.max(current, value)),
        },
      );
      const fileName = createTrimOutputName(file.name, options);
      setResult({ blob: output.blob, fileName });
      setOutputUrl(URL.createObjectURL(output.blob));
      toast.success("裁剪完成");
    } catch (error) {
      if (error instanceof FFmpegTaskCancelledError) toast.info("已取消裁剪");
      else toast.error(error instanceof Error ? error.message : "裁剪失败，请重试");
    } finally {
      setWorking(false);
      setCancelling(false);
    }
  };

  const reset = () => {
    if (working) return;
    setFile(null);
    setSourceUrl(null);
    setResult(null);
    setOutputUrl(null);
    setDuration(0);
    setRange([0, 0]);
    setProgress(0);
    setPreviewFailed(false);
  };

  const clipLength = Math.max(0, range[1] - range[0]);
  const estimated = file ? estimateTrimSize(file.size, duration, { start: range[0], end: range[1], mode }) : null;
  const profile = TRIM_MODE_PROFILES[mode];

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Scissors className="size-5 sm:size-6" />
            视频裁剪 / 截取
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            拖动选区截取视频片段，支持无损秒切与逐帧精确裁剪，纯浏览器本地处理不上传
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-4">
          <div className="min-w-0 space-y-3 sm:space-y-4">
            {!file ? (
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
                  className={cn(
                    "flex min-h-52 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <FileUp className="size-8 text-muted-foreground" />
                  <span className="text-sm font-medium">点击选择视频，或拖拽到这里</span>
                  <span className="text-xs text-muted-foreground">支持 MP4、MOV、MKV、WebM、AVI、TS 等常见容器</span>
                </button>
              </Card>
            ) : (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={file.name}>
                      {file.name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatFileSize(file.size)}
                      {duration > 0 ? ` · 时长 ${formatTimecode(duration, false)}` : ""}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={reset} disabled={working}>
                    重新选择
                  </Button>
                </div>

                {sourceUrl && !previewFailed && (
                  // biome-ignore lint/a11y/useMediaCaption: 用户本地视频不一定含有可供挂载的字幕文件。
                  <video
                    ref={videoRef}
                    src={sourceUrl}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={onMetadataLoaded}
                    onError={() => setPreviewFailed(true)}
                    className="mt-3 max-h-[26rem] w-full rounded-md border bg-black"
                  />
                )}

                {previewFailed && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                    <AlertTriangle className="size-4 shrink-0 text-amber-600" />
                    <span className="min-w-0 flex-1">
                      当前浏览器无法预览这个容器，但仍可裁剪。点右侧按钮用本地引擎读取时长，或直接手填起止时间。
                    </span>
                    <Button variant="outline" size="sm" onClick={() => void probeDuration()} disabled={working}>
                      读取时长
                    </Button>
                  </div>
                )}

                <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>裁剪选区</Label>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      片段长度 {formatTimecode(clipLength)}
                    </span>
                  </div>
                  <Slider
                    value={range}
                    min={0}
                    max={duration > 0 ? duration : 1}
                    step={duration > 600 ? 0.5 : 0.05}
                    disabled={working || duration <= 0}
                    onValueChange={(next) => {
                      if (next.length === 2) applyRange([next[0], next[1]]);
                    }}
                  />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="trim-start" className="text-xs">
                        起点
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          id="trim-start"
                          value={startText}
                          inputMode="decimal"
                          disabled={working}
                          onChange={(event) => setStartText(event.target.value)}
                          onBlur={(event) => commitTimeText("start", event.target.value)}
                          className="h-9 min-w-0 flex-1 tabular-nums"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 shrink-0"
                          disabled={working || previewFailed}
                          onClick={() => useCurrentTime("start")}
                        >
                          取当前
                        </Button>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="trim-end" className="text-xs">
                        终点
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          id="trim-end"
                          value={endText}
                          inputMode="decimal"
                          disabled={working}
                          onChange={(event) => setEndText(event.target.value)}
                          onBlur={(event) => commitTimeText("end", event.target.value)}
                          className="h-9 min-w-0 flex-1 tabular-nums"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 shrink-0"
                          disabled={working || previewFailed}
                          onClick={() => useCurrentTime("end")}
                        >
                          取当前
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>
            )}

            {result && outputUrl && (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">裁剪完成</p>
                    <p className="mt-1 break-all text-xs text-muted-foreground">
                      {result.fileName} · {formatFileSize(result.blob.size)}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => saveAs(result.blob, result.fileName)}>
                    <Download className="size-4" />
                    下载片段
                  </Button>
                </div>
                {/* biome-ignore lint/a11y/useMediaCaption: 用户本地视频不一定含有可供挂载的字幕文件。 */}
                <video src={outputUrl} controls playsInline className="max-h-[26rem] w-full rounded-md border bg-black">
                  当前浏览器无法播放该容器，请下载后用本地播放器打开。
                </video>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>裁剪方式</Label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
                    {(["copy", "precise"] as TrimMode[]).map((option) => {
                      const item = TRIM_MODE_PROFILES[option];
                      return (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={mode === option}
                          disabled={working}
                          onClick={() => setMode(option)}
                          className={cn(
                            "min-h-16 rounded-md border p-2 text-left transition-colors disabled:opacity-60",
                            mode === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                          )}
                        >
                          <span className="block text-sm font-medium">{item.label}</span>
                          <span className="mt-1 block text-[11px] leading-4 text-muted-foreground">{item.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {profile.warning && (
                  <div className="flex gap-2 rounded-md bg-amber-50 p-3 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <p>{profile.warning}</p>
                  </div>
                )}

                {mode === "precise" && (
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <Label className="text-xs">重编码画质</Label>
                      <div className="flex flex-wrap gap-2">
                        {CRF_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={crf === option.value}
                            disabled={working}
                            onClick={() => setCrf(option.value)}
                            className={cn(
                              "min-h-9 rounded-md border px-3 text-xs transition-colors disabled:opacity-60",
                              crf === option.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                            )}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="drop-audio" className="text-xs font-normal text-muted-foreground">
                        去掉音轨（导出无声片段）
                      </Label>
                      <Switch id="drop-audio" checked={dropAudio} disabled={working} onCheckedChange={setDropAudio} />
                    </div>
                  </div>
                )}

                <div className="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                  <p>
                    输出格式：
                    {file ? `.${getTrimOutputExtension(file.name, mode)}` : mode === "precise" ? ".mp4" : "同源容器"}
                  </p>
                  {estimated !== null && mode === "copy" && (
                    <p className="mt-1">体积预估 ≈ {formatFileSize(estimated)}（按平均码率折算，仅供参考）</p>
                  )}
                </div>

                {!working ? (
                  <Button className="h-10 w-full" onClick={() => void trim()} disabled={!file || clipLength < 0.1}>
                    <Scissors className="size-4" />
                    裁剪并导出
                  </Button>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="min-w-0 truncate">{cancelling ? "正在取消任务" : PHASE_TEXT[phase]}</span>
                      <span className="shrink-0 tabular-nums">{Math.round(progress * 100)}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary transition-[width] duration-300"
                        style={{ width: `${Math.round(progress * 100)}%` }}
                      />
                    </div>
                    <Button
                      variant="outline"
                      className="h-10 w-full"
                      onClick={() => {
                        setCancelling(true);
                        runtimeRef.current?.cancel();
                      }}
                      disabled={cancelling}
                    >
                      {cancelling ? <Loader2 className="size-4 animate-spin" /> : <Square className="size-4" />}
                      {cancelling ? "取消中…" : "取消任务"}
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
              <div className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <p>视频仅在当前浏览器的 Worker 中读取处理，不会上传到服务器。</p>
              </div>
              <div className="mt-2 flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                <p>无损模式按关键帧切分，导出后若发现开头多了一小段或音画不同步，切到「精确到帧」重新导出即可修复。</p>
              </div>
              <p className="mt-2 rounded-md bg-muted/60 p-2">
                首次使用需加载{FFMPEG_CORE_SIZE_HINT}引擎；处理期间请保持页面开启。
              </p>
            </Card>
          </div>
        </div>

        {file && !working && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={reset}>
              <RotateCcw className="size-4" />
              重置
            </Button>
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          accept="video/*,.3gp,.asf,.avi,.flv,.m2ts,.m4v,.mkv,.mov,.mp4,.mpeg,.mpg,.mts,.ogv,.rm,.rmvb,.ts,.vob,.webm,.wmv"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) selectFile(selected);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
