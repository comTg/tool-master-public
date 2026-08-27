"use client";

// 公共天空云层（方案 §4.5）。八个场景共用这一层，不属于任何单场景，
// 所以它住在 SkyScene 根目录而不是 scenes/voxel*/ 下。
//
// 不复用 voxel/VoxelCluster 的原因：那套是「高度场 → 逐格三面 → 贪心合并」，
// 服务的是几千格的海面与山体。云只有十几格，而 C 版参考图里云顶是**一整片
// 连续的面**——只有轮廓上有阶梯，面内没有格线。逐格画会画出一层不存在的网格。
// 云走更短的一条路：前缘与后缘两条折线围出一整片顶面，每朵云 5 条 path。
//
// 与 docs/assets/voxel-ref/c-noon.png 逐点比对得到的四条事实，旧实现四条全踩反了：
//
//   1. 云是**扁**的。总高约 2.9 格，其中顶面 1.5 格、正面 1.3 格。旧实现是
//      「2 格亮顶 + 6 格暗正面 + 一刀切平的底边」，读起来是贴在天上的一块板。
//   2. 云**不是高度场**：前缘与底边都近乎水平，起伏全在深度方向。照地形那套
//      给每列一个高度，云会长成一座拱桥——详见 buildCloud 的长注释。
//   3. 正面（云底）是三面里最暗的一档，但它是**浅蓝** `#75a8de`，不是天顶蓝；
//      端面反而**亮于**正面（`#cbdff0`）——云底背光，而端面朝着太阳。
//   4. 深度方向在画面中线两侧**相反**（透视相机，§4.3）：左半边的云看得到右端面，
//      右半边看得到左端面。实现上就是整张 SVG 沿 x 镜像。
//
// 抗锯齿取舍：地形层用 `crispEdges`，云这一层反过来用默认抗锯齿。云的主体是
// 斜的平行四边形，crispEdges 会把每条斜边锯成台阶，在 2K/4K 上尤其明显。
// §4.2 允许这条路，前置条件是让共边面片互相重叠——见 OVERLAP。
// 两层不共边，所以不构成该条禁止的「混用」。

import type { SkyRender } from "@/lib/sky-scene";
import { mixColor } from "@/lib/sky-scene";
import { seededRandom } from "./scenes/voxel/projection";

// ---------------------------------------------------------------------------
// 体素尺度（viewBox 单位）
// ---------------------------------------------------------------------------

/** 格宽 */
const U = 12;
/**
 * 一档深度在屏幕上的投影。斜率 4/3 是从参考图上量的：cloudA 最左端那条深度斜边
 * 走了 10px 横、13px 竖。一档是半格——参考图云顶最深处只有两格，
 * 而后缘却能数出七八级台阶，那些台阶只能落在半格上。
 */
const DEPTH_X = 5.4;
const DEPTH_Y = 7;
/**
 * 深度档位上限（0 = 该列没有云）。
 *
 * 档少而步长大，是为了让台阶侧壁**看得见**：侧壁的可见面积按深度差的平方走
 * （`½ · Δd² · DEPTH_X · DEPTH_Y`），5 档 × 4.5 单位那一版每级只有 13 平方单位，
 * 占整朵云面积的两千分之一，等于没画。总起伏保持不变，只是摊在更少的台阶上。
 */
const MAX_DEPTH = 3;
/**
 * 前缘每浅一档就下沉这么多。
 *
 * 3 个单位不到四分之一格：参考图上 cloudA 的前缘只在 171 ~ 176 之间晃了 5px，
 * cloudC 是 296 ~ 300。前缘基本是水平的，但**不是**一条直线——薄的地方
 * 云确实低一点点。这道微小的下沉让台阶数翻倍：后缘 3 档 × 前缘 3 档。
 */
const STEP = 3;
/** 正面（云底侧壁）的高度，按深度取档：越深的地方云也越厚 */
const FRONT_BY_DEPTH = [0, 10, 15, 19];
/**
 * 一格在屏幕上占多少 vh。云的宽度按 vh 给（跟天体同口径），格数据此反推，
 * 于是六朵大小不同的云颗粒一致——§4.2 要求同一场景只有一种颗粒。
 * 让 cols 自己随机会让 14vh 的小云和 29vh 的大云都摊成十几格，小云的格子只有
 * 大云的一半，两朵挨在一起就露馅。
 */
