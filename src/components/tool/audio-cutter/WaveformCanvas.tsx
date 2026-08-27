"use client";

// 波形显示与交互。拆成独立组件是因为这块逻辑（DPR 缩放、分桶重绘、指针状态机）
// 和页面的其余部分几乎不共享状态，混在一起会让两边都难推理。
//
// 分三层画：
//   base    刻度 + 片段底色 + 波形本体，只有视口 / 片段 / 尺寸 / 主题变化时重绘；
//   overlay 播放头，播放时每帧重画的只有这一层，避免每帧重新分桶；
//   mini    全局概览条，显示当前视口窗口，可点可拖。

import type { AudioRegion } from "@/lib/audio-cutter";
import { type PeakBuckets, type PeakSource, computePeaks } from "@/lib/audio-peaks";
import { formatClock } from "@/lib/timecode";
import { cn } from "@/lib/utils";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface WaveformView {
  start: number;
  end: number;
}

interface WaveformCanvasProps {
  peaks: PeakSource | null;
  duration: number;
  regions: AudioRegion[];
  selectedId: string | null;
  playhead: number;
  view: WaveformView;
  /** 波形本体高度（不含刻度与概览条），移动端传更小的值 */
  height?: number;
  /** 显示增益，只放大画出来的包络，不影响导出 */
  gain?: number;
  disabled?: boolean;
  onViewChange: (view: WaveformView) => void;
  onSeek: (time: number) => void;
  onSelectRegion: (id: string | null) => void;
  onCreateRegion: (start: number, end: number) => void;
  onResizeRegion: (id: string, start: number, end: number) => void;
  onRequestRename: (id: string) => void;
}

/** 波形专用配色。三种状态靠色相区分（中性灰 / teal / 暖橙），不靠亮度，深色模式同样成立。 */
const PALETTE = {
  light: {
    grid: "#eef2f6",
    label: "#64748b",
    wave: "#94a3b8",
    waveDim: "#cbd5e1",
    region: "rgba(13,148,136,0.14)",
    regionStrong: "rgba(13,148,136,0.26)",
    regionLine: "#0d9488",
    playhead: "#ea580c",
    viewport: "rgba(15,23,42,0.45)",
  },
  dark: {
    grid: "#1f1f26",
    label: "#a1a1aa",
    wave: "#64748b",
    waveDim: "#3f3f46",
    region: "rgba(45,212,191,0.16)",
    regionStrong: "rgba(45,212,191,0.3)",
    regionLine: "#2dd4bf",
    playhead: "#fb923c",
    viewport: "rgba(248,250,252,0.5)",
  },
};

const RULER_HEIGHT = 22;
const MINI_HEIGHT = 38;
/** 视口最短跨度，防止无限放大成一条直线 */
const MIN_VIEW_SPAN = 0.5;
/** 拖动超过这个距离才算「新建片段」，避免点一下就多出一个空片段 */
const CREATE_THRESHOLD_PX = 8;

type DragState =
  | { kind: "idle" }
  | { kind: "pending"; downX: number; downTime: number }
  | { kind: "create"; downTime: number; currentTime: number }
  | { kind: "resize"; id: string; anchor: number; moving: "start" | "end" };

