"use client";
// 右下角的场景控制区：背景切换胶囊 + 拖过天体之后才出现的「回到现在」胶囊。
//
// 交互上只有三件事要做对：
//   1. 默认是随机的，所以列表里必须有「随机」这一项，让用户能主动放弃锁定，
//      否则选过一次就再也回不到"每次进来都不一样"的状态。
//   2. 它浮在 fixed 的场景层上，而场景层是 pointer-events-none 的，
//      所以这一枚必须自己把指针事件开回来，并且 z-index 要高过内容层。
//   3. 时间胶囊与背景胶囊同处一角，必须共用同一个定位容器：分成两个 fixed 元素
//      各自定位的话，背景列表展开时会盖住时间胶囊。

import { SCENES, type SceneId } from "@/lib/scenes";
import { cn } from "@/lib/utils";
import { Check, Images, RotateCcw, Shuffle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface SceneSwitcherProps {
  current: SceneId | null;
  locked: boolean;
  onSelect: (id: SceneId) => void;
  onShuffle: () => void;
  /** 手动拖出来的时刻（HH:MM）；跟随实时时为 null，此时不显示时间胶囊 */
  manualClock: string | null;
  onResetTime: () => void;
}

export default function SceneSwitcher({
  current,
  locked,
  onSelect,
  onShuffle,
  manualClock,
  onResetTime,
}: SceneSwitcherProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 点击别处收起。用 pointerdown 而不是 click：后者在移动端有 300ms 的历史包袱，
  // 也会被列表项自身的 click 抢先，导致刚选完就再被 toggle 一次
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const label = SCENES.find((s) => s.id === current)?.label ?? "背景";

  return (
    <div ref={rootRef} className="pointer-events-auto fixed bottom-5 right-5 z-30 flex flex-col items-end gap-2">
      {open && (
        <div className="w-52 overflow-hidden rounded-xl border border-white/20 bg-black/55 shadow-xl shadow-black/40 backdrop-blur-md">
          <ul className="max-h-[52vh] overflow-y-auto py-1">
            {SCENES.map((scene) => {
              const active = scene.id === current;
              return (
                <li key={scene.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(scene.id);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-start gap-2 px-3 py-2 text-left transition hover:bg-white/12",
                      active && "bg-white/10",
                    )}
                  >
                    <Check
                      className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", active && locked ? "text-emerald-300" : "opacity-0")}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm text-white/95">{scene.label}</span>
                      <span className="block text-[11px] leading-tight text-white/55">{scene.hint}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={() => {
              onShuffle();
              setOpen(false);
            }}
            className="flex w-full items-center gap-2 border-t border-white/15 px-3 py-2 text-left text-sm text-white/85 transition hover:bg-white/12"
          >
            <Shuffle className="h-3.5 w-3.5" />
            随机（每次访问都换）
          </button>
        </div>
      )}

      <div className="flex items-center gap-2">
        {manualClock && (
          <button
            type="button"
            onClick={onResetTime}
            aria-label={`天色已停在 ${manualClock}，点此回到当前时间`}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-black/35 px-3 py-1.5 text-xs text-white/85 shadow-lg shadow-black/25 backdrop-blur transition hover:bg-black/55 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="tabular-nums">{manualClock}</span>
            <span className="text-white/55">回到现在</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`切换首页背景，当前：${label}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-black/35 px-3 py-1.5 text-xs text-white/85 shadow-lg shadow-black/25 backdrop-blur transition hover:bg-black/55 hover:text-white"
        >
          <Images className="h-3.5 w-3.5" />
          {label}
          {!locked && <Shuffle className="h-3 w-3 opacity-60" />}
        </button>
      </div>
    </div>
  );
}
