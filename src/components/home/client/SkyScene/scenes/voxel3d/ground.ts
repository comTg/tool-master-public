// 地面高度场的分环行引擎（方案 §4.2 / §5.3）。
//
// 八个场景里有六个的主体是"一张铺到地平线的地面"：海面、雪原、冰海、沙丘、
// 草原、云海。它们的差别只在**高度怎么算、每格该是什么材质**，
// 而"怎么把一张高度场铺进视锥、远处用多粗的格子、AO 怎么取、哪些行需要逐帧重写"
// 是同一套逻辑。阶段 2R 时这套逻辑长在 ocean.ts 里，雪山落地时原样需要，
// 于是按 §5.1 的约定抽到这里。
//
// 两条设计取舍值得记：
//
// 1. **只铺视锥内的格子**。矩形铺满的话远端两侧有大半在画面外，白算两三万个实例。
// 2. **分环**：同一环内格宽恒定，跨环翻倍——屏幕上的格子视角大小因此始终落在
//    2:1 的带内，而实例数是均匀铺满的三分之一。翻倍处确实有一道颗粒突变，
//    但它落在雾已经吃掉一半的地方，比"整片用大格"或"整片用小格"都划算。

import { Color, type InstancedMesh as InstancedMeshType, Matrix4, Quaternion, Vector3 } from "three";
import type { MaterialId } from "../voxel/types";
import { type CameraSetup, frustumHalfWidth } from "./camera";
import { BOX_XZ, BOX_Y, TOP_OFFSET, albedoOf, hash2 } from "./voxels";

export interface Ring {
  /** 该环的近端（含）与远端（不含），单位为格，正数表示离相机多远 */
  from: number;
  to: number;
  /** 格宽。远处用大格是唯一能把网格铺到地平线而不炸实例数的办法 */
  step: number;
  /** 柱体高度。只需盖住与最矮邻居的高差，多出来的部分永远看不见 */
  slab: number;
}

export interface GroundRow {
  /** 离相机的距离（正数）。世界坐标是 -z */
  z: number;
  step: number;
  slab: number;
  x0: number;
  /** 相位推进倍率，整行相同。0 表示这一行永不更新 */
  speed: number;
  /** 高度场采样结果（顶面高度） */
  h: Float32Array;
  /** 建场时算一次的逐格通道（岸线权重、植被密度这类不随时间变的量） */
  chan: Float32Array[];
}

/** 逐格材质判定的输入。`front` 更靠近相机，`back` 更远 */
export interface GroundCell {
  x: number;
  /** 世界 z（负数，越小越远） */
  z: number;
  top: number;
  left: number;
  right: number;
  /**
   * **`front` 是更近的那一行、`back` 是更远的那一行**。
   *
   * 这两个名字在阶段 2R 曾经写反过，后果不是"少一点效果"而是整条规则做的是相反的事：
   * "迎面坡提一档"提的是背坡，亮色全跑到了背面。写反了画面照样能看，只是永远对不上参考图。
   * 凡是依赖"朝向相机"的规则，都要先把这个方向验一遍。
   */
  front: number;
  back: number;
  step: number;
  /** 该格的通道值，顺序同 spec.channels */
  chan: number[];
  /** 有多少个邻居比自己高。AO 已按它算好，这里给出来供材质规则复用 */
  taller: number;
}

export interface GroundSpec {
  rings: readonly Ring[];
  /** 建场时算一次的逐格通道 */
  channels?: readonly ((x: number, z: number) => number)[];
  /** 顶面高度。`t` 为秒，`speed` 为该行的相位推进倍率 */
  height(x: number, z: number, t: number, speed: number, chan: number[]): number;
  material(cell: GroundCell): MaterialId;
  /** 每个更高的邻居扣多少亮度。方块世界的 AO 只取决于邻居，比 SSAO 便宜且更干净 */
  aoStep?: number;
  /** 逐格微色差幅度，去掉"整片纯色"的塑料感 */
  jitter?: number;
  /**
   * 让柱体高度自动盖住与最矮邻居的高差（§5.3）。
   *
   * 平坦的地面（海面、雪原）用不着：起伏比 `slab` 小，固定高度就够，
   * 而固定高度让倒角带的宽度在整片地面上完全一致。
   * 山体不行——一格之间能落差五六个单位，固定 `slab` 会在陡坡上露出一条透到天空的缝。
   * 打开之后陡坡处的柱子被拉长，倒角带也跟着变宽，但那正好落在崖壁的棱上，
   * 读起来是崖顶的一道亮边，不是穿帮。
   */
  fillDrops?: boolean;
}

// 复用同一批临时对象：逐帧动效每帧要写上万个实例
const matrix = new Matrix4();
const pos = new Vector3();
const scale = new Vector3();
const quat = new Quaternion();
const color = new Color();

/**
 * 铺一张覆盖视锥的地面。
 *
 * @param zNear 近端起点。注意它通常**不是**"画面底边打到地面的距离"：
 *   起伏高出基准面的部分在底边射线之上，比底边更近的浪/丘照样入画。
 *   少推这一段，画面最下缘会缺一条，露出兜底渐变。
 */
