// 城市的三维体素世界（方案阶段 5 · VOX-05）。
//
// 构图按 §6：**前中后三层天际线**，标志性体素是楼顶、阳台/退台、窗格、道路，
// 动效是"窗灯按作息亮灭、信标闪烁"，夜间要求"楼体冷暖分离，窗灯密度按时间计算"。
//
// 四处这个场景独有的判断：
//
// 1. **楼只画看得见的两个面。** 一栈 5×5 的楼按整个 footprint 生成柱子是 25 列，
//    而从固定机位只看得见"朝相机的那面 + 朝内的那个侧面"，也就是一个 L 形的两条边。
//    30 栋楼下来这一刀省掉六成实例，画面一模一样。
// 2. **楼层线是倒角给的，不是画的。** 每根柱子按 2 格切段（= 一层楼），
//    切角立方体的倒角在段与段之间留下一道亮边，那就是楼板线。
//    这也是 voxels.ts 里 stackColumn 那条注释的正向用法：段高既控制倒角宽度，又表达楼层。
// 3. **中央那一段天际线必须压矮。** §4.1 的 Hero 安全区是「水平 30~70%、垂直 25~60%」，
//    换算到 240 格外就是"中央的楼不能超过 15 格"。所以中央只放低层，高楼全在两侧——
//    读起来是"两片 CBD 夹着一片低层区"，而不是把主标题埋进楼群里。
// 4. **窗灯与信标可以用加性混合，因为它们贴在楼体表面上。** 加性混合只在
//    画布**透明**的地方会翻车（把 alpha 顶到 1），而窗灯身后总有一面楼墙填着不透明像素。
//    这条判据在 sparks.ts 与 GlacierAurora.tsx 里各写过一遍，这里是它的第三种用法。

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
import { BEVEL, type Voxel, albedoOf, buildVoxelMesh, clamp01, hash2, valueNoise } from "./voxels";

const Y_STEP = 0.7;
const Z_FAR = 320;
/** 一层楼的高度（世界单位）。也是柱子的切段长度，倒角在段间留下的亮边就是楼板线 */
const FLOOR = 2;

const quant = (h: number) => Math.round(h / Y_STEP) * Y_STEP;

const ENV: WorldEnv = {
  // 三层天际线在 60 / 140 / 240 格：0.0038 让近楼几乎不褪、远楼吃掉七成
  fogDensity: 0.0038,
  /** 城市的远景带一点灰蓝（雾霾）。纯天空色会让天际线与天空之间那道界整条消失 */
  hazeColor: "#9fb0c4",
  hazeMix: 0.4,
  shadowSpan: 52,
  shadowFar: 170,
  targetZ: -60,
};

/** 冷立面 + 路面：黄昏染色放一半，夜里往蓝推。§6 的"楼体冷暖分离"靠它与下一条对打 */
const COOL_TINT = { duskTintLimit: 0.34, nightTint: "#7f9ad0" };
/** 暖立面：黄昏放开染色，夜里保暖。两条 tint 拉开，夜里冷暖才分得出来 */
const WARM_TINT = { duskTintLimit: 0.52, nightTint: "#d0a878", nightGain: 0.1 };

const isWarm = (id: MaterialId) => id === "buildingWarm";

interface Tower {
  x: number;
  z: number;
  /** footprint 半宽（格） */
  half: number;
  /** 层数 */
  floors: number;
  step: number;
  warm: boolean;
  seed: number;
}

/**
 * 一栈楼。
 *
 * 只生成**朝相机的那面 + 朝画面中心的那个侧面**（一个 L 形），加一块楼顶。
 * 退台按层数分两到三段，每段收一格 footprint——§6 点名的"阳台/退台"就是这个。
 */