function useIsDark(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setDark(root.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** 把 canvas 的 CSS 尺寸换算到设备像素并重置变换，返回绘制用的逻辑尺寸。 */
function prepare(canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(cssWidth * dpr));
  const height = Math.max(1, Math.round(cssHeight * dpr));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  return ctx;
}

/** 按视口跨度选一个好读的刻度步长，保证一屏不超过 9 条竖线。 */
function pickRulerStep(span: number): number {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((step) => span / step <= 9) ?? 7200;
}

export function WaveformCanvas({
  peaks,
  duration,
  regions,
  selectedId,
  playhead,
  view,
  height = 176,
  gain = 1,
  disabled = false,
  onViewChange,
  onSeek,
  onSelectRegion,
  onCreateRegion,
  onResizeRegion,
  onRequestRename,
}: WaveformCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragState>({ kind: "idle" });
  const bucketCache = useRef<{ key: string; data: PeakBuckets } | null>(null);
  const miniCache = useRef<{ key: string; data: PeakBuckets } | null>(null);

  const [width, setWidth] = useState(0);
  const [draft, setDraft] = useState<{ start: number; end: number } | null>(null);
  const isDark = useIsDark();
  const colors = isDark ? PALETTE.dark : PALETTE.light;

  const totalHeight = RULER_HEIGHT + height;
  const span = Math.max(MIN_VIEW_SPAN, view.end - view.start);

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const sync = () => setWidth(wrap.clientWidth);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  const timeToX = useCallback((time: number) => ((time - view.start) / span) * width, [view.start, span, width]);

  const xToTime = useCallback(
    (x: number) => {
      const ratio = width > 0 ? Math.min(1, Math.max(0, x / width)) : 0;
      return view.start + ratio * span;
    },
    [view.start, span, width],
  );

  /* ---------- base 层：刻度 + 片段 + 波形 ---------- */
  useEffect(() => {
    const canvas = baseRef.current;
    if (!canvas || width <= 0) return;
    const ctx = prepare(canvas, width, totalHeight);
    if (!ctx) return;

    // 画布不铺底色，让下面 DOM 的 bg-card 透上来——省掉一份要和主题对齐的颜色。
    const waveTop = RULER_HEIGHT;
    const waveHeight = totalHeight - RULER_HEIGHT;
    const mid = waveTop + waveHeight / 2;
    const x = (t: number) => ((t - view.start) / span) * width;

    // 时间刻度
    const step = pickRulerStep(span);
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = colors.grid;
    ctx.beginPath();
    for (let t = Math.ceil(view.start / step) * step; t <= view.end; t += step) {
      const px = Math.round(x(t)) + 0.5;
      ctx.moveTo(px, RULER_HEIGHT - 5);
      ctx.lineTo(px, totalHeight);
    }
    ctx.moveTo(0, RULER_HEIGHT + 0.5);
    ctx.lineTo(width, RULER_HEIGHT + 0.5);
    ctx.stroke();
    ctx.fillStyle = colors.label;
    for (let t = Math.ceil(view.start / step) * step; t <= view.end; t += step) {
      ctx.fillText(formatClock(t, span < 20), Math.round(x(t)) + 4, RULER_HEIGHT / 2);
    }

    // 片段底色（画在波形下面，波形本体保持中性灰）
    const drafted = draft ? [{ id: "__draft", start: draft.start, end: draft.end, label: "", selected: true }] : [];
    for (const region of [...regions, ...drafted]) {
      const a = Math.max(0, x(region.start));
      const b = Math.min(width, x(region.end));
      if (b <= a) continue;
      const active = region.id === selectedId || region.id === "__draft";
      ctx.fillStyle = active ? colors.regionStrong : colors.region;
      ctx.fillRect(a, waveTop, b - a, waveHeight);
      ctx.strokeStyle = colors.regionLine;
      ctx.globalAlpha = active ? 1 : 0.45;
      ctx.beginPath();
      ctx.moveTo(a + 0.5, waveTop);
      ctx.lineTo(a + 0.5, totalHeight);
      ctx.moveTo(b - 0.5, waveTop);
      ctx.lineTo(b - 0.5, totalHeight);
      ctx.stroke();
      ctx.globalAlpha = 1;

      if (active && b - a > 14) {
        ctx.fillStyle = colors.regionLine;
        ctx.fillRect(a - 2, mid - 14, 4, 28);
        ctx.fillRect(b - 2, mid - 14, 4, 28);
      }
      if (region.label && b - a > 74) {
        ctx.font = '11px -apple-system, "PingFang SC", sans-serif';
        ctx.textBaseline = "top";
        const text = ` ${region.label} `;
        const boxWidth = Math.min(ctx.measureText(text).width + 4, b - a - 6);
        ctx.fillStyle = colors.regionLine;
        ctx.globalAlpha = active ? 1 : 0.7;
        ctx.fillRect(a + 3, waveTop + 3, boxWidth, 15);
        ctx.globalAlpha = 1;
        ctx.save();
        ctx.beginPath();
        ctx.rect(a + 3, waveTop + 3, boxWidth, 15);
        ctx.clip();
        ctx.fillStyle = "#ffffff";
        ctx.fillText(text, a + 5, waveTop + 5);
        ctx.restore();
        ctx.textBaseline = "middle";
      }
    }

    // 波形：外层峰值（半透明）＋ 内层 RMS（实心）。只画 max 会糊成实心块。
    if (peaks && peaks.samples.length > 0) {
      const key = `${peaks.sampleRate}:${peaks.samples.length}:${view.start.toFixed(4)}:${view.end.toFixed(4)}:${width}`;
      if (bucketCache.current?.key !== key) {
        bucketCache.current = { key, data: computePeaks(peaks, view.start, view.end, width) };
      }
      const { max, rms } = bucketCache.current.data;
      const selected = regions.find((region) => region.id === selectedId);
      const amp = waveHeight / 2 - 6;
      for (let px = 0; px < width; px++) {
        const t = view.start + (px / width) * span;
        const inSelection = selected ? t >= selected.start && t <= selected.end : false;
        ctx.fillStyle = inSelection ? colors.regionLine : colors.wave;
        const peak = Math.max(1, Math.min(1, max[px] * gain) * amp);
        ctx.globalAlpha = 0.38;
        ctx.fillRect(px, mid - peak, 1, peak * 2);
        ctx.globalAlpha = 1;
        const body = Math.max(0.5, Math.min(1, rms[px] * gain) * amp);
        ctx.fillRect(px, mid - body, 1, body * 2);
      }
    }
  }, [peaks, regions, selectedId, view.start, view.end, span, width, totalHeight, colors, draft, gain]);

  /* ---------- overlay 层：只有播放头，播放时每帧重画的就是这一层 ---------- */
  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas || width <= 0) return;
    const ctx = prepare(canvas, width, totalHeight);
    if (!ctx) return;
    if (playhead < view.start || playhead > view.end) return;

    const px = Math.round(timeToX(playhead)) + 0.5;
    ctx.strokeStyle = colors.playhead;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, RULER_HEIGHT);
    ctx.lineTo(px, totalHeight);
    ctx.stroke();
    ctx.fillStyle = colors.playhead;
    ctx.beginPath();
    ctx.moveTo(px - 5, RULER_HEIGHT);
    ctx.lineTo(px + 5, RULER_HEIGHT);
    ctx.lineTo(px, RULER_HEIGHT + 7);
    ctx.fill();
  }, [playhead, view.start, view.end, width, totalHeight, colors, timeToX]);

  /* ---------- mini 层：全局概览 + 当前视口窗口 ---------- */
  useEffect(() => {
    const canvas = miniRef.current;
    if (!canvas || width <= 0 || duration <= 0) return;
    const ctx = prepare(canvas, width, MINI_HEIGHT);
    if (!ctx) return;

    if (peaks && peaks.samples.length > 0) {
      const key = `${peaks.sampleRate}:${peaks.samples.length}:${width}`;
      if (miniCache.current?.key !== key) {
        miniCache.current = { key, data: computePeaks(peaks, 0, duration, width, 128) };
      }
      const { max } = miniCache.current.data;
      ctx.fillStyle = colors.waveDim;
      for (let px = 0; px < width; px++) {
        const bar = Math.max(1, Math.min(1, max[px] * gain) * (MINI_HEIGHT / 2 - 3));
        ctx.fillRect(px, MINI_HEIGHT / 2 - bar, 1, bar * 2);
      }
    }

    for (const region of regions) {
      const a = (region.start / duration) * width;
      const b = (region.end / duration) * width;
      ctx.fillStyle = region.id === selectedId ? colors.regionStrong : colors.region;
      ctx.fillRect(a, 0, Math.max(1, b - a), MINI_HEIGHT);
    }

    const viewA = (view.start / duration) * width;
    const viewB = (view.end / duration) * width;
    ctx.strokeStyle = colors.viewport;
    ctx.lineWidth = 1;
    ctx.strokeRect(viewA + 0.5, 0.5, Math.max(2, viewB - viewA - 1), MINI_HEIGHT - 1);
    ctx.fillStyle = colors.playhead;
    ctx.fillRect((playhead / duration) * width, 0, 1.5, MINI_HEIGHT);
  }, [peaks, regions, selectedId, view.start, view.end, playhead, duration, width, colors, gain]);

  /* ---------- 指针交互 ---------- */
  const handleRadius = useCallback((event: React.PointerEvent) => (event.pointerType === "mouse" ? 6 : 12), []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || width <= 0 || duration <= 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const time = xToTime(x);
    const radius = handleRadius(event);

    // 把手优先：先看选中片段，再看其他片段，避免片段挨得近时抢不到把手。
    const ordered = selectedId
      ? [...regions.filter((r) => r.id === selectedId), ...regions.filter((r) => r.id !== selectedId)]
      : regions;
    for (const region of ordered) {
      if (Math.abs(timeToX(region.start) - x) <= radius) {
        dragRef.current = { kind: "resize", id: region.id, anchor: region.end, moving: "start" };
        onSelectRegion(region.id);
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      if (Math.abs(timeToX(region.end) - x) <= radius) {
        dragRef.current = { kind: "resize", id: region.id, anchor: region.start, moving: "end" };
        onSelectRegion(region.id);
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
    }

    dragRef.current = { kind: "pending", downX: x, downTime: time };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (state.kind === "idle" || disabled) return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const time = Math.min(duration, Math.max(0, xToTime(x)));

    if (state.kind === "resize") {
      onResizeRegion(state.id, Math.min(state.anchor, time), Math.max(state.anchor, time));
      return;
    }
    if (state.kind === "pending") {
      if (Math.abs(x - state.downX) < CREATE_THRESHOLD_PX) return;
      dragRef.current = { kind: "create", downTime: state.downTime, currentTime: time };
      setDraft({ start: Math.min(state.downTime, time), end: Math.max(state.downTime, time) });
      return;
    }
    dragRef.current = { ...state, currentTime: time };
    setDraft({ start: Math.min(state.downTime, time), end: Math.max(state.downTime, time) });
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    dragRef.current = { kind: "idle" };
    if (state.kind === "idle" || disabled) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (state.kind === "create") {
      setDraft(null);
      onCreateRegion(Math.min(state.downTime, state.currentTime), Math.max(state.downTime, state.currentTime));
      return;
    }
    if (state.kind === "pending") {
      const hit = regions.find((region) => state.downTime >= region.start && state.downTime <= region.end);
      onSelectRegion(hit?.id ?? null);
      onSeek(Math.min(duration, Math.max(0, state.downTime)));
    }
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || width <= 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const time = xToTime(event.clientX - box.left);
    const hit = regions.find((region) => time >= region.start && time <= region.end);
    if (hit) onRequestRename(hit.id);
  };

  /** Ctrl / ⌘ / Alt + 滚轮缩放（触控板捏合也走 ctrlKey）；Shift 或横向滚轮平移；纯竖向滚轮留给页面。 */
  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (disabled || duration <= 0 || width <= 0) return;
    const box = event.currentTarget.getBoundingClientRect();

    if (event.ctrlKey || event.metaKey || event.altKey) {
      event.preventDefault();
      const focus = xToTime(event.clientX - box.left);
      const nextSpan = Math.min(duration, Math.max(MIN_VIEW_SPAN, span * (event.deltaY > 0 ? 1.25 : 0.8)));
      const ratio = span > 0 ? (focus - view.start) / span : 0.5;
      let start = focus - ratio * nextSpan;
      start = Math.min(duration - nextSpan, Math.max(0, start));
      onViewChange({ start, end: start + nextSpan });
      return;
    }

    const delta = event.shiftKey ? event.deltaY : event.deltaX;
    if (Math.abs(delta) < 1) return;
    event.preventDefault();
    const shift = (delta / width) * span;
    const start = Math.min(duration - span, Math.max(0, view.start + shift));
    onViewChange({ start, end: start + span });
  };

  /* ---------- 概览条：点击 / 拖动移动视口 ---------- */
  const miniSeek = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || duration <= 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const center = ratio * duration;
    const start = Math.min(duration - span, Math.max(0, center - span / 2));
    onViewChange({ start, end: start + span });
  };

  return (
    <div className="min-w-0 overflow-hidden rounded-md border bg-card">
      {/* 波形是自定义指针画布，键盘操作由页面级快捷键（空格 / S / I / O / 方向键）承担 */}
      <div
        ref={wrapRef}
        className={cn("relative w-full touch-none select-none", disabled ? "cursor-default" : "cursor-crosshair")}
        style={{ height: totalHeight }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={onDoubleClick}
        onWheel={onWheel}
      >
        <canvas ref={baseRef} className="absolute inset-0 h-full w-full" />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
        {!peaks && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
            波形尚未生成
          </div>
        )}
      </div>
      {/* 概览条同上，纯指针交互 */}
      <canvas
        ref={miniRef}
        className={cn("block w-full touch-none border-t", disabled ? "cursor-default" : "cursor-pointer")}
        style={{ height: MINI_HEIGHT }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          miniSeek(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) miniSeek(event);
        }}
      />
    </div>
  );
}
