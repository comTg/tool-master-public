"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { type AudioExtractPhase, FFmpegAudioRuntime, MediaTaskCancelledError } from "@/lib/ffmpeg-audio-runtime";
import { type AudioOutputFormat, type MediaProbeInfo, estimateWavBytes, formatMediaDuration } from "@/lib/media-audio";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Download, FileUp, Info, Loader2, Music, RotateCcw, ShieldCheck, Square, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const MEBIBYTE = 1024 * 1024;
const DESKTOP_LIMIT = 500 * MEBIBYTE;
const MOBILE_LIMIT = 150 * MEBIBYTE;
const BIT_RATE_OPTIONS = [128, 192, 256, 320];

const FORMAT_OPTIONS: Array<{ value: AudioOutputFormat; label: string; hint: string }> = [
  { value: "copy", label: "原音轨", hint: "不重新编码，速度最快" },
  { value: "mp3", label: "MP3", hint: "兼容性最好" },
  { value: "m4a", label: "M4A", hint: "体积小、音质好" },
  { value: "wav", label: "WAV", hint: "无压缩、体积较大" },
];

const PHASE_TEXT: Record<AudioExtractPhase, string> = {
  loading: "正在加载本地处理引擎（首次约 31 MB）",
  extracting: "正在提取音频",
  reading: "正在生成可下载文件",
};

function isVideoFile(file: File): boolean {
  return (
    file.type.startsWith("video/") ||
    /\.(3gp|avi|flv|m2ts|m4v|mkv|mov|mp4|mpeg|mpg|mts|ogv|ts|webm|wmv)$/i.test(file.name)
  );
}

function getFileLimit(): number {
  const likelyMobile = navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches;
  return likelyMobile ? MOBILE_LIMIT : DESKTOP_LIMIT;
}

function phaseStartProgress(phase: AudioExtractPhase): number {
  if (phase === "loading") return 0.02;
  if (phase === "reading") return 0.98;
  return 0.1;
}

