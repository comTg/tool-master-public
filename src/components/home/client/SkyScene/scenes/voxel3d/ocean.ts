// 大海的三维体素世界（方案阶段 2R · VOX-02R）。
//
// 和 SVG 版最大的不同：这里没有"深度行"这种为了模拟透视而发明的结构。
// 相机是真透视的，所以海面就老老实实是一张**水平高度场**——
// x/z 铺满视锥，y 是浪高。远近关系交给相机，空气透视交给雾。
//
// 复用的部分正是这次换渲染层的主张：波面函数的形状、岛屿的退台构造、
// 材质反照率与 duskTintLimit / nightFloor 钳制全部来自 scenes/voxel/，
// 一行没重写。换掉的只有"怎么把它画出来"。

import type { SkyRender } from "@/lib/sky-scene";
import {
  BoxGeometry,
  Color,
  InstancedMesh,
  type InstancedMesh as InstancedMeshType,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  type Scene,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { MATERIALS } from "../voxel/materials";
import type { MaterialId } from "../voxel/types";
import { type CameraSetup, frustumHalfWidth } from "./camera";
import type { VoxelWorld } from "./engine";

/**
 * 波面函数。与 SVG 版 VoxelWave 的形状同源，只是自变量换成了世界坐标 x/z——
 * 那一版的 t 是"屏幕上的深度"，这一版直接就是真实的深度，少一层换算。
 */
function wave(x: number, z: number): number {
  return (
    // 主浪：**z 系数必须远大于 x**。浪脊的方向垂直于 (kx, kz)，
    // z 主导才让浪脊横贯画面、一道道扑面而来。
    // 有一版反过来给了 x 主导，浪脊全变成从近到远的沟壑，读起来像犁过的地。
    // 留一点 x 分量是为了让浪脊略微倾斜，不至于像一排栅栏。
    (Math.sin(x * 0.045 + z * 0.155) +
      // 横向包络：让同一道浪脊沿着自己也有高低起伏，浪才是**隆起的丘**而不是等高长条。
      // 权重给到 0.75、波长收到 35 格，是对着 C 版参考图里"一道浪中间高两边矮"调出来的
      Math.sin(x * 0.18 + z * 0.03 + 4.1) * 0.75 +
      Math.sin(x * 0.09 - z * 0.262 + 1.7) * 0.26 +
      // 一道短波，振幅只有半格，把台阶打散，免得一眼看出是正弦生成的
      Math.sin(x * 0.5 + z * 0.42 + 2.4) * 0.08) /
    2.09
  );
}

/**
 * 浪幅（格）。整数量化是体素感的来源，不量化就是一张起伏的布。
 *
 * 浪幅与波长之间有一条硬约束，是这个场景最容易踩的坑：
 * 正弦的最大斜率是 2πA/λ，而相邻格子间距为 1，所以要让浪读成**平滑的隆起**
 * 而不是一根根孤立的柱子，必须满足 λ ≥ 2πA。
 * 有一版把波长缩到 15、浪幅留 5，斜率到了 2，海面立刻变成一片钉板。
 * 现在主波长约 41 格、浪幅 6 格，斜率 0.92，刚好每格最多差一阶。
 */
const WAVE_AMP = 6;

/** 网格近端/远端。远端之外由雾接管，再远画了也是几个像素 */
const Z_FAR = 168;

/** 倒角半径占边长的比例（§4.3：6% ~ 9%） */
const BEVEL = 0.075;

function heightAt(x: number, z: number): number {
  const s = (wave(x, z) + 1) / 2;
  /**
   * 幂次决定浪谷与浪尖的比例。
   *   1.15（前一版）：中间档太多，海面读成一片密集的小起伏，没有"大浪"；
   *   1.6 配小振幅（更早那版）：中间档几乎不出现，浪脊碎成一颗颗孤立的方块。
   * 振幅拉到 8 格之后 1.5 是合适的：浪谷压到 0~1，浪尖 6~8，
   * 落差够大才有 C 版那种带斜坡的隆起。
   */
  return Math.round(WAVE_AMP * s ** 1.35);
}

/**
 * 浪冠。C 版参考图里白沫是**沿浪脊连成一条带**的，不是零散的碎块——
 * SVG 那版为了防止白沫糊成一大块加过高频打断，三维下不需要：
 * 浪脊本来就窄，白沫自然就是一条带。
 */
function isCrest(x: number, z: number): boolean {
  return (wave(x, z) + 1) / 2 > 0.79;
}

interface Instance {
  x: number;
  z: number;
  /** 顶面高度 */
  top: number;
  /** 柱体高度（只需盖住与最矮邻居的高差） */
  depth: number;
  material: MaterialId;
  /** 环境遮蔽系数 0~1，1 为不遮蔽 */
  ao: number;
}

/**
 * 铺一张覆盖视锥的水面高度场。
 *
 * 只铺视锥内的格子：矩形铺满的话，远端两侧有大半在画面外，
 * 白算两三万个实例。梯形一铺就砍掉一半还多。
 */
function buildWater(aspect: number, nearWater: number, fovDeg: number, lite: boolean): Instance[] {
  const step = lite ? 2 : 1;
  const zNear = Math.max(4, Math.floor(nearWater) - 6);
  const out: Instance[] = [];

  // 先算一遍高度，AO 与柱体深度都要看邻居
  const rows: { z: number; x0: number; h: number[] }[] = [];
  for (let z = zNear; z <= Z_FAR; z += step) {
    const half = frustumHalfWidth(z, aspect, fovDeg) + 6;
    const x0 = -Math.ceil(half / step) * step;
    const h: number[] = [];
    for (let x = x0; x <= -x0; x += step) h.push(heightAt(x, -z));
    rows.push({ z, x0, h });
  }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let i = 0; i < row.h.length; i++) {
      const x = row.x0 + i * step;
      const top = row.h[i];

      // 四邻的高度。越界当作同高，避免边缘凭空长出一圈台阶
      const left = i > 0 ? row.h[i - 1] : top;
      const right = i < row.h.length - 1 ? row.h[i + 1] : top;
      const front = pick(rows[r - 1], x, step, top);
      const back = pick(rows[r + 1], x, step, top);

      const lowest = Math.min(left, right, front, back);
      // 柱体只需盖住与最矮邻居的高差，多画的部分永远看不见，
      // 却会把倒角在 y 方向拉变形——这是不让柱体一路填到海底的原因
      const depth = Math.max(1, top - lowest + 1);

      // 方块世界的 AO 只取决于邻居：被高邻居围得越多越暗。比 SSAO 便宜且更干净
      const taller = (left > top ? 1 : 0) + (right > top ? 1 : 0) + (front > top ? 1 : 0) + (back > top ? 1 : 0);
      const ao = 1 - 0.1 * taller;

      /**
       * 水色按**坡向**分档，不只按高度。
       *
       * C 版参考图里那片显眼的青绿不是"浅水"，是**迎面坡**——浪朝相机这一侧的
       * 斜面把天光反射回来，所以最亮。只按高度分档会让整片海读成一张等高线图，
       * 少掉浪的体积感。
       */
      const nearer = pick(rows[r - 1], x, step, top);
      const facing = top - nearer;
      const crest = top >= WAVE_AMP - 1 && isCrest(x, -row.z);
      const material: MaterialId = crest
        ? "foam"
        : facing >= 1 || top >= WAVE_AMP - 2
          ? "waterShallow"
          : top <= 2
            ? "waterDeep"
            : "water";

      out.push({ x, z: -row.z, top, depth, material, ao });
    }
  }
  return out;
}

