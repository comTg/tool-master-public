// 沙漠的三维体素世界（方案阶段 4 · VOX-04）。
//
// 构图按 §6：**左右岩台、中央沙丘、少量仙人掌**，标志性体素是沙层、侵蚀岩、碎石，
// 动效是"轻微热浪、少量风沙"，夜间要求"保留沙地金褐本色，不整体变灰"。
//
// 两处这个场景独有的判断：
//
// 1. **热浪要动的是"地平线附近"，不是脚下。** 热浪是掠射角上的空气抖动，
//    近景根本看不见。而 ground 的 `ringSpeed` 是按大海标定的——近处满速、62 格外静止，
//    正好相反。所以这里建完场把 `speed` 整列改写成"70 ~ 190 格才动"。
// 2. **夜里必须显式保暖。** 四路光里环境光是白的且占最大一份，
//    夜间总闸一压，沙子会收敛成中性灰——而 §6 点名"不整体变灰"。
//    所以 nightTint 给的是暖褐（别的场景给冷蓝），再补一档 nightGain。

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
import {
  BEVEL,
  BOX_XZ,
  BOX_Y,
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
const Z_FAR = 340;

/** 沙丘幅度（世界单位）。中央沙丘是主体，但不能高到怼 Hero */
const DUNE_H = 9;
/** 岩台高度。150 格处 30 格 → 高出地平线 19%，台顶落在画面 47% */
const MESA_H = 30;
/** 岩台前缘 */
const MESA_Z = 132;
/** 热浪抖动的距离区间。掠射角上才看得见热浪 */
const HEAT_NEAR = 70;
const HEAT_FAR = 190;

const quant = (h: number) => Math.round(h / Y_STEP) * Y_STEP;

const ENV: WorldEnv = {
  // 岩台在 132 格、沙丘在 30 ~ 120 格：0.0036 让岩台留住细节、远沙褪掉六成
  fogDensity: 0.0036,
  /** 远沙的那一档暖黄。纯天空色会让沙线与天空之间那道界整条消失 */
  hazeColor: "#e0c391",
  hazeMix: 0.44,
  shadowSpan: 44,
  shadowFar: 140,
  targetZ: -44,
};

/**
 * 沙与岩：黄昏放开染色（沙本来就该被夕照染成红金），
 * 夜里往**暖褐**推并补一档亮度——§6 那条"不整体变灰"就是靠这两个数兑现的。
 */
const SAND_TINT = { duskTintLimit: 0.52, nightTint: "#c8a06a", nightGain: 0.22 };
/** 仙人掌是这个场景里唯一的绿，夜里跟着冷一点，才不会和沙糊在一起 */
const CACTUS_TINT = { duskTintLimit: 0.3, nightTint: "#8aa8c8" };

/**
 * 沙丘。
 *
 * 用**方向性的脊线**而不是各向同性的噪声：真实沙丘是横向长垄（垂直于风向），
 * 各向同性噪声给出的是一片圆疙瘩，读成"撒了面粉的地面"。
 * 做法是把采样坐标沿风向压扁（x 除以 2.6），噪声就被拉成长条。
 */
function dunes(x: number, z: number): number {
  const ridge = ridgeNoise(x / 2.6, z, 34);
  const cross = valueNoise(x + 41, z * 1.8 - 13, 15);
  return (ridge * 0.78 + cross * 0.22) * DUNE_H;
}

export function createDesertWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];
  let sandMaterials: MeshLambertMaterial[] = [];
  let cactusMaterials: MeshLambertMaterial[] = [];

  /** 热浪：地平线那一带的行，逐帧重写 */
  let heatMesh: InstancedMeshType | null = null;
  let heatRows: GroundRow[] = [];
  let spec: GroundSpec | null = null;

  /** 风沙：几片贴地平移的加性薄纱 */
  let veilMesh: InstancedMeshType | null = null;
  let veilAt: Float32Array = new Float32Array(0);
  let veilCount = 0;
  let veilStrength = 0;
  const veilColor = new Color(albedoOf("sandWarm"));
  const tmpColor = new Color();
  const matrix = new Matrix4();
  const quat = new Quaternion();
  const pos = new Vector3();
  const box = new Vector3();
  let lastT = 0;

  /**
   * 风沙：一批**不透明的沙色流沙条**，贴着丘面横向漂移。
   *
   * 第一版做成加性薄纱，翻车两次，值得把结论记下来：
   *
   * 1. 加性发光在**地平线以上**会把画布的 alpha 一起顶到 1，
   *    薄纱变成一条横贯画面的实心色板（森林的光柱是同一个坑）。
   * 2. 压到地平线以下之后仍然不行：`MeshBasicMaterial` + 逐实例颜色
   *    只能给整块一个色，做不出软边，于是那片纱在沙地上是一个**硬边的亮矩形**。
   *    分段做渐变能软化上下边，左右边仍然是硬的。
   *
   * 所以换掉整个思路：风沙不用"光"表达，用**沙**表达——
   * 几十条压扁的沙色方块贴着丘面走，遮挡、受光、颗粒全都和地形同一套规则，
   * 不需要任何混合。逐帧要重算 y（丘面高度随 x 变），几十个实例的代价可以忽略。
   */
  const driftVeils = (t: number) => {
    if (!veilMesh) return;
    lastT = t;
    const visible = veilStrength > 0.02;
    veilMesh.visible = visible;
    if (!visible) return;
    for (let i = 0; i < veilCount; i++) {
      const span = veilAt[i * 5];
      const z = veilAt[i * 5 + 2];
      const len = veilAt[i * 5 + 3];
      const speed = veilAt[i * 5 + 4];
      // 取模而不是来回摆：风是一个方向吹的，来回摆读成"一块布在抖"
      const x = ((((t * speed + span) % (span * 2)) + span * 2) % (span * 2)) - span;
      // 贴着丘面：浮在空中的方块一眼看出是贴图，压进地里又看不见
      const y = quant(dunes(x, z)) + 0.5;
      box.set(len * BOX_XZ, 0.55 * BOX_Y, BOX_XZ);
      pos.set(x, y, z);
      matrix.compose(pos, quat, box);
      veilMesh.setMatrixAt(i, matrix);
      // 两端淡出：靠色度而不是透明度，因为这一层是不透明的
      const fade = 1 - (Math.abs(x) / span) ** 2;
      tmpColor.copy(veilColor).multiplyScalar(0.55 + 0.45 * fade * veilStrength * 6);
      veilMesh.setColorAt(i, tmpColor);
    }
    veilMesh.instanceMatrix.needsUpdate = true;
    if (veilMesh.instanceColor) veilMesh.instanceColor.needsUpdate = true;
  };

  return {
    env: ENV,

    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      const halfMesa = frustumHalfWidth(MESA_Z + 30, aspect, setup.fovDeg);
      /** 岩台内缘。竖屏往外推，理由同雪山的主峰与冰川的冰壁（§7.2） */
      const inner = setup.portrait ? 0.66 : 0.55;

      /**
       * 岩台：台顶是平的，侧面**一刀切下**。
       *
       * 与雪山的锥形山刻意相反：mesa 的辨识特征就是"平顶 + 垂直崖面"。
       * 前缘 10 格之内抬满（配 30 格高度 → 坡度 3），靠 fillDrops 拉出竖直的崖壁。
       * 台顶再按 `terrace` 切两级，读成被风蚀出的层。
       */
      const mesa = (x: number, z: number): number => {
        const d = -z;
        const u = Math.abs(x / halfMesa);
        if (u < inner) return 0;
        const face = MESA_Z + (ridgeNoise(x + 77, 0, 42) - 0.5) * 34;
        if (d < face) return 0;
        const inward = clamp01((u - inner) / 0.44);
        const deep = smoothstep(face, face + 10, d) * (1 - 0.5 * smoothstep(255, Z_FAR, d));
        // 台顶分两级退台：一级台面 + 一级更高的残丘
        const terrace = valueNoise(x * 0.6, z * 0.6, 26) > 0.62 ? 1 : 0.72;
        return MESA_H * (0.55 + 0.45 * inward) * deep * terrace;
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
        // 崖缘一格之内高度从 0 跳到 30，固定 slab 会在崖面上开一个通到天空的洞
        fillDrops: true,
        // 通道 0 = 岩台高度。它只依赖坐标，material 里再算一遍纯属浪费
        channels: [(x, z) => mesa(x, z)],
        height(x, z, t, speed, chan) {
          if (chan[0] > 0) return quant(chan[0]);
          /**
           * 热浪：只在 `speed > 0` 的那一带抖，幅度半个量化步。
           *
           * 和草原的草浪同一个手法（只有骑在阈值上的格子会翻），但频率高三倍——
           * 草是被风推的，热浪是空气在抖。
           */
          const shimmer = speed > 0 ? Math.sin(t * 3.4 + x * 0.6 + z * 0.31) * 0.35 : 0;
          return quant(dunes(x, z) + shimmer);
        },
        material(cell: GroundCell) {
          // --- 岩台：侵蚀层 ---
          if (cell.chan[0] > 0) {
            const rel = cell.top / MESA_H;
            /**
             * 侵蚀岩的层理是**水平**的，所以主周期用 `sin(高度)`，
             * 噪声只负责把边缘啃碎——和雪山的沉积岩带是同一条规则。
             * 三档交替（深岩 / 冷岩 / 沙）才读得出"一层一层被风吹出来"。
             */
            const band = Math.sin(cell.top * 1.15) + 1.2 * (valueNoise(cell.x, cell.z, 14) - 0.5);
            /**
             * 三档**全是暖色**：sandWarm / rock（浅石灰）/ soil（深褐）。
             *
             * 第一版用了 rockCool 与 rockDark，那两档是给雪山配的冷灰岩，
             * 落到沙漠里岩台整片读成蓝灰的崖壁——沙漠里最不该出现的就是冷色岩。
             * §6 明确要求这个场景"保留沙地金褐本色"，岩台也算在内。
             */
            if (rel > 0.82 && cell.taller === 0) return "sandWarm";
            if (band > 0.55) return "sand";
            if (band < -0.55) return "soil";
            return "rock";
          }
          // --- 沙丘 ---
          const hr = cell.top / DUNE_H;
          const steep = (cell.top - Math.min(cell.front, cell.left, cell.right)) / cell.step;
          // 碎石：沙丘之间的硬地上散着的砾石。特征尺度小，才读成"碎"
          if (hr < 0.22 && valueNoise(cell.x + 19, cell.z - 31, 6) > 0.78) return "soil";
          // 迎风坡被吹出更亮的沙脊，背风坡留住阴影里的暗沙
          if (hr > 0.62 || steep > 0.55) return "sandWarm";
          return "sand";
        },
      };

      const tanDown = Math.tan((setup.fovDeg * Math.PI) / 360 - setup.pitch);
      const zNear = Math.max(3, Math.floor(setup.height / tanDown) - 3);
      const rows = buildGroundRows(spec, setup, aspect, zNear);
      /**
       * **把 speed 整列改写。**
       *
       * ground 的 ringSpeed 是按大海标定的（近处满速、62 格外静止），
       * 而热浪恰好相反：它是掠射角上的空气抖动，脚下根本看不见。
       * 改写之后逐帧重写的只有 70 ~ 190 格那一段，实例数还比大海少。
       */
      for (const row of rows) row.speed = row.z >= HEAT_NEAR && row.z <= HEAT_FAR ? 1 : 0;
      heatRows = rows.filter((row) => row.speed > 0);
      const staticRows = rows.filter((row) => row.speed === 0);

      const geo = chamferBox(BEVEL);
      const makeTerrain = (list: GroundRow[]) => {
        const material = new MeshLambertMaterial({ color: 0xffffff });
        const mesh = new InstancedMesh(geo, material, countCells(list));
        mesh.castShadow = false;
        mesh.receiveShadow = quality === "full";
        if (spec) writeGroundRows(mesh, list, spec, 0);
        scene.add(mesh);
        meshes.push(mesh);
        sandMaterials.push(material);
        return mesh;
      };
      heatMesh = makeTerrain(heatRows);
      makeTerrain(staticRows);

      // --- 仙人掌 ---
      /**
       * §6 说的是"少量"。三到五株，摆在中景沙丘的背风侧，
       * 高度 5 ~ 7 格：在 55 格处占画面高 9 ~ 12%，是画面里唯一的竖向识别物。
       * 再高就撞 §4.1 那条「同色块不超过视口 12%」。
       */
      const cacti: Voxel[] = [];
      const spots = lite ? 2 : 4;
      for (let i = 0; i < spots; i++) {
        const d = 44 + i * 17;
        const half = frustumHalfWidth(d, aspect, setup.fovDeg);
        const side = i % 2 ? 1 : -1;
        const x = Math.round(side * half * (0.3 + 0.35 * hash2(i * 2.3, 1.1)));
        const z = -d;
        const base = quant(dunes(x, z));
        const h = 5 + Math.round(hash2(i, 3.3) * 2);
        // 主干
        for (let k = 0; k < h; k++) {
          cacti.push({ x, y: base + k + 1, z, depth: 1.1, material: "cactus", ao: 1 - 0.02 * k });
        }
        // 两条臂，各自一段横枝 + 一段上举。少了臂读成一根柱子
        const armY = base + Math.round(h * 0.55);
        for (const dir of [-1, 1]) {
          if (hash2(i, dir + 4) < 0.35) continue;
          cacti.push({ x: x + dir, y: armY, z, depth: 1.1, material: "cactus", ao: 0.95 });
          for (let k = 1; k <= 2; k++) {
            cacti.push({ x: x + dir, y: armY + k, z, depth: 1.1, material: "cactus", ao: 0.95 });
          }
        }
      }
      const cactusMaterial = new MeshLambertMaterial({ color: 0xffffff });
      const cactusMesh = buildVoxelMesh(cacti, cactusMaterial, {
        castShadow: quality === "full",
        receiveShadow: quality === "full",
      });
      scene.add(cactusMesh);
      meshes.push(cactusMesh);
      cactusMaterials.push(cactusMaterial);

      // --- 风沙 ---
      const veils: number[] = [];
      const veilN = lite ? 10 : 26;
      for (let i = 0; i < veilN; i++) {
        // 只在 30 ~ 100 格：更近的沙条一格就占画面 3%，读成飞过的木板；更远的看不见
        const d = 30 + hash2(i * 1.9, 4.4) * 70;
        const half = frustumHalfWidth(d, aspect, setup.fovDeg);
        // 长度 3 ~ 8 格：短了读成碎石，长了读成一根木条
        veils.push(half * 1.15, 0, -d, 3 + hash2(i, 7.1) * 5, 2.2 + 2.6 * hash2(i, 9.3));
      }
      veilCount = veilN;
      veilAt = new Float32Array(veils);
      const veilMaterial = new MeshLambertMaterial({ color: 0xffffff });
      sandMaterials.push(veilMaterial);
      veilMesh = new InstancedMesh(chamferBox(BEVEL), veilMaterial, veilCount);
      veilMesh.count = veilCount;
      driftVeils(0);
      scene.add(veilMesh);
      meshes.push(veilMesh);

      // --- 远端兜底沙原 ---
      const farMat = new MeshLambertMaterial({ color: new Color(albedoOf("sand")) });
      const far = new InstancedMesh(new BoxGeometry(9000, 1, 4000), farMat, 1);
      const m = new Matrix4();
      m.compose(new Vector3(0, 1.5, -Z_FAR - 2000), new Quaternion(), new Vector3(1, 1, 1));
      far.setMatrixAt(0, m);
      far.instanceMatrix.needsUpdate = true;
      scene.add(far);
      meshes.push(far);
      sandMaterials.push(farMat);

      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh);
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((mat) => mat.dispose());
          mesh.dispose();
        }
        meshes = [];
        sandMaterials = [];
        cactusMaterials = [];
        heatMesh = null;
        heatRows = [];
        spec = null;
        veilMesh = null;
        veilAt = new Float32Array(0);
        veilCount = 0;
      };
    },

    animate(t: number) {
      if (heatMesh && spec) writeGroundRows(heatMesh, heatRows, spec, t);
      driftVeils(t);
    },

    onLight(render: SkyRender) {
      for (const material of sandMaterials) materialTint(render, SAND_TINT, material.color);
      for (const material of cactusMaterials) materialTint(render, CACTUS_TINT, material.color);
      /**
       * 风沙只在白天可见：它靠散射阳光才亮，夜里就是一片黑。
       * 用 palette.intensity 而不是 light.intensity——后者掺了月光，
       * 满月半夜也有 0.5，风沙会在夜里亮起来。
       */
      // 风沙白天最明显（阳光把扬起的沙照亮），夜里几乎看不见
      veilStrength = clamp01(render.palette.intensity) * 0.12;
      driftVeils(lastT);
    },
  };
}