const GRAIN_VH = 1.62;
/**
 * 面片重叠量。抗锯齿路线的前置条件（§4.2）：共边的两个面各自半透明地
 * 抗锯齿，叠不满一整个像素，边上就会留一道发丝状的天空色缝。
 */
const OVERLAP = 0.8;

type Point = readonly [number, number];

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));
const polygon = (pts: Point[]) => `M${pts.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join("L")}Z`;
const polyline = (pts: Point[]) => `M${pts.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join("L")}`;
const shiftX = (pts: Point[], dx: number): Point[] => pts.map(([x, y]) => [x + dx, y] as const);

// ---------------------------------------------------------------------------
// 母版
// ---------------------------------------------------------------------------

/**
 * 一朵云的深度剖面：每列朝画面深处延伸几档，`0` 表示该列没有云。
 *
 * 直接**构造**而不是"生成包络再裁剪"。试过钟形包络那条路，两头堵死：
 * 高斯的尾巴要么长得让云拖出一条一档深、等高的长尾巴（读成木条），
 * 要么把 spread 收窄、两端整片掉到最浅档，裁完只剩半朵云（读成漂浮的碎砖）。
 * 「内部饱满 + 边缘只薄一两列」这个要求，高斯的形状根本满足不了。
 *
 * 构造出来的剖面：两端各一两列薄边，中间一条上山下山的折线，每 2 ~ 4 列换一档
 * ——台阶宽度取自参考图，那上面的台阶正是两三格宽。
 */
function buildDepths(rand: () => number, cols: number): number[] {
  /**
   * 末端甩出的分离小团。参考图六朵云里有一半是这样：主体之外隔着一格天空，
   * 再挂一小块。断开处露出**整个厚度的端面**，那是云读起来有层次、
   * 而不是"一整条"的关键——连续的云无论台阶怎么排，端面也只有最外侧那一个。
   * 它占的列数从总宽里扣，不往外加，否则云会越长越宽。
   */
  const lump = rand() < 0.6 && cols >= 10 ? 2 + Math.floor(rand() * 2) : 0;
  const lumpRight = rand() < 0.5;
  const body = cols - (lump ? lump + 1 : 0);

  const thinL = 1 + Math.floor(rand() * 2);
  const thinR = 1 + Math.floor(rand() * 2);
  const ridge = Math.max(1, body - thinL - thinR);
  const peak = Math.floor(ridge * (0.28 + rand() * 0.44));

  const depths: number[] = new Array(thinL).fill(1);
  let col = 0;
  while (col < ridge) {
    const run = Math.min(2 + Math.floor(rand() * 3), ridge - col);
    // 上山段按到峰顶的距离取档，下山段同理。同一段内恒定，台阶才有宽度
    const mid = col + run / 2;
    const t = mid <= peak ? mid / Math.max(1, peak) : (ridge - mid) / Math.max(1, ridge - peak);
    const d = Math.max(2, Math.min(MAX_DEPTH, 2 + Math.round(Math.min(1, t) * (MAX_DEPTH - 2))));
    for (let i = 0; i < run; i++) depths.push(d);
    col += run;
  }
  for (let i = 0; i < thinR; i++) depths.push(1);

  if (lump) {
    const tail = [0, ...new Array<number>(lump).fill(1 + Math.floor(rand() * 2))];
    if (lumpRight) depths.push(...tail);
    else depths.unshift(...tail.reverse());
  }

  return depths;
}

/** 阶梯折线：从左端走到右端，取值变化处插入一个直角 */
function stepPolyline(cols: number, yAt: (col: number) => number): Point[] {
  const pts: Point[] = [[0, yAt(0)]];
  for (let col = 1; col < cols; col++) {
    const y = yAt(col);
    const prev = pts[pts.length - 1][1];
    if (y !== prev) pts.push([col * U, prev], [col * U, y]);
  }
  pts.push([cols * U, pts[pts.length - 1][1]]);
  return pts;
}

interface CloudShape {
  /** 裁掉两端多余薄边后的实际列数。CSS 宽度由它反推，格宽才恒定 */
  cols: number;
  viewW: number;
  viewH: number;
  /** 顶面：前缘与后缘之间的一整片 */
  topD: string;
  /** 云底正面 */
  frontD: string;
  /** 末端端面 */
  sideD: string;
  /** 轮廓高光：顶面后缘 */
  edgeD: string;
  /** 深度台阶处露出的侧壁。云的体积感主要靠它 */
  wallD: string;
  /** 侧壁与顶面的交界暗边 */
  creaseD: string;
}

