"use client";
// 星空图层。星点位置用固定种子的伪随机数在模块加载时生成一次：
// 既保证每次渲染位置不变（否则重算 render 时星空会整体抖一下），
// 也避免把几百个随机数塞进 React state。

import { useMemo } from "react";

/** 星点总数（full 档）。lite 档只取前一半 */
const STAR_COUNT = 240;

interface Star {
  id: string;
  left: number;
  top: number;
  size: number;
  duration: number;
  delay: number;
  bright: boolean;
}

/** mulberry32：短小的确定性伪随机数发生器 */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STARS: Star[] = (() => {
  const rnd = mulberry32(20260818);
  return Array.from({ length: STAR_COUNT }, (_, i) => {
    const bright = rnd() > 0.93;
    return {
      id: `star-${i}`,
      left: rnd() * 100,
      // 幂分布把星星推向天顶：越靠近地平线越稀疏，模拟大气消光。
      // 铺到 78% 是有意的，低于地平线的部分会被后绘制的海面图层遮住。
      top: rnd() ** 0.72 * 78,
      size: bright ? 2.2 + rnd() * 1.1 : 0.8 + rnd() * 1,
      duration: 2.4 + rnd() * 5,
      delay: -rnd() * 7,
      bright,
    };
  });
})();

interface StarsProps {
  opacity: number;
  /** lite 档减半，并关掉银河 */
  quality: "full" | "lite";
  /** 尊重 prefers-reduced-motion：关掉闪烁 */
  animate: boolean;
  /**
   * 关掉淡入淡出过渡。那 1s 的 transition 是给"每分钟走一步"设计的，
   * 拖拽天体时 opacity 逐帧在变，过渡只会让星空一直追着旧值慢半拍。
   */
  instant?: boolean;
}

export default function Stars({ opacity, quality, animate, instant = false }: StarsProps) {
  const stars = useMemo(() => (quality === "full" ? STARS : STARS.slice(0, STAR_COUNT / 2)), [quality]);

  // 完全看不见时直接不挂载，省掉几百个节点的样式计算
  if (opacity <= 0.01) return null;

  return (
    <div
      className={
        instant
          ? "pointer-events-none absolute inset-0"
          : "pointer-events-none absolute inset-0 transition-opacity duration-1000"
      }
      style={{ opacity }}
    >
      {quality === "full" && (
        <div className="absolute -left-[10%] top-[2%] h-[46%] w-[120%] -rotate-[16deg] blur-[14px] [background:radial-gradient(ellipse_46%_30%_at_50%_50%,rgba(190,206,255,.2),rgba(160,180,255,.07)_55%,transparent_78%)]" />
      )}
      {stars.map((s) => (
        <span
          key={s.id}
          className={animate ? "sky-star sky-twinkle" : "sky-star"}
          style={{
            left: `${s.left}%`,
            top: `${s.top}%`,
            width: `${s.size}px`,
            height: `${s.size}px`,
            animationDuration: animate ? `${s.duration}s` : undefined,
            animationDelay: animate ? `${s.delay}s` : undefined,
            boxShadow: s.bright ? "0 0 5px 1px rgba(200,220,255,.8)" : undefined,
          }}
        />
      ))}
    </div>
  );
}
