"use client";
// 右下角的场景控制区：背景切换胶囊 + 常驻的时间胶囊。
//
// 时间胶囊的左段是时间滑块（TimeScrubber，可横向拖动、可方向键微调），实时模式下
// 显示当前时刻、跟着分钟走字，一拖就停到手动时刻；此时右段追加「回到现在」。
// 常驻而不是拖过天体才出现，是因为它是整个时间玩法的兜底入口——天体手柄在
// "深夜且月亮未升"时有天然死区，如果访客恰好在那种时刻打开页面，天上空无一物，
// 没有这枚滑块就永远进不了手动模式。
//
// 交互上只有三件事要做对：
//   1. 默认是随机的，所以列表里必须有「随机」这一项，让用户能主动放弃锁定，
//      否则选过一次就再也回不到"每次进来都不一样"的状态。
//   2. 它浮在 fixed 的场景层上，而场景层是 pointer-events-none 的，
//      所以这一枚必须自己把指针事件开回来，并且 z-index 要高过内容层。
//   3. 时间胶囊与背景胶囊同处一角，必须共用同一个定位容器：分成两个 fixed 元素
//      各自定位的话，背景列表展开时会盖住时间胶囊。

import { SCENES, type SceneId } from "@/lib/scenes";
import { formatClock } from "@/lib/sky-scene";
import { cn } from "@/lib/utils";
import { Check, Images, RotateCcw, Shuffle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import TimeScrubber from "./TimeScrubber";

interface SceneSwitcherProps {
  current: SceneId | null;
  locked: boolean;
  onSelect: (id: SceneId) => void;
  onShuffle: () => void;
  /** 当前快照的时刻。挂载前为 null，此时先不渲染时间胶囊（与天空层同步出现） */
  at: Date | null;
  /** 是否停在手动时刻上。决定「回到现在」段是否出现 */
  manual: boolean;
  onScrubTime: (at: Date) => void;
  /** 滑块拖动起止，转发给场景层关长时过渡 */
  onScrubbingChange: (scrubbing: boolean) => void;
  onResetTime: () => void;
}

export default function SceneSwitcher({
  current,
  locked,
  onSelect,
  onShuffle,
  at,
  manual,
  onScrubTime,
  onScrubbingChange,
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
        {at && (
          <div className="flex items-stretch overflow-hidden rounded-full border border-white/25 bg-black/35 text-xs text-white/85 shadow-lg shadow-black/25 backdrop-blur">
            <TimeScrubber at={at} onScrub={onScrubTime} onScrubbingChange={onScrubbingChange} />
            {manual && (
              <>
                <span aria-hidden className="my-1.5 w-px bg-white/20" />
                <button
                  type="button"
                  onClick={onResetTime}
                  aria-label={`天色已停在 ${formatClock(at)}，点此回到当前时间`}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-white/60 transition hover:bg-black/55 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  回到现在
                </button>
              </>
            )}
          </div>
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