/**
 * 把一个 seed 编译成一朵云。纯函数，模块加载时算一次即可——
 * 母版不随时间变，逐帧变的只有面的颜色。
 *
 * **云不是高度场**，这是第一版做错、逐图比对才纠回来的一条。照地形的思路
 * 给每列一个高度、底边跟着顶边平移，云会长成一座拱桥。参考图上量出来的是：
 * cloudA 的顶面**前缘**在 171 ~ 176 之间（29 列里只晃了 5px，基本是一条水平线），
 * **后缘**却从 159 荡到 142 再回到 171（29px）。
 *
 * 也就是说 C 版的云是一片近乎水平的板，起伏全在**深度方向**——中间那段朝画面
 * 深处延伸两格半，边缘只有一格。前缘和底边各自只有半格的轻微下沉。
 * 这也解释了它为什么"软"：一整片同高的顶面，没有任何高低落差去切碎它。
 */
function buildCloud(seed: number, targetCols: number): CloudShape {
  const rand = seededRandom(seed);
  const depths = buildDepths(rand, targetCols);
  const cols = depths.length;

  // y=1 留给后缘那条 stroke 的半宽，否则最深处的高光会被 viewBox 切掉
  const base = MAX_DEPTH * DEPTH_Y + 1;
  // 前缘随深度分档下沉：浅的地方云也低一点。见 STEP 的注释
  const yFront = (col: number) => base + (MAX_DEPTH - depths[col]) * STEP;
  const yBottom = (col: number) => yFront(col) + FRONT_BY_DEPTH[depths[col]];
  /** 某一列顶面后缘的左端点 */
  const backAt = (col: number): Point => [col * U + depths[col] * DEPTH_X, yFront(col) - depths[col] * DEPTH_Y];

  const tops: string[] = [];
  const fronts: string[] = [];
  const sides: string[] = [];
  const edges: string[] = [];
  const walls: string[] = [];
  const creases: string[] = [];

  /** 画一段连续的云（`[from, to)`）。断开的几段各自成形，各自有自己的端面 */
  const emit = (from: number, to: number) => {
    const width = to - from;
    const yAt = (i: number) => yFront(from + i);
    const front = shiftX(stepPolyline(width, yAt), from * U);
    const bottom = shiftX(
      stepPolyline(width, (i) => yBottom(from + i)),
      from * U,
    );

    // 后缘：深度变化处横向也跟着退，所以它不是前缘的平移，得逐列走。
    // 相邻两段的端点不重合时，闭合多边形自己连出来的那条斜线正是深度方向的棱
    const back: Point[] = [];
    for (let col = from; col < to; col++) {
      const [x, y] = backAt(col);
      back.push([x, y], [x + U, y]);
    }

    tops.push(polygon([...front, ...[...back].reverse()]));
    // 正面往上多吃 OVERLAP，盖住与顶面的共边
    fronts.push(
      polygon([
        ...shiftX(
          stepPolyline(width, (i) => yAt(i) - OVERLAP),
          from * U,
        ),
        ...[...bottom].reverse(),
      ]),
    );
    edges.push(polyline(back));

    // 末端端面：正面右边缘沿深度扫掠。深度朝右上时可见的是右端面（左端面被正面挡住）
    const right = to * U;
    const [, endY] = backAt(to - 1);
    const endX = right + depths[to - 1] * DEPTH_X;
    sides.push(
      polygon([
        [right - OVERLAP, yFront(to - 1)],
        [endX - OVERLAP, endY],
        [endX - OVERLAP, endY + FRONT_BY_DEPTH[depths[to - 1]]],
        [right - OVERLAP, yBottom(to - 1)],
      ]),
    );

    /**
     * 深度下降处的**侧壁**。这是云的体积感的另一半来源（另一半是分离小团的端面）。
     *
     * 列 col 比右邻深时，多出来的那段云体在 `x = (col+1)*U` 平面上露出一个朝右的
     * 侧面（深度朝右上，所以朝右的面才可见；右邻更深的那种是朝左的面，看不到）。
     * 右邻的云体更靠前，它的顶面盖住这道侧壁的下半，剩下的可见部分是一个直角
     * 三角形：斜边就是两段后缘之间那条连线，直角边高 = 深度差 × DEPTH_Y。
     *
     * 曾经把这里当成一条棱、只描了一道线——理由是"侧壁被邻列的顶面完全盖住"，
     * 那个推算漏了一件事：邻列的顶面只延伸到**它自己那个深度**，够不到更深处。
     * 于是台阶处只剩一根发丝，整朵云读成一片纸。
     */
    for (let col = from; col < to - 1; col++) {
      if (depths[col] <= depths[col + 1]) continue;
      const x = (col + 1) * U;
      const [, yDeep] = backAt(col);
      const yShallow = yFront(col + 1) - depths[col + 1] * DEPTH_Y;
      const near: Point = [x + depths[col + 1] * DEPTH_X, yShallow];
      const far: Point = [x + depths[col] * DEPTH_X, yDeep];
      walls.push(polygon([near, far, [far[0], yShallow]]));
      // 侧壁与顶面的交界。两个面亮度接近（参考图上分别是 #cadae7 和 #ccdbea），
      // 不描这道暗边就分不出是两个面，台阶白立了
      creases.push(polyline([near, far]));
    }
  };

  for (let col = 0; col < cols; ) {
    if (depths[col] === 0) {
      col++;
      continue;
    }
    let end = col;
    while (end < cols && depths[end] > 0) end++;
    emit(col, end);
    col = end;
  }

  let maxBottom = 0;
  for (let col = 0; col < cols; col++) if (depths[col] > 0) maxBottom = Math.max(maxBottom, yBottom(col));

  return {
    cols,
    viewW: cols * U + MAX_DEPTH * DEPTH_X,
    viewH: maxBottom + 1,
    topD: tops.join(""),
    frontD: fronts.join(""),
    sideD: sides.join(""),
    edgeD: edges.join(""),
    wallD: walls.join(""),
    creaseD: creases.join(""),
  };
}

