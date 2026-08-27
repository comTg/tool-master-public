// 体素系统的统一类型（方案 §4.2 / §4.4 / §5.1）。
//
// 纯类型模块：不含 React、不含运行期逻辑。

/** 材质 id。新增材质必须同时在 materials.ts 登记 token，否则 CSS 变量不会下发 */
export type MaterialId =
  | "waterFar"
  | "waterShallow"
  | "water"
  | "waterDeep"
  | "foam"
  | "rock"
  | "rockCool"
  | "rockDark"
  | "sand"
  | "sandWarm"
  | "grass"
  | "grassLush"
  | "grassDry"
  | "soil"
  | "snow"
  | "ice"
  | "iceDeep"
  | "wood"
  | "leaf"
  | "leafDeep"
  | "cactus"
  | "cloudBody"
  | "building"
  | "buildingWarm";

/** 体素的三个可见面。方案 §4.3 规定同一场景只允许这一套朝向 */
export type Face = "top" | "front" | "side";

/**
 * 颗粒档位（逻辑单位）。方案 §4.2 只允许这四档，
 * 混入其它尺寸会让接缝 pattern 与地形网格错位。
 */
export const GRAINS = [4, 6, 8, 12] as const;
export type Grain = (typeof GRAINS)[number];

/**
 * 一种材质在某个时刻解算出的完整 token（方案 §4.4）。
 * 这是**输出**：三个面的颜色已经算好，组件只负责引用，不再自己混色。
 */
export interface VoxelMaterial {
  top: string;
  front: string;
  side: string;
  /** 接缝/环境遮蔽的不透明度 0.08 ~ 0.16 */
  occlusion: number;
  /** 高光色。独立于材质本色，夜里的月光波道、冰缘反光走这条 */
  highlight: string;
}

/**
 * 材质的创作端定义（**输入**）。写的是材质是什么，而不是它此刻长什么样。
 */
export interface MaterialSpec {
  /** 反照率主色，即正面在中性白光下的本色 */
  albedo: string;
  /**
   * WebGL 路径的反照率（方案 §4.4）。缺省时退回 `albedo`。
   *
   * 为什么同一种材质要两个反照率：两条渲染路径的**光照乘数口径不同**。
   * SVG 路径的 litSurface 是「反照率 ≈ 正面成色」，乘数在 1 附近；
   * WebGL 路径的成色 = 反照率 × (环境 + 天光 + 方向光 + 补光)，正午顶面乘数约 1.31。
   * 直接把 SVG 的反照率丢进三维，顶面会一起顶到饱和——阶段 2 复盘第 1、2 条
   * 翻的就是这个车，只是当时以为是反照率"给浅了"，其实是乘数口径不同。
   *
   * 这里的数值是从 `docs/assets/voxel-ref/c-noon.png` 反推的：
   * 取参考图上该材质**顶面**的实测色，除以正午顶面乘数 1.31。
   */
  albedo3d?: string;
  /** 对直射光的敏感度，喂给 _shared 的 litSurface。雪 > 1，针叶林 < 1 */
  exposure: number;
  /** 顶面相对正面的提亮，0.12 ~ 0.24（§4.3） */
  topGain: number;
  /** 右侧面相对正面的压暗，0.18 ~ 0.30（§4.3） */
  sideDrop: number;
  /**
   * 允许被环境光染色的上限，按「光色的饱和度」计量，0 ~ 1。
   * 黄昏光色 #ff9c5e 的饱和度约 0.63，所以雪取 0.20 意味着最多只被染到那个程度的
   * 三分之一——这正是 §2.5「黄昏全局棕橙过强」的直接解药。
   */
  duskTintLimit: number;
  /** 夜间亮度下限 0 ~ 1，保证三个面在暗处仍能分辨（§5.3） */
  nightFloor: number;
  /** 接缝/环境遮蔽不透明度 0.08 ~ 0.16（§4.3） */
  occlusion: number;
  /** 高光色 */
  highlight: string;
}

/** 网格坐标下的矩形（列、行、宽、高，单位是格子数） */
export interface CellRect {
  col: number;
  row: number;
  cols: number;
  rows: number;
}

/** 一段连续的格子（用于顶面/侧面的条状合并） */
export interface CellRun {
  col: number;
  row: number;
  /** 顶面沿列方向延伸，侧面沿行方向延伸 */
  len: number;
}

/**
 * 体素场：一片规则网格上的材质分布，是 VoxelCluster 的唯一输入。
 *
 * 之所以先转成网格再合并，而不是直接手写多边形：手写的地形没法保证同材质同朝向
 * 的面真的连成一片，接缝 pattern 会在两块拼接处错位，远看就是一道亮缝。
 */
export interface VoxelField {
  grain: Grain;
  /** 网格原点在画布上的坐标（左上角） */
  originX: number;
  originY: number;
  cols: number;
  rows: number;
  /** [row][col]，null 表示空格 */
  cells: (MaterialId | null)[][];
}

/** 合并后的一组面，按材质与朝向分好 */
export interface MergedFaces {
  material: MaterialId;
  face: Face;
  /** 已经拼好的 SVG path d */
  d: string;
}

/**
 * 体素场编译后的渲染清单。
 *
 * 顺序即绘制顺序（侧面 → 顶面 → 正面，见 projection.ts 的 FACE_ORDER），
 * 每一项对应一个 `<path>`。接缝分两条路走：
 *   - 正面的网格接缝用 `<pattern>`，因为一片大正面内部的格线成千上万，
 *     写进 d 会撑到几十 KB；pattern 的重复不增加任何 DOM。
 *   - 顶面/侧面的接缝是沿着条状面的边界线，数量与列数同阶，直接写成一条 path
 *     反而更省心，也避开了 patternTransform 在斜面上的对齐坑。
 */
export interface CompiledField {
  faces: MergedFaces[];
  /** 顶面的列边界线，画在顶面之后、正面之前 */
  topSeamD: string;
  /** 侧面的行边界线，画在侧面之后、顶面之前 */
  sideSeamD: string;
}
