// 带倒角的单位立方体（方案 §4.3 / §5.1）。
//
// 为什么不用 three 自带的 RoundedBoxGeometry：它是把一个 N×N×N 细分的 BoxGeometry
// 顶点推到圆角面上做出来的，`segments=2` 时单个立方体就有 **900 个顶点**
// （6 面 × 25 格 × 2 三角 × 3 顶点，而且是 non-indexed）。海面两万个实例
// 就是一千八百万顶点，顶点着色器直接成为瓶颈——这是实测帧率上不去的主因。
//
// 而方块世界要的根本不是"圆角"，是**倒角**（chamfer）：每条棱切一刀，
// 切出来的窄面朝向两个相邻面的角平分线，于是它总能吃到一点别的面吃不到的光，
// 在画面上就是 C 版那道"每条棱都有一道亮边"。一刀切完只需要：
//
//   6 个面 × 4 顶点 + 12 条棱 × 4 顶点 + 8 个角 × 3 顶点 = 96 个顶点，44 个三角
//
// 比 RoundedBoxGeometry 少 9 倍，而近景放到最大也看不出"这是切角不是圆角"。

import { BufferAttribute, BufferGeometry } from "three";

/**
 * 生成边长为 1、倒角半径为 `bevel` 的立方体。
 *
 * @param bevel 倒角占边长的比例，§4.3 规定 6% ~ 9%。
 *   倒角必须有：它是"每条棱一道亮边"的唯一来源，去掉之后画面立刻塌回平面色块拼贴。
 */
export function chamferBox(bevel: number): BufferGeometry {
  const b = Math.min(0.45, Math.max(0.01, bevel));
  const a = 0.5 - b;

  const positions: number[] = [];
  const normals: number[] = [];

  /**
   * 压入一个三角形，顺带**自动纠正绕序**。
   *
   * 手写 44 个三角的绕序是纯体力活且极易错一两个，错了的那一面在 FrontSide 下
   * 直接消失，表现为方块上有个洞。这里用几何法向与目标法向的点积判断，
   * 反了就交换两个顶点——一次性把这类错误从代码里消掉。
   */
  const tri = (p0: number[], p1: number[], p2: number[], n: number[]) => {
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0];
    const vy = p2[1] - p0[1];
    const vz = p2[2] - p0[2];
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
    const order = flip ? [p0, p2, p1] : [p0, p1, p2];
    for (const p of order) {
      positions.push(p[0], p[1], p[2]);
      normals.push(n[0], n[1], n[2]);
    }
  };

  const quad = (p0: number[], p1: number[], p2: number[], p3: number[], n: number[]) => {
    tri(p0, p1, p2, n);
    tri(p0, p2, p3, n);
  };

  const norm = (v: number[]) => {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
  };

  /** 按轴装配坐标：`at(0, 0.5, a, -a)` → x=0.5、y=a、z=-a */
  const at = (axis: number, main: number, u: number, v: number): number[] => {
    const p = [0, 0, 0];
    p[axis] = main;
    p[(axis + 1) % 3] = u;
    p[(axis + 2) % 3] = v;
    return p;
  };

  // --- 6 个主面：向内缩 bevel 的正方形 ---
  for (let axis = 0; axis < 3; axis++) {
    for (const s of [1, -1]) {
      const n = [0, 0, 0];
      n[axis] = s;
      quad(at(axis, s * 0.5, -a, -a), at(axis, s * 0.5, a, -a), at(axis, s * 0.5, a, a), at(axis, s * 0.5, -a, a), n);
    }
  }

  // --- 12 条棱：每条棱一个窄长方形，法向是两个相邻面法向的角平分线 ---
  for (let axis = 0; axis < 3; axis++) {
    // 棱沿 axis 方向延伸，另外两轴各取一个符号
    const p = (axis + 1) % 3;
    const q = (axis + 2) % 3;
    for (const sp of [1, -1]) {
      for (const sq of [1, -1]) {
        const n = [0, 0, 0];
        n[p] = sp;
        n[q] = sq;
        const corner = (along: number, outP: boolean): number[] => {
          const v = [0, 0, 0];
          v[axis] = along;
          v[p] = sp * (outP ? 0.5 : a);
          v[q] = sq * (outP ? a : 0.5);
          return v;
        };
        quad(corner(-a, true), corner(a, true), corner(a, false), corner(-a, false), norm(n));
      }
    }
  }

  // --- 8 个角：切角后每个角剩一个三角面 ---
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      for (const sz of [1, -1]) {
        tri([sx * 0.5, sy * a, sz * a], [sx * a, sy * 0.5, sz * a], [sx * a, sy * a, sz * 0.5], norm([sx, sy, sz]));
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  return geo;
}
