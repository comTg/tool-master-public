"use client";

// 体素场景的公共画布：动态取景、地平线对齐、安全区与节点预算告警（方案 §7.1 / §9）。
//
// 取景模型是整套体素系统的地基，值得说清楚为什么不沿用旧的 `xMidYMax slice`：
//
//   slice 挂载会按视口宽高比去裁一张固定比例的画布，裁掉的量随宽高比变化，
//   于是地平线在画布里的相对位置也跟着变——在 2:1 与 16:9 之间能漂 6 ~ 15 个百分点。
//   而天空层的雾霭、遮罩、天体落点全部钉死在视口 66%（HORIZON_PCT），
//   结果就是「地表的水平线和天上的雾带对不上」，越宽的屏越明显。
//
// 新做法：viewBox 的宽高比**恒等于**视口宽高比，配 preserveAspectRatio="none"
// 得到严格 1:1 的映射，再把 viewBox 的 y 原点算成
//   minY = 地平线 - HORIZON_PCT × 画布高
// 于是画布内的地平线在任意宽高比下都精确落在视口的 66%。代价是可见宽度随宽高比变化，
// 这正是 §4.1 划分「核心区 / 边缘延续带」的原因。
//
// 网格对齐：地平线取 240 而不是 360×66%=237.6，因为 240 能被 4/6/8/12 四档颗粒整除。
// 对齐的差额由 minY 吸收，一分不差，同时接缝 pattern 也能用 x=0 y=0 的整格铺排。

