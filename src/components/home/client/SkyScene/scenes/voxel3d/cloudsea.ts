// 云海的三维体素世界（方案阶段 5 · VOX-05）。
//
// 构图按 §6：**云顶占据下三分之一、山峰穿云**，标志性体素是多层云团、山峰亮棱、云隙，
// 动效是"各层云差速漂移、日出破云光"，夜间是"月光云顶和山峰轮廓光"。
//
// 三处这个场景独有的判断：
//
// 1. **云顶必须整片压在相机高度（7.6）以下。** 这不是美术选择：云顶一旦高过相机，
//    它就跑到地平线以上去了，"云海在脚下、山峰从云里穿出来"这个构图立刻散掉，
//    读成"天上飘着一层雾"。所以云面基准 3.4、起伏 ±2.6，顶到 6.0 为止。
// 2. **云隙要露出更暗的底。** 只把云面挖低是不够的——挖出来的坑底还是云的颜色，
//    读成"云面上按了几个凹坑"。所以云层之下垫一块深蓝板，隙里透出来的是它。
// 3. **差速漂移靠改采样坐标，不是移动网格。** 网格是固定机位下铺满视锥的，
//    整片平移会在边缘露出没铺到的地方；而把噪声的采样点按 `t × speed` 平移，
//    云的图案在原地流过去，边界一分不动。各行的 speed 不同，于是自带差速。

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
import {
  type GroundCell,
  type GroundRow,
  type GroundSpec,
  buildGroundRows,
  countCells,
  writeGroundRows,
} from "./ground";
import { chamferBox } from "./roundedBox";
import { BEVEL, albedoOf, clamp01, hash2, ridgeNoise, valueNoise } from "./voxels";

const Y_STEP = 0.7;
const Z_FAR = 320;

/** 云面基准高度。连同起伏一起压在相机高度 7.6 之下，见文件头第 1 条 */
const CLOUD_BASE = 3.4;
/** 云面起伏幅度 */
const CLOUD_AMP = 2.6;
/**
 * 云隙的门槛：云面低于这个高度就算破了，露出下面的深蓝板。
 *
 * 它必须落在云面高度的**分布之内**才有意义。第一版给 0.6，而云面的最低值是 1.8，
 * 于是一处都破不了，§6 点名的"云隙"整个没画出来——而这在单张截图上很难发现，
 * 因为一片连续的云看着也挺对。现在按"约一成的格子破开"反解到 1.5。
 */
const GAP_FLOOR = 1.5;
/** 山峰高度。170 格处 40 格 → 高出地平线 22%，峰顶落在画面 44% */
const PEAK_H = 40;
const PEAK_Z = 170;

const quant = (h: number) => Math.round(h / Y_STEP) * Y_STEP;
const cone = (v: number, c: number, w: number) => clamp01(1 - Math.abs(v - c) / w) ** 0.85;

const ENV: WorldEnv = {
  // 山峰在 170 格：0.0032 让峰顶留住细节、远云褪掉七成
  fogDensity: 0.0032,
  /** 云海的远景就是云本身的那一档亮白。雾色纯用天空色会让云线整条消失 */
  hazeColor: "#dce8f4",
  hazeMix: 0.5,
  shadowSpan: 40,
  shadowFar: 140,
  targetZ: -40,
};

/** 云：染色上限压低（黄昏该染的是天不是云的本体），夜里往蓝白推——§6 的"月光云顶" */
const CLOUD_TINT = { duskTintLimit: 0.3, nightTint: "#9db8e0", nightGain: 0.3 };
/** 山峰：雪与岩，钳制同雪山那一组 */
const PEAK_TINT = { duskTintLimit: 0.22, nightTint: "#93b6de" };

const isCloud = (id: MaterialId) => id === "cloudBody" || id === "waterDeep";