// ---------------------------------------------------------------------------
// 布局
// ---------------------------------------------------------------------------

/**
 * 云的布局。`left` / `top` 是视口百分比，`width` 是视觉宽度（vh）。
 *
 * 尺寸与高度分布照抄 c-noon.png 上那六朵：宽 14 ~ 29vh（合 7% ~ 15% 画宽，
 * 在 2:1 视口下一格约 18px，与参考图同尺度），垂直落在 9% ~ 28%。
 * `top` 上限卡在 28 是硬约束：加上云自身约 5vh 的高度，底边最低到 33%，
 * 与 Hero 文案（从 40% 起）留出一段空白（§4.1 的安全区）。
 *
 * `lite` 标记的三朵在窄屏/低核心数下保留，分布在两侧，中央留给 Hero。
 */
const CLOUDS = [
  { id: "c1", left: 6, top: 26, width: 19, seed: 0x51f3a7, lite: true },
  { id: "c2", left: 23, top: 15, width: 29, seed: 0x2c7b19, lite: false },
  { id: "c3", left: 40, top: 27, width: 16, seed: 0x9d4162, lite: false },
  { id: "c4", left: 62, top: 21, width: 14, seed: 0x77a2e5, lite: false },
  { id: "c5", left: 76, top: 27, width: 18, seed: 0x1e5804, lite: true },
  { id: "c6", left: 84, top: 11, width: 18, seed: 0x3fb6d8, lite: true },
];

/**
 * 宽度按 vw 兜的上限倍率，与 CelestialBody 同一手法。
 *
 * 纯 vh 在竖屏上会失控：390 × 844 下 19vh 就是 160px，占了 41% 屏宽，
 * 一朵云横跨半个手机屏。1.5 倍在 16:9 及更宽的视口上永远不触发，
 * 只约束竖屏。
 */
const WIDTH_VW_CAP = 1.5;

const SHAPES = new Map(CLOUDS.map((c) => [c.id, buildCloud(c.seed, Math.max(7, Math.round(c.width / GRAIN_VH)))]));

interface VoxelCloudsProps {
  render: SkyRender;
  quality: "full" | "lite";
  animate: boolean;
  /** 时间正在被逐帧改写。此时关掉长时过渡，否则云色会一直在追旧值 */
  scrubbing: boolean;
}

