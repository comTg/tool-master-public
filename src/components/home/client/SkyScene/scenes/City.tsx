"use client";
// 城市天际线：三重楼宇 + 按作息亮灭的窗户 + 航空障碍灯 + 城市光污染。
//
// 这个场景真正的主角是窗户。太阳高度角只能回答"天黑没黑"，回答不了"人睡没睡"——
// 22 点和凌晨 4 点同样漆黑，亮灯数却差一个量级。所以点亮率是两项相乘：
//   点亮率 = 天黑程度(太阳高度角) × 在室率(本地时钟)
// 于是黄昏时窗户一扇扇亮起来、后半夜又一扇扇熄掉，而不是"天黑就整片通电"。
//
// 每扇窗有一个固定的随机阈值，点亮率涨过阈值才亮。阈值固定意味着亮灯顺序稳定，
// 窗户只会单调地亮起或熄灭，绝不会在两次刷新之间随机闪烁。

import { mulberry32 } from "@/lib/prng";
import { useMemo } from "react";
import { HORIZON_PCT, type SceneProps, aerial, bandAspect, litSurface, mixColor, withAlpha } from "./_shared";

interface Pane {
  d: string;
  /** 点亮阈值 0~1。点亮率高过它这扇窗就亮 */
  threshold: number;
  /** 少数窗是冷白的办公照明，其余是暖黄的居家灯 */
  cool: boolean;
}

interface Beacon {
  x: number;
  y: number;
  delay: number;
}

interface Block {
  id: string;
  topPct: number;
  /** 楼体轮廓，整排合成一条 path */
  d: string;
  /** 0 = 最远，1 = 最近 */
  depth: number;
  /** 按阈值升序排好的窗户，取前 N 个点亮即可 */
  windows: Pane[];
  beacons: Beacon[];
}

interface RowSpec {
  id: string;
  seed: number;
  topPct: number;
  depth: number;
  /** 楼顶 y 的取值范围（band 坐标） */
  topY: [number, number];
  /** 楼宽相对楼高的比例范围。用比例而不是绝对值，宽屏上楼才不会横向发胖 */
  slender: [number, number];
  /** 窗户行距。0 表示这一排太远，不画窗 */
  rowH: number;
}

function buildBlock({ id, seed, topPct, depth, topY, slender, rowH }: RowSpec): Block {
  const rnd = mulberry32(seed);
  const unit = bandAspect(topPct);
  const windows: Pane[] = [];
  const beacons: Beacon[] = [];
  let d = "";
  let x = -5;

  while (x < 105) {
    const ty = topY[0] + rnd() * (topY[1] - topY[0]);
    const w = (100 - ty) * (slender[0] + rnd() * (slender[1] - slender[0])) * unit;

    // 楼顶造型：平顶为主，偶尔一个退台或一根天线，天际线才不会是一排等宽方块
    const crown = rnd();
    if (crown > 0.82) {
      // 退台
      const inset = w * 0.22;
      d += `M${x.toFixed(2)} 100 L${x.toFixed(2)} ${(ty + 6).toFixed(2)} L${(x + inset).toFixed(2)} ${(ty + 6).toFixed(2)} L${(x + inset).toFixed(2)} ${ty.toFixed(2)} L${(x + w - inset).toFixed(2)} ${ty.toFixed(2)} L${(x + w - inset).toFixed(2)} ${(ty + 6).toFixed(2)} L${(x + w).toFixed(2)} ${(ty + 6).toFixed(2)} L${(x + w).toFixed(2)} 100 Z `;
    } else {
      d += `M${x.toFixed(2)} 100 L${x.toFixed(2)} ${ty.toFixed(2)} L${(x + w).toFixed(2)} ${ty.toFixed(2)} L${(x + w).toFixed(2)} 100 Z `;
    }
    if (crown > 0.62 && crown <= 0.82) {
      // 天线
      const ax = x + w * (0.3 + rnd() * 0.4);
      d += `M${(ax - 0.14).toFixed(2)} ${ty.toFixed(2)} L${(ax - 0.14).toFixed(2)} ${(ty - 4 - rnd() * 7).toFixed(2)} L${(ax + 0.14).toFixed(2)} ${(ty - 4 - rnd() * 7).toFixed(2)} L${(ax + 0.14).toFixed(2)} ${ty.toFixed(2)} Z `;
    }

    // 最高的那批楼挂航空障碍灯
    if (ty < topY[0] + (topY[1] - topY[0]) * 0.25 && rnd() > 0.45) {
      beacons.push({ x: x + w / 2, y: ty - 0.6, delay: -rnd() * 3 });
    }

    if (rowH > 0) {
      const cols = Math.max(1, Math.round(w / 2.4));
      const cellW = w / cols;
      const winW = cellW * 0.46;
      const winH = rowH * 0.42;
      for (let r = 0; ; r++) {
        const wy = ty + rowH * 0.9 + r * rowH;
        // 到街面为止。再往下会被雾和街灯盖住，画了也看不见
        if (wy + winH > 93) break;
        for (let c = 0; c < cols; c++) {
          const wx = x + cellW * (c + 0.5) - winW / 2;
          windows.push({
            d: `M${wx.toFixed(2)} ${wy.toFixed(2)}h${winW.toFixed(2)}v${winH.toFixed(2)}h${(-winW).toFixed(2)}z`,
            threshold: rnd(),
            cool: rnd() > 0.78,
          });
        }
      }
    }

    x += w + 0.3 + rnd() * 1.8;
  }

  // 按阈值排序，点亮时直接取前 N 个——省掉每次重算的全量过滤
  windows.sort((a, b) => a.threshold - b.threshold);
  return { id, topPct, d, depth, windows, beacons };
}