export default function VideoToAudioPage() {
  const runtimeRef = useRef<FFmpegAudioRuntime | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [inputUrl, setInputUrl] = useState<string | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [format, setFormat] = useState<AudioOutputFormat>("mp3");
  const [bitRate, setBitRate] = useState(192);
  const [probe, setProbe] = useState<MediaProbeInfo | null>(null);
  const [result, setResult] = useState<{ blob: Blob; fileName: string } | null>(null);
  const [phase, setPhase] = useState<AudioExtractPhase>("loading");
  const [progress, setProgress] = useState(0);
  const [working, setWorking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [dragging, setDragging] = useState(false);

  if (!runtimeRef.current) runtimeRef.current = new FFmpegAudioRuntime();

  useEffect(() => () => runtimeRef.current?.dispose(), []);
  useEffect(
    () => () => {
      if (inputUrl) URL.revokeObjectURL(inputUrl);
    },
    [inputUrl],
  );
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
    setInputUrl(URL.createObjectURL(nextFile));
    setOutputUrl(null);
    setProbe(null);
    setResult(null);
    setProgress(0);
  };

  const extract = async () => {
    if (!file || working) return;
    setWorking(true);
    setCancelling(false);
    setResult(null);
    setOutputUrl(null);
    setProbe(null);
    setProgress(0);

    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const extracted = await runtime.extract(
        file,
        { format, bitRateKbps: bitRate },
        {
          onPhase: (nextPhase) => {
            setPhase(nextPhase);
            setProgress((current) => Math.max(current, phaseStartProgress(nextPhase)));
          },
          onProgress: (value) => setProgress(Math.max(0.1, value)),
          onProbe: setProbe,
        },
      );
      setProbe(extracted.probe);
      setResult({ blob: extracted.blob, fileName: extracted.fileName });
      setOutputUrl(URL.createObjectURL(extracted.blob));
      toast.success("音频提取完成");
    } catch (error) {
      if (error instanceof MediaTaskCancelledError) {
        toast.info("已取消音频提取");
      } else {
        toast.error(error instanceof Error ? error.message : "音频提取失败，请重试");
      }
    } finally {
      setWorking(false);
      setCancelling(false);
    }
  };

  const cancel = () => {
    setCancelling(true);
    runtimeRef.current?.cancel();
  };

  const reset = () => {
    if (working) return;
    setFile(null);
    setInputUrl(null);
    setOutputUrl(null);
    setProbe(null);
    setResult(null);
    setProgress(0);
  };

  const wavBytes =
    format === "wav" ? estimateWavBytes(probe?.duration, probe?.audio?.sampleRate, probe?.audio?.channels) : undefined;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Music className="size-5 sm:size-6" />
            视频提取音频
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            视频在浏览器本地处理，文件不会上传；首次处理需加载本地 FFmpeg 引擎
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
                    "flex min-h-44 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  <FileUp className="size-8 text-muted-foreground" />
                  <span className="text-sm font-medium">点击选择视频，或拖拽到这里</span>
                  <span className="text-xs text-muted-foreground">支持 MP4、MOV、WebM、MKV、AVI 等常见格式</span>
                  <span className="text-xs text-muted-foreground">移动端建议 ≤ 150 MB，桌面端建议 ≤ 500 MB</span>
                </button>
              </Card>
            ) : (
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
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
                {inputUrl && (
                  <>
                    {/* biome-ignore lint/a11y/useMediaCaption: 用户选择的本地视频通常没有可挂载的字幕文件。 */}
                    <video
                      src={inputUrl}
                      controls
                      preload="metadata"
                      className="max-h-[28rem] w-full rounded-md border bg-black"
                    >
                      当前浏览器无法预览此视频，但仍可尝试提取音频。
                    </video>
                  </>
                )}
              </Card>
            )}

            {probe?.audio && (
              <Card className="p-3 sm:p-4">
                <div className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <Video className="size-4" />
                  检测到的音轨
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded-md bg-muted/60 p-2">
                    <p className="text-muted-foreground">时长</p>
                    <p className="mt-1 font-medium">{formatMediaDuration(probe.duration)}</p>
                  </div>
                  <div className="rounded-md bg-muted/60 p-2">
                    <p className="text-muted-foreground">编码</p>
                    <p className="mt-1 font-medium uppercase">{probe.audio.codec}</p>
                  </div>
                  <div className="rounded-md bg-muted/60 p-2">
                    <p className="text-muted-foreground">声道</p>
                    <p className="mt-1 font-medium">{probe.audio.channels ?? "未知"}</p>
                  </div>
                  <div className="rounded-md bg-muted/60 p-2">
                    <p className="text-muted-foreground">采样率</p>
                    <p className="mt-1 font-medium">
                      {probe.audio.sampleRate ? `${Math.round(probe.audio.sampleRate / 100) / 10} kHz` : "未知"}
                    </p>
                  </div>
                </div>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>输出格式</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {FORMAT_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={format === option.value}
                        disabled={working}
                        onClick={() => setFormat(option.value)}
                        className={cn(
                          "min-h-16 rounded-md border p-2 text-left transition-colors disabled:opacity-60",
                          format === option.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        <span className="block text-sm font-medium">{option.label}</span>
                        <span className="mt-1 block text-[11px] leading-4 text-muted-foreground">{option.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {(format === "mp3" || format === "m4a") && (
                  <div className="space-y-1.5">
                    <Label htmlFor="audio-bitrate">音频码率</Label>
                    <select
                      id="audio-bitrate"
                      value={bitRate}
                      disabled={working}
                      onChange={(event) => setBitRate(Number(event.target.value))}
                      className="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm"
                    >
                      {BIT_RATE_OPTIONS.map((value) => (
                        <option key={value} value={value}>
                          {value} kbps{value === 192 ? "（推荐）" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
                  {format === "copy"
                    ? "将以 MKA 容器保留原音轨编码，不重新编码；兼容性取决于本地播放器。"
                    : format === "wav"
                      ? `WAV 不压缩，文件可能很大${wavBytes ? `，预计约 ${formatFileSize(wavBytes)}` : ""}。`
                      : "只转换音频轨，不会重新编码视频画面。"}
                </div>

                {!working ? (
                  <Button className="h-10 w-full" onClick={() => void extract()} disabled={!file}>
                    <Music className="size-4" />
                    开始提取音频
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
                    <Button variant="outline" className="h-10 w-full" onClick={cancel} disabled={cancelling}>
                      {cancelling ? <Loader2 className="size-4 animate-spin" /> : <Square className="size-4" />}
                      {cancelling ? "取消中…" : "取消任务"}
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            {result && (
              <Card className="min-w-0 p-3 sm:p-4">
                <p className="text-sm font-medium">提取完成</p>
                <p className="mt-1 break-all text-xs text-muted-foreground">
                  {result.fileName} · {formatFileSize(result.blob.size)}
                </p>
                {outputUrl && (
                  <>
                    {/* biome-ignore lint/a11y/useMediaCaption: 提取结果是用户本地音轨，没有可生成的文字转录。 */}
                    <audio src={outputUrl} controls className="mt-3 w-full">
                      当前浏览器无法预览该音频，请下载后使用本地播放器打开。
                    </audio>
                  </>
                )}
                <Button className="mt-3 h-10 w-full" onClick={() => saveAs(result.blob, result.fileName)}>
                  <Download className="size-4" />
                  下载音频
                </Button>
              </Card>
            )}

            <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
              <div className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <p>视频仅由当前浏览器中的 Worker 读取和处理，不会上传到应用服务器。</p>
              </div>
              <div className="mt-2 flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" />
                <p>处理速度取决于文件大小、音频编码和设备性能，请保持页面开启。</p>
              </div>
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
          accept="video/*,.3gp,.avi,.flv,.m2ts,.m4v,.mkv,.mov,.mp4,.mpeg,.mpg,.mts,.ogv,.ts,.webm,.wmv"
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