/**
 * 云面。
 *
 * 采样点按 `drift` 平移就是"云在流"，见文件头第 3 条。
 * 三个尺度叠起来：大团（46 格）定云块的轮廓，中团（24 格）给云块内部的起伏，
 * 细纹（13 格）把边缘啃碎。
 *
 * **最细那一档的权重必须很小（0.06）**，这是第一版最刺眼的一处：
 * 给到 0.12 且尺度只有 6 格时，相邻格子的高差正好一个量化步（0.7），
 * 于是每一格都比邻居高或低一级，整片云海读成"一地散落的白方块"而不是一片云。
 * §4.5 对天空云层的结论在这里同样成立：**云是近乎水平的板**，起伏要靠大尺度给。
 */
function cloudTop(x: number, z: number, drift: number): number {
  const big = ridgeNoise(x + drift, z, 46);
  const mid = valueNoise(x * 1.2 + drift * 1.3 + 31, z * 1.2, 24);
  const fine = valueNoise(x * 1.6 + drift * 1.6, z * 1.6 - 11, 13);
  const h = big * 0.66 + mid * 0.28 + fine * 0.06;
  // 幂次把云面塑成"大片平顶 + 少数深谷"：线性给出的是均匀的鼓包，读不出云隙
  return CLOUD_BASE + (h ** 1.6 - 0.42) * CLOUD_AMP * 2.2;
}