// 天际线的最高点压在视口 56% 上下：再高就顶到 Hero 文案，城市会从"背景"
// 变成"前景"，而这一层的职责是衬托，不是抢戏。
const ROWS: RowSpec[] = [
  {
    id: "far",
    seed: 0xc17001,
    topPct: HORIZON_PCT - 5,
    depth: 0,
    topY: [6, 30],
    slender: [0.16, 0.34],
    rowH: 0,
  },
  {
    id: "mid",
    seed: 0xc17002,
    topPct: HORIZON_PCT - 9,
    depth: 0.45,
    topY: [8, 46],
    slender: [0.18, 0.38],
    rowH: 4.6,
  },
  {
    id: "near",
    seed: 0xc17003,
    topPct: HORIZON_PCT - 14,
    depth: 1,
    topY: [10, 52],
    slender: [0.2, 0.44],
    rowH: 5.4,
  },
];

const BLOCKS: Block[] = ROWS.map(buildBlock);

/**
 * 在室率随本地时钟的变化。峰在 19-21 点，谷在凌晨 4 点。
 * 数值是观感取的，不是统计数据——重点是"傍晚渐亮、后半夜渐灭"这个方向对。
 */
const OCCUPANCY: Array<[number, number]> = [
  [0, 0.42],
  [2, 0.24],
  [4, 0.14],
  [6, 0.28],
  [8, 0.48],
  [12, 0.5],
  [17, 0.7],
  [19, 0.9],
  [21, 0.86],
  [23, 0.62],
  [24, 0.42],
];

function occupancyAt(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < OCCUPANCY.length - 2 && h > OCCUPANCY[i + 1][0]) i++;
  const [h0, v0] = OCCUPANCY[i];
  const [h1, v1] = OCCUPANCY[i + 1];
  return v0 + ((v1 - v0) * (h - h0)) / (h1 - h0);
}

