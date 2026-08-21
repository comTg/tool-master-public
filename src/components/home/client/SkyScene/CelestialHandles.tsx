"use client";
// 太阳 / 月亮的拖拽手柄。
//
// 为什么必须自成一个 fixed 图层，而不是画在 SkyScene 内部：
// 场景层整体 pointer-events-none，且位于内容层（page.tsx 里的 relative z-10）之下，
// 手柄放进去会被 Hero 那一整块透明区域吃掉全部指针事件。所以这里自建一层 z-20
// （低于 z-30 的场景切换器），容器仍是 pointer-events-none，只有手柄本身把指针事件开回来——
// 被挡住的面积因此被限制在圆盘那一小圈内，Hero 里的按钮与文字照常可点可选。
//
// 拖拽语义见 lib/celestial-drag.ts：拖的是时间而不是坐标，天体沿它当天的真实轨道滑动。
// 因为反解出的时刻会驱动整份快照，太阳落下时月亮自然从该在的位置升起，
// 天光配色、地表受光、粼光方向全部同步更新，不存在"切换光源"这一步。
//
// 太阳与月亮各挂一枚手柄，各自在自己看得见的时候出现：黄昏时两枚同时可抓，
// 用户想接着往下拖就换抓月亮，交接发生在用户手里而不是代码里。

import type { GeoPoint } from "@/lib/celestial";
import { solveTimeForScreenPoint } from "@/lib/celestial-drag";
import { type CelestialBodyRender, HANDLE_MIN_OPACITY, type SkyRender, formatClock } from "@/lib/sky-scene";
import { useCallback, useEffect, useRef, useState } from "react";

const MINUTE_MS = 60_000;
const BODY_NAME = { sun: "太阳", moon: "月亮" } as const;

interface HandleProps {
  body: CelestialBodyRender;
  /** 当前快照对应的时刻，同时也是反解的搜索中心 */
  at: Date;
  location: GeoPoint;
  onScrub: (at: Date) => void;
  onDragChange: (dragging: boolean) => void;
  /** 拖拽结束回调，参数是最后一次反解出的时刻。上层用它做「松手防搁浅」 */
  onDragEnd: (at: Date) => void;
}

