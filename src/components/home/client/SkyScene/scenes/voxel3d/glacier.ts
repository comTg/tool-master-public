// 冰川的三维体素世界（方案阶段 3 · VOX-03）。
//
// 构图按 §6：**冰壁与浮冰错层**，标志性体素是透明青冰、裂隙、冰塔，
// 动效是浮冰微漂 + 夜间极光，夜间要求"极光与冰缘反光，不把冰面压成黑色"。
//
// 与雪山共用同一套基建（分环高度场、切角立方体、染色钳制），差别全在三处形体规则：
//
// 1. **冰壁是"台地 + 竖直崖面"，不是山。** 山的辨识特征是斜边，冰壁是**一刀切下的墙**：
//    高度在崖缘一格之内从 0 跳到 34，靠 ground 的 fillDrops 把那一格拉成一根高柱，
//    渲染出来就是一整面竖直的冰壁。用山那套锥形斜坡画冰川，得到的是"蓝色的雪山"。
// 2. **裂隙必须是连通的线，不是撒点。** 判据取"脊线噪声的等值线"
//    （|noise − 0.5| < 阈值），这样裂隙天然连成一条条横贯冰面的缝；
//    按噪声阈值撒点会得到一地互不相干的蓝斑，读成雪地上的污渍。
// 3. **浮冰是唯一会动的东西。** 冰面与冰壁一格不动（§8：地形主体不做整体浮动），
//    逐帧只重写浮冰那一个 mesh 的实例矩阵——几百个实例，代价可以忽略。
//
// 极光**不在这个文件里**：加性发光画在 alpha 合成的画布上会把背后的星空整片挡掉
// （原因写在 GlacierAurora.tsx 顶部），所以它是一层排在画布之前的 DOM，
// 靠 mix-blend-mode: screen 做加性、靠画布本身的不透明像素完成遮挡。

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
import {
  BEVEL,
  BOX_XZ,
  BOX_Y,
  TOP_OFFSET,
  albedoOf,
  clamp01,
  hash2,
  ridgeNoise,
  smoothstep,
  valueNoise,
} from "./voxels";

/** 高度量化步长。与大海、雪山同口径 */
const Y_STEP = 0.7;
/** 网格远端。之外由兜底冰原板 + 雾接管 */
const Z_FAR = 340;

/**
 * 海冰盖的厚度：冰面高出平均水位这么多。
 *
 * 它必须比浪幅高一档，否则浪尖会冒过冰面，冰缘那一圈读成"冰在水下"。
 * 浪幅 2.4、冰面 3.2 是一组数，改一个必须一起改。
 */
const ICE_TOP = 3.2;
/** 冰海的浪幅。被冰封住的海不该起浪，但完全平的水面在近景是一大片纯色（§4.1 的 12% 那条） */
const WAVE_AMP = 2.4;
/** 冰壁台地高度（世界单位）。150 格处 34 格 → 高出地平线 21%，崖顶落在画面 45% */
const CLIFF_H = 34;
/** 冰壁台地的前缘距离 */
const CLIFF_Z = 118;

const quant = (h: number) => Math.round(h / Y_STEP) * Y_STEP;

// ---------------------------------------------------------------------------
// 冰面与冰壁
// ---------------------------------------------------------------------------

/** 平静的冰海：归一化 0 ~ 1 的缓涌，三个尺度叠出"水面有起伏但没有浪"的读感 */
function seaWave(x: number, z: number, t: number, speed: number): number {
  const a = Math.sin(0.19 * x + 0.27 * z - 0.5 * t * speed);
  const b = Math.sin(-0.13 * x + 0.21 * z + 2.2 - 0.34 * t * speed);
  const c = Math.sin(0.42 * x + 0.31 * z + 4.4 - 0.9 * t * speed);
  return clamp01(0.5 + 0.26 * a + 0.16 * b + 0.08 * c);
}

/**
 * 海冰盖：近端是开阔水面、远端连成整片冰原，中间是碎冰带。
 *
 * 边界刻意用噪声推开（±16 格），否则冰缘是一条横贯画面的直线，
 * 一眼看出是"两种材质的分界"而不是"冰在这里化开了"。
 */
function iceCover(x: number, z: number): number {
  const edge = 52 + (ridgeNoise(x, 0, 46) - 0.5) * 32;
  return smoothstep(edge, edge + 34, Math.abs(z));
}

/**
 * 裂隙 / 冰间水道的等值线强度：0 表示远离裂隙，1 表示正在缝上。
 *
 * 取噪声的等值线而不是阈值：等值线是连通的曲线，阈值是斑块。
 * 这是"裂隙"与"污渍"的分界，也是这个场景最便宜的一处辨识度。
 */
