// 体素实例化的公共基元（方案 §4.3 / §5.1 / §9）。
//
// 阶段 2R 收尾时 §5.1 留了一句「等第二个场景落地时如果真出现可共用的部分，再抽」。
// 雪山一上来就把这些全用到了，所以现在抽出来：**倒角补偿的三个系数、切角几何、
// 逐实例矩阵与颜色的写法、固定 seed 的噪声**。这四样只要在两个场景之间出现分歧，
// 画面上立刻表现为「颗粒对不上」或「同高的方块之间有黑缝」，而这类偏差
// 肉眼很难归因到某一行代码，只能靠共用一份实现来根除。
//
// 这一层不含任何"某个场景长什么样"的知识：地形怎么长在各场景的世界文件里。

import { Color, InstancedMesh, type InstancedMesh as InstancedMeshType, Matrix4, Quaternion, Vector3 } from "three";
import type { Material } from "three";
import { MATERIALS } from "../voxel/materials";
import type { MaterialId } from "../voxel/types";
import { chamferBox } from "./roundedBox";

/** 倒角半径占边长的比例（§4.3：6% ~ 9%） */
export const BEVEL = 0.075;

/**
 * 倒角补偿系数。
 *
 * 直接把边长 1 的倒角方块并排摆，两个相邻方块之间会留下一道 2×倒角 宽的 V 形沟——
 * 近景一格 77 像素时那是 12 像素的黑缝，整片地面读成贴了瓷砖的墙，
 * 而 C 版参考图上**同高的相邻格子之间是连续平面**，倒角只在真正有高差的台阶处露出来。
 *
 * 解法不是把倒角调小（调小就没有棱高光了），是把方块**横向放大到倒角刚好被邻居吃掉**：
 * 令放大后的平顶宽度恰好等于格距，即 `s(0.5 − b) = 0.5` → `s = 1/(1 − 2b)`。
 * 此时 A 的平顶右缘与 B 的平顶左缘正好接上（不重叠，因此不会 z-fighting），
 * 而两者的倒角面互相插进对方肚子里、被平顶盖住。
 * 同高 → 连续平面；有高差 → 高的那块露出倒角亮边与侧面。正是要的效果。
 *
 * 纵向另算：要让平顶精确落在 `top`，中心必须放在 `top − sy(0.5 − b)`，
 * 且 `sy = 深度/(1 − b)` 才能让方块底面正好落在 `top − 深度`。
 *
 * **推论：倒角带的宽度随柱子的深度等比放大。** 一根 40 单位深的柱子会得到
 * 3 单位的倒角带，侧面上那道亮边宽得像一条高光条。所以很深的体量要切段——
 * 而切段的段高同时表达了别的东西：city.ts 按 2 格（一层楼）切，
 * 段与段之间那道倒角亮边就是楼板线，一举两得。
 */
export const BOX_XZ = 1 / (1 - 2 * BEVEL);
export const BOX_Y = 1 / (1 - BEVEL);
/** 平顶相对方块中心的高度，用来反推中心位置 */
export const TOP_OFFSET = 0.5 - BEVEL;

/**
 * 一个体素柱：平顶落在 `y`，向下延伸 `depth`。
 *
 * 为什么是"柱"而不是"方块"：地形里被完全包围的方块永远看不见（§5.3），
 * 一列只需要一个实例，高度取"盖住与最矮邻居的高差"就够。
 * 这条规则让实例数与**可见表面积**成正比而不是与体积成正比。
 */
export interface Voxel {
  x: number;
  y: number;
  z: number;
  /** 柱体高度，向下延伸 */
  depth: number;
  material: MaterialId;
  /** 环境遮蔽系数，1 为不遮蔽。乘在反照率上 */
  ao: number;
  /** 横向格宽。缺省 1，远景的粗颗粒给 2 / 3 / 4 */
  step?: number;
}

/** WebGL 路径的反照率。缺省回退到 SVG 路径那份，见 voxel/types.ts 的 albedo3d */
export function albedoOf(id: MaterialId): string {
  const spec = MATERIALS[id];
  return spec.albedo3d ?? spec.albedo;
}

/**
 * 固定 seed 的哈希，返回 0 ~ 1。
 *
 * 必须用**哈希**而不是两道高频正弦。正弦看着随机，但采样点是整数格，
 * 于是 sin(1.73x) 这类项会以约 3.6 格为周期规律地对齐，细节立刻排成棋盘格——
 * 实机图上那片"白瓷砖"就是这么来的，远看比连成一条直边还假。
 * 哈希没有周期，同一个 (x, z) 又永远给同一个值，因此截图仍逐像素可重现。
 */