export function createCloudSeaWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];
  let cloudMaterials: MeshLambertMaterial[] = [];
  let peakMaterials: MeshLambertMaterial[] = [];

  /** 会漂的那一批行（近、中两档差速），逐帧重写 */
  let driftMesh: InstancedMeshType | null = null;
  let driftRows: GroundRow[] = [];
  let spec: GroundSpec | null = null;

  /** 破云光：云顶上贴着的加性光斑，位置固定、亮度随日高改 */
  let burstMesh: InstancedMeshType | null = null;
  let burstCount = 0;
  let burstStrength = 0;
  const burstColor = new Color(0xffe6b4);
  const tmpColor = new Color();
  let lastT = 0;

  /**
   * 破云光。
   *
   * 贴在云顶上（高度 ≤ 5.6，仍在相机高度之下），所以身后总有不透明的云填着像素，
   * 加性混合成立——这条判据在 sparks.ts 里写过，云海是它的第四种用法。
   * 亮度只跟"太阳擦地平线"走：日头一高，云顶整片都亮，破云光就不成立了。
   */
  const paintBurst = () => {
    if (!burstMesh) return;
    const visible = burstStrength > 0.02;
    burstMesh.visible = visible;
    if (!visible) return;
    for (let i = 0; i < burstCount; i++) {
      // 中间那几片最亮：破云光是从一处缺口漏下来的，越往外越散
      const fall = 1 - Math.abs(i / Math.max(1, burstCount - 1) - 0.5) * 1.6;
      tmpColor.copy(burstColor).multiplyScalar(burstStrength * clamp01(fall));
      burstMesh.setColorAt(i, tmpColor);
    }
    if (burstMesh.instanceColor) burstMesh.instanceColor.needsUpdate = true;
  };

  return {
    env: ENV,

    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      const halfPeak = frustumHalfWidth(PEAK_Z, aspect, setup.fovDeg);
      /** 山峰的横向位置。竖屏往外推，理由同前面几个场景（§7.2） */
      const peakU = setup.portrait ? 0.82 : 0.56;

      /**
       * 穿云的山峰。
       *
       * 两座主峰 + 一座更远更矮的。锥形（直斜边）而不是钟形——
       * 雪山那边记过：两个方向都用平滑函数必然得到穹顶，而山峰的辨识特征是直的斜边。
       */
      const peaks = (x: number, z: number): number => {
        const d = -z;
        const a = Math.abs(x / halfPeak);
        const twin = Math.max(cone(a, peakU, 0.26), 0.72 * cone(a, peakU + 0.4, 0.2));
        const front = clamp01((d - (PEAK_Z - 62)) / 62);
        const back = 1 - 0.8 * clamp01((d - PEAK_Z) / 70);
        const shape = twin * (d < PEAK_Z ? front : back);
        return PEAK_H * shape * (0.86 + 0.28 * ridgeNoise(x + 37, PEAK_Z, 30));
      };

      spec = {
        rings: lite
          ? [
              { from: 0, to: 104, step: 2, slab: 3 },
              { from: 104, to: 220, step: 5, slab: 7 },
              { from: 220, to: Z_FAR, step: 7, slab: 9 },
            ]
          : [
              { from: 0, to: 62, step: 1, slab: 2 },
              { from: 62, to: 104, step: 2, slab: 3 },
              { from: 104, to: 170, step: 3, slab: 5 },
              { from: 170, to: 240, step: 4, slab: 7 },
              { from: 240, to: Z_FAR, step: 6, slab: 9 },
            ],
        // 峰体一格之间能落差六七个单位，固定 slab 会在山坡上露出一条透到天空的缝
        fillDrops: true,
        // 通道 0 = 山峰高度。它不随时间变，建场时算一次就够
        channels: [(x, z) => peaks(x, z)],
        height(x, z, t, speed, chan) {
          const mountain = chan[0];
          const cloud = cloudTop(x, z, t * speed * 2.6);
          /**
           * 云隙要**捅到底**，不能只是浅一点。
           *
           * 把破口处的高度直接掉到 −5，靠 fillDrops 拉出四壁——于是画面上是一个
           * 能看见云壁厚度的洞。只把云面压低 0.5 格的话，那块地方仍是云的顶面，
           * 换个色读成"云上一汪池水"（第一版正是如此）。
           */
          if (cloud < GAP_FLOOR) return quant(Math.max(mountain, -5));
          // 云在山前流过：两者取较高的那个，于是山脚自然被云埋住
          return quant(Math.max(mountain, cloud));
        },
        material(cell: GroundCell) {
          // --- 山峰 ---
          if (cell.chan[0] > CLOUD_BASE + CLOUD_AMP) {
            const rel = cell.top / PEAK_H;
            /**
             * 山峰亮棱（§6 点名的识别物）：脊线与高处给雪，其余给深岩。
             * 判据加上 `taller === 0`（四邻都不比自己高）——那正是脊线与峰顶，
             * 只按高度分会得到一条水平的雪线，读成"山被泼了一半白漆"。
             */
            if (rel > 0.72 || (rel > 0.44 && cell.taller === 0)) return "snow";
            return "rockDark";
          }
          // --- 云隙：破到底就露出下面的深蓝板那一档色 ---
          if (cell.top < GAP_FLOOR) return "waterDeep";
          return "cloudBody";
        },
      };

      const tanDown = Math.tan((setup.fovDeg * Math.PI) / 360 - setup.pitch);
      const zNear = Math.max(3, Math.floor((setup.height - CLOUD_BASE - CLOUD_AMP) / tanDown) - 2);
      const rows = buildGroundRows(spec, setup, aspect, zNear);
      /**
       * **各层云差速**（§6）。
       *
       * ground 的 ringSpeed 是按大海标定的连续衰减，那给出的是"近处快、远处慢"的同一条云；
       * 云海要的是**分层**：近云 1.0、中云 0.5、远云静止，三档之间有明确的速度差，
       * 一眼能看出"这是两层云在错开走"。所以整列改写成三档常数。
       */
      for (const row of rows) row.speed = row.z < 66 ? 1 : row.z < 150 ? 0.5 : 0;
      driftRows = rows.filter((row) => row.speed > 0);
      const staticRows = rows.filter((row) => row.speed === 0);

      const geo = chamferBox(BEVEL);
      const makeMesh = (list: GroundRow[], accept?: (id: MaterialId) => boolean, presampled = false) => {
        const material = new MeshLambertMaterial({ color: 0xffffff });
        const mesh = new InstancedMesh(geo, material, countCells(list));
        mesh.castShadow = false;
        mesh.receiveShadow = quality === "full";
        if (spec) writeGroundRows(mesh, list, spec, 0, { accept, presampled });
        scene.add(mesh);
        meshes.push(mesh);
        return { mesh, material };
      };
      // 会漂的那一批：云与山共用一个 mesh（山在这一带本来就被云埋着，露头极少）
      const drift = makeMesh(driftRows);
      driftMesh = drift.mesh;
      cloudMaterials.push(drift.material);
      // 静止的那一批按染色钳制类分两个 mesh：云与山峰的 duskTintLimit 差着 0.08，
      // 更重要的是夜间处理不同（云要提亮 0.3，山不要）
      cloudMaterials.push(makeMesh(staticRows, isCloud).material);
      peakMaterials.push(makeMesh(staticRows, (id) => !isCloud(id), true).material);

      // --- 云层之下的深蓝板：云隙里透出来的就是它 ---
      const deepMat = new MeshLambertMaterial({ color: new Color(albedoOf("waterDeep")) });
      const deep = new InstancedMesh(new BoxGeometry(9000, 1, 9000), deepMat, 1);
      const m = new Matrix4();
      m.compose(new Vector3(0, -6, -Z_FAR / 2), new Quaternion(), new Vector3(1, 1, 1));
      deep.setMatrixAt(0, m);
      deep.instanceMatrix.needsUpdate = true;
      scene.add(deep);
      meshes.push(deep);
      cloudMaterials.push(deepMat);

      // --- 破云光 ---
      /**
       * 一排贴在云顶的加性光斑，摆在中景。高度 5.2 仍在相机高度之下，
       * 所以身后总有云填着不透明像素，加性混合成立（见 paintBurst）。
       */
      const bursts = lite ? 4 : 8;
      burstCount = bursts;
      burstMesh = new InstancedMesh(
        new BoxGeometry(1, 1, 1),
        new MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: AdditiveBlending, depthWrite: false }),
        bursts,
      );
      burstMesh.count = bursts;
      {
        const mat = new Matrix4();
        const q = new Quaternion();
        const p = new Vector3();
        const b = new Vector3();
        for (let i = 0; i < bursts; i++) {
          const d = 52 + i * 9;
          const half = frustumHalfWidth(d, aspect, setup.fovDeg);
          const x = (hash2(i * 2.1, 3.3) - 0.5) * 2 * half * 0.5;
          // 又宽又薄：厚了读成云顶上摆了几块白色平台
          b.set(14 + 12 * hash2(i, 5.5), 0.8, 9);
          p.set(x, 4.6, -d);
          mat.compose(p, q, b);
          burstMesh.setMatrixAt(i, mat);
        }
        burstMesh.instanceMatrix.needsUpdate = true;
      }
      paintBurst();
      scene.add(burstMesh);
      meshes.push(burstMesh);

      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh);
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((mat) => mat.dispose());
          mesh.dispose();
        }
        meshes = [];
        cloudMaterials = [];
        peakMaterials = [];
        driftMesh = null;
        driftRows = [];
        spec = null;
        burstMesh = null;
        burstCount = 0;
      };
    },

    animate(t: number) {
      lastT = t;
      if (driftMesh && spec) writeGroundRows(driftMesh, driftRows, spec, t);
    },

    onLight(render: SkyRender) {
      for (const material of cloudMaterials) materialTint(render, CLOUD_TINT, material.color);
      for (const material of peakMaterials) materialTint(render, PEAK_TINT, material.color);

      /**
       * 破云光只有太阳给得起（乘 `1 − moonWeight`），而且只在**擦地平线**那一段：
       * 日头一高，整片云顶都被照亮，"从一处缺口漏下来"这件事就不成立了。
       * §6 写的是"日出破云光"，所以 lowFactor 正是它要的曲线。
       */
      burstStrength = (1 - render.light.moonWeight) * render.light.lowFactor * 0.18;
      burstColor.set(render.light.color).lerp(new Color(0xfff0d0), 0.3);
      paintBurst();
      void lastT;
    },
  };
}
