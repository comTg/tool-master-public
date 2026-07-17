"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { FFmpegVideoRuntime, VideoTaskCancelledError, type VideoTranscodePhase } from "@/lib/ffmpeg-video-runtime";
import { VIDEO_QUALITY_PROFILES, type VideoQuality } from "@/lib/media-video";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Download, FileUp, Info, Loader2, MonitorPlay, RotateCcw, ShieldCheck, Square, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const MEBIBYTE = 1024 * 1024;
const DESKTOP_LIMIT = 300 * MEBIBYTE;
const MOBILE_LIMIT = 100 * MEBIBYTE;

const QUALITY_OPTIONS: VideoQuality[] = ["compact", "balanced", "high"];
const PHASE_TEXT: Record<VideoTranscodePhase, string> = {
  loading: "正在加载本地处理引擎（首次约 31 MB）",
  transcoding: "正在转为可播放 MP4",
  reading: "正在生成可播放文件",
};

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

function phaseStartProgress(phase: VideoTranscodePhase): number {
  if (phase === "loading") return 0.02;
  if (phase === "reading") return 0.98;
  return 0.1;
}

export default function VideoTranscoderPage() {
  const runtimeRef = useRef<FFmpegVideoRuntime | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [quality, setQuality] = useState<VideoQuality>("balanced");
  const [result, setResult] = useState<{ blob: Blob; fileName: string } | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<VideoTranscodePhase>("loading");
  const [progress, setProgress] = useState(0);
  const [working, setWorking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [dragging, setDragging] = useState(false);

  if (!runtimeRef.current) runtimeRef.current = new FFmpegVideoRuntime();

  useEffect(() => () => runtimeRef.current?.dispose(), []);
  useEffect(
    () => () => {
      if (outputUrl) URL.revokeObjectURL(outputUrl);
    },
    [outputUrl],
  );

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
    setResult(null);
    setOutputUrl(null);
    setProgress(0);
  };

  const transcode = async () => {
    if (!file || working) return;
    setWorking(true);
    setCancelling(false);
    setResult(null);
    setOutputUrl(null);
    setProgress(0);

    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const converted = await runtime.transcode(
        file,
        { quality },
        {
          onPhase: (nextPhase) => {
            setPhase(nextPhase);
            setProgress((current) => Math.max(current, phaseStartProgress(nextPhase)));
          },
          onProgress: (value) => setProgress(Math.max(0.1, value)),
        },
      );
      setResult(converted);
      setOutputUrl(URL.createObjectURL(converted.blob));
      toast.success("视频转码完成，现在可以播放");
    } catch (error) {
      if (error instanceof VideoTaskCancelledError) {
        toast.info("已取消视频转码");
      } else {
        toast.error(error instanceof Error ? error.message : "视频转码失败，请重试");
      }
    } finally {
      setWorking(false);
      setCancelling(false);
    }
  };

  const reset = () => {
    if (working) return;
    setFile(null);
    setResult(null);
    setOutputUrl(null);
    setProgress(0);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <MonitorPlay className="size-5 sm:size-6" />
            视频转码播放
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            将浏览器不能播放的视频转为 MP4（H.264 + AAC），纯浏览器本地处理不上传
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
                  <span className="text-xs text-muted-foreground">
                    支持 MP4、MOV、WebM、MKV、AVI、WMV、MTS、TS 等常见容器
                  </span>
                  <span className="text-xs text-muted-foreground">源文件无需能在当前浏览器预览</span>
                </button>
              </Card>
            ) : (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={file.name}>
                      {file.name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">{formatFileSize(file.size)}</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={reset} disabled={working}>
                    重新选择
                  </Button>
                </div>
                <div className="mt-3 flex gap-2 rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                  <Video className="mt-0.5 size-4 shrink-0" />
                  <p>不需要先预览源视频。转码会直接读取本地文件，并输出适合当前浏览器播放的 MP4。</p>
                </div>
              </Card>
            )}

            {result && outputUrl && (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">转码完成，可直接播放</p>
                    <p className="mt-1 break-all text-xs text-muted-foreground">
                      {result.fileName} · {formatFileSize(result.blob.size)}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => saveAs(result.blob, result.fileName)}>
                    <Download className="size-4" />
                    下载 MP4
                  </Button>
                </div>
                {/* biome-ignore lint/a11y/useMediaCaption: 用户本地视频不一定含有可供挂载的字幕文件。 */}
                <video
                  src={outputUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[32rem] w-full rounded-md border bg-black"
                >
                  当前浏览器无法播放转码结果，请下载后使用本地播放器打开。
                </video>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>输出质量</Label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-1">
                    {QUALITY_OPTIONS.map((option) => {
                      const profile = VIDEO_QUALITY_PROFILES[option];
                      return (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={quality === option}
                          disabled={working}
                          onClick={() => setQuality(option)}
                          className={cn(
                            "min-h-16 rounded-md border p-2 text-left transition-colors disabled:opacity-60",
                            quality === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                          )}
                        >
                          <span className="block text-sm font-medium">{profile.label}</span>
                          <span className="mt-1 block text-[11px] leading-4 text-muted-foreground">{profile.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                  输出固定为 MP4（H.264/AVC 视频 + AAC 音频，yuv420p），可覆盖大多数现代浏览器和手机播放器。
                </div>

                {!working ? (
                  <Button className="h-10 w-full" onClick={() => void transcode()} disabled={!file}>
                    <MonitorPlay className="size-4" />
                    转码并播放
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
                <p>视频仅在当前浏览器的 Worker 中读取和处理，不会上传到应用服务器。</p>
              </div>
              <div className="mt-2 flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                <p>
                  首次需加载约 31 MB
                  引擎。转码耗时取决于编码、分辨率和设备性能；加密、损坏或未内置解码器的文件无法处理。
                </p>
              </div>
              <p className="mt-2 rounded-md bg-muted/60 p-2">
                移动端建议 ≤ 100 MB，桌面端建议 ≤ 300 MB；处理期间请保持页面开启。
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