function riftAt(x: number, z: number, scale: number, width: number): number {
  const d = Math.abs(valueNoise(x, z, scale) - 0.5);
  return 1 - clamp01(d / width);
}

const ENV: WorldEnv = {
  /**
   * 雾密度 0.0042：冰壁前缘 118 格处吃掉 22%、崖体后段 300 格处 78%。
   * 比雪山重一档是因为冰川的主体离相机更近，同样的纵深感需要更快的衰减。
   */
  fogDensity: 0.0042,
  /** 冰海的那一档冷青。雾色纯用天空色会让冰原与天空之间那道界整条消失 */
  hazeColor: "#a8cfe4",
  hazeMix: 0.46,
  shadowSpan: 44,
  shadowFar: 140,
  targetZ: -50,
};

/**
 * 冰与雪：染色上限压到最低一档（§4.4：染棕就毁了），
 * 夜里往蓝推并**额外提亮 0.55 倍**——§6 那条"不把冰面压成黑色"就是靠它兑现的。
 */
const ICE_TINT = { duskTintLimit: 0.18, nightTint: "#8fb6e6", nightGain: 0.55 };
/** 水面照常，不额外提亮：夜里的暗水正是冰面亮起来的对照 */
const WATER_TINT = { duskTintLimit: 0.3, nightTint: "#7f9cd0" };

const isIce = (id: MaterialId) => id === "ice" || id === "iceDeep" || id === "snow";