import type { CSSProperties, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { HORIZON_PCT } from "../_shared";
import type { Grain } from "./types";

/** 横屏基准画布高。宽度不是常量，由宽高比推出来 */
const BASE_H = 360;
/** 16:9 全屏的可见宽度，也就是核心区宽度：识别物必须完整落在里面 */
const CORE_W = 640;
/** 32:9 超宽屏需要的最大可见宽度，边缘延续带的外沿 */
const EDGE_W = 1280;
/** 画布水平中心 */
const CENTER_X = 360;
/** 横屏地平线。能被 4 / 6 / 8 / 12 整除 */
const HORIZON_Y = 240;

/**
 * 竖屏画布（§7.2 方案一：竖屏构图窗口）。
 *
 * 按 §7.1 的取景模型，390×844 的可见宽度只有约 166 逻辑单位，
 * 「覆盖中部 240」在一张 2:1 画布上数学不成立。方案一的解法是换一张更高的画布：
 * 780 高时同样的宽高比能看到约 360 宽，够摆下一套竖屏构图。
 * 地平线仍由同一条 minY 公式对齐到视口 66%，机制完全不变。
 */
const PORTRAIT_H = 780;
/** 竖屏地平线。同样能被 4 / 6 / 8 / 12 整除 */
const PORTRAIT_HORIZON_Y = 528;
const PORTRAIT_CENTER_X = 180;
const PORTRAIT_MIN_W = 300;
const PORTRAIT_MAX_W = 460;

/** 低于这个宽高比按竖屏取景 */
const PORTRAIT_ASPECT = 0.9;

/** 场景可以拿到的取景信息。所有布点都应该基于它，不要在场景里重算画布常量 */
export interface VoxelFrame {
  portrait: boolean;
  /** 画布高度（逻辑单位） */
  height: number;
  /** 地平线 y */
  horizonY: number;
  /** 画布水平中心 */
  centerX: number;
  /** 当前视口可见的 x 范围 */
  minX: number;
  maxX: number;
  /** 核心区：识别物的完整轮廓必须落在其内（§4.1） */
  coreMinX: number;
  coreMaxX: number;
  /** 可见区域的上下边界。地形至少要画到 bottomY，否则宽高比一变底部会露白 */
  topY: number;
  bottomY: number;
  /** Hero 安全区：只允许天空、光晕和低对比远景进入（§4.1） */
  safe: { minX: number; maxX: number; minY: number; maxY: number };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** 由视口宽高比推出取景窗口。纯函数，便于在场景里直接算布点 */
export function computeFrame(aspect: number): VoxelFrame {
  const portrait = aspect < PORTRAIT_ASPECT;

  // 先按基准画布算可见宽度，再钳到 [核心区, 延续带外沿]，最后反推画布高。
  // 反推这一步是必要的：窄横屏（比如 4:3 的窗口）若只裁宽度会切掉核心区里的识别物，
  // 抬高画布让它至少看得到 640，代价只是纵向多看到一点地形。
  const height = portrait ? PORTRAIT_H : clamp(aspect * BASE_H, CORE_W, EDGE_W) / aspect;
  const width = portrait ? clamp(aspect * PORTRAIT_H, PORTRAIT_MIN_W, PORTRAIT_MAX_W) : aspect * height;
  const centerX = portrait ? PORTRAIT_CENTER_X : CENTER_X;
  const horizonY = portrait ? PORTRAIT_HORIZON_Y : HORIZON_Y;

  const minX = centerX - width / 2;
  const maxX = centerX + width / 2;
  const topY = horizonY - (HORIZON_PCT / 100) * height;
  const bottomY = topY + height;

  return {
    portrait,
    height,
    horizonY,
    centerX,
    minX,
    maxX,
    // 竖屏本来就只看得到这么宽，没有可牺牲的延续带，核心区就是全部可见范围
    coreMinX: portrait ? minX : Math.max(minX, centerX - CORE_W / 2),
    coreMaxX: portrait ? maxX : Math.min(maxX, centerX + CORE_W / 2),
    topY,
    bottomY,
    safe: {
      minX: minX + width * 0.3,
      maxX: minX + width * 0.7,
      minY: topY + height * 0.25,
      maxY: topY + height * 0.6,
    },
  };
}

/**
 * 视口宽高比。只在客户端测量——整个 SkyScene 本来就要等快照就绪才挂载，
 * 不存在服务端首帧，因此不必为 SSR 兜一个假值。
 */
function useViewportAspect(): number {
  const [aspect, setAspect] = useState(16 / 9);
  useEffect(() => {
    const read = () => setAspect(window.innerWidth / Math.max(1, window.innerHeight));
    read();
    window.addEventListener("resize", read);
    window.addEventListener("orientationchange", read);
    return () => {
      window.removeEventListener("resize", read);
      window.removeEventListener("orientationchange", read);
    };
  }, []);
  return aspect;
}

/** 接缝 pattern 的线宽。随颗粒缩放，粗细在四档之间观感一致 */
const seamWidth = (grain: number) => Math.max(0.5, grain * 0.09);

export function seamPatternId(grain: Grain): string {
  return `vox-seam-${grain}`;
}

interface VoxelStageProps {
  /**
   * 用取景信息渲染场景。写成 render prop 而不是 context：
   * 场景需要在 useMemo 里按 frame 算布点，拿 context 还得再包一层组件。
   */
  children: (frame: VoxelFrame) => ReactNode;
  /**
   * 材质 CSS 变量。时间一变只有这个对象换新，体素树不重渲染（§5.3）。
   * SVG 的 fill 属性不认 var()，所以必须走 style 下发。
   */
  vars: Record<string, string>;
  /** 需要生成接缝 pattern 的颗粒档位。只生成用得到的，不要把四档全铺上 */
  grains: readonly Grain[];
  quality: "full" | "lite";
  className?: string;
  style?: CSSProperties;
}

export default function VoxelStage({ children, vars, grains, quality, className = "", style }: VoxelStageProps) {
  const aspect = useViewportAspect();
  const frame = useMemo(() => computeFrame(aspect), [aspect]);
  const svgRef = useRef<SVGSVGElement>(null);

  // dev-only 节点预算告警（§9）。放在开发期直接暴露，比等到 4K 上掉帧再回头找便宜得多
  const childCount = useRef(0);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const count = svgRef.current?.querySelectorAll("*").length ?? 0;
    if (count === childCount.current) return;
    childCount.current = count;
    const budget = quality === "full" ? 1200 : 500;
    if (count > budget) {
      console.warn(`[VoxelStage] 场景 SVG 节点 ${count} 超出 ${quality} 档预算 ${budget}，见方案 §9`);
    }
  });

  return (
    <svg
      ref={svgRef}
      aria-hidden="true"
      data-scene-root="voxel"
      data-voxel-portrait={frame.portrait ? "1" : undefined}
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
      viewBox={`${frame.minX} ${frame.topY} ${frame.maxX - frame.minX} ${frame.height}`}
      // none 而不是 meet：viewBox 宽高比已经等于元素宽高比，两者等价，
      // 但 none 不会因为亚像素取整在边缘留下一条透明缝
      preserveAspectRatio="none"
      // §4.2 的边缘策略：地形层一律 crispEdges。改用抗锯齿会让大量共边面片
      // 在 2K/4K 下露出发丝状半透明接缝，除非让所有面片互相重叠 0.25 单位——
      // 两种策略全局二选一，这里选前者
      shapeRendering="crispEdges"
      style={{ ...vars, ...style } as CSSProperties}
    >
      <defs>
        {grains.map((grain) => (
          <pattern
            key={grain}
            id={seamPatternId(grain)}
            patternUnits="userSpaceOnUse"
            width={grain}
            height={grain}
            // 体素场的原点一律取颗粒的整数倍（VoxelCluster 里有 dev 断言），
            // 所以 pattern 从 0 起铺就能和每一片正面严丝合缝
          >
            {/* 只画左边与上边两条线：相邻格子共用边，画四条等于每条描两遍。
                这里不设 crispEdges——接缝是压暗一档的细线，抗锯齿反而更自然，
                而且 0.5 单位的线在低缩放下按整数取整会直接消失 */}
            <path
              d={`M0 0H${grain}V${seamWidth(grain)}H0ZM0 0H${seamWidth(grain)}V${grain}H0Z`}
              fill="#000"
              shapeRendering="geometricPrecision"
            />
          </pattern>
        ))}
      </defs>
      {children(frame)}
    </svg>
  );
}
