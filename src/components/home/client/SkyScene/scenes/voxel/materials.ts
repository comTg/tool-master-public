// 体素材质 token 与 CSS 变量光照下发（方案 §4.4 / §5.3）。
//
// 光照分三层，这里只管中间那层「材质本色」：
//   atmosphere      天空、雾、光晕 —— 在 lib/sky-scene.ts，充分跟随时间
//   material        水、草、沙、雪的本色 —— 本文件，**限制范围地**混入环境色
//   directionalLight 顶/正/侧三面明暗 —— 也在本文件，由 topGain / sideDrop 推导
//
// 两条硬约束：
//
// 1. 不建第二套颜色管线。所有材质色都从 _shared 的 litSurface（反照率 × 光色 × 曝光
//    的乘法模型）出发，新旧场景并行迁移期间共享同一个光照来源，否则八个场景迁完
//    风格必然漂移。
//
// 2. 颜色只经 CSS 自定义属性下发。SVG 的 fill **属性**不支持 var()，必须走 style。
//    时间变化时只更新 stage 根节点上的 20~30 个变量，体素树一个节点都不重渲染——
//    这是拖拽时间在 4K 光栅面积下不掉帧的前提。

import type { SkyRender } from "@/lib/sky-scene";
import { litSurface, mixColor } from "../_shared";
import type { MaterialId, MaterialSpec, VoxelMaterial } from "./types";

/**
 * 材质表。
 *
 * duskTintLimit 是本次重构解决「黄昏全局变棕」的关键旋钮，量的是**光色的饱和度**：
 * 黄昏主光源 #ff9c5e 饱和度约 0.63，雪取 0.20 就意味着最多只被染到那个程度的三分之一。
 * 岩石可以放开到 0.5（本来就该被夕照染暖），雪与冰压到 0.2 以下（染棕就毁了）。
 */
