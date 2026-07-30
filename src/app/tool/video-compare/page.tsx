"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  FFmpegVideoStackRuntime,
  VideoStackCancelledError,
  type VideoStackPhase,
} from "@/lib/ffmpeg-video-stack-runtime";
import { VIDEO_QUALITY_PROFILES, type VideoQuality } from "@/lib/media-video";
import { cn, formatFileSize } from "@/lib/utils";
import {
  MAX_STACK_CLIPS,
  MIN_STACK_CLIPS,
  STACK_CELL_LIMITS,
  STACK_FPS_OPTIONS,
  type StackAudioMode,
  type StackCellLimit,
  type StackLayout,
  clampTime,
  estimateStackSize,
  formatTimecode,
  resolveCellSize,
} from "@/lib/video-stack";
import { saveAs } from "file-saver";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronFirst,
  Columns2,
  Download,
  FileUp,
  Info,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  Rows2,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const MEBIBYTE = 1024 * 1024;
const DESKTOP_TOTAL_LIMIT = 400 * MEBIBYTE;
const MOBILE_TOTAL_LIMIT = 120 * MEBIBYTE;

const QUALITY_OPTIONS: VideoQuality[] = ["compact", "balanced", "high"];
const RATE_OPTIONS = [0.25, 0.5, 1, 1.5, 2];
/** 逐帧按钮的步长，按 30fps 估算，足以定位到画面差异出现的那一瞬间。 */
const FRAME_STEP = 1 / 30;

const PHASE_TEXT: Record<VideoStackPhase, string> = {
  loading: "正在加载本地处理引擎（首次约 31 MB）",
  probing: "正在读取各视频的音轨信息",
  stacking: "正在合成为一个视频",
  reading: "正在生成输出文件",
};

const AUDIO_MODE_LABEL: Record<StackAudioMode, string> = {
  none: "静音输出",
  single: "只保留一路",
  mix: "混合全部",
};

interface Clip {
  id: string;
  file: File;
  url: string;
  duration: number;
  width: number;
  height: number;
  /** 预览时是否静音；多路同时出声会互相干扰，默认只留第一路 */
  muted: boolean;
  /** 当前浏览器能否解码预览（不影响合成，FFmpeg 自己解码） */
  playable: boolean;
}

function isVideoFile(file: File): boolean {
  return (
    file.type.startsWith("video/") ||
    /\.(3gp|asf|avi|flv|m2ts|m4v|mkv|mov|mp4|mpeg|mpg|mts|ogv|rm|rmvb|ts|vob|webm|wmv)$/i.test(file.name)
  );
}

function getTotalLimit(): number {
  const likelyMobile = navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches;
  return likelyMobile ? MOBILE_TOTAL_LIMIT : DESKTOP_TOTAL_LIMIT;
}

function phaseStartProgress(phase: VideoStackPhase): number {
  if (phase === "loading") return 0.02;
  if (phase === "probing") return 0.06;
  if (phase === "reading") return 0.98;
  return 0.1;
}