function buildTower(t: Tower, groundY: number): { body: Voxel[]; windows: number[] } {
  const body: Voxel[] = [];
  /** 窗灯位置，五个一组：x, y, z, seed, 朝向（0 = 朝相机, ±1 = 朝侧面） */
  const windows: number[] = [];
  // 朝画面中心的那一侧才看得见：楼在右边就看它的左侧面
  const sideDir = t.x >= 0 ? -1 : 1;

  // 退台：每段收一格，段数按层数给。收进去的那一格露出下一段的楼顶，就是退台
  const tiers = t.floors > 11 ? 3 : t.floors > 6 ? 2 : 1;
  let baseFloor = 0;
  for (let tier = 0; tier < tiers; tier++) {
    const half = Math.max(1, t.half - tier);
    const floors = Math.round(t.floors * ((tiers - tier) / tiers)) - baseFloor;
    if (floors <= 0) continue;
    const y0 = groundY + baseFloor * FLOOR;
    const y1 = y0 + floors * FLOOR;

    // 朝相机那面：沿 x 铺一排柱子，柱子按层切段
    for (let i = -half; i <= half; i++) {
      const x = t.x + i * t.step;
      const z = t.z + half * t.step;
      for (let f = 0; f < floors; f++) {
        body.push({
          x,
          y: y0 + (f + 1) * FLOOR,
          z,
          depth: FLOOR,
          material: t.warm ? "buildingWarm" : "building",
          ao: 1 - 0.03 * Math.abs(i),
          step: t.step,
        });
      }
    }
    // 朝内那个侧面：沿 z 铺一排。跳过 j = half 那一格，它已经被正面那排占了
    for (let j = -half; j < half; j++) {
      const x = t.x + sideDir * half * t.step;
      const z = t.z + j * t.step;
      for (let f = 0; f < floors; f++) {
        body.push({
          x,
          y: y0 + (f + 1) * FLOOR,
          z,
          depth: FLOOR,
          material: t.warm ? "buildingWarm" : "building",
          ao: 0.94 - 0.02 * Math.abs(j),
          step: t.step,
        });
      }
    }
    // 楼顶：把 footprint 盖满，否则从上方能看进楼体内部（相机是俯视的）
    for (let i = -half; i <= half; i++) {
      for (let j = -half; j <= half; j++) {
        body.push({
          x: t.x + i * t.step,
          y: y1,
          z: t.z + j * t.step,
          depth: 0.9,
          material: t.warm ? "buildingWarm" : "building",
          ao: 1,
          step: t.step,
        });
      }
    }

    /**
     * 窗格。
     *
     * 一层楼给一到两扇，横向隔一格——排满会读成一张网格贴图，
     * 而 §6 要的是"窗格"这个可数的识别物。窗户略微探出墙面 0.08，
     * 免得和墙面 z-fighting。
     */
    for (let f = 0; f < floors; f++) {
      for (let i = -half; i <= half; i++) {
        if ((i + f) % 2 !== 0) continue;
        const x = t.x + i * t.step;
        const y = y0 + f * FLOOR + FLOOR * 0.55;
        windows.push(x, y, t.z + half * t.step + t.step * 0.5 + 0.08, hash2(x * 3.1, y * 5.7 + t.seed), 0);
      }
      for (let j = -half; j < half; j += 2) {
        if ((j + f) % 2 !== 0) continue;
        const z = t.z + j * t.step;
        const y = y0 + f * FLOOR + FLOOR * 0.55;
        windows.push(
          t.x + sideDir * (half * t.step + t.step * 0.5 + 0.08),
          y,
          z,
          hash2(z * 3.1, y * 5.7 + t.seed + 11),
          sideDir,
        );
      }
    }

    baseFloor += floors;
  }

  return { body, windows };
}