export const MATERIALS: Record<MaterialId, MaterialSpec> = {
  // --- 水 ---
  // 五档水色是 C 版参考图的硬指标。分档承担的是**空气透视**：远处的水被空气柱
  // 冲淡、对比降低，近处更饱和更暗。所以这里不是"四种蓝"，是同一片海的四段距离。
  waterFar: {
    albedo: "#63a9c8",
    // 中蓝档。C 版实测顶面 #2a92c8、正面 #1a74b6
    albedo3d: "#136292",
    exposure: 1.1,
    topGain: 0.14,
    sideDrop: 0.2,
    duskTintLimit: 0.34,
    nightFloor: 0.22,
    occlusion: 0.08,
    highlight: "#e8fbff",
  },
  waterShallow: {
    // 兼两个用途：贴着岛屿的浅滩（水浅到透出沙底）和近处被顶光打亮的浪尖。
    // 偏青但不能偏绿——绿多了整片海会读成湖水
    albedo: "#45c3ce",
    // 亮青档。C 版实测顶面 #67c0dd ~ #76cee5，正面 #1f93a5
    albedo3d: "#35a8b8",
    exposure: 1.08,
    topGain: 0.18,
    sideDrop: 0.24,
    duskTintLimit: 0.3,
    nightFloor: 0.2,
    occlusion: 0.09,
    highlight: "#d2fff4",
  },
  water: {
    albedo: "#2f96c6",
    // 亮蓝档。C 版实测顶面 #3291cb / #4ca4db
    albedo3d: "#1a74aa",
    exposure: 1.04,
    topGain: 0.2,
    sideDrop: 0.26,
    duskTintLimit: 0.3,
    nightFloor: 0.2,
    occlusion: 0.1,
    highlight: "#bff2ff",
  },
  waterDeep: {
    albedo: "#1a6796",
    // 浪谷暗蓝。C 版实测最暗处 #0a3860 / #0d4067，那已经叠了逐实例 AO，
    // 反照率要留出被 AO 再压一道的余量
    albedo3d: "#12527f",
    exposure: 0.92,
    topGain: 0.22,
    sideDrop: 0.28,
    duskTintLimit: 0.26,
    nightFloor: 0.17,
    occlusion: 0.12,
    highlight: "#8fd8f0",
  },
  foam: {
    /**
     * 反照率取**浅青**而不是接近白。
     *
     * 正午的曝光增益约 1.2，给近白的反照率会让三个面一起顶到饱和，
     * 泡沫变成一块没有结构的白板——远看像海面上漂着几块浮冰，而不是碎浪
     * （这是真的翻过一次车）。压到浅青之后：顶面仍被增益推到近白，
     * 正面留在浅青，侧面是灰青，三面差别一眼可辨。
     */
    albedo: "#dcecec",
    // C 版实测浪尖顶面 #f9f5e8 ~ #fefef6——是**暖象牙白**不是冷白，
    // 侧面 #9bb3b2 偏灰青。
    // 这一档是全场唯一**允许顶面吃到饱和**的材质：参考图上浪尖就是纯白的，
    // 留余量反而会让白沫读成灰泥。按反推值给会停在 0.87 上不去，所以再抬一档。
    albedo3d: "#efebdf",
    exposure: 0.92,
    topGain: 0.16,
    sideDrop: 0.24,
    duskTintLimit: 0.22,
    nightFloor: 0.26,
    occlusion: 0.09,
    highlight: "#ffffff",
  },

  // --- 岩土 ---
  rock: {
    albedo: "#8d7a66",
    // C 版岛屿最下层是**浅色灰岩台地**（顶面近 #d8cab0），不是褐色岩
    albedo3d: "#c0b39c",
    exposure: 0.8,
    topGain: 0.18,
    sideDrop: 0.28,
    duskTintLimit: 0.5,
    nightFloor: 0.16,
    occlusion: 0.14,
    highlight: "#d8c6ab",
  },
  rockCool: {
    albedo: "#6e6f78",
    // C 版岛屿中段那条蓝灰岩带，实测正面 #69858d
    albedo3d: "#68838b",
    exposure: 0.76,
    topGain: 0.17,
    sideDrop: 0.27,
    duskTintLimit: 0.42,
    nightFloor: 0.16,
    occlusion: 0.14,
    highlight: "#c6cbd6",
  },
  sand: {
    albedo: "#e3c489",
    // C 版沙台顶面实测 #e7d2ab / #e6cd9f
    albedo3d: "#cdba97",
    exposure: 1.02,
    topGain: 0.16,
    sideDrop: 0.24,
    duskTintLimit: 0.45,
    nightFloor: 0.18,
    occlusion: 0.11,
    highlight: "#fff0c8",
  },
  soil: {
    albedo: "#7a5c3e",
    // 草皮与沙台之间那一行更深的土色（README 读图规格第 3 条）
    albedo3d: "#7a6242",
    exposure: 0.78,
    topGain: 0.18,
    sideDrop: 0.28,
    duskTintLimit: 0.5,
    nightFloor: 0.15,
    occlusion: 0.15,
    highlight: "#c39a6b",
  },

  // --- 植被 ---
  grass: {
    albedo: "#6cb04a",
    // C 版草皮顶面实测 #89ad66
    albedo3d: "#79995a",
    exposure: 0.96,
    topGain: 0.21,
    sideDrop: 0.3,
    duskTintLimit: 0.32,
    nightFloor: 0.16,
    occlusion: 0.13,
    highlight: "#c8f08a",
  },
  leaf: {
    albedo: "#3f8c4e",
    // C 版树冠亮面 #6f9e4e、暗面 #307658
    albedo3d: "#628c44",
    exposure: 0.88,
    topGain: 0.22,
    sideDrop: 0.3,
    duskTintLimit: 0.3,
    nightFloor: 0.15,
    occlusion: 0.14,
    highlight: "#a9e07d",
  },
  leafDeep: {
    albedo: "#2c6b45",
    albedo3d: "#2f7457",
    exposure: 0.84,
    topGain: 0.24,
    sideDrop: 0.3,
    duskTintLimit: 0.28,
    nightFloor: 0.14,
    occlusion: 0.15,
    highlight: "#7cc07a",
  },
  wood: {
    albedo: "#7b5535",
    albedo3d: "#6b4f34",
    exposure: 0.76,
    topGain: 0.16,
    sideDrop: 0.28,
    duskTintLimit: 0.48,
    nightFloor: 0.15,
    occlusion: 0.15,
    highlight: "#c19366",
  },

  // --- 冰雪 ---
  snow: {
    albedo: "#eef4fa",
    exposure: 1.3,
    topGain: 0.12,
    sideDrop: 0.2,
    // 雪与冰是「黄昏整体变棕」最容易翻车的两种材质，tint 上限压到最低一档
    duskTintLimit: 0.2,
    nightFloor: 0.24,
    occlusion: 0.1,
    highlight: "#ffffff",
  },
  ice: {
    albedo: "#a8dcea",
    exposure: 1.16,
    topGain: 0.14,
    sideDrop: 0.22,
    duskTintLimit: 0.18,
    nightFloor: 0.22,
    occlusion: 0.1,
    highlight: "#e4fbff",
  },

  // --- 人造 ---
  building: {
    albedo: "#8892a3",
    exposure: 0.82,
    topGain: 0.19,
    sideDrop: 0.3,
    duskTintLimit: 0.4,
    nightFloor: 0.14,
    occlusion: 0.15,
    highlight: "#dfe8f5",
  },
};

// ---------------------------------------------------------------------------
// 颜色工具
// ---------------------------------------------------------------------------

