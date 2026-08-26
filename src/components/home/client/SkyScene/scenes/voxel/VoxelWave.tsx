"use client";

// 海面：一张按距离分档的高密度体素高度场（方案 §6 大海行 + C 版参考图读图规格）。
//
// 这里的模型和地形不是一回事，值得单独说明。
//
// 地形（岛屿、山）是**侧视轮廓**：一条高度线，下面填满，VoxelCluster 一把梭。
// 海面不是——你是**俯视**着看一片水，看到的主要是无数块水的**顶面**在向远处退去。
// 若照地形那样画，一片平静的海会合并成"一条亮顶边 + 一大块纯色正面"，
// 也就是当前实现的样子：四条阶梯色带，没有一格水。
//
// 所以海面按**深度行**（depth row）组织：每一行是一条横贯画面的水带，
// 越近的行越靠下、格子越大、浪幅越大；行与行从远到近依次绘制，近行自然遮住远行，
// 于是"退去的格子网"和"浪峰挡住后面的海"这两件事同时成立。
//
// 每一行内部仍然是一个标准 VoxelField，交给 VoxelCluster 合并——
// 十几行 × 每行三五种材质，节点数落在两三百，够用且远低于 1200 的预算。

import type { CSSProperties, ReactNode } from "react";
import { useMemo } from "react";
import VoxelCluster from "./VoxelCluster";
import type { VoxelFrame } from "./VoxelStage";
import { fillOf } from "./materials";
import type { Grain, MaterialId, VoxelField } from "./types";

/**
 * 波面函数。四条互不成整数比的正弦叠加，x 用世界坐标、t 用深度。
 *
 * 两个要点：
 *   - x 走世界坐标，所以浪脊跨越不同颗粒档位时是**连续**的，
 *     不会在换档的地方断成两截。
 *   - 每一项都带 t 的相位项，于是同一道浪在越近的行上横向偏移越多，
 *     浪脊在画面里是**斜的**——这正是 C 版参考图里最显眼的一条，
 *     也是当前实现"整齐阵列感"的病根：那版的每条浪都是同一个 path 平移。
 *
 * @returns 约 [-1, 1]
 */
function surface(x: number, t: number): number {
  return (
    (Math.sin(x * 0.028 + t * 4.6) +
      Math.sin(x * 0.047 - t * 6.2 + 1.7) * 0.55 +
      Math.sin(x * 0.011 + t * 2.4 + 4.1) * 0.42) /
    1.97
  );
}

/**
 * 深度分档。行距恒等于颗粒——一行就是一格深，这是"退去的格子网"成立的前提，
 * 顺带保证每一行的基准 y 天然落在颗粒网格上，接缝 pattern 不会错位。
 * 于是颗粒从 4 递增到 12，屏幕上的行高也从 4 递增到 12，透视是自带的。
 */
const BANDS: { grain: Grain; rows: number; liteRows: number }[] = [
  { grain: 4, rows: 3, liteRows: 2 },
  { grain: 6, rows: 4, liteRows: 2 },
  { grain: 8, rows: 4, liteRows: 3 },
  { grain: 12, rows: 5, liteRows: 3 },
];

interface SeaRow {
  key: string;
  grain: Grain;
  /** 这一行水面的基准 y（浪幅为 0 时的顶面位置） */
  baselineY: number;
  /** 浪幅（格） */
  amp: number;
  /** 深度 0（贴地平线）~ 1（脚下） */
  t: number;
  field: VoxelField;
  /** 差速漂移：位移量与周期。相邻行刻意取互质的周期，避免整片海同相位呼吸 */
  shift: number;
  duration: number;
  reverse: boolean;
}

/**
 * 按深度选这一行的三档水色：顶面那一格用 crest，往下两格 body，再往下 trough。
 *
 * 四段而不是两段，因为这条色阶同时承担**空气透视**（远处被空气柱冲淡）
 * 和**水体厚度**（浪谷比浪尖看下去更深）两件事。C 版参考图里数得出五档水色，
 * 少一档整片海就会读成一块单色板。
 */
function palette(t: number): { crest: MaterialId; body: MaterialId; trough: MaterialId } {
  if (t < 0.18) return { crest: "waterFar", body: "waterFar", trough: "water" };
  if (t < 0.42) return { crest: "waterFar", body: "water", trough: "waterDeep" };
  if (t < 0.7) return { crest: "water", body: "water", trough: "waterDeep" };
  return { crest: "water", body: "waterDeep", trough: "waterDeep" };
}

