"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  BITRATE_PRESETS,
  DEFAULT_RECORD_OPTIONS,
  type RecordMode,
  type RecordOptions,
  type RecordResult,
  type RecorderCapabilities,
  type RecorderState,
  ScreenRecorder,
  detectCapabilities,
  formatDuration,
  recordingFileName,
} from "@/lib/recorder";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import {
  AlertTriangle,
  Circle,
  Download,
  Info,
  Mic,
  MonitorPlay,
  Pause,
  Play,
  ShieldCheck,
  Square,
  Volume2,
  Wand2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 超过这个体积就提示一下：数据都在内存里，浏览器标签页有上限。 */
const SIZE_WARN_BYTES = 800 * 1024 * 1024;

export default function ScreenRecorderPage() {
  const [capabilities, setCapabilities] = useState<RecorderCapabilities | null>(null);
  const [options, setOptions] = useState<RecordOptions>(DEFAULT_RECORD_OPTIONS);
  const [state, setState] = useState<RecorderState>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [bytes, setBytes] = useState(0);
  const [result, setResult] = useState<RecordResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [warned, setWarned] = useState(false);
  const recorderRef = useRef<ScreenRecorder | null>(null);

  // 能力探测放到 effect 里：涉及 window / MediaRecorder，SSR 阶段取不到
  useEffect(() => {
    const detected = detectCapabilities();
    setCapabilities(detected);
    if (!detected.displayMedia) setOptions((prev) => ({ ...prev, mode: "audioOnly", microphone: true }));
  }, []);

  useEffect(() => {
    if (state !== "recording") return;
    const timer = setInterval(() => setElapsed(recorderRef.current?.elapsedMs ?? 0), 250);
    return () => clearInterval(timer);
  }, [state]);

  // 组件卸载时务必释放采集，否则地址栏的「正在共享」会一直挂着
  useEffect(
    () => () => {
      recorderRef.current?.dispose();
      recorderRef.current = null;
    },
    [],
  );

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const finish = async () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    try {
      const next = await recorder.stop();
      recorderRef.current = null;
      if (next.blob.size === 0) {
        toast.error("没有录到任何数据，请重试");
        setState("idle");
        return;
      }
      setResult(next);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(next.blob);
      });
      setState("idle");
      toast.success(`录制完成，共 ${formatDuration(next.durationMs)}`);
    } catch (error) {
      setState("idle");
      toast.error(error instanceof Error ? error.message : "停止录制失败");
    }
  };

  const start = async () => {
    if (result) {
      // 开新的一段前先释放上一段的预览，避免内存里挂着两份
      setResult(null);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    }
    setBytes(0);
    setElapsed(0);
    setWarned(false);
    const recorder = new ScreenRecorder();
    recorderRef.current = recorder;
    try {
      await recorder.start(options, {
        onStateChange: setState,
        onSize: (size) => {
          setBytes(size);
          if (size > SIZE_WARN_BYTES && !warned) {
            setWarned(true);
            toast.warning("录制数据已超过 800MB，建议先停止保存后再继续新的一段");
          }
        },
        onSourceEnded: () => {
          toast.info("共享已结束，正在保存录制内容");
          void finish();
        },
        onError: (error) => toast.error(error.message),
      });
    } catch (error) {
      recorderRef.current = null;
      setState("idle");
      toast.error(error instanceof Error ? error.message : "启动录制失败");
    }
  };

  const download = () => {
    if (!result) return;
    saveAs(result.blob, recordingFileName(result.mimeType, result.hasVideo));
  };

  const downloadAndTranscode = () => {
    if (!result) return;
    download();
    // 浏览器不允许把 Blob 直接交给另一个页面，只能下载后引导用户在转码工具里选中该文件
    window.open("/tool/video-transcoder", "_blank", "noopener");
    toast.info("已下载录制文件，请在新打开的「视频转码播放」里选择它转成 MP4");
  };

  const recording = state === "recording" || state === "paused";
  const blocked = capabilities && (!capabilities.mediaRecorder || !capabilities.secureContext);

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <MonitorPlay className="size-5 sm:size-6" />
            本地录屏 / 录音
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            录制屏幕、窗口或标签页，可混入麦克风与系统声音，录完直接下载，全程本地不上传
          </p>
        </div>

        {blocked && (
          <Card className="border-destructive/40 p-3 sm:p-4">
            <div className="flex gap-2 text-xs leading-5 text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <p>
                {!capabilities?.mediaRecorder
                  ? "当前浏览器不支持 MediaRecorder，无法录制。"
                  : "录制需要 HTTPS（或 localhost）环境，当前页面不是安全上下文。"}
              </p>
            </div>
          </Card>
        )}

        {capabilities && !capabilities.displayMedia && !blocked && (
          <Card className="p-3 sm:p-4">
            <div className="flex gap-2 text-xs leading-5 text-amber-900 dark:text-amber-200">
              <Info className="mt-0.5 size-4 shrink-0" />
              <p>
                当前环境不支持屏幕采集（移动端浏览器普遍如此），已自动切换为
                <span className="font-medium">仅录音</span>模式；录屏请在电脑上打开本页。
              </p>
            </div>
          </Card>
        )}

        <Card className="p-3 sm:p-4">
          <div className="space-y-3">
            <div className="space-y-2">
              <Label className="text-xs">录制内容</Label>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { value: "screen" as RecordMode, label: "屏幕 / 窗口 / 标签页", icon: MonitorPlay },
                    { value: "audioOnly" as RecordMode, label: "仅录音", icon: Mic },
                  ] satisfies { value: RecordMode; label: string; icon: typeof MonitorPlay }[]
                ).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={options.mode === item.value}
                    disabled={recording || (item.value === "screen" && !capabilities?.displayMedia)}
                    onClick={() => setOptions((prev) => ({ ...prev, mode: item.value }))}
                    className={cn(
                      "flex min-h-9 items-center gap-1.5 rounded-md border px-3 text-xs transition-colors disabled:opacity-50",
                      options.mode === item.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    <item.icon className="size-3.5" />
                    {item.label}
                  </button>
                ))}
              </div>
              {options.mode === "screen" && (
                <p className="text-[11px] leading-4 text-muted-foreground">
                  点击「开始录制」后，在浏览器弹出的窗口里选择整个屏幕、某个应用窗口或某个标签页。
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3">
              {options.mode === "screen" && (
                <div className="flex items-center gap-2">
                  <Label
                    htmlFor="system-audio"
                    className="flex items-center gap-1 text-xs font-normal text-muted-foreground"
                  >
                    <Volume2 className="size-3.5" />
                    系统 / 标签页声音
                  </Label>
                  <Switch
                    id="system-audio"
                    disabled={recording}
                    checked={options.systemAudio}
                    onCheckedChange={(systemAudio) => setOptions((prev) => ({ ...prev, systemAudio }))}
                  />
                </div>
              )}
              <div className="flex items-center gap-2">
                <Label
                  htmlFor="microphone"
                  className="flex items-center gap-1 text-xs font-normal text-muted-foreground"
                >
                  <Mic className="size-3.5" />
                  麦克风
                </Label>
                <Switch
                  id="microphone"
                  disabled={recording || options.mode === "audioOnly"}
                  checked={options.microphone || options.mode === "audioOnly"}
                  onCheckedChange={(microphone) => setOptions((prev) => ({ ...prev, microphone }))}
                />
              </div>
            </div>

            {options.mode === "screen" && (
              <div className="space-y-3 border-t pt-3">
                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground">帧率</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {[15, 24, 30, 60].map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        aria-pressed={options.frameRate === rate}
                        disabled={recording}
                        onClick={() => setOptions((prev) => ({ ...prev, frameRate: rate }))}
                        className={cn(
                          "min-h-8 rounded-md border px-2.5 text-[11px] tabular-nums transition-colors disabled:opacity-50",
                          options.frameRate === rate
                            ? "border-primary bg-primary/10 text-primary"
                            : "hover:bg-muted/60",
                        )}
                      >
                        {rate} fps
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground">画质（码率）</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {BITRATE_PRESETS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        aria-pressed={options.videoBitsPerSecond === preset.value}
                        disabled={recording}
                        title={preset.hint}
                        onClick={() => setOptions((prev) => ({ ...prev, videoBitsPerSecond: preset.value }))}
                        className={cn(
                          "min-h-8 rounded-md border px-2.5 text-[11px] transition-colors disabled:opacity-50",
                          options.videoBitsPerSecond === preset.value
                            ? "border-primary bg-primary/10 text-primary"
                            : "hover:bg-muted/60",
                        )}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </Card>

        <Card className="p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-3">
            {!recording ? (
              <Button size="sm" disabled={Boolean(blocked) || state === "stopping"} onClick={() => void start()}>
                <Circle className="size-4 fill-current" />
                开始录制
              </Button>
            ) : (
              <>
                <Button size="sm" variant="destructive" onClick={() => void finish()}>
                  <Square className="size-4 fill-current" />
                  停止并保存
                </Button>
                {state === "recording" ? (
                  <Button size="sm" variant="outline" onClick={() => recorderRef.current?.pause()}>
                    <Pause className="size-4" />
                    暂停
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => recorderRef.current?.resume()}>
                    <Play className="size-4" />
                    继续
                  </Button>
                )}
              </>
            )}

            <div className="flex items-center gap-2 text-sm tabular-nums">
              {recording && (
                <span
                  className={cn(
                    "size-2 rounded-full",
                    state === "recording" ? "animate-pulse bg-red-500" : "bg-amber-500",
                  )}
                />
              )}
              <span className={cn("font-medium", !recording && "text-muted-foreground")}>
                {formatDuration(recording ? elapsed : (result?.durationMs ?? 0))}
              </span>
              {bytes > 0 && <span className="text-xs text-muted-foreground">{formatBytes(bytes)}</span>}
              {state === "paused" && <span className="text-xs text-amber-600">已暂停</span>}
            </div>
          </div>

          {recording && (
            <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
              录制中请勿关闭本页；也可以直接点浏览器底部的「停止共享」，本页会自动保存已录制内容。
            </p>
          )}
        </Card>

        {result && previewUrl && (
          <Card className="p-3 sm:p-4">
            <p className="mb-2 text-sm font-medium">录制结果</p>
            <div className="overflow-hidden rounded-md border bg-black">
              {result.hasVideo ? (
                // biome-ignore lint/a11y/useMediaCaption: 用户本地录制的内容，无字幕轨可用
                <video src={previewUrl} controls className="max-h-[26rem] w-full" />
              ) : (
                <div className="bg-background p-3">
                  {/* biome-ignore lint/a11y/useMediaCaption: 本地录音无字幕轨 */}
                  <audio src={previewUrl} controls className="w-full" />
                </div>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={download}>
                <Download className="size-4" />
                下载
              </Button>
              {result.hasVideo && !result.mimeType.includes("mp4") && (
                <Button size="sm" variant="outline" onClick={downloadAndTranscode}>
                  <Wand2 className="size-4" />
                  下载并转成 MP4
                </Button>
              )}
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {formatDuration(result.durationMs)} · {formatBytes(result.blob.size)} · {result.mimeType.split(";")[0]}
              </span>
            </div>
            {result.hasVideo && !result.mimeType.includes("mp4") && (
              <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                录出的是 WebM：网页与多数播放器都能放，但发微信、传剪辑软件前建议转成 MP4。
              </p>
            )}
          </Card>
        )}

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>录制数据只留在当前浏览器内存中并直接保存到本机，不会上传到任何服务器。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              系统声音能否录到取决于浏览器与你的选择：Chrome 在共享「标签页」时可勾选「同时分享标签页音频」，
              共享整个屏幕时能否带系统音取决于操作系统（Windows 支持，macOS 通常不支持）。
              录制内容暂存在内存中，超长录制建议分段保存。 编码格式按浏览器支持情况自动选择
              {capabilities?.videoMimeType ? `（当前：${capabilities.videoMimeType}）` : ""}。
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
