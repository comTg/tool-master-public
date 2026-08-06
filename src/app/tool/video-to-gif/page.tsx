"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  FFMPEG_CORE_SIZE_HINT,
  FFmpegTaskCancelledError,
  type FFmpegTaskPhase,
  FFmpegTaskRuntime,
  parseDurationFromLogs,
  parseResolutionFromLogs,
} from "@/lib/ffmpeg-task-runtime";
import { cn, formatFileSize } from "@/lib/utils";
import {
  GIF_DITHER_PROFILES,
  GIF_FPS_OPTIONS,
  GIF_WIDTH_OPTIONS,
  type GifDither,
  type GifOptions,
  buildGifArgs,
  buildPaletteArgs,
  createGifOutputName,
  estimateGif,
} from "@/lib/video-to-gif";
import { formatTimecode, normalizeRange, parseTimecode } from "@/lib/video-trim";
import { saveAs } from "file-saver";
import { AlertTriangle, Download, FileUp, Film, Info, Loader2, RotateCcw, ShieldCheck, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const MEBIBYTE = 1024 * 1024;
const DESKTOP_LIMIT = 600 * MEBIBYTE;
const MOBILE_LIMIT = 150 * MEBIBYTE;

const PHASE_TEXT: Record<FFmpegTaskPhase, string> = {
  loading: `正在加载本地处理引擎（首次${FFMPEG_CORE_SIZE_HINT}）`,
  probing: "正在读取视频信息",
  running: "正在生成 GIF",
  reading: "正在生成输出文件",
};

const LOOP_OPTIONS = [
  { value: 0, label: "无限循环" },
  { value: 1, label: "播放 1 次" },
  { value: 3, label: "播放 3 次" },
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

export default function VideoToGifPage() {
  const runtimeRef = useRef<FFmpegTaskRuntime | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [aspect, setAspect] = useState<number | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [startText, setStartText] = useState("00:00:00.000");
  const [endText, setEndText] = useState("00:00:00.000");

  const [fps, setFps] = useState(10);
  const [width, setWidth] = useState(480);
  const [maxColors, setMaxColors] = useState(128);
  const [dither, setDither] = useState<GifDither>("sierra2_4a");
  const [loop, setLoop] = useState(0);

  const [result, setResult] = useState<{ blob: Blob; fileName: string } | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<FFmpegTaskPhase>("loading");
  const [passLabel, setPassLabel] = useState<string | null>(null);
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

  const options: GifOptions = { start: range[0], end: range[1], fps, width, maxColors, dither, loop };
  const estimate = estimateGif(options, aspect);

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
    setAspect(null);
    setRange([0, 0]);
    setStartText("00:00:00.000");
    setEndText("00:00:00.000");
    setResult(null);
    setOutputUrl(null);
    setProgress(0);
  };

  const onMetadataLoaded = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.videoWidth > 0 && video.videoHeight > 0) setAspect(video.videoWidth / video.videoHeight);
    const total = video.duration;
    if (!Number.isFinite(total) || total <= 0) return;
    setDuration(total);
    // 默认只选前 5 秒：GIF 体积对时长极敏感，宁可让用户自己往后拖。
    applyRange([0, Math.min(5, total)], total);
  };

  const probeSource = async () => {
    if (!file || working) return;
    setWorking(true);
    setProgress(0.02);
    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const logs = await runtime.probe(file, { onPhase: setPhase });
      const resolution = parseResolutionFromLogs(logs);
      if (resolution) setAspect(resolution.width / resolution.height);
      const total = parseDurationFromLogs(logs);
      if (!total) throw new Error("未能读到时长，请手动填写起止时间");
      setDuration(total);
      applyRange([0, Math.min(5, total)], total);
      toast.success(`已读取视频信息，时长 ${formatTimecode(total, false)}`);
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

  const convert = async () => {
    if (!file || working) return;
    if (estimate.blockedReason) {
      toast.error(estimate.blockedReason);
      return;
    }

    setWorking(true);
    setCancelling(false);
    setResult(null);
    setOutputUrl(null);
    setProgress(0);
    setPassLabel(null);

    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const output = await runtime.run(
        [file],
        (inputPaths, workDir) => {
          const palettePath = `${workDir}/palette.png`;
          const outputPath = `${workDir}/output.gif`;
          return {
            passes: [
              { args: buildPaletteArgs(inputPaths[0], palettePath, options), label: "生成调色板", weight: 1 },
              { args: buildGifArgs(inputPaths[0], palettePath, outputPath, options), label: "编码 GIF", weight: 2 },
            ],
            outputPath,
            mimeType: "image/gif",
          };
        },
        {
          onPhase: (nextPhase) => {
            setPhase(nextPhase);
            setProgress((current) => Math.max(current, nextPhase === "loading" ? 0.02 : 0.05));
          },
          onProgress: (value) => setProgress((current) => Math.max(current, value)),
          onPass: (index, total, label) => setPassLabel(`第 ${index + 1}/${total} 步 · ${label ?? ""}`),
        },
      );
      const fileName = createGifOutputName(file.name, options);
      setResult({ blob: output.blob, fileName });
      setOutputUrl(URL.createObjectURL(output.blob));
      toast.success(`GIF 已生成，${formatFileSize(output.blob.size)}`);
    } catch (error) {
      if (error instanceof FFmpegTaskCancelledError) toast.info("已取消转换");
      else toast.error(error instanceof Error ? error.message : "转换失败，请重试");
    } finally {
      setWorking(false);
      setCancelling(false);
      setPassLabel(null);
    }
  };

  const reset = () => {
    if (working) return;
    setFile(null);
    setSourceUrl(null);
    setResult(null);
    setOutputUrl(null);
    setDuration(0);
    setAspect(null);
    setRange([0, 0]);
    setProgress(0);
    setPreviewFailed(false);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Film className="size-5 sm:size-6" />
            视频转 GIF
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            截取片段生成高质量 GIF 动图，两趟调色板量化避免色彩撕裂，纯浏览器本地处理不上传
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
                  <span className="text-xs text-muted-foreground">建议先截取 3~10 秒的短片段，GIF 体积增长很快</span>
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
                    className="mt-3 max-h-[24rem] w-full rounded-md border bg-black"
                  />
                )}

                {previewFailed && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                    <AlertTriangle className="size-4 shrink-0 text-amber-600" />
                    <span className="min-w-0 flex-1">当前浏览器无法预览这个容器，可用本地引擎读取时长与分辨率。</span>
                    <Button variant="outline" size="sm" onClick={() => void probeSource()} disabled={working}>
                      读取信息
                    </Button>
                  </div>
                )}

                <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>截取选区</Label>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      片段长度 {formatTimecode(estimate.seconds)}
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
                      <Label htmlFor="gif-start" className="text-xs">
                        起点
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          id="gif-start"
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
                      <Label htmlFor="gif-end" className="text-xs">
                        终点
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          id="gif-end"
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
                    <p className="text-sm font-medium">GIF 已生成</p>
                    <p className="mt-1 break-all text-xs text-muted-foreground">
                      {result.fileName} · {formatFileSize(result.blob.size)} · {estimate.frames} 帧
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => saveAs(result.blob, result.fileName)}>
                    <Download className="size-4" />
                    下载 GIF
                  </Button>
                </div>
                <div className="flex justify-center rounded-md border bg-[repeating-conic-gradient(#e5e7eb_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={outputUrl} alt="GIF 预览" className="max-h-[24rem] max-w-full object-contain" />
                </div>
                <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                  体积不满意时可降低宽度或帧率后重新导出——两者对 GIF 体积的影响最大。
                </p>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-xs">输出宽度（高度按比例）</Label>
                  <div className="flex flex-wrap gap-2">
                    {GIF_WIDTH_OPTIONS.map((option) => (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={width === option}
                        disabled={working}
                        onClick={() => setWidth(option)}
                        className={cn(
                          "min-h-9 rounded-md border px-3 text-xs tabular-nums transition-colors disabled:opacity-60",
                          width === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        {option}px
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs">帧率</Label>
                  <div className="flex flex-wrap gap-2">
                    {GIF_FPS_OPTIONS.map((option) => (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={fps === option}
                        disabled={working}
                        onClick={() => setFps(option)}
                        className={cn(
                          "min-h-9 rounded-md border px-3 text-xs tabular-nums transition-colors disabled:opacity-60",
                          fps === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs">颜色数</Label>
                    <span className="text-xs tabular-nums text-muted-foreground">{maxColors}</span>
                  </div>
                  <Slider
                    value={[maxColors]}
                    min={8}
                    max={256}
                    step={8}
                    disabled={working}
                    onValueChange={(next) => setMaxColors(next[0] ?? 128)}
                  />
                </div>

                <div className="space-y-2">
                  <Label className="text-xs">抖动方式</Label>
                  <div className="grid grid-cols-1 gap-2">
                    {(Object.keys(GIF_DITHER_PROFILES) as GifDither[]).map((option) => {
                      const item = GIF_DITHER_PROFILES[option];
                      return (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={dither === option}
                          disabled={working}
                          onClick={() => setDither(option)}
                          className={cn(
                            "rounded-md border p-2 text-left transition-colors disabled:opacity-60",
                            dither === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                          )}
                        >
                          <span className="block text-xs font-medium">{item.label}</span>
                          <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{item.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs">循环</Label>
                  <div className="flex flex-wrap gap-2">
                    {LOOP_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={loop === option.value}
                        disabled={working}
                        onClick={() => setLoop(option.value)}
                        className={cn(
                          "min-h-9 rounded-md border px-3 text-xs transition-colors disabled:opacity-60",
                          loop === option.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                  <p>
                    预计 {estimate.frames} 帧{estimate.height ? ` · ${width}×${estimate.height}` : ""}
                  </p>
                  {estimate.bytes !== null && <p className="mt-1">粗略体积 ≈ {formatFileSize(estimate.bytes)}</p>}
                </div>

                {estimate.blockedReason && (
                  <div className="flex gap-2 rounded-md bg-amber-50 p-3 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <p>{estimate.blockedReason}</p>
                  </div>
                )}

                {!working ? (
                  <Button
                    className="h-10 w-full"
                    onClick={() => void convert()}
                    disabled={!file || Boolean(estimate.blockedReason)}
                  >
                    <Film className="size-4" />
                    生成 GIF
                  </Button>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="min-w-0 truncate">
                        {cancelling ? "正在取消任务" : (passLabel ?? PHASE_TEXT[phase])}
                      </span>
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
                <p>转换分两步：先统计整段画面生成调色板，再按调色板量化编码，因此进度条会走两轮。GIF 不含音轨。</p>
              </div>
              <p className="mt-2 rounded-md bg-muted/60 p-2">
                首次使用需加载{FFMPEG_CORE_SIZE_HINT}引擎；帧数与分辨率过高会拦截，避免内存被吃满。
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
