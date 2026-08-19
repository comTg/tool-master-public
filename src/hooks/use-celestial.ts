"use client";
// 天体状态 hook：在客户端按本地时钟 + 时区推断出的位置，算出太阳/月亮的实时位置。
//
// 几个必须处理的工程问题：
//   1. 水合安全：位置依赖客户端时钟与时区，服务端算不出来，渲染期读 Date 会导致
//      hydration mismatch。因此首帧一律返回 null，挂载后才在 effect 里计算。
//   2. 只需 60 秒刷新一次：太阳每分钟移动约 0.25°，折算到屏幕不足 0.2%，
//      按帧刷新纯属浪费。
//   3. 页面不可见时停表：切到后台的标签页不该继续跑定时器；重新可见时立即补算一次，
//      避免回来看到的是几十分钟前的太阳。
//   4. 手动时刻优先于实时：用户拖过天体之后，快照锁在拖出来的那个时刻上，定时器的
//      tick 必须变成空操作，否则最多 60 秒后太阳就会自己跳回"现在"。

import { type HorizontalCoords, type MoonPhase, getMoonPhase, getMoonPosition, getSunPosition } from "@/lib/celestial";
import { type ViewerLocation, guessViewerLocation } from "@/lib/timezone-latitude";
import { useCallback, useEffect, useRef, useState } from "react";

/** 位置刷新间隔 */
const REFRESH_MS = 60_000;

export interface CelestialSnapshot {
  /** 这份快照对应的时刻。拖拽反解需要它作为搜索中心 */
  at: Date;
  sun: HorizontalCoords;
  moon: HorizontalCoords;
  moonPhase: MoonPhase;
  location: ViewerLocation;
  /**
   * 本地时钟，小时的小数形式（13.5 = 13:30）。
   * 太阳高度角描述的是「天亮不亮」，而有些效果跟的是人的作息——
   * 城市窗户在 22 点和在 4 点同样是深夜，亮灯数却差着一个量级。
   */
  localHour: number;
}

export interface CelestialState {
  /** 挂载前为 null（服务端与首帧） */
  snapshot: CelestialSnapshot | null;
  /** 当前是否停在手动拖出来的时刻上 */
  manual: boolean;
  /** 跳到指定时刻并停留（拖拽天体时逐帧调用） */
  scrubTo: (at: Date) => void;
  /** 回到实时 */
  resetToNow: () => void;
}

/**
 * 观察者位置的缓存。
 *
 * 原来一分钟才推断一次，随手 new 一个对象无所谓；现在拖拽时每帧都要出一份快照，
 * 而 guessViewerLocation 里的 Intl.DateTimeFormat() 是这条路径上最贵的一步。
 * 结果只取决于时区偏移，所以按偏移缓存即可——跨夏令时切换时偏移会变，缓存自动失效。
 */
let cachedLocation: { offsetMinutes: number; value: ViewerLocation } | null = null;

function locationAt(at: Date): ViewerLocation {
  const offsetMinutes = at.getTimezoneOffset();
  if (cachedLocation?.offsetMinutes !== offsetMinutes) {
    cachedLocation = { offsetMinutes, value: guessViewerLocation(at) };
  }
  return cachedLocation.value;
}

function snapshotAt(at: Date): CelestialSnapshot {
  // 位置只用来推算天体坐标，取的是"访客大概在哪"，与 at 是实时还是手动无关
  const location = locationAt(at);
  return {
    at,
    sun: getSunPosition(at, location),
    moon: getMoonPosition(at, location),
    moonPhase: getMoonPhase(at),
    location,
    localHour: at.getHours() + at.getMinutes() / 60,
  };
}

export function useCelestial(): CelestialState {
  const [state, setState] = useState<CelestialSnapshot | null>(null);
  const [manual, setManual] = useState(false);
  // 定时器读的是 ref 而不是 state：effect 只跑一次，闭包里拿不到最新的 manual
  const manualRef = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;

    const tick = () => {
      if (manualRef.current) return;
      setState(snapshotAt(new Date()));
    };

    const stopTimer = () => {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };

    const startTimer = () => {
      stopTimer();
      timer = setInterval(tick, REFRESH_MS);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopTimer();
      } else {
        // 重新可见时立刻补算，而不是等下一个 60 秒周期
        tick();
        startTimer();
      }
    };

    // 首次计算不受可见性影响：在后台标签页打开站点时，
    // 页面仍需要在首帧就拿到真实天色，否则切回来之前一直停在兜底渐变上。
    // 只有"持续轮询"才需要按可见性停表。
    tick();
    if (!document.hidden) startTimer();
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const scrubTo = useCallback((at: Date) => {
    manualRef.current = true;
    setManual(true);
    setState(snapshotAt(at));
  }, []);

  const resetToNow = useCallback(() => {
    manualRef.current = false;
    setManual(false);
    setState(snapshotAt(new Date()));
  }, []);

  return { snapshot: state, manual, scrubTo, resetToNow };
}

/**
 * 渲染档位。移动端与低核心数设备砍掉纯装饰图层（云、银河、流星），
 * 并把星星数量减半——这些图层是叠加型开销，在低端机上最先拖帧。
 */
export function useSkyQuality(): "full" | "lite" {
  const [quality, setQuality] = useState<"full" | "lite">("lite");

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const evaluate = () => {
      const cores = navigator.hardwareConcurrency ?? 8;
      setQuality(mq.matches && cores > 4 ? "full" : "lite");
    };
    evaluate();
    mq.addEventListener("change", evaluate);
    return () => mq.removeEventListener("change", evaluate);
  }, []);

  return quality;
}