export function hash2(x: number, z: number): number {
  const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * 双线性插值的值噪声，特征尺度 `scale` 格，返回 0 ~ 1。
 *
 * 三种做法都试过，只有这一种能用（阶段 2R 在白沫上验过）：
 *   - 逐格哈希 → 椒盐噪点，细节像撒了盐；
 *   - 按 2×2 取整再哈希 → 大块棋盘格，在宽阔的平顶上一眼就看出是网格；
 *   - 双线性插值的值噪声 → 有机的斑块，边缘参差，正是 C 版那种碎法。
 * 它同样只依赖坐标，因此截图仍逐像素可重现。
 */
export function valueNoise(x: number, z: number, scale: number): number {
  const fx = x / scale;
  const fz = z / scale;
  const xi = Math.floor(fx);
  const zi = Math.floor(fz);
  const xf = fx - xi;
  const zf = fz - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi);
  const b = hash2(xi + 1, zi);
  const c = hash2(xi, zi + 1);
  const d = hash2(xi + 1, zi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/** 两个八度的值噪声。地形轮廓要它，单个八度太"圆"，读不出岩层的碎 */
export function ridgeNoise(x: number, z: number, scale: number): number {
  return valueNoise(x, z, scale) * 0.67 + valueNoise(x + 137, z - 91, scale * 0.42) * 0.33;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export { clamp01 };

/** 三次平滑的区间映射：`edge0` 处 0、`edge1` 处 1 */
export function smoothstep(edge0: number, edge1: number, v: number): number {
  const u = clamp01((v - edge0) / (edge1 - edge0 || 1));
  return u * u * (3 - 2 * u);
}

// ---------------------------------------------------------------------------
// 实例写入
// ---------------------------------------------------------------------------

// 复用同一批临时对象。逐帧动效每帧要写上万个实例，这里每个 new 都会变成垃圾
const matrix = new Matrix4();
const pos = new Vector3();
const scale = new Vector3();
// 必须是真的 Quaternion 实例：Matrix4.compose 读的是内部字段 _x/_y/_z/_w，
// 传字面量 { x, y, z, w } 会让整个矩阵变成 NaN，画面上什么都不出现
const quat = new Quaternion();
const color = new Color();

/**
 * 把一个体素柱写进实例缓冲的第 `index` 位。
 *
 * 纵向的两处换算（`BOX_Y` 与 `TOP_OFFSET`）是倒角补偿的一半，见上面的长注释：
 * 少了它们，方块的平顶不落在 `y` 上，一整片地面会整体下沉半个倒角。
 */
export function writeVoxel(mesh: InstancedMeshType, index: number, v: Voxel, tint = 1): void {
  const step = v.step ?? 1;
  const sy = v.depth * BOX_Y;
  scale.set(step * BOX_XZ, sy, step * BOX_XZ);
  pos.set(v.x, v.y - sy * TOP_OFFSET, v.z);
  matrix.compose(pos, quat, scale);
  mesh.setMatrixAt(index, matrix);
  color.set(albedoOf(v.material)).multiplyScalar(v.ao * tint);
  mesh.setColorAt(index, color);
}

export interface MeshOptions {
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** 逐格微色差幅度。去掉"整片纯色"的塑料感，默认 0.05 */
  jitter?: number;
  /** 自定义逐格微色差。给了就不用 jitter 那条哈希 */
  tintOf?: (v: Voxel) => number;
}

/**
 * 把一批体素柱装进一个 InstancedMesh。
 *
 * **分 mesh 的依据是投影属性而不是材质**（§9）：逐实例颜色本来就能表达材质，
 * 真正必须分开的只有 `castShadow` 不同的那一刀。按材质分会白白多出七八个 draw call，
 * 阶段 2R 就是这么把 draw call 从 12 降到 4 的。
 */
export function buildVoxelMesh(
  voxels: readonly Voxel[],
  material: Material,
  opts: MeshOptions = {},
): InstancedMeshType {
  const mesh = new InstancedMesh(chamferBox(BEVEL), material, Math.max(1, voxels.length));
  mesh.castShadow = opts.castShadow ?? false;
  mesh.receiveShadow = opts.receiveShadow ?? false;
  const amp = opts.jitter ?? 0.05;
  const tintOf = opts.tintOf ?? ((v: Voxel) => 1 + amp * (hash2(v.x * 1.7, v.z * 2.3 + v.y) - 0.5) * 2);
  for (let i = 0; i < voxels.length; i++) {
    writeVoxel(mesh, i, voxels[i], tintOf(voxels[i]));
  }
  mesh.count = voxels.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}