export function buildGroundRows(spec: GroundSpec, setup: CameraSetup, aspect: number, zNear: number): GroundRow[] {
  const out: GroundRow[] = [];
  for (const ring of spec.rings) {
    for (let z = Math.max(ring.from, zNear); z < ring.to; z += ring.step) {
      const half = frustumHalfWidth(z, aspect, setup.fovDeg) + 2 * ring.step;
      const x0 = -Math.ceil(half / ring.step) * ring.step;
      const count = Math.floor((-x0 * 2) / ring.step) + 1;
      const chan = (spec.channels ?? []).map((fn) => {
        const arr = new Float32Array(count);
        for (let i = 0; i < count; i++) arr[i] = fn(x0 + i * ring.step, -z);
        return arr;
      });
      out.push({
        z,
        step: ring.step,
        slab: ring.slab,
        x0,
        speed: ringSpeed(z),
        h: new Float32Array(count),
        chan,
      });
    }
  }
  return out;
}

/**
 * 相位推进倍率随距离衰减到 0。
 *
 * 为什么要衰减而不是整片一起动：逐帧重写实例矩阵的开销与实例数成正比，
 * 而远端的地面已经被透视压进地平线下方几个百分点的一条带子里，动不动肉眼分辨不出。
 * 衰减到 0 之后远端整块可以只算一次、永不更新，而且**衰减是连续的**，
 * 近静交界处高度天然对齐，不会露出一道台阶。
 */
export const MOTION_FULL = 40;
export const MOTION_NONE = 62;

export function ringSpeed(z: number): number {
  const d = Math.abs(z);
  if (d <= MOTION_FULL) return 1;
  if (d >= MOTION_NONE) return 0;
  const u = (d - MOTION_FULL) / (MOTION_NONE - MOTION_FULL);
  return 1 - u * u * (3 - 2 * u);
}

export function countCells(rows: readonly GroundRow[]): number {
  let n = 0;
  for (const row of rows) n += row.h.length;
  return n;
}

function pick(row: GroundRow | undefined, x: number, fallback: number): number {
  if (!row) return fallback;
  const i = Math.round((x - row.x0) / row.step);
  return i >= 0 && i < row.h.length ? row.h[i] : fallback;
}

/** 按行采样高度。独立一趟是为了让下一趟能拿到前后行的高度算 AO 与迎面坡 */
function sampleRows(rows: readonly GroundRow[], spec: GroundSpec, t: number): void {
  const chan: number[] = [];
  for (const row of rows) {
    for (let i = 0; i < row.h.length; i++) {
      const x = row.x0 + i * row.step;
      chan.length = row.chan.length;
      for (let c = 0; c < row.chan.length; c++) chan[c] = row.chan[c][i];
      row.h[i] = spec.height(x, -row.z, t, row.speed, chan);
    }
  }
}

/**
 * 把一批行写进实例缓冲。建场与逐帧动效走的是同一条路径——
 * 两条路径分开写过一版，结果是动起来的第一帧整片跳了半格。
 */
export interface WriteOptions {
  /** 逐格微色差的口径。缺省用 hash2(x·1.7, 距离·2.3) */
  tintOf?: (x: number, dist: number) => number;
  /**
   * 只写这些材质的格子。
   *
   * 用途只有一个：按**染色钳制类**分 mesh（见 engine.materialTint）。
   * 雪与岩的 duskTintLimit 差一倍多，而钳制是逐 mesh 的一个 uniform，
   * 所以同一张高度场要写进两个 mesh。
   */
  accept?: (id: MaterialId) => boolean;
  /** 高度已经采过样，别再采一遍。分两个 mesh 写同一批行时用 */
  presampled?: boolean;
}

export function writeGroundRows(
  mesh: InstancedMeshType,
  rows: readonly GroundRow[],
  spec: GroundSpec,
  t: number,
  opts: WriteOptions = {},
): void {
  const { tintOf, accept, presampled } = opts;
  if (!presampled) sampleRows(rows, spec, t);
  const aoStep = spec.aoStep ?? 0.045;
  const amp = spec.jitter ?? 0.055;
  const cell: GroundCell = {
    x: 0,
    z: 0,
    top: 0,
    left: 0,
    right: 0,
    front: 0,
    back: 0,
    step: 1,
    chan: [],
    taller: 0,
  };
  let n = 0;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    // rows 是从近往远铺的，所以前一项更近、后一项更远
    const prev = rows[r - 1];
    const next = rows[r + 1];
    for (let i = 0; i < row.h.length; i++) {
      const x = row.x0 + i * row.step;
      const top = row.h[i];
      const left = i > 0 ? row.h[i - 1] : top;
      const right = i < row.h.length - 1 ? row.h[i + 1] : top;
      const front = pick(prev, x, top);
      const back = pick(next, x, top);

      const taller = (left > top ? 1 : 0) + (right > top ? 1 : 0) + (back > top ? 1 : 0) + (front > top ? 1 : 0);
      cell.x = x;
      cell.z = -row.z;
      cell.top = top;
      cell.left = left;
      cell.right = right;
      cell.front = front;
      cell.back = back;
      cell.step = row.step;
      cell.taller = taller;
      cell.chan.length = row.chan.length;
      for (let c = 0; c < row.chan.length; c++) cell.chan[c] = row.chan[c][i];

      const id = spec.material(cell);
      if (accept && !accept(id)) continue;

      const slab = spec.fillDrops
        ? Math.max(row.slab, top - Math.min(left, right, front, back) + 0.5 * row.step)
        : row.slab;
      const sy = slab * BOX_Y;
      scale.set(row.step * BOX_XZ, sy, row.step * BOX_XZ);
      pos.set(x, top - sy * TOP_OFFSET, -row.z);
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(n, matrix);

      const tint = tintOf ? tintOf(x, row.z) : 1 + amp * (hash2(x * 1.7, row.z * 2.3) - 0.5) * 2;
      color.set(albedoOf(id)).multiplyScalar((1 - aoStep * taller) * tint);
      mesh.setColorAt(n, color);
      n++;
    }
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
