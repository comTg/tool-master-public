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

import { type HorizontalCoords, type MoonPhase, getMoonPhase, getMoonPosition, getSunPosition } from "@/lib/celestial";
import { type ViewerLocation, guessViewerLocation } from "@/lib/timezone-latitude";
import { useEffect, useState } from "react";

/** 位置刷新间隔 */
const REFRESH_MS = 60_000;

export interface CelestialSnapshot {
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

function snapshot(): CelestialSnapshot {
  const now = new Date();
  const location = guessViewerLocation(now);
  return {
    sun: getSunPosition(now, location),
    moon: getMoonPosition(now, location),
    moonPhase: getMoonPhase(now),
    location,
    localHour: now.getHours() + now.getMinutes() / 60,
  };
}

/** @returns 挂载前为 null（服务端与首帧），之后每分钟更新 */
export function useCelestial(): CelestialSnapshot | null {
  const [state, setState] = useState<CelestialSnapshot | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;

    const tick = () => setState(snapshot());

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

  return state;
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