export default function VoxelClouds({ render, quality, animate, scrubbing }: VoxelCloudsProps) {
  const { opacity, top, front, side, edge } = render.cloud;
  const list = quality === "lite" ? CLOUDS.filter((c) => c.lite) : CLOUDS;

  return (
    <div
      className={scrubbing ? "absolute inset-0" : "absolute inset-0 transition-opacity duration-1000"}
      style={{ opacity }}
    >
      {list.map(({ id, left, top: topPct }, i) => {
        const shape = SHAPES.get(id);
        if (!shape) return null;

        // 画面中线两侧深度方向相反（§4.3 的透视相机）。镜像放在内层 <g> 而不是
        // style.transform：后者会被 sky-drift 的 translateX 整条覆盖掉
        const mirrored = left >= 50;
        // 光在云的哪一侧。镜像过的云要把方向翻回来，否则受光面会跑到背光那边
        const lightOnRight = render.light.xPct >= left !== mirrored;
        // 宽度由**实际列数**反推而不是照搬布局表里的目标值：母版两端裁掉多少薄边
        // 是随机的，照搬会让格宽随之浮动，六朵云的颗粒就对不齐了
        const vh = shape.cols * GRAIN_VH;
        const cssWidth = `min(${vh.toFixed(1)}vh, ${(vh * WIDTH_VW_CAP).toFixed(1)}vw)`;
        // 周期口径见 §4.5：96 ~ 161s 走完 128vw（约 27px/s @2048）。
        // 曾是 260 ~ 430s（10px/s），实机上读成静止——2s 帧差里云区只有 1.6% 像素在变
        const driftSec = 96 + i * 13;

        return (
          <svg
            key={id}
            aria-hidden="true"
            className={animate ? "sky-drift absolute" : "absolute"}
            viewBox={`0 0 ${shape.viewW} ${shape.viewH}`}
            style={{
              left: `${left}%`,
              top: `${topPct}%`,
              width: cssWidth,
              height: `calc(${cssWidth} * ${(shape.viewH / shape.viewW).toFixed(4)})`,
              animationDuration: animate ? `${driftSec}s` : undefined,
              // 相位均匀铺开，任意时刻屏内都有 4 ~ 5 朵；周期各不相同，
              // 于是它们会缓慢错开而不是列队行进
              animationDelay: animate ? `${-driftSec * ((i + 0.5) / list.length)}s` : undefined,
            }}
          >
            <defs>
              {/* 面内渐变：朝光那一端更亮。参考图上同一片云顶从背光端的 #c2d8eb
                  一路推到近太阳端的 #eeefee，跨度将近 45 个红阶——少了这道渐变，
                  云会读成一张均匀的色纸。背光端往正面色偏一点，亮端交给 edge */}
              <linearGradient id={`${id}-top`} x1={lightOnRight ? "0" : "1"} x2={lightOnRight ? "1" : "0"}>
                <stop offset="0%" stopColor={mixColor(top, front, 0.22)} />
                <stop offset="100%" stopColor={mixColor(top, edge, 0.9)} />
              </linearGradient>
              <linearGradient id={`${id}-front`} x1={lightOnRight ? "0" : "1"} x2={lightOnRight ? "1" : "0"}>
                <stop offset="0%" stopColor={front} />
                <stop offset="100%" stopColor={mixColor(front, edge, 0.2)} />
              </linearGradient>
              <linearGradient id={`${id}-edge`} x1={lightOnRight ? "0" : "1"} x2={lightOnRight ? "1" : "0"}>
                <stop offset="0%" stopColor={edge} stopOpacity={0.35} />
                <stop offset="100%" stopColor={edge} stopOpacity={0.9} />
              </linearGradient>
            </defs>

            <g transform={mirrored ? `translate(${shape.viewW} 0) scale(-1 1)` : undefined}>
              {/* 绘制顺序即遮挡顺序：末端端面 → 顶面 → 台阶侧壁 → 正面。
                  侧壁排在顶面**之后**：那片顶面是把前缘与后缘一裹到底的单个多边形，
                  台阶处的斜边只是闭合的产物，不代表那里真的有云顶 */}
              <path d={shape.sideD} fill={side} />
              <path d={shape.topD} fill={`url(#${id}-top)`} />
              {shape.wallD && <path d={shape.wallD} fill={side} />}
              {shape.creaseD && <path d={shape.creaseD} fill="none" stroke={front} strokeWidth={1.2} opacity={0.32} />}
              <path d={shape.frontD} fill={`url(#${id}-front)`} />
              {/* 轮廓高光描在云的后缘，是 C 版方块"每条棱都有一道亮边"在云上的对应物 */}
              <path d={shape.edgeD} fill="none" stroke={`url(#${id}-edge)`} strokeWidth={1.6} strokeLinejoin="round" />
            </g>
          </svg>
        );
      })}
    </div>
  );
}
