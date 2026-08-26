// 体素的投影、深度排序与贪心合并（方案 §4.3 / §5.2）。
//
// 纯函数模块：无 React、无 DOM、不读时间、不掷随机数（随机只走显式 seed）。
//
// 这里最关键的一条是 5.2 的「逐块渲染不可行」：按 4 ~ 14 单位颗粒铺满一片海面
// 约有两三千个格子，乘三个面就是上万个 DOM 节点，远超 1200 的预算。
// 所以主渲染路径是：网格 → 贪心合并同材质同朝向的连续面 → 每种材质每个面**一条** path。
// 合并后 d 字符串会很长，但那是字符串长度，不是节点数——这正是预算能守住的原因。

import type { CellRect, CellRun, CompiledField, Face, MaterialId, MergedFaces, VoxelField } from "./types";

/**
 * 深度向量：朝右上，x 与 y 分量相等（45° 伪等轴）。
 *
 * 默认取颗粒的一半。必须满足 depth ≤ grain，否则相邻列的侧面会互相穿插，
 * 下面那套「侧面 → 顶面 → 正面」的三趟绘制顺序就不再成立。
 */
export function depthOf(grain: number): number {
  return grain / 2;
}

const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

/** 正面：普通矩形 */
export function frontRectPath(x: number, y: number, w: number, h: number): string {
  return `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;
}

/** 顶面：从正面上边缘朝右上退深的平行四边形 */
export function topFacePath(x: number, y: number, w: number, d: number): string {
  return `M${n(x)} ${n(y)}L${n(x + d)} ${n(y - d)}H${n(x + w + d)}L${n(x + w)} ${n(y)}Z`;
}

/** 右侧面：从正面右边缘朝右上退深的平行四边形 */
export function sideFacePath(x: number, y: number, h: number, d: number): string {
  return `M${n(x)} ${n(y)}L${n(x + d)} ${n(y - d)}V${n(y + h - d)}L${n(x)} ${n(y + h)}Z`;
}

// ---------------------------------------------------------------------------
// 贪心合并
// ---------------------------------------------------------------------------

const at = (field: VoxelField, row: number, col: number): MaterialId | null =>
  row < 0 || row >= field.rows || col < 0 || col >= field.cols ? null : field.cells[row][col];

/**
 * 正面：二维贪心网格化。先往右吃满同材质的连续格，再整条往下吃能对齐的行。
 * 这是把 O(格子数) 个矩形压到几十个的主力。
 */
export function mergeFront(field: VoxelField): Map<MaterialId, CellRect[]> {
  const used: boolean[][] = Array.from({ length: field.rows }, () => new Array(field.cols).fill(false));
  const out = new Map<MaterialId, CellRect[]>();

  for (let row = 0; row < field.rows; row++) {
    for (let col = 0; col < field.cols; col++) {
      const material = field.cells[row][col];
      if (!material || used[row][col]) continue;

      let cols = 1;
      while (col + cols < field.cols && field.cells[row][col + cols] === material && !used[row][col + cols]) cols++;

      let rows = 1;
      outer: while (row + rows < field.rows) {
        for (let c = col; c < col + cols; c++) {
          if (field.cells[row + rows][c] !== material || used[row + rows][c]) break outer;
        }
        rows++;
      }

      for (let r = row; r < row + rows; r++) for (let c = col; c < col + cols; c++) used[r][c] = true;
      const list = out.get(material) ?? [];
      list.push({ col, row, cols, rows });
      out.set(material, list);
    }
  }
  return out;
}

/**
 * 顶面：只有「上方为空」的格子才有顶面，沿列方向合并成横条。
 * 不做二维合并——顶面本身就只有一格深，纵向没有可合并的东西。
 */
export function mergeTop(field: VoxelField): Map<MaterialId, CellRun[]> {
  const out = new Map<MaterialId, CellRun[]>();
  for (let row = 0; row < field.rows; row++) {
    let col = 0;
    while (col < field.cols) {
      const material = field.cells[row][col];
      if (!material || at(field, row - 1, col) !== null) {
        col++;
        continue;
      }
      let len = 1;
      while (
        col + len < field.cols &&
        field.cells[row][col + len] === material &&
        at(field, row - 1, col + len) === null
      )
        len++;
      const list = out.get(material) ?? [];
      list.push({ col, row, len });
      out.set(material, list);
      col += len;
    }
  }
  return out;
}

/** 右侧面：只有「右邻为空」的格子才有侧面，沿行方向合并成竖条 */
export function mergeSide(field: VoxelField): Map<MaterialId, CellRun[]> {
  const out = new Map<MaterialId, CellRun[]>();
  for (let col = 0; col < field.cols; col++) {
    let row = 0;
    while (row < field.rows) {
      const material = field.cells[row][col];
      if (!material || at(field, row, col + 1) !== null) {
        row++;
        continue;
      }
      let len = 1;
      while (
        row + len < field.rows &&
        field.cells[row + len][col] === material &&
        at(field, row + len, col + 1) === null
      )
        len++;
      const list = out.get(material) ?? [];
      list.push({ col, row, len });
      out.set(material, list);
      row += len;
    }
  }
  return out;
}

/**
 * 绘制顺序：**侧面 → 顶面 → 正面**，三趟，趟内材质顺序无所谓。
 *
 * 这个顺序不是拍脑袋的，是从深度向量推出来的（记列号 c，深度 d ≤ 颗粒 u）：
 *   - 列 c 的顶面朝右上探出 d，会伸进列 c+1 的横向范围。若 c+1 更高，
 *     那块探出部分应当被 c+1 的正面盖住 → 所有正面必须在所有顶面之后画。
 *   - 列 c 的侧面只在 c+1 更矮时才可见，且应被 c+1 的正面与顶面盖住
 *     → 侧面排在最前。
 *   - 同一列的顶面与正面不重叠，侧面与正面只共边，趟内无冲突。
 * 于是「按 y + depth 逐块排序」退化成三趟固定顺序，合并才有可能整体做。
 */
export const FACE_ORDER: readonly Face[] = ["side", "top", "front"];

/**
 * 把体素场编译成可直接渲染的清单。每个 (材质, 朝向) 组合产出**一条** path，
 * 外加顶面/侧面两条接缝线。
 *
 * @param depth 深度向量长度，缺省取颗粒的一半
 */
export function compileField(field: VoxelField, depth = depthOf(field.grain)): CompiledField {
  const u = field.grain;
  const x0 = field.originX;
  const y0 = field.originY;
  const faces: MergedFaces[] = [];
  const topSeams: string[] = [];
  const sideSeams: string[] = [];

  const push = (material: MaterialId, face: Face, d: string) => {
    if (d) faces.push({ material, face, d });
  };

  for (const [material, runs] of mergeSide(field)) {
    push(
      material,
      "side",
      runs.map((r) => sideFacePath(x0 + (r.col + 1) * u, y0 + r.row * u, r.len * u, depth)).join(""),
    );
    // 侧面沿行方向延伸，接缝就是每一格的下边界斜线
    for (const r of runs) {
      const x = x0 + (r.col + 1) * u;
      for (let k = 1; k < r.len; k++) {
        const y = y0 + (r.row + k) * u;
        sideSeams.push(`M${n(x)} ${n(y)}L${n(x + depth)} ${n(y - depth)}`);
      }
    }
  }

  for (const [material, runs] of mergeTop(field)) {
    push(material, "top", runs.map((r) => topFacePath(x0 + r.col * u, y0 + r.row * u, r.len * u, depth)).join(""));
    // 顶面沿列方向延伸，接缝就是每一格的列边界斜线。少了这条，一片等高的顶面
    // 会合并成一条没有格子的光带——正是「看起来只是更密的马赛克」的反面：一片糊
    for (const r of runs) {
      const y = y0 + r.row * u;
      for (let k = 1; k < r.len; k++) {
        const x = x0 + (r.col + k) * u;
        topSeams.push(`M${n(x)} ${n(y)}L${n(x + depth)} ${n(y - depth)}`);
      }
    }
  }

  for (const [material, rects] of mergeFront(field)) {
    push(
      material,
      "front",
      rects.map((r) => frontRectPath(x0 + r.col * u, y0 + r.row * u, r.cols * u, r.rows * u)).join(""),
    );
  }

  return {
    faces: faces.sort((a, b) => FACE_ORDER.indexOf(a.face) - FACE_ORDER.indexOf(b.face)),
    topSeamD: topSeams.join(""),
    sideSeamD: sideSeams.join(""),
  };
}

// ---------------------------------------------------------------------------
// 体素场的构造
// ---------------------------------------------------------------------------

/** 一列的材质分层，从顶往下 */
export interface ColumnLayer {
  material: MaterialId;
  /** 行数；Infinity 表示「一直填到底」 */
  rows: number;
}

/**
 * 由「每列的顶行 + 分层」生成体素场。地形、海面、云团都是这个形状：
 * 本质是一张高度图 + 竖直方向的材质分层。
 *
 * @param tops    每列的顶行行号（0 = 网格第一行）。负数会被夹到 0
 * @param layers  取列号返回该列的分层
 */
export function fieldFromColumns(
  grain: VoxelField["grain"],
  originX: number,
  originY: number,
  rows: number,
  tops: readonly number[],
  layers: (col: number) => readonly ColumnLayer[],
): VoxelField {
  const cols = tops.length;
  const cells: (MaterialId | null)[][] = Array.from({ length: rows }, () => new Array(cols).fill(null));

  for (let col = 0; col < cols; col++) {
    let row = Math.max(0, Math.round(tops[col]));
    for (const layer of layers(col)) {
      const end = layer.rows === Number.POSITIVE_INFINITY ? rows : Math.min(rows, row + layer.rows);
      for (; row < end; row++) cells[row][col] = layer.material;
      if (row >= rows) break;
    }
  }

  return { grain, originX, originY, cols, rows, cells };
}

// ---------------------------------------------------------------------------
// 固定 seed 的随机
// ---------------------------------------------------------------------------

/**
 * mulberry32。地形起伏、泡沫落点这类"看起来随机"的东西必须走它：
 * Math.random 会让服务端与客户端渲染出两份不同的地形，水合直接报错。
 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