function pick(row: { z: number; x0: number; h: number[] } | undefined, x: number, step: number, fallback: number) {
  if (!row) return fallback;
  const i = Math.round((x - row.x0) / step);
  return i >= 0 && i < row.h.length ? row.h[i] : fallback;
}

/**
 * 一座岛。三维下它是个真正的土堆：x/z 两个方向都退台，
 * 而不是 SVG 那版只有横剖面的挡板。
 */
function buildIsland(cx: number, cz: number, side: 1 | -1, lite: boolean): Instance[] {
  const out: Instance[] = [];
  const radius = 11;
  const trees: { x: number; z: number; top: number }[] = [];

  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      // 用切比雪夫距离而不是欧氏：方块世界里方的轮廓比圆的更对味
      const d = Math.max(Math.abs(dx), Math.abs(dz));
      if (d > radius) continue;
      // 退台：越靠中心越高。加一点确定性起伏，避免读成一座金字塔
      const tier = 7 - Math.min(7, Math.floor(d / 1.8));
      const wobble = Math.sin(dx * 0.9 + dz * 1.3) * 0.5 + Math.sin(dx * 1.7 - dz * 0.6) * 0.35;
      // +4 是吃水线：浪尖能到 6 格，岛基低于它就会被浪吞掉，只剩树冠浮在水上
      const top = Math.max(0, Math.round(tier + wobble)) + 4;
      if (top <= 4 && d >= radius - 1) continue;

      const material: MaterialId = top >= 9 ? "grass" : top >= 8 ? "soil" : top >= 6 ? "sand" : "rock";
      out.push({
        x: cx + dx * side,
        z: cz + dz,
        top,
        depth: Math.max(2, top),
        material,
        ao: 1 - 0.05 * Math.max(0, 3 - d),
      });

      if (top >= 10 && Math.abs(dx) % 5 === 1 && Math.abs(dz) % 5 === 2)
        trees.push({ x: cx + dx * side, z: cz + dz, top });
    }
  }

  // 树：一段树干加一顶两层树冠。lite 档只留两棵
  for (const t of trees.slice(0, lite ? 2 : 3)) {
    for (let i = 0; i < 3; i++) out.push({ x: t.x, z: t.z, top: t.top + 1 + i, depth: 1, material: "wood", ao: 1 });
    const crownY = t.top + 4;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        out.push({
          x: t.x + dx,
          z: t.z + dz,
          top: crownY,
          depth: 1,
          material: "leaf",
          ao: 1 - 0.06 * (2 - Math.abs(dx) - Math.abs(dz) + 2),
        });
        if (Math.abs(dx) + Math.abs(dz) <= 1) {
          out.push({ x: t.x + dx, z: t.z + dz, top: crownY + 1, depth: 1, material: "leafDeep", ao: 1 });
        }
      }
    }
  }

  return out;
}

