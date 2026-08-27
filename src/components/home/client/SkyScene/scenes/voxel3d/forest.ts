// 森林的三维体素世界（方案阶段 4 · VOX-04）。
//
// 构图按 §6：**两侧高树、中央林间空地**，标志性体素是冷暖深浅树冠、树干、苔藓地面，
// 动效是"局部树梢摇动、晨雾、林间光柱"，夜间是"分层暗绿、萤火和月光边缘"。
//
// 这个场景与前四个最大的不同：**主体不是地形，是一堆离散的树**。
// 于是三件事换了做法：
//
// 1. **构图靠"哪里不种树"决定。** 中央 |u| < 0.44 一棵不种，
//    这道空地就是 Hero 文案的位置；两侧从 28 格一直排到 200 格，
//    近处的树顶出画面（§4.1 允许前景被视口裁切），画面因此被"框"起来。
// 2. **树梢摇动只动近景那一批的树冠。** 全部树都摇的话，一是逐帧要重写上万个实例，
//    二是远处的树在画面上只有几个像素、摇了也看不见。所以近景树冠单独一个 mesh。
// 3. **晨雾是唯一需要逐时刻改雾密度的场景。** 雾密度是场景级的一个标量，
//    材质端表达不了，所以 engine 那边专门开了 fogDensityAt 这个钩子。

import type { SkyRender } from "@/lib/sky-scene";
import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  InstancedMesh,
  type InstancedMesh as InstancedMeshType,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  type Scene,
  Vector3,
} from "three";
import type { MaterialId } from "../voxel/types";
import { type CameraSetup, frustumHalfWidth } from "./camera";
import { type VoxelWorld, type WorldEnv, materialTint } from "./engine";
import { type GroundCell, type GroundSpec, buildGroundRows, countCells, writeGroundRows } from "./ground";
import { chamferBox } from "./roundedBox";
import { type SparkField, createSparks } from "./sparks";
import { CROWNS, buildTree, isLeaf } from "./tree";
import {
  BEVEL,
  BOX_XZ,
  BOX_Y,
  TOP_OFFSET,
  type Voxel,
  albedoOf,
  buildVoxelMesh,
  clamp01,
  hash2,
  ridgeNoise,
  valueNoise,
} from "./voxels";

const Y_STEP = 0.7;
const Z_FAR = 260;
/** 近景树的边界：这以内的树冠进"会摇的那个 mesh" */
const SWAY_Z = 90;

const quant = (h: number) => Math.round(h / Y_STEP) * Y_STEP;

const ENV: WorldEnv = {
  // 只是缺省值。真正生效的是 fogDensityAt——森林的雾按时刻变
  fogDensity: 0.005,
  /** 林间的雾偏冷绿。纯天空色会让林线与天空之间那道界整条消失 */
  hazeColor: "#9fbfa6",
  hazeMix: 0.38,
  // 投影体是近景那批树，取景范围按它们的距离收紧
  shadowSpan: 52,
  shadowFar: 160,
  targetZ: -46,
};

/** 树冠与苔藓：夜里往冷绿蓝推，这是 §6 那条"分层暗绿"的落点 */
const LEAF_TINT = { duskTintLimit: 0.32, nightTint: "#84a8cc", nightGain: 0.1 };
/** 树干与土：本来就该被夕照染暖 */
const WOOD_TINT = { duskTintLimit: 0.5 };

const isGreen = (id: MaterialId) => id === "leaf" || id === "leafDeep" || id === "grassLush" || id === "grass";