/**
 * 构造所有深度行：从地平线往下走，每走一格出一行，颗粒按档位递增。
 *
 * 走到 bottomY 就停——bottomY 随视口宽高比变（见 VoxelStage 的取景推导），
 * 所以行数是算出来的而不是写死的，超宽屏与 4:3 窗口都不会在底部露白。
 */
function buildRows(frame: VoxelFrame, lite: boolean): SeaRow[] {
  const seaTop = frame.horizonY;
  const seaDepth = Math.max(1, frame.bottomY - seaTop);
  // 左右各多铺一段：行会横向漂移，铺窄了漂到一半会露出边界
  const minX = Math.floor((frame.minX - 48) / 12) * 12;
  const maxX = Math.ceil((frame.maxX + 48) / 12) * 12;

  const plan: Grain[] = [];
  for (const band of BANDS) {
    for (let i = 0; i < (lite ? band.liteRows : band.rows); i++) plan.push(band.grain);
  }

  /**
   * 行数必须按海深补齐，不能写死。
   *
   * 竖屏画布高 780，海面纵深是横屏的两倍不止；固定行数只铺得到一半，
   * 底下剩一整块纯色深水——正撞 §4.1「单一同色色块的连续可见高度不得超过视口 12%」。
   * 补的行一律用最大那一档颗粒：越近颗粒越大本来就是透视该有的样子。
   */
  let planned = plan.reduce((sum, u) => sum + u, 0);
  while (planned < seaDepth + 12) {
    plan.push(12);
    planned += 12;
  }

  const rows: SeaRow[] = [];
  let y = seaTop;

  for (const [index, u] of plan.entries()) {
    if (y >= frame.bottomY) break;

    const baselineY = Math.round(y / u) * u;
    const t = Math.min(1, (baselineY - seaTop) / seaDepth);
    /**
     * 浪幅（格）。这个数有上下两道夹逼，取中间那一档：
     *   - 太小，浪只是"每行各自抖动"，读不出一道横贯画面的浪；
     *   - 太大，一行就能盖住身后六七行，退去的格子网整个塌掉，
     *     岛也会被近处的浪整个吞掉。
     * 行距恒等于颗粒，所以 amp 就是"这道浪挡住身后几行"，3 ~ 4 是合适的量。
     */
    // 贴着地平线那一两行拍平：真实的远海在地平线处就是一条线，
    // 留着 ±1 格的起伏会在天海交界画出一排锯齿，读成一堵砖墙的顶边
    const amp = t < 0.07 ? 0 : 1 + Math.round(3 * t ** 1.2);
    const tone = palette(t);
    const cols = (maxX - minX) / u;

    // 上方留出浪幅，下方留三格：正好盖过下一行最深的浪谷（3u ≥ 任何一档颗粒），
    // 少了它两行之间会在浪谷处露出一条天空色的缝
    const originY = baselineY - amp * u;
    const isLast = index === plan.length - 1;
    const gridRows = amp + (isLast ? Math.ceil((frame.bottomY + 12 - baselineY) / u) : 3);

    const cells: (MaterialId | null)[][] = Array.from({ length: gridRows }, () => new Array(cols).fill(null));

    /**
     * 先把整行高度算出来再决定哪里挂白沫。
     *
     * 高度映射带 1.6 次幂而不是线性：正弦在峰顶附近变化最慢，线性映射会让最高那一档
     * 覆盖将近四分之一个波长，于是浪脊变成一条又平又宽的台子，白沫跟着糊成一块白板
     * （第一版就是这样）。加了幂次之后峰顶收窄到约七分之一波长，
     * 浪脊是脊，白沫才是碎浪而不是刷墙。
     */
    const raw = Array.from({ length: cols }, (_, col) => (surface(minX + col * u, t) + 1) / 2);
    const heights = raw.map((s) => Math.round(amp * s ** 1.6));

    for (let col = 0; col < cols; col++) {
      const s = raw[col];
      const top = amp - heights[col];

      /**
       * 白沫与浪尖亮部都按**连续的**波面值判定，不按量化后的高度。
       *
       * 按高度判会被 amp 的取整绑架：amp 小的时候整段浪脊同高，白沫连成一块白板；
       * amp 大一点又只剩孤零零一两格，像水上漂着几个冰块（这两种翻车都真的发生过）。
       * 改看波面值之后，白沫始终是浪脊顶端固定那一段角度，和分辨率无关。
       */
      // 再乘一道高频掩膜把浪脊上的白沫打断成若干段。
      // 不打断的话，一道浪脊的白沫会连成一条几十格长的白带，读成一堵矮墙；
      // 打断之后才是"碎浪"——同一道浪上这里破那里不破，本来就是这样
      const x = minX + col * u;
      const crested = amp >= 2 && s > 0.78 && Math.sin(x * 0.13 + t * 7.3) > -0.3;
      const sunlit = !crested && t > 0.3 && s > 0.6;

      // 行距恒等于颗粒，所以一列正面真正露出来的通常只有紧挨顶面的那一格；
      // 再往下只有在浪谷、或被更高的邻列衬托时才看得见，那里就该是最深的一档
      for (let row = top; row < gridRows; row++) {
        cells[row][col] =
          row === top
            ? crested
              ? "foam"
              : sunlit
                ? "waterShallow"
                : tone.crest
            : row === top + 1
              ? tone.body
              : tone.trough;
      }
    }

    rows.push({
      key: `r${index}`,
      grain: u,
      baselineY,
      amp,
      t,
      field: { grain: u, originX: minX, originY, cols, rows: gridRows, cells },
      // 越近的浪漂得越远、周期越短，读起来才像"近处的水更活"。
      // 周期刻意取互不成整数比的值，整片海不会出现肉眼可见的同步呼吸
      shift: (1.5 + 6 * t) * (index % 2 === 0 ? -1 : 1),
      duration: 13 - 5 * t + (index % 3) * 1.7,
      reverse: index % 2 === 1,
    });

    y = baselineY + u;
  }

  return rows;
}