function parse(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function toHex(rgb: number[]): string {
  return `#${rgb
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** HSV 意义上的饱和度 0~1。用来度量"这束光有多偏色" */
function chroma(hex: string): number {
  const [r, g, b] = parse(hex);
  const max = Math.max(r, g, b);
  return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
}

/** 去色但保亮度。作为"中性光下这个材质该是什么样"的参照 */
function neutralize(hex: string): string {
  const [r, g, b] = parse(hex);
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return toHex([y, y, y]);
}

/** 逐通道取较亮者。用于夜间亮度下限，不影响白天（白天本来就更亮） */
function channelMax(a: string, b: string): string {
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  return toHex([Math.max(ar, br), Math.max(ag, bg), Math.max(ab, bb)]);
}

function scale(hex: string, k: number): string {
  return toHex(parse(hex).map((v) => v * k));
}

/** 逐通道相乘。用来把反照率打上一层光色，而不是往光色方向插值（会漂白材质） */
function multiply(a: string, b: string): string {
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  return toHex([(ar * br) / 255, (ag * bg) / 255, (ab * bb) / 255]);
}

/** 夜里剩下的天光/月光色。夜间下限就是「反照率 × 这个色 × nightFloor」 */
const NIGHT_TINT = "#8fa2d6";

// ---------------------------------------------------------------------------
// 解算
// ---------------------------------------------------------------------------

export interface LightInput {
  color: string;
  intensity: number;
}

/**
 * 把一份材质定义解算成此刻的三面颜色。
 *
 * 三步，顺序不能换：
 *   1. litSurface 得到"被这束光照亮的正面"；
 *   2. 按 duskTintLimit 把超额的染色收回去——收的是**色度**不是亮度，
 *      所以黄昏该有的暖意还在，只是雪不会变成棕色的雪；
 *   3. 压上夜间下限，保证三个面在暗处仍能分辨。
 */
export function resolveMaterial(spec: MaterialSpec, light: LightInput, zenith: string): VoxelMaterial {
  const tinted = litSurface(spec.albedo, light as SkyRender["light"], zenith, spec.exposure);

  // 光色越偏，收得越多；中性白光（正午）时 k=1，完全不动
  const t = chroma(light.color);
  const k = t > spec.duskTintLimit ? spec.duskTintLimit / t : 1;
  const neutral = litSurface(
    spec.albedo,
    { ...light, color: neutralize(light.color) } as SkyRender["light"],
    zenith,
    spec.exposure,
  );
  const limited = k === 1 ? tinted : mixColor(neutral, tinted, k);

  const front = channelMax(limited, scale(multiply(spec.albedo, NIGHT_TINT), spec.nightFloor));

  return {
    front,
    // 顶面额外掺一点光源色：这是"天光从上面照下来"唯一说得通的表达
    top: mixColor(scale(front, 1 + spec.topGain), light.color, 0.1 * light.intensity),
    side: scale(front, 1 - spec.sideDrop),
    occlusion: spec.occlusion,
    highlight: spec.highlight,
  };
}

/** CSS 变量名。集中在这里，组件侧只写 varOf("grass", "top") */
export function varOf(id: MaterialId, face: "top" | "front" | "side" | "hl"): string {
  return `--vox-${id}-${face}`;
}

/** `style={{ fill: fillOf("grass", "top") }}` */
export function fillOf(id: MaterialId, face: "top" | "front" | "side" | "hl"): string {
  return `var(${varOf(id, face)})`;
}

/**
 * 把一批材质解算成可以直接挂在 stage 根节点上的 CSS 变量。
 *
 * 只解算场景真正用到的材质：全表 14 种 × 4 个变量 = 56 个，
 * 每次拖拽都重算一遍纯属浪费，而单个场景一般只用到 5 ~ 7 种。
 */
export function materialVars(ids: readonly MaterialId[], light: LightInput, zenith: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const id of ids) {
    const m = resolveMaterial(MATERIALS[id], light, zenith);
    vars[varOf(id, "top")] = m.top;
    vars[varOf(id, "front")] = m.front;
    vars[varOf(id, "side")] = m.side;
    vars[varOf(id, "hl")] = m.highlight;
  }
  return vars;
}

/**
 * 拖拽期的颜色量化（方案 §5.3）。
 *
 * 拖拽时虚拟时刻逐帧在变，材质色跟着逐帧重算，就是一次次全画布重上色——
 * 2K/4K 下这是掉帧的主因。这里把喂给 materialVars 的输入量化掉：
 * 强度取 1/32 档、光色每通道取 8 级，视觉上相当于 2~5 分钟一跳，
 * 而 useMemo 的依赖只在跳档时才变，重上色次数直接掉一个量级。
 *
 * 天空、雾霭那些是低成本的 div 渐变，不走这条，保持逐帧。
 * 松手后调用方传 scrubbing=false，按精确时刻结算一次。
 */
export function quantizeLight(light: LightInput, zenith: string, scrubbing: boolean): LightInput & { zenith: string } {
  if (!scrubbing) return { ...light, zenith };
  const step = (hex: string) => toHex(parse(hex).map((v) => Math.round(v / 32) * 32));
  return {
    color: step(light.color),
    intensity: Math.round(light.intensity * 32) / 32,
    zenith: step(zenith),
  };
}