export default function VideoComparePage() {
  const runtimeRef = useRef<FFmpegVideoStackRuntime | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const videosRef = useRef(new Map<string, HTMLVideoElement>());
  const clipsRef = useRef<Clip[]>([]);
  const timeRef = useRef(0);
  const seqRef = useRef(0);

  const [clips, setClips] = useState<Clip[]>([]);
  const [layout, setLayout] = useState<StackLayout>("horizontal");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [dragging, setDragging] = useState(false);

  const [cellLimit, setCellLimit] = useState<StackCellLimit>(480);
  const [fps, setFps] = useState<number>(30);
  const [quality, setQuality] = useState<VideoQuality>("balanced");
  const [audioMode, setAudioMode] = useState<StackAudioMode>("single");
  const [audioIndex, setAudioIndex] = useState(0);

  const [result, setResult] = useState<{ blob: Blob; fileName: string } | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<VideoStackPhase>("loading");
  const [progress, setProgress] = useState(0);
  const [working, setWorking] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  if (!runtimeRef.current) runtimeRef.current = new FFmpegVideoStackRuntime();
  clipsRef.current = clips;

  const totalDuration = useMemo(() => clips.reduce((max, clip) => Math.max(max, clip.duration), 0), [clips]);
  /** 主时钟取「能预览且最长」的一路，其余向它对齐 */
  const masterId = useMemo(() => {
    const candidates = clips.filter((clip) => clip.playable && clip.duration > 0);
    if (!candidates.length) return null;
    return candidates.reduce((best, clip) => (clip.duration > best.duration ? clip : best)).id;
  }, [clips]);

  const cellSize = useMemo(
    () =>
      resolveCellSize(
        clips.map((clip) => ({ width: clip.width, height: clip.height })),
        layout,
        cellLimit,
      ),
    [clips, layout, cellLimit],
  );
  const outputSize = useMemo(
    () =>
      estimateStackSize(
        clips.map((clip) => ({ width: clip.width, height: clip.height })),
        layout,
        cellSize,
      ),
    [clips, layout, cellSize],
  );
  const totalSize = useMemo(() => clips.reduce((total, clip) => total + clip.file.size, 0), [clips]);

  useEffect(() => () => runtimeRef.current?.dispose(), []);
  useEffect(
    () => () => {
      if (outputUrl) URL.revokeObjectURL(outputUrl);
    },
    [outputUrl],
  );
  // 卸载时释放所有预览 URL（clipsRef 始终指向最新一份列表）。
  useEffect(
    () => () => {
      for (const clip of clipsRef.current) URL.revokeObjectURL(clip.url);
    },
    [],
  );

  useEffect(() => {
    for (const video of videosRef.current.values()) video.playbackRate = rate;
  }, [rate, clips]);

  const pauseAll = useCallback(() => {
    for (const video of videosRef.current.values()) {
      if (!video.paused) video.pause();
    }
    setPlaying(false);
  }, []);

  const applyTime = useCallback((time: number) => {
    timeRef.current = Math.max(0, time);
    setCurrentTime(timeRef.current);
    for (const clip of clipsRef.current) {
      const video = videosRef.current.get(clip.id);
      if (!video) continue;
      video.currentTime = clampTime(timeRef.current, clip.duration || video.duration || 0);
    }
  }, []);

  const playAll = useCallback(() => {
    const time = timeRef.current;
    let started = false;
    for (const clip of clipsRef.current) {
      const video = videosRef.current.get(clip.id);
      if (!video || !clip.playable) continue;
      const duration = clip.duration || video.duration || 0;
      // 已经播完的那一路停在末帧，不必再唤醒。
      if (duration && time >= duration - 0.05) continue;
      if (Math.abs(video.currentTime - time) > 0.25) video.currentTime = clampTime(time, duration);
      void video.play().catch(() => undefined);
      started = true;
    }
    if (started) setPlaying(true);
  }, []);

  const togglePlay = useCallback(() => {
    if (playing) pauseAll();
    else if (totalDuration > 0 && timeRef.current >= totalDuration - 0.05) {
      applyTime(0);
      playAll();
    } else playAll();
  }, [playing, totalDuration, pauseAll, playAll, applyTime]);

  const step = useCallback(
    (delta: number) => {
      pauseAll();
      applyTime(Math.min(Math.max(0, timeRef.current + delta), Math.max(0, totalDuration)));
    },
    [pauseAll, applyTime, totalDuration],
  );

  // 同步循环：以主时钟为准，把其余各路拉回同一时间点，漂移超过 0.25s 才纠正，避免频繁 seek 卡顿。
  useEffect(() => {
    if (!playing || !masterId) return;
    let raf = 0;
    const tick = () => {
      const master = videosRef.current.get(masterId);
      const time = master ? master.currentTime : timeRef.current;

      for (const clip of clipsRef.current) {
        if (clip.id === masterId) continue;
        const video = videosRef.current.get(clip.id);
        if (!video || !clip.playable) continue;
        const duration = clip.duration || video.duration || 0;
        if (duration && time >= duration - 0.05) {
          if (!video.paused) video.pause();
          continue;
        }
        if (Math.abs(video.currentTime - time) > 0.25) video.currentTime = clampTime(time, duration);
        if (video.paused) void video.play().catch(() => undefined);
      }

      if (Math.abs(time - timeRef.current) > 0.05) {
        timeRef.current = time;
        setCurrentTime(time);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, masterId]);

  const addFiles = (files: File[]) => {
    if (working) return;
    const videoFiles = files.filter(isVideoFile);
    if (!videoFiles.length) {
      toast.error("请选择视频文件");
      return;
    }

    const room = MAX_STACK_CLIPS - clips.length;
    if (room <= 0) {
      toast.error(`最多同时对比 ${MAX_STACK_CLIPS} 个视频`);
      return;
    }
    const accepted = videoFiles.slice(0, room);
    if (videoFiles.length > room) toast.info(`最多同时对比 ${MAX_STACK_CLIPS} 个视频，已只加入前 ${room} 个`);

    const limit = getTotalLimit();
    const nextTotal = accepted.reduce((total, file) => total + file.size, totalSize);
    if (nextTotal > limit) {
      toast.error(`当前设备建议合计不超过 ${formatFileSize(limit)} 的视频`);
      return;
    }

    const added: Clip[] = accepted.map((file) => {
      seqRef.current += 1;
      return {
        id: `clip-${seqRef.current}`,
        file,
        url: URL.createObjectURL(file),
        duration: 0,
        width: 0,
        height: 0,
        // 默认只让第一路出声，多路齐鸣无法分辨差异。
        muted: clips.length > 0 || seqRef.current > 1,
        playable: true,
      };
    });

    pauseAll();
    setClips((current) => [...current, ...added]);
    setResult(null);
    setOutputUrl(null);
    setProgress(0);
  };

  const removeClip = (id: string) => {
    if (working) return;
    pauseAll();
    setClips((current) => {
      const target = current.find((clip) => clip.id === id);
      if (target) URL.revokeObjectURL(target.url);
      videosRef.current.delete(id);
      const next = current.filter((clip) => clip.id !== id);
      // 音轨来源按序号记录，删掉素材后要收回到仍存在的范围内。
      setAudioIndex((index) => Math.max(0, Math.min(index, next.length - 1)));
      return next;
    });
    setResult(null);
    setOutputUrl(null);
  };

  const moveClip = (index: number, delta: number) => {
    if (working) return;
    setClips((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setResult(null);
  };

  const toggleMute = (id: string) => {
    setClips((current) => current.map((clip) => (clip.id === id ? { ...clip, muted: !clip.muted } : clip)));
  };

  const setAllMuted = (muted: boolean) => {
    setClips((current) => current.map((clip) => ({ ...clip, muted })));
  };

  const resetAll = () => {
    if (working) return;
    pauseAll();
    for (const clip of clips) URL.revokeObjectURL(clip.url);
    videosRef.current.clear();
    timeRef.current = 0;
    setClips([]);
    setCurrentTime(0);
    setResult(null);
    setOutputUrl(null);
    setProgress(0);
  };

  const merge = async () => {
    if (clips.length < MIN_STACK_CLIPS || working) return;
    pauseAll();
    setWorking(true);
    setCancelling(false);
    setResult(null);
    setOutputUrl(null);
    setProgress(0);

    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const merged = await runtime.stack(
        clips.map((clip) => clip.file),
        {
          layout,
          quality,
          cellSize,
          fps,
          audio: { mode: audioMode, index: Math.min(audioIndex, clips.length - 1) },
        },
        {
          onPhase: (nextPhase) => {
            setPhase(nextPhase);
            setProgress((current) => Math.max(current, phaseStartProgress(nextPhase)));
          },
          onProgress: (value) => setProgress(Math.max(0.1, value)),
        },
      );
      setResult({ blob: merged.blob, fileName: merged.fileName });
      setOutputUrl(URL.createObjectURL(merged.blob));
      const pickedIndex = Math.min(audioIndex, clips.length - 1);
      if (audioMode === "single" && !merged.hasAudio[pickedIndex]) {
        toast.info(`视频 ${pickedIndex + 1} 不含音轨，输出为静音`);
      } else if (audioMode === "mix" && !merged.hasAudio.some(Boolean)) {
        toast.info("所选视频都不含音轨，输出为静音");
      } else {
        toast.success("合成完成，可直接播放或下载");
      }
    } catch (error) {
      if (error instanceof VideoStackCancelledError) toast.info("已取消视频合成");
      else toast.error(error instanceof Error ? error.message : "视频合成失败，请重试");
    } finally {
      setWorking(false);
      setCancelling(false);
    }
  };

  const registerVideo = (clip: Clip) => (element: HTMLVideoElement | null) => {
    if (element) {
      element.playbackRate = rate;
      videosRef.current.set(clip.id, element);
    } else {
      videosRef.current.delete(clip.id);
    }
  };

  const updateClip = (id: string, patch: Partial<Clip>) => {
    setClips((current) => current.map((clip) => (clip.id === id ? { ...clip, ...patch } : clip)));
  };

  const hasClips = clips.length > 0;
  const canMerge = clips.length >= MIN_STACK_CLIPS;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Layers className="size-5 sm:size-6" />
            多视频对比播放
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            多个视频横向或纵向排列、同步播放对比，还能合成为一个 MP4，纯浏览器本地处理不上传
          </p>
        </div>

        {!hasClips ? (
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
                addFiles(Array.from(event.dataTransfer.files ?? []));
              }}
              className={cn(
                "flex min-h-52 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
              )}
            >
              <FileUp className="size-8 text-muted-foreground" />
              <span className="text-sm font-medium">点击选择视频，或拖拽多个视频到这里</span>
              <span className="text-xs text-muted-foreground">
                一次最多 {MAX_STACK_CLIPS} 个，支持 MP4、MOV、WebM、MKV、AVI 等常见容器
              </span>
              <span className="text-xs text-muted-foreground">同步播放对比画面，也可以合成成一个视频再下载</span>
            </button>
          </Card>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-4">
            <div className="min-w-0 space-y-3 sm:space-y-4">
              <Card className="min-w-0 p-2 sm:p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1 rounded-md bg-muted p-1">
                    <button
                      type="button"
                      aria-pressed={layout === "horizontal"}
                      onClick={() => setLayout("horizontal")}
                      className={cn(
                        "flex h-8 items-center gap-1 rounded px-2 text-xs font-medium transition-colors",
                        layout === "horizontal" ? "bg-background shadow-sm" : "text-muted-foreground",
                      )}
                    >
                      <Columns2 className="size-4" />
                      横向排列
                    </button>
                    <button
                      type="button"
                      aria-pressed={layout === "vertical"}
                      onClick={() => setLayout("vertical")}
                      className={cn(
                        "flex h-8 items-center gap-1 rounded px-2 text-xs font-medium transition-colors",
                        layout === "vertical" ? "bg-background shadow-sm" : "text-muted-foreground",
                      )}
                    >
                      <Rows2 className="size-4" />
                      纵向排列
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setAllMuted(true)}>
                      <VolumeX className="size-4" />
                      全部静音
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={working}>
                      <Plus className="size-4" />
                      添加
                    </Button>
                  </div>
                </div>

                <div
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    addFiles(Array.from(event.dataTransfer.files ?? []));
                  }}
                  className={cn(
                    "flex h-[42vh] min-h-52 w-full gap-1 overflow-hidden rounded-md bg-black p-1 sm:h-[52vh]",
                    layout === "horizontal" ? "flex-row" : "flex-col",
                    dragging && "ring-2 ring-primary",
                  )}
                >
                  {clips.map((clip, index) => (
                    <div key={clip.id} className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded">
                      <video
                        ref={registerVideo(clip)}
                        src={clip.url}
                        muted={clip.muted}
                        playsInline
                        preload="metadata"
                        className="size-full bg-black object-contain"
                        onLoadedMetadata={(event) => {
                          const video = event.currentTarget;
                          updateClip(clip.id, {
                            duration: Number.isFinite(video.duration) ? video.duration : 0,
                            width: video.videoWidth,
                            height: video.videoHeight,
                            playable: true,
                          });
                          video.currentTime = clampTime(timeRef.current, video.duration || 0);
                        }}
                        onError={() => updateClip(clip.id, { playable: false })}
                        onEnded={() => {
                          if (clip.id !== masterId) return;
                          if (loop) {
                            applyTime(0);
                            playAll();
                          } else {
                            pauseAll();
                          }
                        }}
                      />
                      {!clip.playable && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-2 text-center text-[11px] leading-4 text-white/80">
                          当前浏览器无法预览该视频的编码，但仍可参与下方合成
                        </div>
                      )}
                      <div className="pointer-events-none absolute left-1 top-1 flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">
                        <span className="shrink-0 font-medium tabular-nums">{index + 1}</span>
                        <span className="truncate">{clip.file.name}</span>
                        {clip.muted ? (
                          <VolumeX className="size-3 shrink-0 opacity-70" />
                        ) : (
                          <Volume2 className="size-3 shrink-0 opacity-70" />
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-2 space-y-2">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(totalDuration, 0.1)}
                    step={0.01}
                    value={Math.min(currentTime, totalDuration)}
                    aria-label="播放进度"
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      timeRef.current = next;
                      setCurrentTime(next);
                      applyTime(next);
                    }}
                    className="h-9 w-full accent-primary"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" className="h-9 w-16" onClick={togglePlay} disabled={!masterId}>
                      {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9"
                      onClick={() => {
                        pauseAll();
                        applyTime(0);
                      }}
                      title="回到开头"
                    >
                      <ChevronFirst className="size-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9"
                      onClick={() => step(-FRAME_STEP)}
                      title="后退一帧"
                    >
                      <SkipBack className="size-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9"
                      onClick={() => step(FRAME_STEP)}
                      title="前进一帧"
                    >
                      <SkipForward className="size-4" />
                    </Button>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {formatTimecode(currentTime)} / {formatTimecode(totalDuration)}
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {RATE_OPTIONS.map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={rate === option}
                          onClick={() => setRate(option)}
                          className={cn(
                            "h-9 rounded-md border px-2 text-xs transition-colors",
                            rate === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                          )}
                        >
                          {option}x
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch id="loop" checked={loop} onCheckedChange={setLoop} />
                      <Label htmlFor="loop" className="text-xs text-muted-foreground">
                        循环
                      </Label>
                    </div>
                  </div>
                  {!masterId && (
                    <p className="text-xs text-amber-600">
                      当前浏览器无法预览这些视频的编码，同步播放不可用；合成功能仍可正常使用。
                    </p>
                  )}
                </div>
              </Card>

              {result && outputUrl && (
                <Card className="min-w-0 p-3 sm:p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">合成完成</p>
                      <p className="mt-1 break-all text-xs text-muted-foreground">
                        {result.fileName} · {formatFileSize(result.blob.size)}
                      </p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => saveAs(result.blob, result.fileName)}>
                      <Download className="size-4" />
                      下载 MP4
                    </Button>
                  </div>
                  {/* biome-ignore lint/a11y/useMediaCaption: 合成结果不含字幕轨。 */}
                  <video
                    src={outputUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="max-h-[32rem] w-full rounded-md border bg-black"
                  >
                    当前浏览器无法播放合成结果，请下载后使用本地播放器打开。
                  </video>
                </Card>
              )}
            </div>

            <div className="min-w-0 space-y-3 sm:space-y-4">
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <Label>
                    素材（{clips.length}/{MAX_STACK_CLIPS}）
                  </Label>
                  <Button variant="ghost" size="sm" onClick={resetAll} disabled={working}>
                    清空
                  </Button>
                </div>
                <ul className="space-y-2">
                  {clips.map((clip, index) => (
                    <li key={clip.id} className="rounded-md border p-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded bg-muted text-xs font-medium tabular-nums">
                          {index + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium" title={clip.file.name}>
                            {clip.file.name}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {clip.width > 0 ? `${clip.width}×${clip.height} · ` : ""}
                            {formatTimecode(clip.duration)} · {formatFileSize(clip.file.size)}
                          </p>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 px-2"
                          onClick={() => toggleMute(clip.id)}
                          title={clip.muted ? "取消预览静音" : "预览静音"}
                        >
                          {clip.muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 px-2"
                          disabled={index === 0 || working}
                          onClick={() => moveClip(index, -1)}
                          title="前移"
                        >
                          {layout === "horizontal" ? <ArrowLeft className="size-4" /> : <ArrowUp className="size-4" />}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 px-2"
                          disabled={index === clips.length - 1 || working}
                          onClick={() => moveClip(index, 1)}
                          title="后移"
                        >
                          {layout === "horizontal" ? (
                            <ArrowRight className="size-4" />
                          ) : (
                            <ArrowDown className="size-4" />
                          )}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 px-2 text-destructive"
                          disabled={working}
                          onClick={() => removeClip(clip.id)}
                          title="移除"
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
                <Button
                  variant="outline"
                  className="mt-2 h-10 w-full"
                  onClick={() => inputRef.current?.click()}
                  disabled={working || clips.length >= MAX_STACK_CLIPS}
                >
                  <Plus className="size-4" />
                  添加视频
                </Button>
                <p className="mt-2 text-[11px] text-muted-foreground">合计 {formatFileSize(totalSize)}</p>
              </Card>

              <Card className="min-w-0 p-3 sm:p-4">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>每格分辨率上限</Label>
                    <div className="flex flex-wrap gap-2">
                      {STACK_CELL_LIMITS.map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={cellLimit === option}
                          disabled={working}
                          onClick={() => setCellLimit(option)}
                          className={cn(
                            "h-9 rounded-md border px-3 text-xs transition-colors disabled:opacity-60",
                            cellLimit === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                          )}
                        >
                          {layout === "horizontal" ? `${option}p 高` : `${option}px 宽`}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      合成后约 {outputSize.width}×{outputSize.height}，源视频更小时不会放大
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label>输出帧率</Label>
                    <div className="flex flex-wrap gap-2">
                      {STACK_FPS_OPTIONS.map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={fps === option}
                          disabled={working}
                          onClick={() => setFps(option)}
                          className={cn(
                            "h-9 rounded-md border px-3 text-xs transition-colors disabled:opacity-60",
                            fps === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                          )}
                        >
                          {option} fps
                        </button>
                      ))}
                    </div>
                  </div>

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
                            <span className="mt-1 block text-[11px] leading-4 text-muted-foreground">
                              {profile.hint}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>输出音频</Label>
                    <div className="flex flex-wrap gap-2">
                      {(["single", "mix", "none"] as StackAudioMode[]).map((option) => (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={audioMode === option}
                          disabled={working}
                          onClick={() => setAudioMode(option)}
                          className={cn(
                            "h-9 rounded-md border px-3 text-xs transition-colors disabled:opacity-60",
                            audioMode === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                          )}
                        >
                          {AUDIO_MODE_LABEL[option]}
                        </button>
                      ))}
                    </div>
                    {audioMode === "single" && (
                      <div className="flex flex-wrap gap-2">
                        {clips.map((clip, index) => (
                          <button
                            key={clip.id}
                            type="button"
                            aria-pressed={audioIndex === index}
                            disabled={working}
                            onClick={() => setAudioIndex(index)}
                            className={cn(
                              "h-9 rounded-md border px-3 text-xs transition-colors disabled:opacity-60",
                              audioIndex === index ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                            )}
                          >
                            视频 {index + 1} 的声音
                          </button>
                        ))}
                      </div>
                    )}
                    {audioMode === "mix" && (
                      <p className="text-[11px] text-muted-foreground">
                        混合会保留各路原始音量，多路同时说话时可能互相盖住
                      </p>
                    )}
                  </div>

                  {!working ? (
                    <Button className="h-10 w-full" onClick={() => void merge()} disabled={!canMerge}>
                      <Layers className="size-4" />
                      {canMerge ? "合成为一个视频" : `至少需要 ${MIN_STACK_CLIPS} 个视频`}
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
                  <p>视频只在当前浏览器里读取与处理，预览和合成都不会上传到服务器。</p>
                </div>
                <div className="mt-2 flex gap-2">
                  <Info className="mt-0.5 size-4 shrink-0" />
                  <p>
                    合成时短的视频会停在最后一帧等长的播完，因此输出时长等于最长的那一路；横向排列会统一高度、纵向排列统一宽度。
                  </p>
                </div>
                <p className="mt-2 rounded-md bg-muted/60 p-2">
                  首次合成需加载约 31 MB 引擎，编码在本机单线程进行：画面越大、越长越慢，建议先用 480p 试一版。
                </p>
              </Card>
            </div>
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/*,.3gp,.asf,.avi,.flv,.m2ts,.m4v,.mkv,.mov,.mp4,.mpeg,.mpg,.mts,.ogv,.rm,.rmvb,.ts,.vob,.webm,.wmv"
          className="hidden"
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
