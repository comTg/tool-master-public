"use client";

import { FileDropOverlay } from "@/components/shared/FileDropOverlay";
import { WaveformCanvas, type WaveformView } from "@/components/tool/audio-cutter/WaveformCanvas";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { useFileDrop } from "@/hooks/use-file-drop";
import {
  AUDIO_FILE_ACCEPT,
  type AudioRegion,
  type AudioSourceInfo,
  BITRATE_PRESETS,
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_SILENCE_OPTIONS,
  type ExportMode,
  type ExportSettings,
  MAX_SPEED_RATE,
  MERGE_CHUNK_SIZE,
  MIN_REGION_SECONDS,
  MIN_SPEED_RATE,
  type NamingRule,
  OUTPUT_PROFILES,
  type OutputFormat,
  SPEED_MODE_PROFILES,
  SPEED_RATE_PRESETS,
  type SilenceSplitOptions,
  type SpeedMode,
  buildConcatPartsArgs,
  buildDecodeArgs,
  buildMergeArgs,
  buildRegionExportArgs,
  buildSilenceDetectArgs,
  buildSpeedPreviewArgs,
  checkCopyAvailability,
  clampRegion,
  createMergedFileName,
  createRegion,
  createRegionFileName,
  createZipFileName,
  describeSource,
  estimateOutputBytes,
  getEffectiveRate,
  getOutputProfile,
  getSpeedWarning,
  isAudioLikeFile,
  isSpeedActive,
  parseSilenceLog,
  renumberRegions,
  silenceToRegions,
  sortRegions,
  splitAtTime,
  splitEvenly,
  totalRegionSeconds,
} from "@/lib/audio-cutter";
import {
  type PeakSource,
  computeDisplayGain,
  computeGlobalPeak,
  decodeS16Le,
  pickPeakSampleRate,
} from "@/lib/audio-peaks";
import {
  FFMPEG_CORE_SIZE_HINT,
  FFmpegTaskCancelledError,
  FFmpegTaskRuntime,
  parseDurationFromLogs,
} from "@/lib/ffmpeg-task-runtime";
import { parseMediaProbeLogs } from "@/lib/media-audio";
import { formatClock, formatTimecode, parseTimecode } from "@/lib/timecode";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import {
  AudioLines,
  Download,
  FileUp,
  Info,
  Loader2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Scissors,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  Volume2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const MEBIBYTE = 1024 * 1024;
const DESKTOP_LIMIT = 1024 * MEBIBYTE;
const MOBILE_LIMIT = 300 * MEBIBYTE;
const LONG_AUDIO_SECONDS = 3 * 3600;
/** silencedetect 在长音频上会刷出上千行，日志上限必须比默认的 200 大得多。 */
const LOG_LIMIT = 30_000;

const SAMPLE_RATE_OPTIONS: { value: number | "source"; label: string }[] = [
  { value: "source", label: "跟随源" },
  { value: 22_050, label: "22.05k" },
  { value: 44_100, label: "44.1k" },
  { value: 48_000, label: "48k" },
];

const CHANNEL_OPTIONS: { value: number | "source"; label: string }[] = [
  { value: "source", label: "跟随源" },
  { value: 1, label: "单声道" },
  { value: 2, label: "立体声" },
];

const FADE_OPTIONS = [
  { value: 0, label: "关" },
  { value: 0.05, label: "50 ms" },
  { value: 0.5, label: "0.5 s" },
  { value: 1, label: "1 s" },
];

const NAMING_OPTIONS: { value: NamingRule; label: string }[] = [
  { value: "index-label", label: "序号 + 片段名" },
  { value: "index", label: "序号" },
  { value: "range", label: "起止时间" },
];

const FORMAT_ORDER: OutputFormat[] = ["copy", "mp3", "m4a", "wav", "flac", "ogg"];

interface ExportedFile {
  name: string;
  blob: Blob;
  seconds: number;
}

/** 重名时在扩展名前插序号，避免 ZIP 里后写的文件把先写的覆盖掉。 */
function dedupeName(name: string, index: number, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const unique = dot > 0 ? `${name.slice(0, dot)}-${index + 1}${name.slice(dot)}` : `${name}-${index + 1}`;
  used.add(unique);
  return unique;
}

function getFileLimit(): number {
  const likelyMobile = navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches;
  return likelyMobile ? MOBILE_LIMIT : DESKTOP_LIMIT;
}

/**
 * `canPlayType()` 返回 "maybe" / "" 都不可信，用实际加载判定：
 * loadedmetadata 触发 = 可播（零成本，直接用原文件）；error 或超时 = 不可播。
 */
function testPlayable(url: string, timeoutMs = 8000): Promise<number | null> {
  return new Promise((resolve) => {
    const probe = document.createElement("audio");
    probe.preload = "metadata";
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      probe.removeAttribute("src");
      probe.load();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    probe.addEventListener("loadedmetadata", () => finish(Number.isFinite(probe.duration) ? probe.duration : 0));
    probe.addEventListener("error", () => finish(null));
    probe.src = url;
  });
}

export default function AudioCutterPage() {
  const runtimeRef = useRef<FFmpegTaskRuntime | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const rafRef = useRef<number | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<AudioSourceInfo | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [usedPreview, setUsedPreview] = useState(false);
  const [peaks, setPeaks] = useState<PeakSource | null>(null);
  /** 显示增益：安静素材（手机录音常年 -30 dBFS）按真实幅度画就是一条直线，撑开才看得见包络 */
  const [displayGain, setDisplayGain] = useState(1);
  const [autoGain, setAutoGain] = useState(true);

  const [regions, setRegions] = useState<AudioRegion[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [view, setView] = useState<WaveformView>({ start: 0, end: 1 });

  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [volume, setVolume] = useState(0.9);

  const [settings, setSettings] = useState<ExportSettings>(DEFAULT_EXPORT_SETTINGS);
  const [silenceOptions, setSilenceOptions] = useState<SilenceSplitOptions>(DEFAULT_SILENCE_OPTIONS);
  const [panel, setPanel] = useState<"none" | "silence" | "split">("none");
  const [splitBy, setSplitBy] = useState<"count" | "duration">("count");
  const [splitCount, setSplitCount] = useState(4);
  const [splitSeconds, setSplitSeconds] = useState(60);
  const [splitTarget, setSplitTarget] = useState<"all" | "selected">("all");

  const [working, setWorking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressText, setProgressText] = useState("");
  const [results, setResults] = useState<ExportedFile[] | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [narrowScreen, setNarrowScreen] = useState(false);

  if (!runtimeRef.current) runtimeRef.current = new FFmpegTaskRuntime(LOG_LIMIT);

  useEffect(() => () => runtimeRef.current?.dispose(), []);
  useEffect(
    () => () => {
      if (playbackUrl) URL.revokeObjectURL(playbackUrl);
    },
    [playbackUrl],
  );
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const sync = () => setNarrowScreen(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const duration = source?.duration ?? 0;
  const selected = useMemo(() => regions.find((region) => region.id === selectedId) ?? null, [regions, selectedId]);
  const chosen = useMemo(() => regions.filter((region) => region.selected), [regions]);
  const chosenSeconds = totalRegionSeconds(chosen);
  const effectiveRate = getEffectiveRate(settings.speed);
  const outputSeconds = chosenSeconds / effectiveRate;
  const copyCheck = useMemo(
    () => (file ? checkCopyAvailability(settings, file.name) : { ok: false, reason: "" }),
    [settings, file],
  );
  const profile = file ? getOutputProfile(settings.format, file.name) : null;
  const estimated =
    file && source ? estimateOutputBytes(outputSeconds, settings, source, file.size, copyCheck.ok) : null;
  const speedWarning = getSpeedWarning(settings.speed);

  /* ---------- 无损切割条件不满足时自动切走，并说明原因 ---------- */
  useEffect(() => {
    if (settings.format === "copy" && !copyCheck.ok) {
      setSettings((current) => ({ ...current, format: "mp3" }));
      if (copyCheck.reason) toast.info(`已切换到 MP3：${copyCheck.reason}`);
    }
  }, [settings.format, copyCheck.ok, copyCheck.reason]);

  /* ---------- 播放器：倍速与变速模式打通 ---------- */
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
  }, [volume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // 模式 1（变速不变调）与模式 3（整体变速）浏览器原生就能预览；
    // 模式 2（变调不变速）放不出来，播放器保持 1× 并靠「试听 10 秒」兜底。
    const rate = settings.speed.mode === "pitch" ? 1 : Math.min(4, Math.max(0.25, settings.speed.rate));
    audio.playbackRate = rate;
    const media = audio as HTMLAudioElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean };
    media.preservesPitch = settings.speed.mode !== "resample";
    media.webkitPreservesPitch = settings.speed.mode !== "resample";
  }, [settings.speed.mode, settings.speed.rate, playbackUrl]);

  /* ---------- 播放时用 rAF 同步播放头，并处理循环选区 ---------- */
  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      return;
    }
    const tick = () => {
      const audio = audioRef.current;
      if (audio) {
        const current = audio.currentTime;
        if (loop && selected && current >= selected.end - 0.02) {
          audio.currentTime = selected.start;
          setPlayhead(selected.start);
        } else {
          setPlayhead(current);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing, loop, selected]);

  /* ---------- 改名时把焦点交给列表里的输入框 ---------- */
  useEffect(() => {
    if (editingId) nameInputRef.current?.focus();
  }, [editingId]);

  const seek = useCallback(
    (time: number) => {
      const clamped = Math.min(duration || time, Math.max(0, time));
      setPlayhead(clamped);
      const audio = audioRef.current;
      if (audio) audio.currentTime = clamped;
    },
    [duration],
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !playbackUrl) return;
    if (audio.paused) {
      void audio.play().catch(() => toast.error("播放失败，请重新选择文件"));
    } else {
      audio.pause();
    }
  }, [playbackUrl]);

  const updateRegion = useCallback(
    (id: string, patch: Partial<AudioRegion>) => {
      setRegions((current) =>
        sortRegions(
          current.flatMap((region) => {
            if (region.id !== id) return [region];
            const next = clampRegion({ ...region, ...patch }, duration);
            return next ? [next] : [region];
          }),
        ),
      );
    },
    [duration],
  );

  const resetTool = () => {
    if (working) return;
    audioRef.current?.pause();
    setFile(null);
    setSource(null);
    setPlaybackUrl(null);
    setUsedPreview(false);
    setPeaks(null);
    setDisplayGain(1);
    setRegions([]);
    setSelectedId(null);
    setEditingId(null);
    setPlayhead(0);
    setView({ start: 0, end: 1 });
    setResults(null);
    setPreviewUrl(null);
    setProgress(0);
    setProgressText("");
  };

  /* ---------- 选文件 → 判定可播性 → 探测信息 → 生成波形（与预览合并成一趟） ---------- */
  const selectFile = async (nextFile: File) => {
    if (!isAudioLikeFile(nextFile)) {
      toast.error("请选择音频文件（也可以直接丢视频进来，只取音轨）");
      return;
    }
    const limit = getFileLimit();
    if (nextFile.size > limit) {
      toast.error(`当前设备建议处理不超过 ${formatFileSize(limit)} 的音频`);
      return;
    }

    resetTool();
    setFile(nextFile);
    setWorking(true);
    setCancelling(false);
    setProgress(0.02);
    setProgressText(`正在加载本地处理引擎（首次${FFMPEG_CORE_SIZE_HINT}）`);

    const objectUrl = URL.createObjectURL(nextFile);
    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");

      // 可播性判定与媒体信息探测互不依赖，并行做。
      const [nativeDuration, logs] = await Promise.all([
        testPlayable(objectUrl),
        runtime.probe(nextFile, {
          onPhase: () => setProgressText("正在读取音频信息"),
        }),
      ]);

      const probed = parseMediaProbeLogs(logs);
      const total = probed.duration ?? parseDurationFromLogs(logs) ?? nativeDuration ?? 0;
      if (!(total > 0)) throw new Error("未能读到音频时长，请换一个文件试试");
      if (!probed.audio) throw new Error("这个文件里没有可用的音轨");

      const info: AudioSourceInfo = {
        codec: probed.audio.codec,
        sampleRate: probed.audio.sampleRate ?? 44_100,
        channels: probed.audio.channels ?? 2,
        duration: total,
      };
      setSource(info);
      setView({ start: 0, end: total });
      if (total > LONG_AUDIO_SECONDS) {
        toast.info("音频超过 3 小时，波形生成会比较慢，可以继续等或换更短的文件");
      }

      const playable = nativeDuration !== null;
      const peakRate = pickPeakSampleRate(total);
      setProgressText(playable ? "正在生成波形" : "正在生成波形与本地预览");
      setProgress(0.05);

      const output = await runtime.run(
        nextFile ? [nextFile] : [],
        (inputPaths, workDir) => {
          const peaksPath = `${workDir}/peaks.raw`;
          const previewPath = playable ? undefined : `${workDir}/preview.mp3`;
          return {
            passes: [
              {
                args: buildDecodeArgs(inputPaths[0], peaksPath, peakRate, previewPath),
                label: playable ? "生成波形" : "生成波形与预览",
              },
            ],
            outputs: [
              { path: peaksPath, mimeType: "application/octet-stream", name: "peaks.raw" },
              ...(previewPath ? [{ path: previewPath, mimeType: "audio/mpeg", name: "preview.mp3" }] : []),
            ],
          };
        },
        { onProgress: (value) => setProgress(Math.max(0.05, value)) },
      );

      const raw = new Uint8Array(await output.files[0].blob.arrayBuffer());
      const peakSource: PeakSource = { samples: decodeS16Le(raw), sampleRate: peakRate, duration: total };
      setPeaks(peakSource);
      setDisplayGain(computeDisplayGain(computeGlobalPeak(peakSource)));

      if (playable) {
        setPlaybackUrl(objectUrl);
        setUsedPreview(false);
      } else {
        URL.revokeObjectURL(objectUrl);
        setPlaybackUrl(URL.createObjectURL(output.files[1].blob));
        setUsedPreview(true);
      }

      // 初始就给一个覆盖全曲的片段——「单段截取」只是列表里只有一个区间的特例。
      const initial = createRegion(0, total, "片段 1");
      setRegions([initial]);
      setSelectedId(initial.id);
      toast.success(playable ? "波形已就绪" : "已生成本地预览，波形已就绪");
    } catch (error) {
      URL.revokeObjectURL(objectUrl);
      if (error instanceof FFmpegTaskCancelledError) toast.info("已取消");
      else toast.error(error instanceof Error ? error.message : "读取失败，请重试");
      setFile(null);
      setSource(null);
    } finally {
      setWorking(false);
      setProgress(0);
      setProgressText("");
    }
  };

  const { dragging, dropTarget } = useFileDrop(
    (files) => {
      const dropped = files[0];
      if (dropped) void selectFile(dropped);
    },
    { busy: working },
  );

  /* ---------- 分段操作 ---------- */
  const addRegionFromDrag = (start: number, end: number) => {
    const created = clampRegion(createRegion(start, end), duration);
    if (!created) return;
    setRegions((current) => renumberRegions(sortRegions([...current, created])));
    setSelectedId(created.id);
  };

  const cutAtPlayhead = useCallback(() => {
    if (!duration) return;
    setRegions((current) => {
      const next = splitAtTime(current, playhead, duration);
      if (next === current) {
        toast.info("播放头处切不出有效片段");
        return current;
      }
      return next;
    });
  }, [playhead, duration]);

  const setRegionEdge = useCallback(
    (which: "start" | "end") => {
      if (!selected) {
        toast.info("先选中一个片段");
        return;
      }
      updateRegion(selected.id, which === "start" ? { start: playhead } : { end: playhead });
    },
    [selected, playhead, updateRegion],
  );

  const deleteSelected = useCallback(() => {
    setRegions((current) => {
      const remaining = current.filter((region) => region.id !== selectedId);
      return remaining.length === current.length ? current : renumberRegions(remaining);
    });
    setSelectedId(null);
  }, [selectedId]);

  const applySplitEvenly = () => {
    if (!duration) return;
    const target = splitTarget === "selected" && selected ? selected : null;
    const start = target ? target.start : 0;
    const end = target ? target.end : duration;
    const mode =
      splitBy === "count"
        ? { type: "count" as const, count: splitCount }
        : { type: "duration" as const, seconds: splitSeconds };
    const pieces = splitEvenly(start, end, mode);
    if (pieces.length === 0) {
      toast.error("范围太短，分不出片段");
      return;
    }
    setRegions((current) =>
      renumberRegions(target ? sortRegions([...current.filter((r) => r.id !== target.id), ...pieces]) : pieces),
    );
    setSelectedId(pieces[0].id);
    setPanel("none");
    toast.success(`已分成 ${pieces.length} 段`);
  };

  const detectSilence = async () => {
    if (!file || !duration || working) return;
    setWorking(true);
    setCancelling(false);
    setProgress(0);
    setProgressText("正在分析静音（需要完整解码一遍）");
    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const logs = await runtime.analyze(
        [file],
        (inputPaths) => ({ args: buildSilenceDetectArgs(inputPaths[0], silenceOptions), label: "检测静音" }),
        { onProgress: (value) => setProgress(value) },
      );
      const silences = parseSilenceLog(logs, duration);
      const next = silenceToRegions(silences, duration, silenceOptions.minRegionSeconds);
      if (next.length === 0) {
        toast.error("没检测到静音间隔，试试把阈值调高（如 -25dB）或把最短静音时长调小");
        return;
      }
      setRegions(next);
      setSelectedId(next[0].id);
      setPanel("none");
      toast.success(`按静音分成 ${next.length} 段`);
    } catch (error) {
      if (error instanceof FFmpegTaskCancelledError) toast.info("已取消");
      else toast.error(error instanceof Error ? error.message : "静音检测失败");
    } finally {
      setWorking(false);
      setProgress(0);
      setProgressText("");
    }
  };

  /* ---------- 试听 10 秒（变调不变速浏览器放不出来） ---------- */
  const previewSpeed = async () => {
    if (!file || !source || working) return;
    const region = selected ?? regions[0];
    if (!region) {
      toast.info("先选中一个片段");
      return;
    }
    setWorking(true);
    setProgress(0);
    setProgressText("正在渲染 10 秒试听");
    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");
      const output = await runtime.run(
        [file],
        (inputPaths, workDir) => ({
          passes: [
            {
              args: buildSpeedPreviewArgs(inputPaths[0], `${workDir}/try.mp3`, region, settings, source),
              label: "渲染试听",
            },
          ],
          outputs: [{ path: `${workDir}/try.mp3`, mimeType: "audio/mpeg", name: "try.mp3" }],
        }),
        { onProgress: (value) => setProgress(value) },
      );
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const url = URL.createObjectURL(output.blob);
      setPreviewUrl(url);
      const player = new Audio(url);
      player.volume = volume;
      void player.play().catch(() => undefined);
      toast.success("试听已开始播放");
    } catch (error) {
      if (error instanceof FFmpegTaskCancelledError) toast.info("已取消");
      else toast.error(error instanceof Error ? error.message : "试听渲染失败");
    } finally {
      setWorking(false);
      setProgress(0);
      setProgressText("");
    }
  };

  /* ---------- 导出 ---------- */
  const runExport = async () => {
    if (!file || !source || working) return;
    if (chosen.length === 0) {
      toast.error("先勾选要导出的片段");
      return;
    }
    if (chosen.some((region) => region.end - region.start < MIN_REGION_SECONDS)) {
      toast.error(`片段不能短于 ${MIN_REGION_SECONDS} 秒`);
      return;
    }

    const allowCopy = copyCheck.ok && settings.format === "copy";
    const outProfile = getOutputProfile(settings.format, file.name);
    const ext = outProfile.extension;

    audioRef.current?.pause();
    setWorking(true);
    setCancelling(false);
    setResults(null);
    setProgress(0);
    setProgressText("正在准备");

    try {
      const runtime = runtimeRef.current;
      if (!runtime) throw new Error("本地处理引擎初始化失败");

      const usedNames = new Set<string>();
      const output = await runtime.run(
        [file],
        (inputPaths, workDir) => {
          const input = inputPaths[0];
          if (settings.mode === "separate") {
            return {
              passes: chosen.map((region, index) => ({
                args: buildRegionExportArgs(
                  input,
                  `${workDir}/seg-${index}.${ext}`,
                  region,
                  settings,
                  source,
                  allowCopy,
                ),
                label: `切割「${region.label}」`,
                weight: Math.max(0.2, region.end - region.start),
              })),
              outputs: chosen.map((region, index) => ({
                path: `${workDir}/seg-${index}.${ext}`,
                mimeType: outProfile.mimeType,
                // 「起止时间」命名规则下两段完全重合就会重名，ZIP 里后者会覆盖前者，补个序号兜底。
                name: dedupeName(
                  createRegionFileName(file.name, region, index, settings.naming, ext),
                  index,
                  usedNames,
                ),
              })),
            };
          }

          const merged = `${workDir}/merged.${ext}`;
          if (chosen.length <= MERGE_CHUNK_SIZE) {
            return {
              passes: [{ args: buildMergeArgs(input, merged, chosen, settings, source), label: "合并片段", weight: 1 }],
              outputs: [{ path: merged, mimeType: outProfile.mimeType, name: createMergedFileName(file.name, ext) }],
            };
          }

          // 段数过多时 filter 链太长且内存吃紧：先分批拼成中间 WAV，再二次拼接。
          const chunks: AudioRegion[][] = [];
          for (let i = 0; i < chosen.length; i += MERGE_CHUNK_SIZE) {
            chunks.push(chosen.slice(i, i + MERGE_CHUNK_SIZE));
          }
          const partPaths = chunks.map((_, index) => `${workDir}/part-${index}.wav`);
          return {
            passes: [
              ...chunks.map((chunk, index) => ({
                args: buildMergeArgs(input, partPaths[index], chunk, settings, source, { intermediate: true }),
                label: `合并第 ${index + 1} 批`,
                weight: Math.max(0.2, totalRegionSeconds(chunk)),
              })),
              {
                args: buildConcatPartsArgs(partPaths, merged, settings, source, chosenSeconds),
                label: "拼接并编码",
                weight: Math.max(0.5, chosenSeconds * 0.3),
              },
            ],
            outputs: [{ path: merged, mimeType: outProfile.mimeType, name: createMergedFileName(file.name, ext) }],
          };
        },
        {
          onPass: (index, total, label) => {
            setProgressText(total > 1 ? `${label ?? "处理中"}（${index + 1} / ${total}）` : (label ?? "处理中"));
          },
          onProgress: (value) => setProgress((current) => Math.max(current, value)),
        },
      );

      const exported: ExportedFile[] =
        settings.mode === "separate"
          ? output.files.map((item, index) => ({
              name: item.name,
              blob: item.blob,
              seconds: (chosen[index].end - chosen[index].start) / effectiveRate,
            }))
          : [{ name: output.files[0].name, blob: output.files[0].blob, seconds: outputSeconds }];
      setResults(exported);
      toast.success(settings.mode === "merge" ? "合并导出完成" : `已导出 ${exported.length} 个片段`);
    } catch (error) {
      if (error instanceof FFmpegTaskCancelledError) toast.info("已取消导出");
      else toast.error(error instanceof Error ? error.message : "导出失败，请重试");
    } finally {
      setWorking(false);
      setCancelling(false);
      setProgress(0);
      setProgressText("");
    }
  };

  const downloadZip = async () => {
    if (!results || !file) return;
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      for (const item of results) zip.file(item.name, item.blob);
      const blob = await zip.generateAsync({ type: "blob" });
      saveAs(blob, createZipFileName(file.name));
    } catch {
      toast.error("打包失败，可逐个下载片段");
    }
  };

  /* ---------- 键盘快捷键（输入框聚焦时跳过） ---------- */
  useEffect(() => {
    if (!file) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      switch (event.key) {
        case " ":
          // 空格是按钮/链接的原生激活键，焦点在它们身上时不抢。
          if (target && /^(BUTTON|A)$/.test(target.tagName)) return;
          event.preventDefault();
          togglePlay();
          break;
        case "s":
        case "S":
          event.preventDefault();
          cutAtPlayhead();
          break;
        case "i":
        case "I":
          event.preventDefault();
          setRegionEdge("start");
          break;
        case "o":
        case "O":
          event.preventDefault();
          setRegionEdge("end");
          break;
        case "l":
        case "L":
          event.preventDefault();
          setLoop((current) => !current);
          break;
        case "ArrowLeft":
          event.preventDefault();
          seek(playhead - (event.shiftKey ? 1 : 0.1));
          break;
        case "ArrowRight":
          event.preventDefault();
          seek(playhead + (event.shiftKey ? 1 : 0.1));
          break;
        case "Delete":
        case "Backspace":
          event.preventDefault();
          deleteSelected();
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [file, togglePlay, cutAtPlayhead, setRegionEdge, deleteSelected, seek, playhead]);

  /* ---------- 缩放 ---------- */
  const zoom = (factor: number) => {
    if (!duration) return;
    const span = Math.min(duration, Math.max(0.5, (view.end - view.start) * factor));
    const center = Math.min(view.end, Math.max(view.start, playhead));
    let start = center - span / 2;
    start = Math.min(duration - span, Math.max(0, start));
    setView({ start, end: start + span });
  };

  const patchSpeed = (patch: Partial<ExportSettings["speed"]>) => {
    setSettings((current) => ({ ...current, speed: { ...current.speed, ...patch } }));
  };

  const optionButton = (active: boolean) =>
    cn(
      "min-h-9 rounded-md border px-2.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40",
      active ? "border-teal-500 bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300" : "hover:bg-muted/60",
    );

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <AudioLines className="size-5 sm:size-6" />
            音频播放 / 剪切
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            播放各种音频格式，在波形上拖选或自动分段，可变速变调，导出 MP3 / WAV / FLAC，纯浏览器本地处理不上传
          </p>
        </div>

        {!file ? (
          <>
            <Card className="p-3 sm:p-4">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="flex min-h-64 w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FileUp className="size-8 text-muted-foreground" />
                <span className="text-sm font-medium">点击选择音频，或拖拽到这里</span>
                <span className="text-xs text-muted-foreground">也可以直接丢视频进来，只取其中的音轨</span>
                <span className="mt-1 flex max-w-lg flex-wrap justify-center gap-1.5">
                  {[
                    "MP3",
                    "WAV",
                    "FLAC",
                    "M4A",
                    "AAC",
                    "OGG",
                    "Opus",
                    "AIFF",
                    "WMA",
                    "APE",
                    "AMR",
                    "AC3",
                    "MKA",
                    "WV",
                  ].map((name) => (
                    <span key={name} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {name}
                    </span>
                  ))}
                </span>
                <span className="mt-1 max-w-xl text-[11px] leading-4 text-muted-foreground">
                  浏览器放不出来的容器（WMA / APE / AC3 等）会在本地转一份预览用于试听，
                  <span className="font-medium text-foreground">导出仍从原文件切</span>
                </span>
              </button>
            </Card>
            <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
              <div className="flex gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <p>音频只在当前浏览器的 Worker 中读取处理，不会上传到服务器。</p>
              </div>
              <p className="mt-2 rounded-md bg-muted/60 p-2">
                首次使用需加载{FFMPEG_CORE_SIZE_HINT}引擎；处理期间请保持页面开启。
              </p>
            </Card>
          </>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-4">
            {/* ============ 左：文件条 / 波形 / 分段列表 / 结果 ============ */}
            <div className="min-w-0 space-y-3 sm:space-y-4">
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={file.name}>
                      {file.name}
                    </p>
                    <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                      {formatFileSize(file.size)}
                      {duration > 0 ? ` · ${formatClock(duration, false)}` : ""}
                      {source ? ` · ${describeSource(source)}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {usedPreview && (
                      <span className="rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] text-teal-700 dark:border-teal-900 dark:bg-teal-950/50 dark:text-teal-300">
                        已生成本地预览
                      </span>
                    )}
                    <Button variant="outline" size="sm" onClick={resetTool} disabled={working}>
                      重新选择
                    </Button>
                  </div>
                </div>
              </Card>

              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-2.5 flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => zoom(2)} disabled={!duration}>
                    <ZoomOut className="size-4" />
                    <span className="hidden sm:inline">缩小</span>
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => zoom(0.5)} disabled={!duration}>
                    <ZoomIn className="size-4" />
                    <span className="hidden sm:inline">放大</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setView({ start: 0, end: duration || 1 })}
                    disabled={!duration}
                  >
                    适应窗口
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-pressed={autoGain}
                    className={cn(autoGain && "border-teal-500 text-teal-700 dark:text-teal-300")}
                    title={
                      displayGain > 1.05
                        ? `这段音频比较安静，波形已放大 ${displayGain.toFixed(1)}× 显示（只影响显示，不影响导出）`
                        : "波形已按真实幅度显示"
                    }
                    onClick={() => setAutoGain((current) => !current)}
                    disabled={!peaks}
                  >
                    自动增益{displayGain > 1.05 ? ` ${displayGain.toFixed(1)}×` : ""}
                  </Button>
                  <div className="flex-1" />
                  <Button
                    variant="outline"
                    size="sm"
                    aria-pressed={panel === "silence"}
                    onClick={() => setPanel(panel === "silence" ? "none" : "silence")}
                    disabled={working}
                  >
                    按静音自动分段
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-pressed={panel === "split"}
                    onClick={() => setPanel(panel === "split" ? "none" : "split")}
                    disabled={working}
                  >
                    均分
                  </Button>
                </div>

                {panel === "silence" && (
                  <div className="mb-3 space-y-3 rounded-md border bg-muted/40 p-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="silence-noise" className="text-xs">
                          静音阈值（dB）
                        </Label>
                        <Input
                          id="silence-noise"
                          type="number"
                          inputMode="numeric"
                          className="h-9 tabular-nums"
                          value={silenceOptions.noiseDb}
                          onChange={(event) =>
                            setSilenceOptions((current) => ({ ...current, noiseDb: Number(event.target.value) }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="silence-gap" className="text-xs">
                          最短静音（秒）
                        </Label>
                        <Input
                          id="silence-gap"
                          type="number"
                          inputMode="decimal"
                          step="0.1"
                          className="h-9 tabular-nums"
                          value={silenceOptions.minSilenceSeconds}
                          onChange={(event) =>
                            setSilenceOptions((current) => ({
                              ...current,
                              minSilenceSeconds: Number(event.target.value),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="silence-min-region" className="text-xs">
                          最短片段（秒）
                        </Label>
                        <Input
                          id="silence-min-region"
                          type="number"
                          inputMode="decimal"
                          step="0.5"
                          className="h-9 tabular-nums"
                          value={silenceOptions.minRegionSeconds}
                          onChange={(event) =>
                            setSilenceOptions((current) => ({
                              ...current,
                              minRegionSeconds: Number(event.target.value),
                            }))
                          }
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" onClick={() => void detectSilence()} disabled={working}>
                        开始检测
                      </Button>
                      <span className="text-[11px] leading-4 text-muted-foreground">
                        会完整解码一遍音频，长文件需要等一会儿；结果会替换现有分段。
                      </span>
                    </div>
                  </div>
                )}

                {panel === "split" && (
                  <div className="mb-3 space-y-3 rounded-md border bg-muted/40 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {(["all", "selected"] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={splitTarget === value}
                          disabled={value === "selected" && !selected}
                          onClick={() => setSplitTarget(value)}
                          className={optionButton(splitTarget === value)}
                        >
                          {value === "all" ? "整条音频" : "当前片段"}
                        </button>
                      ))}
                      <div className="flex-1" />
                      {(["count", "duration"] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={splitBy === value}
                          onClick={() => setSplitBy(value)}
                          className={optionButton(splitBy === value)}
                        >
                          {value === "count" ? "按份数" : "按时长"}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <Label htmlFor="split-amount" className="text-xs">
                          {splitBy === "count" ? "分成几份" : "每段秒数"}
                        </Label>
                        <Input
                          id="split-amount"
                          type="number"
                          inputMode="numeric"
                          min={splitBy === "count" ? 2 : 1}
                          className="h-9 tabular-nums"
                          value={splitBy === "count" ? splitCount : splitSeconds}
                          onChange={(event) =>
                            splitBy === "count"
                              ? setSplitCount(Math.max(1, Number(event.target.value)))
                              : setSplitSeconds(Math.max(1, Number(event.target.value)))
                          }
                        />
                      </div>
                      <Button size="sm" className="h-9" onClick={applySplitEvenly} disabled={working}>
                        应用
                      </Button>
                    </div>
                  </div>
                )}

                <WaveformCanvas
                  peaks={peaks}
                  duration={duration}
                  regions={regions}
                  selectedId={selectedId}
                  playhead={playhead}
                  view={view}
                  height={narrowScreen ? 112 : 176}
                  gain={autoGain ? displayGain : 1}
                  disabled={working}
                  onViewChange={setView}
                  onSeek={seek}
                  onSelectRegion={setSelectedId}
                  onCreateRegion={addRegionFromDrag}
                  onResizeRegion={(id, start, end) => updateRegion(id, { start, end })}
                  onRequestRename={(id) => {
                    setSelectedId(id);
                    setEditingId(id);
                  }}
                />

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-9 rounded-full"
                    title="跳到选区起点"
                    onClick={() => selected && seek(selected.start)}
                    disabled={!selected}
                  >
                    <SkipBack className="size-4" />
                  </Button>
                  <Button
                    size="icon"
                    className="size-10 rounded-full"
                    title="播放 / 暂停（空格）"
                    onClick={togglePlay}
                    disabled={!playbackUrl}
                  >
                    {playing ? <Pause className="size-5" /> : <Play className="size-5" />}
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-9 rounded-full"
                    title="跳到选区终点"
                    onClick={() => selected && seek(selected.end)}
                    disabled={!selected}
                  >
                    <SkipForward className="size-4" />
                  </Button>
                  <span className="ml-1 text-sm tabular-nums">
                    {formatClock(playhead)}
                    <span className="text-xs text-muted-foreground"> / {formatClock(duration)}</span>
                  </span>

                  <div className="flex-1" />

                  <Button
                    variant="outline"
                    size="sm"
                    aria-pressed={loop}
                    className={cn(loop && "border-teal-500 text-teal-700 dark:text-teal-300")}
                    title="循环播放当前片段（L）"
                    onClick={() => setLoop((current) => !current)}
                  >
                    <Repeat className="size-4" />
                    <span className="hidden sm:inline">循环</span>
                  </Button>

                  <div className="flex items-center gap-1.5" title="播放音量">
                    <Volume2 className="size-4 text-muted-foreground" />
                    <Slider
                      aria-label="音量"
                      className="w-20"
                      value={[volume]}
                      min={0}
                      max={1}
                      step={0.02}
                      onValueChange={(next) => setVolume(next[0] ?? 0)}
                    />
                  </div>

                  <select
                    aria-label="播放倍速"
                    className="h-9 min-h-9 rounded-md border bg-background px-2 text-xs tabular-nums"
                    title="与右侧「变速 / 变调」是同一个值"
                    value={settings.speed.mode === "pitch" ? "1" : String(settings.speed.rate)}
                    disabled={settings.speed.mode === "pitch"}
                    onChange={(event) => patchSpeed({ rate: Number(event.target.value) })}
                  >
                    {SPEED_RATE_PRESETS.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate}×
                      </option>
                    ))}
                    {!SPEED_RATE_PRESETS.includes(settings.speed.rate) && settings.speed.mode !== "pitch" && (
                      <option value={settings.speed.rate}>{settings.speed.rate}×</option>
                    )}
                  </select>

                  <Button variant="outline" size="sm" title="在播放头切一刀（S）" onClick={cutAtPlayhead}>
                    <Scissors className="size-4" />
                    <span className="hidden sm:inline">切一刀</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    title="把选中片段的起点设到播放头（I）"
                    onClick={() => setRegionEdge("start")}
                  >
                    设起点
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    title="把选中片段的终点设到播放头（O）"
                    onClick={() => setRegionEdge("end")}
                  >
                    设终点
                  </Button>
                </div>

                <p className="mt-2 hidden text-[11px] leading-4 text-muted-foreground md:block">
                  空白处拖拽新建片段 · 拖动把手改边界 · 双击片段改名 · Ctrl/⌘ + 滚轮缩放 · Shift + 滚轮平移
                </p>
              </Card>

              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">片段</p>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                      {regions.length} 段 · 选中 {chosen.length} 段 · 共 {formatClock(chosenSeconds, false)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRegions((current) => current.map((r) => ({ ...r, selected: true })))}
                    >
                      全选
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRegions((current) => current.map((r) => ({ ...r, selected: !r.selected })))}
                    >
                      反选
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRegions((current) => renumberRegions(current.filter((r) => !r.selected)))}
                    >
                      删除选中
                    </Button>
                  </div>
                </div>

                {regions.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    还没有片段。在波形空白处拖拽即可新建，或用上方的「按静音自动分段」「均分」。
                  </p>
                ) : (
                  <>
                    {/* 宽屏表格 */}
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full min-w-[560px] border-collapse text-xs">
                        <thead>
                          <tr className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            <th className="w-9 px-2 pb-2 text-left" />
                            <th className="w-10 px-2 pb-2 text-left">#</th>
                            <th className="px-2 pb-2 text-left">名称</th>
                            <th className="w-28 px-2 pb-2 text-left">起点</th>
                            <th className="w-28 px-2 pb-2 text-left">终点</th>
                            <th className="w-20 px-2 pb-2 text-left">时长</th>
                            <th className="w-24 px-2 pb-2" />
                          </tr>
                        </thead>
                        <tbody>
                          {regions.map((region, index) => (
                            <tr
                              key={region.id}
                              className={cn(
                                "border-t transition-colors",
                                region.id === selectedId ? "bg-teal-50/70 dark:bg-teal-950/30" : "hover:bg-muted/50",
                              )}
                            >
                              <td className="px-2 py-1.5">
                                <input
                                  type="checkbox"
                                  className="size-4 accent-teal-600"
                                  aria-label={`导出 ${region.label}`}
                                  checked={region.selected}
                                  onChange={(event) => updateRegion(region.id, { selected: event.target.checked })}
                                />
                              </td>
                              <td className="px-2 py-1.5 tabular-nums text-muted-foreground">
                                {String(index + 1).padStart(2, "0")}
                              </td>
                              <td className="px-2 py-1.5">
                                {editingId === region.id ? (
                                  <Input
                                    ref={nameInputRef}
                                    defaultValue={region.label}
                                    className="h-7 text-xs"
                                    onBlur={(event) => {
                                      updateRegion(region.id, { label: event.target.value.trim() || region.label });
                                      setEditingId(null);
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter") event.currentTarget.blur();
                                      if (event.key === "Escape") setEditingId(null);
                                    }}
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    className="w-full truncate text-left hover:underline"
                                    onClick={() => setSelectedId(region.id)}
                                    onDoubleClick={() => setEditingId(region.id)}
                                    title="双击改名"
                                  >
                                    {region.label}
                                  </button>
                                )}
                              </td>
                              <td className="px-2 py-1.5">
                                <Input
                                  key={`${region.id}-s-${region.start.toFixed(3)}`}
                                  defaultValue={formatTimecode(region.start)}
                                  inputMode="decimal"
                                  className="h-7 tabular-nums text-xs"
                                  onBlur={(event) => {
                                    const parsed = parseTimecode(event.target.value);
                                    if (parsed === null) {
                                      event.target.value = formatTimecode(region.start);
                                      return;
                                    }
                                    updateRegion(region.id, { start: parsed });
                                  }}
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <Input
                                  key={`${region.id}-e-${region.end.toFixed(3)}`}
                                  defaultValue={formatTimecode(region.end)}
                                  inputMode="decimal"
                                  className="h-7 tabular-nums text-xs"
                                  onBlur={(event) => {
                                    const parsed = parseTimecode(event.target.value);
                                    if (parsed === null) {
                                      event.target.value = formatTimecode(region.end);
                                      return;
                                    }
                                    updateRegion(region.id, { end: parsed });
                                  }}
                                />
                              </td>
                              <td className="px-2 py-1.5 tabular-nums">{formatClock(region.end - region.start)}</td>
                              <td className="px-2 py-1.5">
                                <div className="flex justify-end gap-1">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2"
                                    title="从这一段开头播放"
                                    onClick={() => {
                                      setSelectedId(region.id);
                                      seek(region.start);
                                      void audioRef.current?.play().catch(() => undefined);
                                    }}
                                  >
                                    <Play className="size-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-destructive"
                                    title="删除这一段"
                                    onClick={() =>
                                      setRegions((current) =>
                                        renumberRegions(current.filter((item) => item.id !== region.id)),
                                      )
                                    }
                                  >
                                    <Trash2 className="size-3.5" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* 窄屏卡片：表格在 360px 下必然横向溢出 */}
                    <div className="space-y-1.5 md:hidden">
                      {regions.map((region, index) => (
                        <div
                          key={region.id}
                          className={cn(
                            "flex items-center gap-2 rounded-md border p-2",
                            region.id === selectedId && "border-teal-500 bg-teal-50/70 dark:bg-teal-950/30",
                          )}
                        >
                          <input
                            type="checkbox"
                            className="size-4 shrink-0 accent-teal-600"
                            aria-label={`导出 ${region.label}`}
                            checked={region.selected}
                            onChange={(event) => updateRegion(region.id, { selected: event.target.checked })}
                          />
                          <button
                            type="button"
                            className="min-w-0 flex-1 text-left"
                            onClick={() => setSelectedId(region.id)}
                          >
                            <span className="block truncate text-xs">
                              {String(index + 1).padStart(2, "0")} · {region.label}
                            </span>
                            <span className="mt-0.5 block text-[11px] tabular-nums text-muted-foreground">
                              {formatClock(region.start)} → {formatClock(region.end)} ·{" "}
                              {formatClock(region.end - region.start)}
                            </span>
                          </button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="size-9 shrink-0 px-0"
                            title="从这一段开头播放"
                            onClick={() => {
                              setSelectedId(region.id);
                              seek(region.start);
                              void audioRef.current?.play().catch(() => undefined);
                            }}
                          >
                            <Play className="size-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="size-9 shrink-0 px-0 text-destructive"
                            title="删除这一段"
                            onClick={() =>
                              setRegions((current) => renumberRegions(current.filter((item) => item.id !== region.id)))
                            }
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </Card>

              {results && results.length > 0 && (
                <Card className="min-w-0 p-3 sm:p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">导出完成</p>
                      <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                        {results.length} 个文件 · 共 {formatClock(outputSeconds, false)} ·{" "}
                        {formatFileSize(results.reduce((sum, item) => sum + item.blob.size, 0))}
                        {isSpeedActive(settings.speed) ? ` · ${SPEED_MODE_PROFILES[settings.speed.mode].label}` : ""}
                      </p>
                    </div>
                    {results.length > 1 ? (
                      <Button size="sm" onClick={() => void downloadZip()}>
                        <Download className="size-4" />
                        下载 ZIP
                      </Button>
                    ) : (
                      <Button size="sm" onClick={() => saveAs(results[0].blob, results[0].name)}>
                        <Download className="size-4" />
                        下载
                      </Button>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {results.map((item) => (
                      <div key={item.name} className="flex items-center gap-2 rounded-md border p-2">
                        <span className="min-w-0 flex-1 truncate text-xs" title={item.name}>
                          {item.name}
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {formatClock(item.seconds)} · {formatFileSize(item.blob.size)}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 shrink-0"
                          onClick={() => saveAs(item.blob, item.name)}
                        >
                          下载
                        </Button>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>

            {/* ============ 右：导出设置 ============ */}
            <div className="min-w-0 space-y-3 sm:space-y-4">
              <Card className="space-y-3.5 p-3 sm:p-4">
                <div className="space-y-2">
                  <Label className="text-xs">导出方式</Label>
                  <div className="flex flex-wrap gap-2">
                    {(["separate", "merge"] as ExportMode[]).map((value) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={settings.mode === value}
                        onClick={() => setSettings((current) => ({ ...current, mode: value }))}
                        className={cn(optionButton(settings.mode === value), "flex-1")}
                      >
                        {value === "separate" ? "分别导出" : "合并为一个"}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    {settings.mode === "separate"
                      ? chosen.length > 1
                        ? `${chosen.length} 段 → 打包成一个 ZIP。想剪掉中间的空白/广告，就选「合并为一个」。`
                        : "只有一段时直接下载单个文件。"
                      : "保留想要的段、按顺序拼成一个文件——「删掉中间某段」用这个模式即可。"}
                  </p>
                </div>

                <div className="space-y-2 border-t pt-3">
                  <Label className="text-xs">输出格式</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {FORMAT_ORDER.map((value) => {
                      const disabled = value === "copy" && !copyCheck.ok;
                      return (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={settings.format === value}
                          disabled={disabled}
                          title={value === "copy" ? copyCheck.reason : undefined}
                          onClick={() => setSettings((current) => ({ ...current, format: value }))}
                          className={optionButton(settings.format === value)}
                        >
                          {value === "copy" ? "无损切割" : OUTPUT_PROFILES[value].label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    {copyCheck.ok
                      ? `无损切割不重新编码，${copyCheck.reason}。`
                      : `无损切割不可用：${copyCheck.reason}。`}
                  </p>
                </div>

                {settings.format !== "copy" && OUTPUT_PROFILES[settings.format].lossy && (
                  <div className="space-y-2">
                    <Label className="text-xs">比特率</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {BITRATE_PRESETS.map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={settings.bitrateKbps === value}
                          onClick={() => setSettings((current) => ({ ...current, bitrateKbps: value }))}
                          className={optionButton(settings.bitrateKbps === value)}
                        >
                          {value}k
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {settings.format === "wav" && (
                  <div className="space-y-2">
                    <Label className="text-xs">位深</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {([16, 24] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={settings.bitDepth === value}
                          onClick={() => setSettings((current) => ({ ...current, bitDepth: value }))}
                          className={optionButton(settings.bitDepth === value)}
                        >
                          {value} bit
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <Label className="text-xs">采样率 / 声道</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {SAMPLE_RATE_OPTIONS.map((option) => (
                      <button
                        key={String(option.value)}
                        type="button"
                        aria-pressed={settings.sampleRate === option.value}
                        onClick={() => setSettings((current) => ({ ...current, sampleRate: option.value }))}
                        className={optionButton(settings.sampleRate === option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {CHANNEL_OPTIONS.map((option) => (
                      <button
                        key={String(option.value)}
                        type="button"
                        aria-pressed={settings.channels === option.value}
                        onClick={() => setSettings((current) => ({ ...current, channels: option.value }))}
                        className={optionButton(settings.channels === option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 border-t pt-3">
                  <Label className="text-xs">变速 / 变调</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.keys(SPEED_MODE_PROFILES) as SpeedMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={settings.speed.mode === mode}
                        title={SPEED_MODE_PROFILES[mode].hint}
                        onClick={() => patchSpeed({ mode })}
                        className={optionButton(settings.speed.mode === mode)}
                      >
                        {SPEED_MODE_PROFILES[mode].label}
                      </button>
                    ))}
                  </div>

                  {settings.speed.mode === "pitch" ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-3">
                        <Slider
                          className="min-w-0 flex-1"
                          value={[settings.speed.semitones]}
                          min={-12}
                          max={12}
                          step={1}
                          onValueChange={(next) => patchSpeed({ semitones: next[0] ?? 0 })}
                        />
                        <span className="w-16 shrink-0 text-right text-xs tabular-nums">
                          {settings.speed.semitones > 0 ? "+" : ""}
                          {settings.speed.semitones} 半音
                        </span>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => void previewSpeed()} disabled={working}>
                        试听 10 秒
                      </Button>
                      <p className="text-[11px] leading-4 text-muted-foreground">
                        浏览器放不出变调效果，这里用本地引擎只渲染片段开头 10 秒来试听。
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {SPEED_RATE_PRESETS.map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            aria-pressed={Math.abs(settings.speed.rate - rate) < 1e-6}
                            onClick={() => patchSpeed({ rate })}
                            className={optionButton(Math.abs(settings.speed.rate - rate) < 1e-6)}
                          >
                            {rate}×
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <Label htmlFor="custom-rate" className="shrink-0 text-[11px] font-normal text-muted-foreground">
                          自定义
                        </Label>
                        <Input
                          id="custom-rate"
                          type="number"
                          inputMode="decimal"
                          step="0.05"
                          min={MIN_SPEED_RATE}
                          max={MAX_SPEED_RATE}
                          className="h-8 w-24 tabular-nums"
                          value={settings.speed.rate}
                          onChange={(event) => {
                            const next = Number(event.target.value);
                            if (Number.isFinite(next)) {
                              patchSpeed({ rate: Math.min(MAX_SPEED_RATE, Math.max(MIN_SPEED_RATE, next)) });
                            }
                          }}
                        />
                        <span className="text-[11px] text-muted-foreground">
                          {MIN_SPEED_RATE}× ~ {MAX_SPEED_RATE}×
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground">导出后时长</span>
                    <span className="tabular-nums">
                      {formatClock(outputSeconds, false)}
                      {isSpeedActive(settings.speed) && settings.speed.mode !== "pitch" && (
                        <span className="text-muted-foreground">（原 {formatClock(chosenSeconds, false)}）</span>
                      )}
                      {settings.speed.mode === "pitch" && isSpeedActive(settings.speed) && (
                        <span className="text-muted-foreground">（变调不改时长）</span>
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    播放器上那个倍速就是这里的值——调好试听满意，直接按它导出。
                  </p>
                  {speedWarning && (
                    <p className="rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                      {speedWarning}
                    </p>
                  )}
                </div>

                <div className="space-y-2 border-t pt-3">
                  <Label className="text-xs">淡入淡出</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {FADE_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={settings.fadeSeconds === option.value}
                        onClick={() => setSettings((current) => ({ ...current, fadeSeconds: option.value }))}
                        className={optionButton(settings.fadeSeconds === option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    切点落在句中时能消掉「咔」的爆音。淡出算在变速之后，不会被倍率缩放。
                  </p>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs">文件命名</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {NAMING_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={settings.naming === option.value}
                        onClick={() => setSettings((current) => ({ ...current, naming: option.value }))}
                        className={optionButton(settings.naming === option.value)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  {profile && regions[0] && (
                    <p className="break-all text-[11px] leading-4 text-muted-foreground">
                      {settings.mode === "merge"
                        ? createMergedFileName(file.name, profile.extension)
                        : createRegionFileName(file.name, regions[0], 0, settings.naming, profile.extension)}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t pt-3 text-xs">
                  <span className="text-muted-foreground">预估体积</span>
                  <span className="tabular-nums">{estimated !== null ? `≈ ${formatFileSize(estimated)}` : "—"}</span>
                </div>

                {!working ? (
                  <Button className="h-10 w-full" onClick={() => void runExport()} disabled={chosen.length === 0}>
                    <Scissors className="size-4" />
                    {settings.mode === "merge" ? `剪切并合并 ${chosen.length} 段` : `剪切并导出 ${chosen.length} 段`}
                  </Button>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="min-w-0 truncate">{cancelling ? "正在取消任务" : progressText || "处理中"}</span>
                      <span className="shrink-0 tabular-nums">{Math.round(progress * 100)}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-teal-600 transition-[width] duration-300"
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
              </Card>

              <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
                <div className="flex gap-2">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                  <p>音频只在当前浏览器的 Worker 中读取处理，不会上传到服务器。</p>
                </div>
                <div className="mt-2 flex gap-2">
                  <Info className="mt-0.5 size-4 shrink-0" />
                  <p>
                    无损切割只能切在编码帧边界上：MP3 约 26 ms、AAC 约 23 ms 粒度；WAV / FLAC 是精确的。
                    需要精确到毫秒时选一个重编码格式。
                  </p>
                </div>
                <p className="mt-2 rounded-md bg-muted/60 p-2">
                  首次使用需加载{FFMPEG_CORE_SIZE_HINT}引擎；处理期间请保持页面开启。
                  {usedPreview ? "试听用的是本地生成的预览，导出仍从原文件重新切。" : ""}
                </p>
                <p className="mt-2 hidden md:block">
                  快捷键：空格 播放/暂停 · S 切一刀 · I/O 设起点/终点 · ←/→ ±0.1s（Shift ±1s）· Delete 删除选中 · L 循环
                </p>
              </Card>
            </div>
          </div>
        )}

        {file && !working && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={resetTool}>
              <RotateCcw className="size-4" />
              重置
            </Button>
          </div>
        )}

        {/* biome-ignore lint/a11y/useMediaCaption: 用户本地音频没有可挂载的字幕轨 */}
        <audio
          ref={audioRef}
          src={playbackUrl ?? undefined}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          className="hidden"
        />

        <input
          ref={inputRef}
          type="file"
          accept={AUDIO_FILE_ACCEPT}
          className="hidden"
          onChange={(event) => {
            const picked = event.target.files?.[0];
            if (picked) void selectFile(picked);
            event.target.value = "";
          }}
        />
      </div>
      <FileDropOverlay show={dragging} target={dropTarget} busy={working}>
        松开即可打开音频
      </FileDropOverlay>
    </div>
  );
}