function Handle({ body, at, location, onScrub, onDragChange, onDragEnd }: HandleProps) {
  const [dragging, setDragging] = useState(false);
  // 键盘操作的等价物：焦点在手柄上时不能因为天体淡出就把它卸载，否则用 PageDown
  // 跨过昼夜线的那一刻焦点会掉到 body 上，键盘用户当场失去控制权
  const [focused, setFocused] = useState(false);

  // 反解要在 rAF 回调里读"最新的时刻"，而回调是闭包，只能走 ref
  const atRef = useRef(at);
  const pointRef = useRef<{ x: number; y: number } | null>(null);
  const frameRef = useRef(0);

  useEffect(() => {
    atRef.current = at;
  }, [at]);

  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const solve = useCallback(() => {
    frameRef.current = 0;
    const point = pointRef.current;
    if (!point) return;
    pointRef.current = null;

    const width = window.innerWidth;
    const height = window.innerHeight;
    const solved = solveTimeForScreenPoint({
      kind: body.kind,
      target: { xPct: (point.x / width) * 100, yPct: (point.y / height) * 100 },
      at: location,
      around: atRef.current,
      aspect: width / height,
    });

    // 立刻写回 ref 而不是等 props 回流：React 批处理下一帧才提交，
    // 而下一次 pointermove 可能已经到了，搜索中心落后一帧就会明显拖手
    atRef.current = solved;
    onScrub(solved);
  }, [body.kind, location, onScrub]);

  const schedule = (x: number, y: number) => {
    pointRef.current = { x, y };
    // 一帧最多解一次。pointermove 在高刷设备上能到几百 Hz，而每解一次都要把整个场景
    // （地表、粼光、星空）重渲染一遍，不节流会直接把主线程打满
    if (!frameRef.current) frameRef.current = requestAnimationFrame(solve);
  };

  const nudge = (minutes: number) => {
    const next = new Date(atRef.current.valueOf() + minutes * MINUTE_MS);
    atRef.current = next;
    onScrub(next);
  };

  const endDrag = () => {
    if (!dragging) return;
    // 丢掉还没执行的那一帧反解：松手之后再改一次时间，会跟上层的「浮回」动画抢方向盘
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
      pointRef.current = null;
    }
    setDragging(false);
    onDragChange(false);
    onDragEnd(atRef.current);
  };

  // 拖拽中即使天体淡出（太阳被拖到地平线以下）也要保持挂载：
  // 元素一卸载就丢掉 pointer capture，手上的拖拽会当场断掉，再也拖不回来。
  //
  // 反过来，松手之后就按可见性收掉手柄，不留隐形热区去挡内容层的点击。
  // "松手时太阳月亮都不在天上"的搁浅由上层兜底（onDragEnd → 时间浮回最近的有天体时刻），
  // 用键盘把时间推进无月深夜再失焦仍会两手空空——那种场景由时间胶囊的滑块兜底。
  if (!dragging && !focused && body.opacity <= HANDLE_MIN_OPACITY) return null;

  const clock = formatClock(at);
  const hint = `拖动${BODY_NAME[body.kind]}改变时间（当前 ${clock}）`;
  // 手柄尺寸跟着圆盘走，但夹在「够点得到」和「别挡住太多 Hero 文字」之间
  const size = `clamp(44px, ${body.sizeCss}, 88px)`;

  return (
    <button
      type="button"
      role="slider"
      aria-label={`拖动${BODY_NAME[body.kind]}改变一天中的时间`}
      aria-valuemin={0}
      aria-valuemax={1439}
      aria-valuenow={at.getHours() * 60 + at.getMinutes()}
      aria-valuetext={clock}
      title={hint}
      draggable={false}
      onPointerDown={(e) => {
        // 鼠标只认左键；触摸/笔没有 button 语义
        if (e.pointerType === "mouse" && e.button !== 0) return;
        // 这里刻意**不**调用 preventDefault()：按规范，在 pointerdown 上阻止默认行为
        // 会连带掐掉这一串指针的兼容鼠标事件（mousedown/mousemove/mouseup），
        // 而全站的自定义光标 PageCursor 是挂在 document 的 mousemove 上的——
        // 一拖天体，光标就冻在按下的那个点，松手后还一直停在"按下"的样子。
        // 拖拽本来就不需要它：滚动由 touch-action: none 拦住，选区由 select-none 拦住。
        e.currentTarget.focus();
        setDragging(true);
        onDragChange(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 指针在派发和处理之间被取消时会抛 NotFoundError。没有捕获也能拖，
          // 只是指针滑出圆盘就会断，比整个手势当场失效好得多
        }
      }}
      onPointerMove={(e) => {
        if (dragging) schedule(e.clientX, e.clientY);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={(e) => {
        // 右 / 上 = 更晚，左 / 下 = 更早。翻页键跨一小时，方便快速跨过昼夜线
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
      className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 select-none rounded-full border border-transparent transition-colors duration-200 hover:border-white/40 focus-visible:border-white/70 focus-visible:outline-none"
      style={{
        left: `${body.xPct}%`,
        top: `${body.yPct}%`,
        width: size,
        height: size,
        cursor: dragging ? "grabbing" : "grab",
        // 不设 none 的话，移动端纵向拖拽会被浏览器判成滚动页面
        touchAction: "none",
      }}
    />
  );
}

interface CelestialHandlesProps {
  bodies: SkyRender["bodies"];
  at: Date;
  location: GeoPoint;
  onScrub: (at: Date) => void;
  onDragChange: (dragging: boolean) => void;
  onDragEnd: (at: Date) => void;
}

export default function CelestialHandles({
  bodies,
  at,
  location,
  onScrub,
  onDragChange,
  onDragEnd,
}: CelestialHandlesProps) {
  return (
    <div className="pointer-events-none fixed inset-0 z-20">
      <Handle
        body={bodies.sun}
        at={at}
        location={location}
        onScrub={onScrub}
        onDragChange={onDragChange}
        onDragEnd={onDragEnd}
      />
      <Handle
        body={bodies.moon}
        at={at}
        location={location}
        onScrub={onScrub}
        onDragChange={onDragChange}
        onDragEnd={onDragEnd}
      />
    </div>
  );
}
