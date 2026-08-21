"use client";
// 时间胶囊里的滑块段：横向拖动或用方向键微调「虚拟时刻」。
//
// 它是天体拖拽的全能兜底，也是整个时间玩法的常驻入口。天体手柄只在天体看得见时
// 存在，于是「深夜且月亮未升」是它们的天然死区——那种时刻天上确实什么都没有，
// 访客若恰好在这种时刻打开页面，没有这枚滑块就根本进不了手动模式。它不依赖任何
// 天体、常驻右下角：实时模式下跟着分钟走字，一拖就停到手动时刻；
// 想停在无月的深夜看星空，就用它进去、用它出来。
//
// 交互语义与天体手柄保持同一套：右 = 更晚，左 = 更早；方向键 ±10 分钟，
// 翻页键 ±60 分钟，Shift 一律 ×6。拖动为 1px = 2 分钟，拖满一个桌面屏宽约一整天。

import { formatClock } from "@/lib/sky-scene";
import { ChevronsLeftRight } from "lucide-react";
import { useEffect, useRef } from "react";

const MINUTE_MS = 60_000;
/** 拖动灵敏度：1px = 2 分钟 */
const DRAG_MINUTES_PER_PX = 2;

interface TimeScrubberProps {
  /** 当前的手动时刻 */
  at: Date;
  onScrub: (at: Date) => void;
  /** 拖动起止回调。上层用它在拖动期间关掉长时 CSS 过渡（与天体拖拽同一机制） */
  onScrubbingChange: (scrubbing: boolean) => void;
}

export default function TimeScrubber({ at, onScrub, onScrubbingChange }: TimeScrubberProps) {
  // 键盘步进要基于"最新已应用的时刻"，连按时 props 回流慢一拍，所以走 ref
  const atRef = useRef(at);
  useEffect(() => {
    atRef.current = at;
  }, [at]);

  /** 进行中的拖动手势。基准取按下瞬间的时刻，位移做绝对映射，不随中途渲染漂移 */
  const gestureRef = useRef<{ pointerId: number; startX: number; baseMs: number } | null>(null);
  const pendingXRef = useRef<number | null>(null);
  const frameRef = useRef(0);

  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const apply = () => {
    frameRef.current = 0;
    const gesture = gestureRef.current;
    const x = pendingXRef.current;
    if (!gesture || x === null) return;
    pendingXRef.current = null;

    // 对齐到整分钟：胶囊显示的就是 HH:MM，秒级抖动只会让画面毫无意义地重算
    const minutes = Math.round((x - gesture.startX) * DRAG_MINUTES_PER_PX);
    const next = new Date(gesture.baseMs + minutes * MINUTE_MS);
    atRef.current = next;
    onScrub(next);
  };

  const schedule = (x: number) => {
    pendingXRef.current = x;
    // 一帧最多应用一次，理由同天体手柄：每次都会把整个场景重渲染一遍
    if (!frameRef.current) frameRef.current = requestAnimationFrame(apply);
  };

  const endScrub = () => {
    if (!gestureRef.current) return;
    gestureRef.current = null;
    pendingXRef.current = null;
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    }
    onScrubbingChange(false);
  };

  const nudge = (minutes: number) => {
    const next = new Date(atRef.current.valueOf() + minutes * MINUTE_MS);
    atRef.current = next;
    onScrub(next);
  };

  const clock = formatClock(at);

  return (
    <button
      type="button"
      role="slider"
      aria-label="拖动或用方向键调整天空时间"
      aria-valuemin={0}
      aria-valuemax={1439}
      aria-valuenow={at.getHours() * 60 + at.getMinutes()}
      aria-valuetext={clock}
      title="左右拖动调整时间；方向键 ±10 分钟，Shift 加速"
      draggable={false}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        // 与天体手柄同理，不 preventDefault：pointerdown 上阻止默认行为会掐掉
        // 兼容鼠标事件，把挂在 document mousemove 上的自定义光标冻住
        e.currentTarget.focus();
        gestureRef.current = { pointerId: e.pointerId, startX: e.clientX, baseMs: atRef.current.valueOf() };
        onScrubbingChange(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 没捕获也能拖，只是指针滑出胶囊就断，不值得让整个手势失效
        }
      }}
      onPointerMove={(e) => {
        if (gestureRef.current) schedule(e.clientX);
      }}
      onPointerUp={endScrub}
      onPointerCancel={endScrub}
      onLostPointerCapture={endScrub}
      onKeyDown={(e) => {
        const step =
          e.key === "ArrowRight" || e.key === "ArrowUp"
            ? 10
            : e.key === "ArrowLeft" || e.key === "ArrowDown"
              ? -10
              : e.key === "PageUp"
                ? 60
                : e.key === "PageDown"
                  ? -60
                  : 0;
        if (step === 0) return;
        e.preventDefault();
        nudge(step * (e.shiftKey ? 6 : 1));
      }}
      className="inline-flex cursor-ew-resize select-none items-center gap-1.5 px-3 py-1.5 transition hover:bg-white/10 focus-visible:bg-white/10 focus-visible:outline-none"
      style={{ touchAction: "none" }}
    >
      <ChevronsLeftRight className="h-3 w-3 opacity-60" />
      <span className="tabular-nums">{clock}</span>
    </button>
  );
}