function Row({ row, animate }: { row: SeaRow; animate: boolean }) {
  return (
    <g
      className={animate ? "sky-vox-swell" : undefined}
      style={
        animate
          ? ({
              "--vox-shift": `${row.shift}px`,
              animationDuration: `${row.duration.toFixed(2)}s`,
              animationDirection: row.reverse ? "alternate-reverse" : "alternate",
            } as CSSProperties)
          : undefined
      }
    >
      {/*
        深度取 0.62 倍颗粒，比默认的 0.5 更厚。
        这一档很关键：行距恒等于颗粒，顶面若只有半格深，每一行就退化成一条细亮线，
        整片海读成"横条纹瓷砖"。给到 0.62 之后顶面占掉一行的大半，
        才是"一格一格的水面向远处退去"。

        远行的接缝同时压淡：地平线附近一格只有几个物理像素，
        照近景的浓度画格线会糊成一层噪点。
      */}
      <VoxelCluster field={row.field} depth={row.grain * 0.62} seamScale={0.15 + 0.45 * row.t} />
    </g>
  );
}

interface VoxelWaveProps {
  frame: VoxelFrame;
  quality: "full" | "lite";
  animate: boolean;
  /**
   * 中景内容（岛屿等）。插在远行与近行之间渲染。
   *
   * 必须这么插：近处的大浪浪幅有六七格，本来就该挡住岛脚——
   * 把岛整个画在海之后，岛会像贴在浪上的一张纸；画在海之前，浪又会把岛整个吞掉。
   */
  midground?: ReactNode;
}

/**
 * 整片海面。
 *
 * 深度行从远到近依次绘制，绘制顺序就是遮挡顺序，不需要任何 z 排序。
 */
export default function VoxelWave({ frame, quality, animate, midground }: VoxelWaveProps) {
  // lite 档砍的是纵深行数，不是海本身。§7.2 要求 lite 保留场景识别物，只减装饰
  const rows = useMemo(() => buildRows(frame, quality === "lite"), [frame, quality]);
  // 岛脚落在海深 34% 处（见 Ocean），中景就切在那一档附近
  const split = rows.findIndex((r) => r.t > 0.38);
  const cut = split < 0 ? rows.length : split;

  return (
    <g>
      {/* 海底兜底：任何行之间万一露缝，露出来的也应该是深海而不是天空 */}
      <path
        d={`M${frame.minX - 64} ${frame.horizonY}H${frame.maxX + 64}V${frame.bottomY + 8}H${frame.minX - 64}Z`}
        style={{ fill: fillOf("waterDeep", "front") }}
      />
      {rows.slice(0, cut).map((row) => (
        <Row key={row.key} row={row} animate={animate} />
      ))}
      {midground}
      {rows.slice(cut).map((row) => (
        <Row key={row.key} row={row} animate={animate} />
      ))}
    </g>
  );
}