export function createCityWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];
  let coolMaterials: MeshLambertMaterial[] = [];
  let warmMaterials: MeshLambertMaterial[] = [];

  /** 窗灯：位置固定、颜色随时刻改的加性小方块 */
  let windowMesh: InstancedMeshType | null = null;
  let windowAt: Float32Array = new Float32Array(0);
  let windowCount = 0;
  /** 点亮率 0~1，按作息算 */
  let litRatio = 0;
  const warmLight = new Color(0xffd79a);
  const coolLight = new Color(0xbfe0ff);

  /** 信标：楼顶一点红光，按秒闪 */
  let beaconMesh: InstancedMeshType | null = null;
  let beaconCount = 0;
  const beaconColor = new Color(0xff5a4a);
  const tmpColor = new Color();
  let lastT = 0;

  /**
   * 窗灯重涂。
   *
   * 点亮与否用**逐窗哈希与点亮率比大小**，而不是随机数：
   * 同一扇窗在同一个点亮率下永远是同一个状态，于是"天黑了灯一扇一扇亮起来"
   * 是一条稳定的序列，而不是每帧乱闪。截图也因此逐像素可重现。
   */
  const paintWindows = () => {
    if (!windowMesh) return;
    const visible = litRatio > 0.01;
    windowMesh.visible = visible;
    if (!visible) return;
    for (let i = 0; i < windowCount; i++) {
      const seed = windowAt[i * 2];
      const warm = windowAt[i * 2 + 1];
      const on = seed < litRatio;
      if (!on) {
        tmpColor.setRGB(0, 0, 0);
      } else {
        // 冷暖两档窗灯。整片一个色读成一块发光的板，而真实的城市窗灯是杂色的
        tmpColor.copy(warm > 0.5 ? warmLight : coolLight).multiplyScalar(0.55 + 0.45 * ((seed * 7) % 1));
      }
      windowMesh.setColorAt(i, tmpColor);
    }
    if (windowMesh.instanceColor) windowMesh.instanceColor.needsUpdate = true;
  };

  /** 信标：一秒一闪。相位按楼错开，同步闪会读成一排装饰灯 */
  const paintBeacons = (t: number) => {
    if (!beaconMesh) return;
    lastT = t;
    for (let i = 0; i < beaconCount; i++) {
      const blink = Math.max(0, Math.sin(t * 1.9 + i * 2.1)) ** 6;
      tmpColor.copy(beaconColor).multiplyScalar(0.25 + 0.75 * blink);
      beaconMesh.setColorAt(i, tmpColor);
    }
    if (beaconMesh.instanceColor) beaconMesh.instanceColor.needsUpdate = true;
  };

  return {
    env: ENV,

    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      /** 中央低层区的半宽（归一到该层的视锥半宽）。竖屏放宽，理由同前四个场景（§7.2） */
      const core = setup.portrait ? 0.5 : 0.42;

      /** 路面：几乎平的地面，压一道道横向的路 */
      const ground = (x: number, z: number): number => (valueNoise(x, z, 30) - 0.5) * 1.2;

      const spec: GroundSpec = {
        rings: lite
          ? [
              { from: 0, to: 104, step: 2, slab: 3 },
              { from: 104, to: Z_FAR, step: 5, slab: 7 },
            ]
          : [
              { from: 0, to: 62, step: 1, slab: 2 },
              { from: 62, to: 104, step: 2, slab: 3 },
              { from: 104, to: 190, step: 3, slab: 5 },
              { from: 190, to: Z_FAR, step: 5, slab: 7 },
            ],
        height(x, z) {
          return quant(ground(x, z));
        },
        material(cell: GroundCell) {
          /**
           * 道路。
           *
           * 判据取"横向的周期带"而不是噪声：路是直的，噪声给出的是一地花斑。
           * 路面用 building（冷灰）、路肩用 rockDark，两者差一档就够读出"这是路"。
           */
          const lane = Math.abs(((cell.z % 46) + 46) % 46);
          // 沥青比街区暗一档，路肩再亮一档。反过来给（路面亮）会让整片地面糊成一块
          if (lane < 7) return "rockDark";
          if (lane < 9) return "building";
          return valueNoise(cell.x + 21, cell.z, 9) > 0.72 ? "soil" : "building";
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
        coolMaterials.push(material);
      }

      // --- 三层天际线 ---
      /**
       * 三层的距离、颗粒与层数一起走。
       *
       * 层数上限按 §4.1 反解：中央那一段（|u| < core）的楼顶不能高过画面 60%，
       * 也就是在 d 格外不能超过 `0.06 × d × 1.063` 格 —— 240 格外是 15 格 ≈ 7 层。
       * 两侧不受这条约束，所以近层最高给到 16 层（32 格 @60 格 → 画面 19%）。
       */
      const layers = lite
        ? [
            { z: 78, count: 6, step: 1.6, half: 2, tall: 20 },
            { z: 170, count: 7, step: 2.6, half: 2, tall: 16 },
          ]
        : [
            { z: 72, count: 6, step: 1.7, half: 2, tall: 24 },
            { z: 118, count: 7, step: 1.6, half: 2, tall: 20 },
            { z: 168, count: 8, step: 2.2, half: 2, tall: 17 },
            { z: 246, count: 9, step: 3, half: 2, tall: 14 },
          ];

      const body: Voxel[] = [];
      const winSpots: number[] = [];
      const roofs: { x: number; y: number; z: number }[] = [];
      let seed = 0;
      for (const layer of layers) {
        for (let i = 0; i < layer.count; i++) {
          seed++;
          const half = frustumHalfWidth(layer.z, aspect, setup.fovDeg);
          // 沿画宽均匀铺开再抖一点：等距会读成一排栅栏
          const u = ((i + 0.5) / layer.count - 0.5) * 2 * (0.95 + 0.1 * hash2(seed, 1.3));
          const x = Math.round(u * half);
          const z = -(layer.z + Math.round((hash2(seed, 2.7) - 0.5) * layer.z * 0.28));
          /**
           * 中央低层区的判据要用**该层自己的视锥半宽**归一。
           *
           * 第一版拿中层的半宽（149 格）去除近层的 x（最大只有 62 格），
           * 于是近层整排楼都被判成"中央"、全部压到 3 ~ 6 层——
           * 画面上是一片矮盒子而不是天际线。归一的分母必须和被归一的量同一个距离。
           */
          const central = Math.abs(u) < core;
          const floors = central
            ? 3 + Math.round(hash2(seed, 4.1) * 3)
            : 5 + Math.round(hash2(seed, 4.1) * (layer.tall - 5));
          const tower: Tower = {
            x,
            z,
            half: layer.half + (hash2(seed, 5.3) > 0.6 ? 1 : 0),
            floors,
            step: layer.step,
            warm: hash2(seed, 6.7) > 0.45,
            seed,
          };
          const built = buildTower(tower, quant(ground(x, z)));
          body.push(...built.body);
          winSpots.push(...built.windows);
          // 信标只给高楼：矮楼顶上挂红灯读成圣诞装饰
          if (!central && floors >= layer.tall - 2) {
            roofs.push({ x, y: quant(ground(x, z)) + floors * FLOOR + 1.2, z });
          }
        }
      }

      const coolMaterial = new MeshLambertMaterial({ color: 0xffffff });
      const warmMaterial = new MeshLambertMaterial({ color: 0xffffff });
      for (const [material, accept] of [
        [warmMaterial, (v: Voxel) => isWarm(v.material)] as const,
        [coolMaterial, (v: Voxel) => !isWarm(v.material)] as const,
      ]) {
        const mesh = buildVoxelMesh(body.filter(accept), material, {
          castShadow: quality === "full",
          receiveShadow: quality === "full",
          jitter: 0.035,
        });
        scene.add(mesh);
        meshes.push(mesh);
      }
      coolMaterials.push(coolMaterial);
      warmMaterials.push(warmMaterial);

      // --- 窗灯 ---
      windowCount = Math.floor(winSpots.length / 5);
      windowAt = new Float32Array(windowCount * 2);
      windowMesh = new InstancedMesh(
        new BoxGeometry(1, 1, 1),
        // 加性 + 不写深度。窗灯贴在楼墙上，身后总有不透明像素，所以加性成立
        new MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: AdditiveBlending, depthWrite: false }),
        Math.max(1, windowCount),
      );
      windowMesh.count = windowCount;
      {
        const m = new Matrix4();
        const q = new Quaternion();
        const p = new Vector3();
        const b = new Vector3();
        for (let i = 0; i < windowCount; i++) {
          const x = winSpots[i * 5];
          const y = winSpots[i * 5 + 1];
          const z = winSpots[i * 5 + 2];
          const s = winSpots[i * 5 + 3];
          const face = winSpots[i * 5 + 4];
          windowAt[i * 2] = s;
          windowAt[i * 2 + 1] = hash2(x * 1.7, z * 2.3);
          // 朝相机的窗是横长方形，朝侧面的窗要把厚薄两轴换过来
          if (face === 0) b.set(0.62, 0.5, 0.12);
          else b.set(0.12, 0.5, 0.62);
          p.set(x, y, z);
          m.compose(p, q, b);
          windowMesh.setMatrixAt(i, m);
        }
        windowMesh.instanceMatrix.needsUpdate = true;
      }
      paintWindows();
      scene.add(windowMesh);
      meshes.push(windowMesh);

      // --- 信标 ---
      beaconCount = roofs.length;
      beaconMesh = new InstancedMesh(
        new BoxGeometry(1, 1, 1),
        new MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: AdditiveBlending, depthWrite: false }),
        Math.max(1, beaconCount),
      );
      beaconMesh.count = beaconCount;
      {
        const m = new Matrix4();
        const q = new Quaternion();
        const p = new Vector3();
        const b = new Vector3(0.55, 0.55, 0.55);
        for (let i = 0; i < beaconCount; i++) {
          p.set(roofs[i].x, roofs[i].y, roofs[i].z);
          m.compose(p, q, b);
          beaconMesh.setMatrixAt(i, m);
        }
        beaconMesh.instanceMatrix.needsUpdate = true;
      }
      paintBeacons(0);
      scene.add(beaconMesh);
      meshes.push(beaconMesh);

      // --- 远端兜底地面 ---
      const farMat = new MeshLambertMaterial({ color: new Color(albedoOf("building")) });
      const far = new InstancedMesh(new BoxGeometry(9000, 1, 4000), farMat, 1);
      const m = new Matrix4();
      m.compose(new Vector3(0, -0.5, -Z_FAR - 2000), new Quaternion(), new Vector3(1, 1, 1));
      far.setMatrixAt(0, m);
      far.instanceMatrix.needsUpdate = true;
      scene.add(far);
      meshes.push(far);
      coolMaterials.push(farMat);

      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh);
          mesh.geometry.dispose();
          (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((mat) => mat.dispose());
          mesh.dispose();
        }
        meshes = [];
        coolMaterials = [];
        warmMaterials = [];
        windowMesh = null;
        windowAt = new Float32Array(0);
        windowCount = 0;
        beaconMesh = null;
        beaconCount = 0;
      };
    },

    animate(t: number) {
      // 楼体一格不动（§8：地形主体不做整体浮动），逐帧只重涂信标
      paintBeacons(t);
    },

    onLight(render: SkyRender) {
      for (const material of coolMaterials) materialTint(render, COOL_TINT, material.color);
      for (const material of warmMaterials) materialTint(render, WARM_TINT, material.color);

      /**
       * 窗灯的点亮率**按作息算**，不是按天黑算（§6 的"窗灯密度按时间计算"）。
       *
       * 三段叠起来：
       *   - `dark` 是"天够黑吗"，用 palette.intensity 反过来；
       *   - `evening` 是傍晚到深夜的下班曲线：19 点最满，越往后越少（人陆续睡了）；
       *   - `dawn`  是清晨那一小拨早起的灯。
       * 少了后两段，凌晨三点的城市会和晚上八点一样通亮，一眼假。
       */
      const dark = 1 - clamp01(render.palette.intensity / 0.45);
      const h = render.localHour;
      const evening = h >= 16 ? clamp01((h - 16) / 3) * clamp01((26 - h) / 5) : 0;
      const late = h < 5 ? clamp01((5.5 - h) / 3) * 0.35 : 0;
      const dawn = h >= 5 && h < 8 ? clamp01((h - 4.8) / 1.2) * clamp01((8 - h) / 2) * 0.45 : 0;
      litRatio = dark * clamp01(Math.max(evening, late, dawn) + 0.08);
      paintWindows();
      paintBeacons(lastT);
    },
  };
}