export function createOceanWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];

  return {
    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      const water = buildWater(aspect, setup.nearWater, setup.fovDeg, lite);
      const islandZ = -Math.round(setup.nearWater * 2.8);
      const edge = frustumHalfWidth(Math.abs(islandZ), aspect, setup.fovDeg);
      const islands = [...buildIsland(-(edge - 13), islandZ, 1, lite), ...buildIsland(edge - 13, islandZ, -1, lite)];
      const all = [...water, ...islands];

      // 按材质分组：一种材质一个 InstancedMesh，也就是一个 draw call（§9 ≤ 8 个）
      const byMaterial = new Map<MaterialId, Instance[]>();
      for (const inst of all) {
        const list = byMaterial.get(inst.material) ?? [];
        list.push(inst);
        byMaterial.set(inst.material, list);
      }

      const geo = new RoundedBoxGeometry(1, 1, 1, 2, BEVEL);
      const matrix = new Matrix4();
      const pos = new Vector3();
      const scale = new Vector3();
      // 必须是真的 Quaternion 实例：Matrix4.compose 读的是内部字段 _x/_y/_z/_w，
      // 传字面量 { x, y, z, w } 会让整个矩阵变成 NaN，画面上什么都不出现
      const quat = new Quaternion();
      const color = new Color();

      for (const [id, list] of byMaterial) {
        const spec = MATERIALS[id];
        const material = new MeshLambertMaterial({ color: 0xffffff });
        const mesh = new InstancedMesh(geo, material, list.length);
        /**
         * **只有陆地投影，水面不投影。**
         *
         * 一次阴影重烘等于把所有 castShadow 的实例在深度图上再画一遍。
         * 海面有一万五千个实例，全丢进去一次要 100ms——实测每次拖拽的起止各卡一下，
         * 正好撞穿 §9 的 32ms 线。而海面自投影的效果本来就已经由逐实例 AO 表达了，
         * 真正需要投影的只有岛和树落在水上的那一片。
         */
        mesh.castShadow = quality === "full" && !id.startsWith("water") && id !== "foam";
        mesh.receiveShadow = quality === "full";

        for (let i = 0; i < list.length; i++) {
          const inst = list[i];
          scale.set(1, inst.depth, 1);
          pos.set(inst.x, inst.top - inst.depth / 2, inst.z);
          matrix.compose(pos, quat, scale);
          mesh.setMatrixAt(i, matrix);

          // 固定 seed 的微色差：同一片水里逐格差一点点，去掉"整片纯色"的塑料感
          const jitter = 1 + 0.045 * Math.sin(inst.x * 12.9898 + inst.z * 78.233);
          color.set(spec.albedo).multiplyScalar(inst.ao * jitter);
          mesh.setColorAt(i, color);
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        scene.add(mesh);
        meshes.push(mesh);
      }

      // 远端兜底：网格之外还有一大片海，用一块贴着水面的板子接住，交给雾淡出
      const farGeo = new BoxGeometry(2400, 2, 900);
      const farMat = new MeshLambertMaterial({ color: new Color(MATERIALS.waterDeep.albedo) });
      const far = new InstancedMesh(farGeo, farMat, 1);
      matrix.compose(pos.set(0, -1, -Z_FAR - 440), quat, scale.set(1, 1, 1));
      far.setMatrixAt(0, matrix);
      far.instanceMatrix.needsUpdate = true;
      scene.add(far);
      meshes.push(far);

      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh);
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => m.dispose());
          mesh.dispose();
        }
        meshes = [];
      };
    },

    onLight(_render: SkyRender) {
      // 阶段 2R 第一版先只把形体做对；月光波道等夜间效果随后补
    },
  };
}