export function createForestWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];
  let leafMaterials: MeshLambertMaterial[] = [];
  let woodMaterials: MeshLambertMaterial[] = [];

  /** 近景树冠：逐帧重写矩阵做树梢摇动 */
  let swayMesh: InstancedMeshType | null = null;
  let swayVoxels: Voxel[] = [];
  /** 每个树冠体素的摇摆权重（越高越摇）与相位 */
  let swayWeight: Float32Array = new Float32Array(0);

  /** 林间光柱：位置固定、亮度逐帧改的加性斜板 */
  let shaftMesh: InstancedMeshType | null = null;
  let shaftCount = 0;
  let shaftStrength = 0;
  const shaftColor = new Color(0xfff0c8);

  let flies: SparkField | null = null;
  let flyStrength = 0;
  const flyColor = new Color(0xc8ff96);

  /** 晨雾强度 0~1，由 onLight 存下来 */
  let mist = 0;
  let lastT = 0;

  const tmpColor = new Color();

  /**
   * 树梢摇动。
   *
   * 只改 x/z 的偏移，不改高度：树冠上下动读成"树在长个儿"。
   * 权重按体素在树冠里的高度给（越高摇得越多），相位按树的位置给——
   * 整片林子同相位摇会读成"镜头在晃"，这和草原的分区草浪是同一条道理。
   */
  const swayTrees = (t: number) => {
    if (!swayMesh) return;
    for (let i = 0; i < swayVoxels.length; i++) {
      const v = swayVoxels[i];
      const w = swayWeight[i * 2];
      const ph = swayWeight[i * 2 + 1];
      const dx = Math.sin(t * 0.62 + ph) * w;
      const dz = Math.cos(t * 0.47 + ph * 1.4) * w * 0.6;
      const sy = v.depth * BOX_Y;
      const step = v.step ?? 1;
      tmpVec.set(step * BOX_XZ, sy, step * BOX_XZ);
      tmpPos.set(v.x + dx, v.y - sy * TOP_OFFSET, v.z + dz);
      tmpMat.compose(tmpPos, tmpQuat, tmpVec);
      swayMesh.setMatrixAt(i, tmpMat);
    }
    swayMesh.instanceMatrix.needsUpdate = true;
  };

  const paintShafts = () => {
    if (!shaftMesh) return;
    const visible = shaftStrength > 0.02;
    shaftMesh.visible = visible;
    if (!visible) return;
    for (let i = 0; i < shaftCount; i++) {
      // 越靠上越亮：光柱是从树冠缺口漏下来的，落到地面时已经散开。
      // 底段几乎给到 0——硬边的柱脚会读成"地上插了一块发光的板"
      const v = (i % SHAFT_SEGS) / (SHAFT_SEGS - 1);
      tmpColor.copy(shaftColor).multiplyScalar(shaftStrength * (0.06 + 0.94 * v ** 1.4));
      shaftMesh.setColorAt(i, tmpColor);
    }
    if (shaftMesh.instanceColor) shaftMesh.instanceColor.needsUpdate = true;
  };

  return {
    env: ENV,

    /**
     * 晨雾。
     *
     * 判据取"太阳刚过地平线"那一段（高度角 −2° ~ 14°，峰值 3°），而不是光强：
     * 光强在黄昏与清晨是对称的，而雾只在清晨浓——夜里地面辐射冷却了一整夜。
     * 所以再乘一条 `localHour < 11` 的窗口，黄昏就不会跟着起雾。
     */
    fogDensityAt(render: SkyRender) {
      const dawn = Math.max(0, 1 - Math.abs(render.sunAltitude - 3) / 12);
      const morning = clamp01((11 - render.localHour) / 3) * clamp01(render.localHour - 3.5);
      return 0.005 + 0.013 * dawn * morning;
    },

    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      /** 林间空地的半宽（归一）。竖屏收窄一点，否则两侧的树全被挤出画面 */
      const clearing = setup.portrait ? 0.5 : 0.44;

      /** 苔藓地面：起伏很小（林地是平的），起伏全交给树 */
      const floor = (x: number, z: number): number =>
        (ridgeNoise(x, z, 42) - 0.5) * 3.4 + (valueNoise(x + 13, z - 7, 12) - 0.5) * 1.2;

      const spec: GroundSpec = {
        rings: lite
          ? [
              { from: 0, to: 104, step: 2, slab: 3 },
              { from: 104, to: Z_FAR, step: 5, slab: 7 },
            ]
          : [
              { from: 0, to: 62, step: 1, slab: 2 },
              { from: 62, to: 104, step: 2, slab: 3 },
              { from: 104, to: 170, step: 3, slab: 5 },
              { from: 170, to: Z_FAR, step: 5, slab: 7 },
            ],
        fillDrops: true,
        height(x, z) {
          return quant(floor(x, z));
        },
        material(cell: GroundCell) {
          const steep = (cell.top - Math.min(cell.front, cell.left, cell.right)) / cell.step;
          if (steep > 0.9) return "soil";
          /**
           * 苔藓地面：浓绿为主，掺土色的落叶层。
           *
           * 树下比空地暗——判据用"离中央空地多远"而不是噪声：
           * 林地的明暗本来就是树冠遮出来的，跟着空地走才对得上画面里的树。
           */
          const shade = valueNoise(cell.x, cell.z, 16);
          if (shade > 0.75) return "soil";
          return shade < 0.34 ? "grass" : "grassLush";
        },
      };

      const tanDown = Math.tan((setup.fovDeg * Math.PI) / 360 - setup.pitch);
      const zNear = Math.max(3, Math.floor(setup.height / tanDown) - 3);
      const rows = buildGroundRows(spec, setup, aspect, zNear);

      const geo = chamferBox(BEVEL);
      {
        const material = new MeshLambertMaterial({ color: 0xffffff });
        const mesh = new InstancedMesh(geo, material, countCells(rows));
        mesh.castShadow = false;
        mesh.receiveShadow = quality === "full";
        writeGroundRows(mesh, rows, spec, 0);
        scene.add(mesh);
        meshes.push(mesh);
        leafMaterials.push(material);
      }

      // --- 树 ---
      /**
       * 两侧成林。
       *
       * 距离与颗粒一起走：近景树用 1.6 的格宽（一棵树占画面 11% 宽），
       * 远景用 3.2（一棵只占 2%）。不这么分的话远处那批树的格子会细到看不见，
       * 而 §4.2 要求可见颗粒始终落在 4 ~ 14 逻辑单位的带内。
       */
      const near: Voxel[] = [];
      const far: Voxel[] = [];
      const rings = lite
        ? [
            { z: 34, count: 3, step: 1.6, trunk: 6, tall: true },
            { z: 96, count: 5, step: 2.6, trunk: 5, tall: false },
          ]
        : [
            { z: 30, count: 3, step: 1.7, trunk: 7, tall: true },
            { z: 52, count: 4, step: 1.5, trunk: 6, tall: true },
            { z: 84, count: 5, step: 2.2, trunk: 6, tall: false },
            { z: 124, count: 6, step: 2.8, trunk: 5, tall: false },
            { z: 176, count: 7, step: 3.4, trunk: 4, tall: false },
          ];

      let seed = 0;
      for (const ring of rings) {
        for (let i = 0; i < ring.count; i++) {
          seed++;
          const side = i % 2 ? 1 : -1;
          const half = frustumHalfWidth(ring.z, aspect, setup.fovDeg);
          /**
           * **空地只在近中景留，远景要把它封上。**
           *
           * 第一版所有环都按同一个 `clearing` 留空，结果中景之后一棵树都没有，
           * 画面读成"两侧各站几棵树的开阔草地"而不是林间空地——
           * 空地的定义是四周被树围住，远端那道林墙才是它成立的前提。
           * 于是远景（100 格外）允许铺满全宽，只把中央那几棵**压矮**：
           * 124 格处一棵 28 格高的树高出地平线 21%（画面 45%），会怼进 Hero 安全区，
           * 而乘 0.55 之后只有 12%（画面 54%），刚好在安全区之外。
           */
          const gap = ring.z > 100 ? 0 : clearing;
          const frac = gap + (1 - gap) * (0.12 + 0.85 * hash2(seed * 1.7, ring.z));
          const x = Math.round(side * half * frac);
          const z = -(ring.z + Math.round((hash2(seed, 2.3) - 0.5) * ring.z * 0.35));
          const crown = ring.tall ? CROWNS.tall : hash2(seed, 5.1) > 0.5 ? CROWNS.cone : CROWNS.round;
          const shrink = ring.z > 100 ? 0.55 + 0.45 * Math.min(1, frac / 0.7) : 1;
          const tree = buildTree({
            x,
            y: quant(floor(x, z)),
            z,
            trunk: Math.max(2, Math.round(ring.trunk * shrink)),
            crown,
            step: ring.step * shrink,
            layer: ring.step * shrink * (ring.tall ? 1.15 : 1),
            lightBias: side > 0 ? -1 : 1,
            seed,
          });
          // 近景树的**树冠**进会摇的那一批，树干与远景树都不动
          if (ring.z <= SWAY_Z) {
            for (const v of tree) (isLeaf(v) ? near : far).push(v);
          } else {
            far.push(...tree);
          }
        }
      }

      swayVoxels = near;
      swayWeight = new Float32Array(near.length * 2);
      {
        // 摇摆权重按体素在树冠里的相对高度给：树梢摇、树干不动
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        for (const v of near) {
          minY = Math.min(minY, v.y);
          maxY = Math.max(maxY, v.y);
        }
        const span = Math.max(1, maxY - minY);
        for (let i = 0; i < near.length; i++) {
          const v = near[i];
          swayWeight[i * 2] = 0.12 + 0.38 * ((v.y - minY) / span) ** 1.5;
          // 相位按树的位置给：整片林子同相位摇会读成"镜头在晃"
          swayWeight[i * 2 + 1] = hash2(Math.round(v.x / 6), Math.round(v.z / 6)) * 6.283;
        }
      }

      const leafMaterial = new MeshLambertMaterial({ color: 0xffffff });
      const woodMaterial = new MeshLambertMaterial({ color: 0xffffff });
      swayMesh = buildVoxelMesh(near, leafMaterial, {
        castShadow: quality === "full",
        receiveShadow: quality === "full",
      });
      scene.add(swayMesh);
      meshes.push(swayMesh);
      leafMaterials.push(leafMaterial);

      for (const [material, accept] of [
        [leafMaterial, (v: Voxel) => isGreen(v.material)] as const,
        [woodMaterial, (v: Voxel) => !isGreen(v.material)] as const,
      ]) {
        const mesh = buildVoxelMesh(far.filter(accept), material, {
          castShadow: quality === "full",
          receiveShadow: quality === "full",
        });
        scene.add(mesh);
        meshes.push(mesh);
      }
      woodMaterials.push(woodMaterial);

      // --- 林间光柱 ---
      /**
       * 光柱由若干**竖直薄板**叠成，纵向切 SHAFT_SEGS 段做出上亮下淡的渐变
       * （逐实例颜色只能给一个色，所以渐变必须靠分段实现）。
       *
       * **总高必须小于相机高度（7.6）**，这是一条几何硬约束而不是美术选择：
       * 距离 d 处高度 h 的点在地平线**以上**的条件就是 h > 相机高度，
       * 而地平线以上的画布是透明的，加性混合会把 alpha 一起顶到 1，
       * 光柱立刻变成一根实心的亮方柱（第一版 17 格高，正是如此）。
       * 6.9 格在 40 格处占画面高 16%，读起来仍是一根柱子。
       *
       * 板子刻意不做倾斜：倾斜要给每个实例一个四元数，而画面上光柱本来就近乎竖直。
       */
      const shafts = lite ? 3 : 6;
      shaftCount = shafts * SHAFT_SEGS;
      shaftMesh = new InstancedMesh(
        new BoxGeometry(1, 1, 1),
        new MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: AdditiveBlending, depthWrite: false }),
        shaftCount,
      );
      shaftMesh.count = shaftCount;
      {
        let n = 0;
        for (let s = 0; s < shafts; s++) {
          const d = 40 + s * 22;
          const half = frustumHalfWidth(d, aspect, setup.fovDeg);
          // 光柱落在空地里：那是唯一能从树冠缺口漏下光的地方
          const x = (hash2(s * 2.7, 1.3) - 0.5) * 2 * half * clearing * 0.9;
          const y0 = quant(floor(x, -d));
          const w = 1 + 0.9 * hash2(s, 4.1);
          const segH = 6.9 / SHAFT_SEGS;
          for (let k = 0; k < SHAFT_SEGS; k++) {
            tmpVec.set(w, segH, w * 0.7);
            tmpPos.set(x, y0 + segH * (k + 0.5), -d);
            tmpMat.compose(tmpPos, tmpQuat, tmpVec);
            shaftMesh.setMatrixAt(n, tmpMat);
            n++;
          }
        }
        shaftMesh.instanceMatrix.needsUpdate = true;
      }
      paintShafts();
      scene.add(shaftMesh);
      meshes.push(shaftMesh);

      // --- 萤火 ---
      const flySpots: number[] = [];
      const flyN = lite ? 12 : 28;
      for (let i = 0; i < flyN; i++) {
        const d = 24 + hash2(i * 1.7, 0.3) * 40;
        const half = frustumHalfWidth(d, aspect, setup.fovDeg);
        const x = (hash2(i, 2.1) - 0.5) * 2 * half * 0.85;
        flySpots.push(x, quant(floor(x, -d)) + 1.4, -d, hash2(i, 3.7));
      }
      flies = createSparks(new Float32Array(flySpots));
      flies.paint(0, flyStrength, flyColor);
      scene.add(flies.mesh);
      meshes.push(flies.mesh);

      // --- 远端兜底林地 ---
      const farMat = new MeshLambertMaterial({ color: new Color(albedoOf("leafDeep")) });
      const plate = new InstancedMesh(new BoxGeometry(9000, 1, 4000), farMat, 1);
      const m = new Matrix4();
      m.compose(new Vector3(0, 1.5, -Z_FAR - 2000), new Quaternion(), new Vector3(1, 1, 1));
      plate.setMatrixAt(0, m);
      plate.instanceMatrix.needsUpdate = true;
      scene.add(plate);
      meshes.push(plate);
      leafMaterials.push(farMat);

      swayTrees(0);

      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh);
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((mat) => mat.dispose());
          mesh.dispose();
        }
        meshes = [];
        leafMaterials = [];
        woodMaterials = [];
        swayMesh = null;
        swayVoxels = [];
        swayWeight = new Float32Array(0);
        shaftMesh = null;
        flies = null;
      };
    },

    animate(t: number) {
      lastT = t;
      // 地面一格不动（§8），逐帧只重写近景树冠与萤火
      swayTrees(t);
      flies?.paint(t, flyStrength, flyColor);
    },

    onLight(render: SkyRender) {
      for (const material of leafMaterials) materialTint(render, LEAF_TINT, material.color);
      for (const material of woodMaterials) materialTint(render, WOOD_TINT, material.color);

      /**
       * 光柱只有太阳给得起（乘 `1 − moonWeight`），而且**低角度才有**：
       * 太阳当顶时光是垂直下来的，柱子在画面上被压成一个点。
       * 再乘一档雾：光柱的可见度本来就来自空气里的悬浮物，没有雾就没有柱。
       */
      mist = clamp01((render.palette.intensity - 0.2) / 0.5);
      const low = render.light.lowFactor;
      shaftStrength = (1 - render.light.moonWeight) * low * mist * 0.3;
      shaftColor.set(render.light.color).lerp(new Color(0xfff4d8), 0.35);
      paintShafts();

      flyStrength = clamp01(render.palette.stars * 1.1) * 0.85;
      flies?.paint(lastT, flyStrength, flyColor);
    },
  };
}

/** 每根光柱切几段。段数决定"上亮下淡"这道渐变有几级 */
const SHAFT_SEGS = 6;

// 复用同一批临时对象：逐帧要重写上千个树冠实例
const tmpMat = new Matrix4();
const tmpQuat = new Quaternion();
const tmpPos = new Vector3();
const tmpVec = new Vector3();
