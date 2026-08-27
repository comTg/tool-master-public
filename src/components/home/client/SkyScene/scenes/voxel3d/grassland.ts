// 草原的三维体素世界（方案阶段 4 · VOX-04）。
//
// 构图按 §6：**低坡、单棵主树、远处小树群**；动效是"分区草浪，不整片同相位摇摆"，
// 夜间是"萤火、月光草尖"。
//
// 三处与雪山/冰川不同的判断，值得写下来：
//
// 1. **"低坡"是硬约束，不是形容词。** 草原没有可以顶在画面上方的识别物，
//    坡一高就直接怼到 Hero 文案。10 格的坡在 90 格处高出地平线 10.5%（画面 55.5%），
//    已经贴着 §4.1 安全区下沿；所以中央那条带的坡幅要再压一半。
// 2. **草浪必须分区。** 整片同相位摇摆看起来是"地面在呼吸"，
//    而真实的风是一块一块扫过去的。这里用一张很缓的噪声当**相位场**：
//    相邻几十格共用一个相位，隔一段就换一个，于是同一时刻有的地方在起、有的在落。
// 3. **草尖的起伏只给半个量化步。** 给满一步（0.7）时整片草地在两级之间来回跳，
//    读成闪烁的马赛克；给 0.35 则只有本来就骑在阈值上的那些格子会翻，
//    画面上是一道掠过草地的波纹——正是"草浪"。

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
import type { MaterialId } from "../voxel/types";
import { type CameraSetup, frustumHalfWidth } from "./camera";
import { type VoxelWorld, type WorldEnv, materialTint } from "./engine";
import { type GroundCell, type GroundSpec, buildGroundRows, countCells, writeGroundRows } from "./ground";
import { chamferBox } from "./roundedBox";
import { type SparkField, createSparks } from "./sparks";
import { CROWNS, buildTree } from "./tree";
import {
  BEVEL,
  type Voxel,
  albedoOf,
  buildVoxelMesh,
  clamp01,
  hash2,
  ridgeNoise,
  smoothstep,
  valueNoise,
} from "./voxels";

const Y_STEP = 0.7;
const Z_FAR = 300;

/** 坡幅（世界单位）。§6 的"低坡"就是这个数，抬高必然撞 Hero */
const HILL_H = 11;

const quant = (h: number) => Math.round(h / Y_STEP) * Y_STEP;

const ENV: WorldEnv = {
  // 主树在 62 格、远树群在 110 ~ 190 格：0.0038 让主树几乎不褪色、远树群吃掉一半
  fogDensity: 0.0038,
  /** 草原的远景带一点暖黄绿。纯天空色会让草地与天空之间那道界整条消失 */
  hazeColor: "#b8c98e",
  hazeMix: 0.34,
  shadowSpan: 46,
  shadowFar: 150,
  targetZ: -52,
};

/** 草：黄昏该被夕照染暖但不能变棕，夜里往青蓝推——§6 的"月光草尖" */
const GRASS_TINT = { duskTintLimit: 0.36, nightTint: "#8fb0d8", nightGain: 0.15 };
/** 树干与土：本来就该被夕照染暖，上限放开 */
const WOOD_TINT = { duskTintLimit: 0.5 };

const isGreen = (id: MaterialId) =>
  id === "grass" || id === "grassLush" || id === "grassDry" || id === "leaf" || id === "leafDeep";

/**
 * 草浪的相位场。
 *
 * 特征尺度 46 格——大约是画面里三四块草皮的宽度。给小了（10 格以下）
 * 相邻格子的相位差太大，草浪碎成噪点；给大了（100 格以上）又退回"整片同相位"。
 */
function wavePhase(x: number, z: number): number {
  return ridgeNoise(x + 53, z - 17, 46) * Math.PI * 2;
}