export function createGlacierWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];
  let iceMaterials: MeshLambertMaterial[] = [];
  let waterMaterials: MeshLambertMaterial[] = [];

  /** 浮冰：逐帧重写矩阵的唯一一个 mesh */
  let floeMesh: InstancedMeshType | null = null;
  /** 每块浮冰体素的静止位置与所属冰排编号：x, y, z, floe */
  let floeAt: Float32Array = new Float32Array(0);
  let floeCount = 0;

  const matrix = new Matrix4();
  const quat = new Quaternion();
  const pos = new Vector3();
  const box = new Vector3();

  /** 浮冰微漂：整排一起平移 + 极缓的自转错位。周期 40 ~ 70s，一瞥能看出在动 */
  const driftFloes = (t: number) => {
    if (!floeMesh) return;
    for (let i = 0; i < floeCount; i++) {
      const x = floeAt[i * 4];
      const y = floeAt[i * 4 + 1];
      const z = floeAt[i * 4 + 2];
      const f = floeAt[i * 4 + 3];
      // 每排一个相位与速度：整片一起动会读成"镜头在平移"而不是"冰在漂"
      const phase = f * 1.7;
      const dx = Math.sin(t * 0.085 + phase) * (1.6 + 0.5 * (f % 3));
      const dz = Math.cos(t * 0.062 + phase * 1.3) * 1.1;
      const bob = Math.sin(t * 0.24 + phase) * 0.12;
      box.set(BOX_XZ, ICE_TOP * BOX_Y, BOX_XZ);
      pos.set(x + dx, y + bob - ICE_TOP * BOX_Y * TOP_OFFSET, z + dz);
      matrix.compose(pos, quat, box);
      floeMesh.setMatrixAt(i, matrix);
    }
    floeMesh.instanceMatrix.needsUpdate = true;
  };

  return {
    env: ENV,

    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      const halfCliff = frustumHalfWidth(CLIFF_Z + 32, aspect, setup.fovDeg);
      /**
       * 冰壁的内缘。
       *
       * 竖屏要往外推（0.44 → 0.6）：竖屏在同一距离上只看得到三分之一的宽度，
       * 照横屏那组摆，两面冰壁会在画面中央合成一条窄缝，Hero 文案两侧全是冰墙。
       * 这与雪山把主峰从 u=0.60 推到 0.86 是同一条 §7.2 的处理。
       */
      const inner = setup.portrait ? 0.6 : 0.44;

      /** 冰壁台地：`inner` 之外抬到 CLIFF_H，前缘带噪声，台上稀疏立着冰塔 */
      const cliff = (x: number, z: number): number => {
        const d = -z;
        const u = Math.abs(x / halfCliff);
        if (u < inner) return 0;
        // 前缘推开 ±14 格：直线冰缘一眼看出是程序生成的
        const face = CLIFF_Z + (ridgeNoise(x + 91, 0, 38) - 0.5) * 28;
        if (d < face) return 0;
        // 崖顶不是平的：往外与往深处都缓缓抬升，末端再落回去接住远端兜底板
        const inward = clamp01((u - inner) / 0.5);
        /**
         * 崖面必须**陡**：前缘 9 格之内抬满。
         *
         * 第一版给了 26 格的过渡，画出来是一道缓坡——读成"蓝色的雪山"，
         * 而 §6 要的是冰壁。9 格配 34 格高度意味着坡度接近 4，
         * 于是靠 fillDrops 拉出来的柱子在画面上就是一整面竖直的墙。
         */
        const deep = smoothstep(face, face + 9, d) * (1 - 0.55 * smoothstep(250, Z_FAR, d));
        let h = CLIFF_H * (0.55 + 0.45 * inward) * (0.35 + 0.65 * deep);
        // 冰塔：台地上稀疏的尖顶。§6 点名的标志性体素，靠稀疏才读得出"塔"
        const tower = valueNoise(x * 1.4 + 17, z * 1.4, 9);
        if (tower > 0.8) h += 9 * (tower - 0.8) * 5;
        // 裂隙把台地切开。深度给足两格，浅了在崖顶上只是一条色带
        h -= 5.5 * riftAt(x, z, 26, 0.045) * deep;
        return Math.max(0, h);
      };

      const spec: GroundSpec = {
        rings: lite
          ? [
              { from: 0, to: 104, step: 2, slab: 3 },
              { from: 104, to: 200, step: 5, slab: 7 },
              { from: 200, to: Z_FAR, step: 7, slab: 9 },
            ]
          : [
              { from: 0, to: 62, step: 1, slab: 2 },
              { from: 62, to: 104, step: 2, slab: 3 },
              { from: 104, to: 160, step: 3, slab: 5 },
              { from: 160, to: 230, step: 4, slab: 7 },
              { from: 230, to: Z_FAR, step: 6, slab: 9 },
            ],
        // 崖缘一格之内高度从 0 跳到 34，固定 slab 会在崖面上开一个通到天空的大洞
        fillDrops: true,
        /**
         * 三个通道全都只依赖坐标，所以建场时算一次就够——
         * 这也是把"这一格是崖 / 是冰盖 / 有多接近裂隙"做成通道而不是在 material 里
         * 从 `top` 反推的原因：反推会把"冰面"和"浪尖冒到同一高度的水"判成同一种东西。
         */
        channels: [
          (x, z) => riftAt(x, z, 30, 0.05),
          (x, z) => (iceCover(x, z) > 0.5 && riftAt(x, z, 30, 0.05) < 0.55 ? 1 : 0),
          (x, z) => cliff(x, z),
          (x, z) => iceCover(x, z),
        ],
        height(x, z, t, speed, chan) {
          if (chan[2] > 0) return quant(chan[2]);
          // 冰盖之下仍是水：水道处让冰缺一格，露出下面的水面
          if (chan[1] > 0.5) return quant(ICE_TOP + 0.5 * riftAt(x + 5, z, 18, 0.3));
          return quant(seaWave(x, z, t, speed) * WAVE_AMP);
        },
        material(cell: GroundCell) {
          const top = cell.top;
          // --- 冰壁 ---
          if (cell.chan[2] > 0) {
            const rel = top / CLIFF_H;
            // 裂隙与崖面根部给深青：冰的"透"靠深浅两档并置，不靠透明度
            if (riftAt(cell.x, cell.z, 26, 0.055) > 0.45) return "iceDeep";
            const steep = (top - Math.min(cell.front, cell.left, cell.right)) / cell.step;
            if (steep > 1.6) return "iceDeep";
            // 崖顶覆雪：冰川上部本来就压着积雪，也让崖顶与崖面分得开
            return rel > 0.62 && cell.taller === 0 ? "snow" : "ice";
          }
          // --- 海冰盖 ---
          if (cell.chan[1] > 0.5) return cell.chan[0] > 0.3 ? "iceDeep" : "ice";
          /**
           * 开阔水面。
           *
           * 亮青（waterShallow）**只给冰缘那一圈**，不给浪尖。
           * 按高度把最亮那档发出去时，画面下半部会散着大片饱和的青绿，
           * 整片水读成游泳池；而把它锚在"刚出冰盖的那一带"（覆盖率 0.34 ~ 0.5）之后，
           * 那圈青绿就有了来由——冰下的浅水，与 C 版岛屿周围那圈浅滩是同一个手法。
           */
          if (cell.chan[3] > 0.34) return "waterShallow";
          const hr = top / WAVE_AMP;
          if (hr > 0.78) return "water";
          if (hr > 0.4) return "waterFar";
          return "waterDeep";
        },
      };

      const tanDown = Math.tan((setup.fovDeg * Math.PI) / 360 - setup.pitch);
      const zNear = Math.max(3, Math.floor((setup.height - ICE_TOP) / tanDown) - 2);
      const rows = buildGroundRows(spec, setup, aspect, zNear);
      const cells = countCells(rows);

      // 冰与水分成两个 mesh：染色钳制是逐 mesh 的一个 uniform（§4.4 / engine.materialTint）。
      // 不分的话夜里冰面要么跟着水一起塌黑（§6 明令禁止），要么水面被一起提亮成灰蓝
      const geo = chamferBox(BEVEL);
      const makeTerrain = (accept: (id: MaterialId) => boolean, presampled: boolean) => {
        const material = new MeshLambertMaterial({ color: 0xffffff });
        const mesh = new InstancedMesh(geo, material, cells);
        mesh.castShadow = false;
        mesh.receiveShadow = quality === "full";
        writeGroundRows(mesh, rows, spec, 0, { accept, presampled });
        scene.add(mesh);
        meshes.push(mesh);
        return material;
      };
      iceMaterials = [makeTerrain(isIce, false)];
      waterMaterials = [makeTerrain((id) => !isIce(id), true)];

      // --- 浮冰 ---
      /**
       * 浮冰摆在开阔水面那一带（冰缘之内）。
       *
       * 每块是一片 3 ~ 6 格宽、一格厚的冰排，形状由切比雪夫距离加噪声啃出来——
       * 规则的方块读成塑料托盘，而参考语言里的浮冰边缘是参差的。
       */
      const floes: number[] = [];
      const floeSpots = lite ? 4 : 9;
      for (let f = 0; f < floeSpots; f++) {
        const d = 26 + ((f * 37) % 46);
        const half = frustumHalfWidth(d, aspect, setup.fovDeg);
        const side = f % 2 ? 1 : -1;
        const cx = Math.round(side * half * (0.28 + 0.62 * hash2(f * 3.1, 1.7)));
        const cz = -d;
        const r = 2 + Math.round(hash2(f, 2.3) * 2.4);
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) > r) continue;
            // 边缘按噪声啃掉一圈，冰排才有参差的轮廓
            if (Math.hypot(dx, dz) > r - 0.4 + hash2(cx + dx, cz + dz) * 1.4) continue;
            floes.push(cx + dx, ICE_TOP, cz + dz, f);
          }
        }
      }
      floeCount = Math.floor(floes.length / 4);
      floeAt = new Float32Array(floes);
      const floeMaterial = new MeshLambertMaterial({ color: 0xffffff });
      floeMesh = new InstancedMesh(geo, floeMaterial, Math.max(1, floeCount));
      floeMesh.count = floeCount;
      floeMesh.castShadow = quality === "full";
      floeMesh.receiveShadow = quality === "full";
      {
        const color = new Color();
        for (let i = 0; i < floeCount; i++) {
          const x = floeAt[i * 4];
          const z = floeAt[i * 4 + 2];
          // 冰排内部偶尔一格深青：整块纯色的冰排读成一张纸
          const id: MaterialId = valueNoise(x, z, 5) > 0.72 ? "iceDeep" : "ice";
          color.set(albedoOf(id)).multiplyScalar(0.97 + 0.06 * hash2(x * 1.7, z * 2.3));
          floeMesh.setColorAt(i, color);
        }
        if (floeMesh.instanceColor) floeMesh.instanceColor.needsUpdate = true;
      }
      driftFloes(0);
      scene.add(floeMesh);
      meshes.push(floeMesh);
      iceMaterials.push(floeMaterial);

      // --- 远端兜底冰原 ---
      const farMat = new MeshLambertMaterial({ color: new Color(albedoOf("ice")) });
      const far = new InstancedMesh(new BoxGeometry(9000, 1, 4000), farMat, 1);
      const m = new Matrix4();
      m.compose(new Vector3(0, ICE_TOP - 1, -Z_FAR - 2000), new Quaternion(), new Vector3(1, 1, 1));
      far.setMatrixAt(0, m);
      far.instanceMatrix.needsUpdate = true;
      scene.add(far);
      meshes.push(far);
      iceMaterials.push(farMat);

      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh);
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((mat) => mat.dispose());
          mesh.dispose();
        }
        meshes = [];
        iceMaterials = [];
        waterMaterials = [];
        floeMesh = null;
        floeAt = new Float32Array(0);
        floeCount = 0;
      };
    },

    animate(t: number) {
      // 冰面与冰壁一格不动（§8：地形主体不做整体浮动），逐帧只重写浮冰那一个 mesh
      driftFloes(t);
    },

    onLight(render: SkyRender) {
      for (const material of iceMaterials) materialTint(render, ICE_TINT, material.color);
      for (const material of waterMaterials) materialTint(render, WATER_TINT, material.color);
    },
  };
}