export default function City({ render, quality, animate }: SceneProps) {
  const { palette, light, localHour, sunAltitude } = render;

  const tone = useMemo(
    () => ({
      facade: litSurface("#6a7385", light, palette.zenith, 0.9),
      warm: "#ffd08a",
      cold: "#cfe6ff",
    }),
    [palette, light],
  );

  /**
   * 点亮率。量化到 2% 一档：点亮率是连续变化的，不量化的话每分钟刷新都会
   * 重建一次窗户路径字符串，而屏幕上通常一扇窗都没变。
   */
  const litRatio = useMemo(() => {
    // 用太阳而非当前主光源判断天黑：月亮升起与否跟开不开灯没关系
    const darkness = Math.max(0, Math.min(1, (2 - sunAltitude) / 9));
    return Math.round(darkness * occupancyAt(localHour) * 50) / 50;
  }, [sunAltitude, localHour]);

  const night = palette.stars;

  return (
    <>
      {/* 城市光污染：整片天际线上方的一层暖雾。这是夜里城市天空永远不黑透的原因 */}
      {night > 0.05 && (
        <div
          className="pointer-events-none absolute inset-x-0"
          style={{
            top: `${HORIZON_PCT - 34}%`,
            height: "38%",
            opacity: night * 0.55 * (0.35 + 0.65 * litRatio),
            background: `radial-gradient(ellipse 70% 100% at 50% 100%, ${withAlpha("#ff9a4a", 0.42)} 0%, ${withAlpha("#ff8c3c", 0.14)} 45%, transparent 76%)`,
            mixBlendMode: "screen",
          }}
        />
      )}

      {/* 街区地面 */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0"
        style={{
          top: `${HORIZON_PCT}%`,
          background: `linear-gradient(to bottom, ${aerial(tone.facade, palette.horizon, 0.15)} 0%, ${mixColor(tone.facade, palette.groundNear, 0.75)} 100%)`,
        }}
      />

      {BLOCKS.map((block) => {
        const facade = aerial(tone.facade, palette.horizon, block.depth);
        // 白天的窗户是天空的镜子，偏冷偏亮；夜里熄灯的窗户比墙面更黑
        const darkWindow = mixColor(facade, palette.zenith, 0.15 + 0.4 * palette.intensity);
        const litCount = Math.round(block.windows.length * litRatio);
        const windows = quality === "full" ? block.windows : block.windows.filter((_, i) => i % 2 === 0);
        const litEdge = Math.round(windows.length * litRatio);

        return (
          <div
            key={block.id}
            className="pointer-events-none absolute inset-x-0 bottom-0"
            style={{ top: `${block.topPct}%` }}
          >
            <svg
              aria-hidden="true"
              className="absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <path d={block.d} fill={facade} />

              {/* 熄灯窗与亮灯窗各合成一条 path：几百个 <rect> 对合成器不友好，
                  而这里除了颜色没有逐窗差异，合并完全无损 */}
              {windows.length > 0 && (
                <>
                  <path
                    d={windows
                      .slice(litEdge)
                      .map((w) => w.d)
                      .join("")}
                    fill={darkWindow}
                    fillOpacity={0.55}
                  />
                  <path
                    d={windows
                      .slice(0, litEdge)
                      .filter((w) => !w.cool)
                      .map((w) => w.d)
                      .join("")}
                    fill={tone.warm}
                  />
                  <path
                    d={windows
                      .slice(0, litEdge)
                      .filter((w) => w.cool)
                      .map((w) => w.d)
                      .join("")}
                    fill={tone.cold}
                  />
                </>
              )}
            </svg>

            {/* 亮灯窗的辉光。单独一层做模糊，比给每扇窗加 shadow 便宜得多 */}
            {quality === "full" && litCount > 0 && (
              <svg
                aria-hidden="true"
                className="absolute inset-0 h-full w-full blur-[3px] mix-blend-screen"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                opacity={0.4 * litRatio}
              >
                <path
                  d={windows
                    .slice(0, litEdge)
                    .map((w) => w.d)
                    .join("")}
                  fill={tone.warm}
                />
              </svg>
            )}

            {/* 航空障碍灯：红色、慢闪、各楼不同步 */}
            <svg
              aria-hidden="true"
              className="absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {block.beacons.map((b) => (
                <circle
                  key={`${block.id}-beacon-${b.x.toFixed(1)}`}
                  cx={b.x}
                  cy={b.y}
                  r={0.55 + block.depth * 0.35}
                  fill="#ff4d4d"
                  className={animate ? "sky-beacon" : undefined}
                  opacity={animate ? undefined : 0.8}
                  style={animate ? { animationDelay: `${b.delay}s` } : undefined}
                />
              ))}
            </svg>
          </div>
        );
      })}

      {/* 街灯：贴着地面的一条暖光带，把楼群的脚"焊"在地上 */}
      {night > 0.05 && (
        <div
          className="pointer-events-none absolute inset-x-0"
          style={{
            top: `${HORIZON_PCT - 3}%`,
            height: "16%",
            opacity: night * 0.55,
            background: `linear-gradient(to bottom, transparent, ${withAlpha("#ffb15e", 0.5)} 70%, ${withAlpha("#ffa04a", 0.25)})`,
            filter: "blur(7px)",
            mixBlendMode: "screen",
          }}
        />
      )}
    </>
  );
}