export function createGrasslandWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];
  let greenMaterials: MeshLambertMaterial[] = [];
  let woodMaterials: MeshLambertMaterial[] = [];

  /** 近端那一个 mesh 逐帧重写（草浪），远端整块只算一次 */
  let nearMesh: InstancedMeshType | null = null;
  let nearRows: ReturnType<typeof buildGroundRows> = [];
  let spec: GroundSpec | null = null;

  /** 萤火。位置与明灭都逐帧改，实现在 sparks.ts（森林那边共用） */
  let flies: SparkField | null = null;
  let flyStrength = 0;
  const flyColor = new Color(0xbdff8a);
  let lastT = 0;

  return {
    env: ENV,

    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      const halfMid = frustumHalfWidth(90, aspect, setup.fovDeg);

      /**
       * 低坡。
       *
       * 中央压到四成（`center`）：草原没有能顶在画面上方的识别物，
       * 一条 11 格的坡在 90 格处就高出地平线 11.5%，正好贴着 Hero 安全区下沿。
       * 远端再抬一档（`far`），让地平线附近有一道起伏而不是一条直线。
       */
      const hills = (x: number, z: number): number => {
        const d = Math.abs(z);
        const u = Math.abs(x / halfMid);
        const center = 0.4 + 0.6 * smoothstep(0.3, 0.85, u);
        const far = 0.35 + 0.65 * smoothstep(24, 150, d);
        const big = (ridgeNoise(x, z, 64) - 0.5) * 2;
        const mid = (valueNoise(x + 31, z - 44, 24) - 0.5) * 0.9;
        return (0.5 + big * 0.55 + mid * 0.3) * HILL_H * center * far;
      };

      spec = {
        rings: lite
          ? [
              { from: 0, to: 104, step: 2, slab: 3 },
              { from: 104, to: 200, step: 4, slab: 6 },
              { from: 200, to: Z_FAR, step: 6, slab: 8 },
            ]
          : [
              { from: 0, to: 62, step: 1, slab: 2 },
              { from: 62, to: 104, step: 2, slab: 3 },
              { from: 104, to: 180, step: 3, slab: 5 },
              { from: 180, to: Z_FAR, step: 5, slab: 7 },
            ],
        fillDrops: true,
        // 通道 0 = 草浪相位。它只依赖坐标，逐帧重算纯属浪费
        channels: [(x, z) => wavePhase(x, z)],
        height(x, z, t, speed, chan) {
          /**
           * 草尖只抬**半个量化步**。
           *
           * 给满一步时整片草地会在两级之间来回跳，读成闪烁的马赛克；
           * 半步则只有本来骑在阈值上的那些格子会翻，画面上是一道掠过草地的波纹。
           * 相位来自通道 0（分区），所以同一时刻有的地方在起、有的在落。
           */
          const sway = speed > 0 ? Math.sin(t * 1.15 + chan[0]) * 0.35 : 0;
          return quant(hills(x, z) + sway);
        },
        material(cell: GroundCell) {
          const steep = (cell.top - Math.min(cell.front, cell.left, cell.right)) / cell.step;
          // 陡坡上草皮挂不住，露出土——和雪山的雪线是同一条规则，换了个材质
          if (steep > 0.95) return "soil";
          /**
           * 三档绿。整片一个绿会读成塑料草坪，而 §6 要求"草地体素顶层"有质感。
           * 判据用**两个不同尺度的噪声**：大尺度分出成片的干草区，
           * 小尺度在每片里再掺一点浓草，于是远看有块、近看有丛。
           */
          const patch = ridgeNoise(cell.x + 7, cell.z + 19, 34);
          const fine = valueNoise(cell.x, cell.z, 7);
          if (patch > 0.62) return fine > 0.45 ? "grassDry" : "grass";
          if (patch < 0.36) return fine > 0.6 ? "grass" : "grassLush";
          return "grass";
        },
      };

      const tanDown = Math.tan((setup.fovDeg * Math.PI) / 360 - setup.pitch);
      const zNear = Math.max(3, Math.floor(setup.height / tanDown) - 3);
      const rows = buildGroundRows(spec, setup, aspect, zNear);
      nearRows = rows.filter((row) => row.speed > 0);
      const staticRows = rows.filter((row) => row.speed === 0);

      const geo = chamferBox(BEVEL);
      const makeTerrain = (list: typeof rows, presampled: boolean) => {
        const material = new MeshLambertMaterial({ color: 0xffffff });
        const mesh = new InstancedMesh(geo, material, countCells(list));
        mesh.castShadow = false;
        mesh.receiveShadow = quality === "full";
        // biome-ignore lint/style/noNonNullAssertion: spec 在同一个作用域里刚赋过值
        writeGroundRows(mesh, list, spec!, 0, { presampled });
        scene.add(mesh);
        meshes.push(mesh);
        greenMaterials.push(material);
        return mesh;
      };
      nearMesh = makeTerrain(nearRows, false);
      makeTerrain(staticRows, false);

      // --- 主树 + 远处小树群 ---
      /**
       * 主树摆在 62 格、画宽 22%（左侧）。
       *
       * 距离与高度是一起解的：14 格高的树在 62 格处高出地平线 21%（画面 45%），
       * 是画面里唯一的竖向识别物；再近就会撞 §4.1 那条「同色块不超过视口 12%」，
       * 再远就读不出"单棵主树"。横向放在 u=−0.56（画宽 22%）避开 Hero 安全区。
       */
      const trees: Voxel[] = [];
      const mainZ = 62;
      const mainX = Math.round(-frustumHalfWidth(mainZ, aspect, setup.fovDeg) * 0.56);
      trees.push(
        ...buildTree({
          x: mainX,
          y: quant(hills(mainX, -mainZ)),
          z: -mainZ,
          trunk: 5,
          crown: CROWNS.broad,
          step: 1.6,
          layer: 1.5,
          lightBias: 1,
          seed: 3,
        }),
      );

      /**
       * 远树群：几丛，越远越小越粗颗粒。它们的作用是给地平线一点参差。
       *
       * **第一丛必须在主树的对侧**（所以 side 从 +1 起），而且方位角要躲开主树：
       * 第一版从左侧起，最近那一丛正好落在主树身后，画面上是"一个树冠底下三根树干"——
       * 这类穿帮不会报错、单看远树也没问题，只有把主树连着看才发现。
       */
      const groups = lite ? 2 : 4;
      for (let g = 0; g < groups; g++) {
        const d = 118 + g * 26;
        const half = frustumHalfWidth(d, aspect, setup.fovDeg);
        const side = g % 2 ? -1 : 1;
        // 左侧那几丛推到主树（u = −0.56）之外，右侧照常
        const frac = side > 0 ? 0.42 + 0.44 * hash2(g * 2.7, 5.1) : 0.74 + 0.2 * hash2(g * 2.7, 5.1);
        const cx = Math.round(side * half * frac);
        const n = lite ? 2 : 3;
        for (let i = 0; i < n; i++) {
          const x = cx + Math.round((i - 1) * 7 + hash2(g, i) * 4);
          const z = -(d + Math.round(hash2(i, g) * 12));
          trees.push(
            ...buildTree({
              x,
              y: quant(hills(x, z)),
              z,
              trunk: 3,
              crown: i % 2 ? CROWNS.round : CROWNS.cone,
              step: 2.4,
              layer: 2.2,
              lightBias: side > 0 ? -1 : 1,
              seed: g * 7 + i,
            }),
          );
        }
      }

      const leafMaterial = new MeshLambertMaterial({ color: 0xffffff });
      const woodMaterial = new MeshLambertMaterial({ color: 0xffffff });
      for (const [material, accept] of [
        [leafMaterial, (v: Voxel) => isGreen(v.material)] as const,
        [woodMaterial, (v: Voxel) => !isGreen(v.material)] as const,
      ]) {
        const mesh = buildVoxelMesh(trees.filter(accept), material, {
          castShadow: quality === "full",
          receiveShadow: quality === "full",
        });
        scene.add(mesh);
        meshes.push(mesh);
      }
      greenMaterials.push(leafMaterial);
      woodMaterials.push(woodMaterial);

      // --- 萤火 ---
      const flySpots: number[] = [];
      const flyN = lite ? 14 : 34;
      for (let i = 0; i < flyN; i++) {
        // 只撒在 26 ~ 70 格：更近的萤火一格就占画面 1.3%，读成飞过的白点；
        // 更远的又小到看不见
        const d = 26 + hash2(i * 1.7, 0.3) * 44;
        const half = frustumHalfWidth(d, aspect, setup.fovDeg);
        const x = (hash2(i, 2.1) - 0.5) * 2 * half * 0.9;
        flySpots.push(x, quant(hills(x, -d)), -d, hash2(i, 3.7));
      }
      flies = createSparks(new Float32Array(flySpots));
      flies.paint(0, flyStrength, flyColor);
      scene.add(flies.mesh);
      meshes.push(flies.mesh);

      // --- 远端兜底草原 ---
      const farMat = new MeshLambertMaterial({ color: new Color(albedoOf("grass")) });
      const far = new InstancedMesh(new BoxGeometry(9000, 1, 4000), farMat, 1);
      const m = new Matrix4();
      m.compose(new Vector3(0, -0.5, -Z_FAR - 2000), new Quaternion(), new Vector3(1, 1, 1));
      far.setMatrixAt(0, m);
      far.instanceMatrix.needsUpdate = true;
      scene.add(far);
      meshes.push(far);
      greenMaterials.push(farMat);

      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh);
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((mat) => mat.dispose());
          mesh.dispose();
        }
        meshes = [];
        greenMaterials = [];
        woodMaterials = [];
        nearMesh = null;
        nearRows = [];
        spec = null;
        flies = null;
      };
    },

    animate(t: number) {
      if (nearMesh && spec) writeGroundRows(nearMesh, nearRows, spec, t);
      lastT = t;
      flies?.paint(t, flyStrength, flyColor);
    },

    onLight(render: SkyRender) {
      for (const material of greenMaterials) materialTint(render, GRASS_TINT, material.color);
      for (const material of woodMaterials) materialTint(render, WOOD_TINT, material.color);
      // 萤火只在夜里。跟着星空可见度走，与极光同一个口径
      flyStrength = clamp01(render.palette.stars * 1.1) * 0.9;
      flies?.paint(lastT, flyStrength, flyColor);
    },
  };
}
