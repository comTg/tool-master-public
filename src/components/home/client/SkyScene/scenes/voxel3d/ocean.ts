// 大海的三维体素世界（方案阶段 2R · VOX-02R）。
//
// 和 SVG 版最大的不同：这里没有"深度行"这种为了模拟透视而发明的结构。
// 相机是真透视的，所以海面老老实实是一张**水平高度场**——
// x/z 铺满视锥，y 是浪高。远近关系交给相机，空气透视交给雾。
//
// 全文的尺度约定：**一个水格 = 1 世界单位**，相机高度也用这个单位量（camera.ts）。
// 所有"多大、多远、多高"的判断都必须换算成屏幕占比再和 C 版比，
// 因为世界单位本身没有绝对意义——见 camera.ts 顶部那条 0.31/H 的换算。

import type { SkyRender } from "@/lib/sky-scene";
import {
  BoxGeometry,
  Color,
  InstancedMesh,
  type InstancedMesh as InstancedMeshType,
  Matrix4,
  MeshLambertMaterial,
  MeshPhongMaterial,
  Quaternion,
  type Scene,
  Vector3,
} from "three";
import { MATERIALS } from "../voxel/materials";
import type { MaterialId } from "../voxel/types";
import { type CameraSetup, frustumHalfWidth } from "./camera";
import type { VoxelWorld } from "./engine";
import { chamferBox } from "./roundedBox";

// ---------------------------------------------------------------------------
// 波面
// ---------------------------------------------------------------------------

/**
 * 高度量化步长。
 *
 * 这是把"起伏的布"变成"体素海"的唯一开关，也是本阶段返工前后差别最大的一个数。
 * 取 0.6 是逐像素对着 C 版量出来的。真正的判据不是"一级台阶多高"，
 * 而是**从浪谷到浪尖数得出几级**：参考图上一道浪能数出八九级，
 * 每级只跨一到两格，读起来是一道连续爬升的阶梯。
 * 量化步与浪幅必须一起看：0.7 配浪幅 4.2 时级数只剩六级，同一级会连成一大片平台，
 * 浪坡塌成梯田——那是本阶段返工时最像、也最容易被"看着挺整齐"骗过去的一版。
 *
 * 它和浪幅、斜率是**一组三个数**：浪幅 6.4 给出九级，
 * 而合成斜率 1.2/格 ≈ 1.7 级，恰好让阶梯每格上一级、偶尔上两级。
 */
const Y_STEP = 0.7;

/**
 * 峰谷落差（世界单位）。约 7 级台阶——与 C 版数出来的级数一致。
 *
 * 这个数是**和相机高度、格宽一起解出来的**，三者对不上就必然翻车，
 * 所以把反解过程记下来。在参考图上量两件事：
 *   - 近景一格约占画面高的 4.1% → 由 camera.ts 的 0.312/H 反解得 H ≈ 7.6；
 *   - 近处那道大浪的**浪尖落在地平线下方 4.1%**，浪脚落在地平线下方 25.9%。
 *     两式相除消去距离：浪尖高度 = 0.84 × 相机高度 → 6.4。
 *
 * 第二条是关键，也是最容易漏掉的一条：只量"浪在画面上有多高"是不够的，
 * 必须连**浪尖离地平线多近**一起量，才能把浪幅和相机高度分开解出来。
 * 早先只量了前者，解出的浪幅 5.3 偏小两成，画面上浪总差一口气到不了顶。
 *
 * 早先按"近景格子占 7%"反解过一版，那是把两块同高并排的格子误当成一块量的，
 * 解出来相机只有 4.5、浪幅被迫压到 3.4，画面上浪只有参考图的一半高——
 * 返工了三轮才发现根子在这一步的读数上。
 */
const WAVE_AMP = 6.4;

/** 倒角半径占边长的比例（§4.3：6% ~ 9%） */
const BEVEL = 0.075;

/**
 * 倒角补偿系数。
 *
 * 直接把边长 1 的倒角方块并排摆，两个相邻方块之间会留下一道 2×倒角 宽的 V 形沟——
 * 近景一格 77 像素时那是 12 像素的黑缝，整片海读成贴了瓷砖的墙，
 * 而 C 版参考图上**同高的相邻格子之间是连续平面**，倒角只在真正有高差的台阶处露出来。
 *
 * 解法不是把倒角调小（调小就没有棱高光了），是把方块**横向放大到倒角刚好被邻居吃掉**：
 * 令放大后的平顶宽度恰好等于格距，即 `s(0.5 − b) = 0.5` → `s = 1/(1 − 2b)`。
 * 此时 A 的平顶右缘与 B 的平顶左缘正好接上（不重叠，因此不会 z-fighting），
 * 而两者的倒角面互相插进对方肚子里、被平顶盖住。
 * 同高 → 连续平面；有高差 → 高的那块露出倒角亮边与侧面。正是要的效果。
 *
 * 纵向另算：要让平顶精确落在 `top`，中心必须放在 `top − sy(0.5 − b)`，
 * 且 `sy = 深度/(1 − b)` 才能让方块底面正好落在 `top − 深度`。
 */
const BOX_XZ = 1 / (1 - 2 * BEVEL);
const BOX_Y = 1 / (1 - BEVEL);
/** 平顶相对方块中心的高度，用来反推中心位置 */
const TOP_OFFSET = 0.5 - BEVEL;

/**
 * 波面：**一列被塑形过的主浪 + 三层调制**，不是五个正弦相加。
 *
 * 这是本阶段最后一次、也是幅度最大的一次返工，值得把"为什么不能相加"讲清楚。
 *
 * 相加的写法（前四版）无论怎么配权重都过不了同一关：正弦之和是近似高斯的，
 * 于是画面上是**一片高低差不多的小鼓包**，没有"一道浪"。想让浪峰到顶就得削平
 * （clamp），而削平出来的是字面意义上的平台——浪尖摊成三四格宽的白板，
 * 一道浪读起来像浮在海上的冰山。两头堵。
 *
 * 参考图的海本质上是**一列波**：每个波峰都到同样的高度、都是尖的，
 * 峰与峰之间是大片平坦的谷。所以这里换成：先取单一主浪，
 * 把它**塑形**成尖峰平谷，再用三层调制打破规则性。四步各管一件事：
 *
 * 1. `peak = m ** SHARP`（m 是主浪归一到 0~1）。幂次同时做两件事：
 *    把极值附近的曲率放大 SHARP 倍（浪尖收窄到两格，这是"浪"和"筏"的分界），
 *    并把谷压平（大片可读的深蓝，也就是画面里最重的那一档颜色）。
 * 2. `mound`：波矢**与主浪垂直**（即沿着浪脊）的一道波，让高度沿浪脊自己也起伏。
 *    没有它，浪脊是一道道等高的长垄，像沙洲不像浪。
 *    但下限不能压太低（这里 0.48）：压到 0.4 时一道浪会被切成互不相连的几段，
 *    参考图里的浪脊是**连续横贯画面**的，只是高低有起伏。
 * 3. `env`：两道很长的涌取较大者，把海面切成"平静区"与"大浪区"。
 *    少了这层疏密对比，画面再密也只是均匀的噪声。**下限必须压得很低**（这里 0.14）：
 *    相机只比浪尖高一格多，一旦到处都是大浪，浪谷全被前一道浪挡住，
 *    画面上就只剩浪尖那几档亮色——参考图里占一半面积的深蓝浪谷，
 *    正是靠"大片平静区可以一眼看到底"才露出来的。
 * 4. `detail`：碎波与细纹，**乘在 peak 上**——只加在浪身上，
 *    否则平静区也一片碎，第 3 步就白做了。
 *
 * 全程没有 clamp，因此没有任何字面意义上的平台：浪尖是真的尖的。
 *
 * 最后还有一层**近端抹平**，见 nearCalm。
 */

/** 主浪波矢。λ = 2π/|k| ≈ 15.7 格，倾角 33.7°（C 版浪脊是左下→右上斜着走的） */
const MAIN_KX = 0.222;
const MAIN_KZ = 0.333;

/**
 * 主浪塑形幂次。
 *
 * 它和浪幅、量化步是**一组三个数**，一起决定浪尖有多尖：
 * 峰顶附近 `h ≈ A(1 − SHARP·δ²/4)`，掉一个量化步所需的相位
 * `δ = 2√(Y_STEP/(A·SHARP))`，除以 |k| 就是浪尖平台的半宽。
 * 这里 A=6.4、Y_STEP=0.7、SHARP=3 → 平台约两格宽，与参考图数出来的一致。
 * 调小到 1.8 平台就有四格（读成筏）；调大到 4 以上则中间档全被压没，
 * 整片海只剩谷和尖，五档水色读不出来。
 */
const SHARP = 3;

/**
 * 近端浪幅衰减。
 *
 * 画面底边打到平均水位的距离约 18 格，比这更近的水只有在**浪尖高到冒出底边**时才入画。
 * 可那种格子的屏占比是中景的四到五倍——一格白沫就能糊掉画面左下角三分之一，
 * 这是最后一轮返工里最刺眼的一处穿帮，参考图从头到尾没有这种块。
 *
 * 所以近端把浪幅抹回平均水位：9 格以内全平（整片落在底边之下、根本不入画），
 * 22 格外满幅，中间平滑过渡。它与远端的动效衰减（rowSpeed）是同一个手法的两头，
 * 都是"看不见的地方不要花代价、也不要制造穿帮"。
 */
const NEAR_CALM = 9;
const NEAR_FULL = 22;

function nearCalm(z: number): number {
  const d = Math.abs(z);
  if (d >= NEAR_FULL) return 1;
  if (d <= NEAR_CALM) return 0;
  const u = (d - NEAR_CALM) / (NEAR_FULL - NEAR_CALM);
  return u * u * (3 - 2 * u);
}

/**
 * 归一化波面值 0 ~ 1，直接就是"占满幅的几成"。
 * `t` 为秒，`speed` 为该处的相位推进倍率（近处 1、远处 0，见 rowSpeed）。
 */
function wave(x: number, z: number, t: number, speed: number): number {
  const main = Math.sin(MAIN_KX * x + MAIN_KZ * z - t * speed);
  // 沿浪脊方向（与主浪波矢垂直）：让一道浪是"中间高两边矮的丘"而不是等高长垄
  const ridge = Math.sin(-0.238 * x + 0.159 * z + 1.9 - 0.55 * t * speed);
  const swellA = Math.sin(0.052 * x + 0.078 * z + 4.3 - 0.3 * t * speed);
  const swellB = Math.sin(-0.045 * x + 0.052 * z + 1.1 - 0.22 * t * speed);
  const chop = Math.sin(0.44 * x + 0.62 * z + 2.4 - 1.4 * t * speed);
  const fine = Math.sin(0.85 * x + 0.53 * z + 5.1 - 1.7 * t * speed);

  const peak = (0.5 + 0.5 * main) ** SHARP;
  const mound = 0.48 + 0.52 * (0.5 + 0.5 * ridge);
  // 取两道涌的较大者而不是平均：平均会让"两道都强"才起大浪，大浪区少得可怜
  const e = Math.max(0.5 + 0.5 * swellA, 0.5 + 0.5 * swellB);
  const env = 0.14 + 0.86 * e ** 1.8;
  const detail = (chop * 0.05 + fine * 0.028) * (0.3 + 0.7 * peak);

  /**
   * 底数 0.13 是"平静水面"的水位，不是浪谷。
   *
   * 它必须落在**中蓝那一档之内**：平静区占的屏幕面积很大，
   * 给低了（试过 0.09，掉进暗蓝档）整个近景是一片压抑的深色，
   * 而参考图里平静水面是明确的中蓝，最暗的那一档只出现在浪与浪之间的谷里。
   */
  const v = 0.13 + 0.87 * peak * mound * env * nearCalm(z) + detail * nearCalm(z);
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 波值 → 顶面高度。塑形已经在 wave 里做完，这里只做量化 */
function crestHeight(w: number): number {
  return Math.round((WAVE_AMP * w) / Y_STEP) * Y_STEP;
}

/** 平均水位。岛屿吃水线与远端兜底板都钉在它上面 */
const SEA_LEVEL = crestHeight(0.18);

// ---------------------------------------------------------------------------
// 取景与分环
// ---------------------------------------------------------------------------

/**
 * 网格远端。之外由兜底板 + 雾接管。
 *
 * 224 格处水面只在地平线下方约 2.2% 高度处，雾已经吃掉九成，
 * 再往外画也只是给那条 20 像素的带子加实例数。
 */
const Z_FAR = 224;

/** 动效衰减区间：近处满速推进，62 格外完全静止（见 rowSpeed） */
const MOTION_FULL = 40;
const MOTION_NONE = 62;

/**
 * 相位推进倍率随距离衰减到 0。
 *
 * 为什么要衰减而不是整片一起动：逐帧重写实例矩阵的开销与实例数成正比，
 * 而 62 格之外的水面已经被透视压进地平线下方 4% 的一条带子里，
 * 动不动肉眼分辨不出。衰减到 0 之后远端整块可以只算一次、永不更新，
 * 而且**衰减是连续的**，近静交界处高度天然对齐，不会露出一道台阶。
 */
function rowSpeed(z: number): number {
  const d = Math.abs(z);
  if (d <= MOTION_FULL) return 1;
  if (d >= MOTION_NONE) return 0;
  const u = (d - MOTION_FULL) / (MOTION_NONE - MOTION_FULL);
  return 1 - u * u * (3 - 2 * u);
}

interface Ring {
  /** 该环的近端（含）与远端（不含），单位为格 */
  from: number;
  to: number;
  /** 格宽。远处用大格是唯一能把网格铺到地平线而不炸实例数的办法 */
  step: number;
  /** 柱体高度。只需盖住与最矮邻居的高差，多出来的部分永远看不见 */
  slab: number;
}

/**
 * 分环。
 *
 * 同一环内格宽恒定，跨环翻倍——屏幕上的格子视角大小因此始终落在 2:1 的带内，
 * 而实例数是均匀铺满的三分之一。翻倍处确实有一道颗粒突变，
 * 但它落在 100 格外、雾已经吃掉一半的地方，比"整片用大格"或"整片用小格"都划算。
 */
function rings(zNear: number, lite: boolean): Ring[] {
  const k = lite ? 2 : 1;
  return [
    { from: zNear, to: MOTION_NONE, step: k, slab: 2 * k },
    { from: MOTION_NONE, to: 104, step: k, slab: 2 * k },
    { from: 104, to: Z_FAR, step: 2 * k, slab: 3.4 * k },
  ];
}

// ---------------------------------------------------------------------------
// 海面
// ---------------------------------------------------------------------------

interface Shore {
  x: number;
  z: number;
  /** 该半径内水面被抹平并转成浅滩色 */
  radius: number;
}

interface WaterRow {
  z: number;
  step: number;
  slab: number;
  x0: number;
  /** 相位推进倍率，整行相同 */
  speed: number;
  /** 量化后的顶面高度 */
  h: Float32Array;
  /** 归一化波值，材质分档用 */
  w: Float32Array;
  /** 浅滩权重 0~1，1 为完全在岛影响范围内 */
  shore: Float32Array;
}

/**
 * 铺一张覆盖视锥的水面。
 *
 * 只铺视锥内的格子：矩形铺满的话远端两侧有大半在画面外，白算两三万个实例。
 * 近端起点不是"画面底边打到水面的距离"，而要再往前推——浪尖高出水面 3.4，
 * 在底边射线之上，所以比底边更近的浪**照样入画**。少推这一段，
 * 画面最下缘会缺一条，露出兜底渐变。
 */
function buildRows(setup: CameraSetup, aspect: number, lite: boolean, shores: Shore[]): WaterRow[] {
  const tanDown = Math.tan((setup.fovDeg * Math.PI) / 360 - setup.pitch);
  const zNear = Math.max(3, Math.floor((setup.height - WAVE_AMP) / tanDown) - 1);
  const out: WaterRow[] = [];

  for (const ring of rings(zNear, lite)) {
    for (let z = ring.from; z < ring.to; z += ring.step) {
      const half = frustumHalfWidth(z, aspect, setup.fovDeg) + 2 * ring.step;
      const x0 = -Math.ceil(half / ring.step) * ring.step;
      const count = Math.floor((-x0 * 2) / ring.step) + 1;
      const shore = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const x = x0 + i * ring.step;
        let s = 0;
        for (const isle of shores) {
          const d = Math.hypot(x - isle.x, -z - isle.z);
          // 岛脚外两格开始起效，到十一格外完全消失
          s = Math.max(s, 1 - clamp01((d - isle.radius - 1.5) / 9.5));
        }
        shore[i] = s;
      }
      out.push({
        z,
        step: ring.step,
        slab: ring.slab,
        x0,
        speed: rowSpeed(z),
        h: new Float32Array(count),
        w: new Float32Array(count),
        shore,
      });
    }
  }
  return out;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 按行采样波面。分成独立一趟是为了让下一趟能拿到前后行的高度算 AO 与柱体深度 */
function sampleRows(rows: WaterRow[], t: number): void {
  for (const row of rows) {
    for (let i = 0; i < row.h.length; i++) {
      const x = row.x0 + i * row.step;
      const w = wave(x, -row.z, t, row.speed);
      row.w[i] = w;
      // 岛脚附近抹平到平均水位：C 版岛屿周围是一圈平静的浅色浅滩，
      // 而不是浪直接拍在退台上。顺带避免浪尖把最低那级退台切开
      row.h[i] = SEA_LEVEL + (crestHeight(w) - SEA_LEVEL) * (1 - row.shore[i] * 0.85);
    }
  }
}

function pick(row: WaterRow | undefined, x: number, fallback: number): number {
  if (!row) return fallback;
  const i = Math.round((x - row.x0) / row.step);
  return i >= 0 && i < row.h.length ? row.h[i] : fallback;
}

/**
 * 水色分档。
 *
 * 两条轴，缺一档 C 版那种通透感就出不来：
 *
 * - **高度**给出五档本色：浪谷暗蓝 → 中蓝 → 亮蓝 → 亮青 → 象牙白浪冠。
 * - **朝向**再提一档：朝相机那面的浪坡把天光反射回来，是画面里最显眼的那抹青绿。
 *   只按高度分档会让整片海读成一张等高线图，少掉浪的体积感。
 */
function tierOf(top: number, facing: number, behind: number, shore: number, foamMask: number): MaterialId {
  // 岛脚浅滩：整片提到亮青，与 C 版岛屿周围那圈浅水一致
  if (shore > 0.45) return "waterShallow";

  /**
   * 分档按**量化后的高度**而不是连续波值。
   *
   * 两者只差一步取整，读图效果却完全不同：按连续波值分档时，色阶的边界
   * 和方块的台阶边界对不齐，同一级台阶上会横跨两种水色，画面糊成渐变；
   * 按量化高度分档则一级台阶恰好一种色，五档水色与七级台阶严丝合缝，
   * 这正是 C 版"水色分层至少 5 档"读得出来的原因。
   *
   * 白沫是唯一的例外：它还要再乘一道高频掩膜切碎，
   * 否则整条浪脊同高时会连成一块没有结构的白板（阶段 2 复盘第 4 条）。
   */
  /**
   * 分档按**归一化浪高**（顶面高度 ÷ 峰高），阈值是对着参考图的亮度直方图配的。
   *
   * 两个容易想当然的点：
   *
   * 1. 输入必须是**量化后**的高度。这样色阶的边界天然落在台阶的边界上；
   *    用连续波值分档时同一级台阶上会横跨两种水色，画面糊成渐变，
   *    五档水色也就读不出来了（README 读图规格：水色分层至少 5 档）。
   * 2. 阈值是按**屏幕占比**而不是格子数配的。浪尖那几级朝着相机、几乎不被遮挡，
   *    一格能占好几格的屏幕面积；浪谷那几级大半藏在前一道浪后面。
   *    所以亮档要给得比"看起来该有的比例"更吝啬——按格子数算亮青只有一成，
   *    落到画面上却是三成，第一版就是这么整片泛白的。
   */
  const hr = top / WAVE_AMP;

  if (hr >= 0.8) return foamMask > 0.22 ? "foam" : "waterShallow";
  // 浪冠边缘按掩膜切碎，否则整条浪脊同高时会连成一块没有结构的白板（阶段 2 复盘第 4 条）
  if (hr >= 0.74) return foamMask > 0.5 ? "foam" : "waterShallow";
  if (hr >= 0.6) return "waterShallow";

  /**
   * 白沫顺着**迎面坡**往下淌。
   *
   * 这是最后一处对不上的地方：只按高度分档时，白沫是扣在浪尖上的一顶帽子；
   * 而参考图里白沫是**沿着浪朝相机的那一面一路铺下四五级台阶**的——
   * 浪在这一面正在破碎，背面则还是干净的蓝。同一个高度、朝向不同，颜色就不同，
   * 所以这一条必须看 facing，高度分档做不到。
   * 白沫之下再垫一档亮青，就是参考图上"白→青→蓝"那道最显眼的渐层。
   *
   * 判据必须锚在**身后那一格是不是浪冠**（`behind`），不能只看自己坡陡不陡：
   * 中景里到处都有两级的落差，只看坡度会让白沫散成一地互不相干的白点，
   * 像水面漂着碎冰。锚住浪冠之后，白沫是从浪脊连续淌下来的一条，才读得成"浪在破"。
   */
  const crestBehind = behind / WAVE_AMP >= 0.74;
  if (crestBehind && facing > Y_STEP * 1.2 && foamMask > 0.72) return "foam";
  if (crestBehind || (facing > Y_STEP * 1.3 && hr >= 0.32)) return "waterShallow";

  // 迎面坡再提一档：朝相机那面的浪坡把天光反射回来，是画面里最显眼的那抹青绿。
  // 门槛要卡在"落差两级以上"——卡低了每个下坡格都被提亮，整片海一起泛白
  if (hr >= 0.24 || facing > Y_STEP * 2.5) return "water";
  if (hr >= 0.112) return "waterFar";
  return "waterDeep";
}

/**
 * 固定 seed 的高频掩膜。用来把浪冠打碎成"碎浪"而不是一条连续白边。
 *
 * 必须用**哈希**而不是两道高频正弦。正弦看着随机，但采样点是整数格，
 * 于是 sin(1.73x) 这类项会以约 3.6 格为周期规律地对齐，白沫立刻排成棋盘格——
 * 实机图上那片"白瓷砖"就是这么来的，远看比连成一条白边还假。
 * 哈希没有周期，同一个 (x, z) 又永远给同一个值，因此截图仍逐像素可重现。
 */
function mask(x: number, z: number): number {
  const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * 浪冠掩膜：一层**平滑值噪声**，特征尺度约 3.5 格。
 *
 * 三种做法都试过，只有这一种能用：
 *   - 逐格哈希 → 椒盐噪点，白沫像撒了盐；
 *   - 按 2×2 取整再哈希 → 大块棋盘格，在宽阔的平顶浪脊上一眼就看出是网格；
 *   - 双线性插值的值噪声 → 有机的斑块，边缘参差，正是 C 版"碎浪"的样子。
 * 它同样只依赖坐标，因此截图仍逐像素可重现。
 */
function foamMask(x: number, z: number): number {
  const fx = x / 3.5;
  const fz = z / 3.5;
  const xi = Math.floor(fx);
  const zi = Math.floor(fz);
  const xf = fx - xi;
  const zf = fz - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = mask(xi, zi);
  const b = mask(xi + 1, zi);
  const c = mask(xi, zi + 1);
  const d = mask(xi + 1, zi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

// ---------------------------------------------------------------------------
// 岛屿
// ---------------------------------------------------------------------------

interface LandVoxel {
  x: number;
  y: number;
  z: number;
  /** 柱体高度，向下延伸 */
  depth: number;
  material: MaterialId;
  ao: number;
}

/**
 * 一座岛。
 *
 * C 版的岛是**梯田状分层退台**：从水面往上依次是浅色岩台、沙层、蓝灰岩带、草皮顶盖，
 * 每级退台宽一到两格，四到六层，顶上两三棵树。这里按切比雪夫距离退台——
 * 方块世界里方的轮廓比圆的更对味，也天然给出"每级退台宽度一致"的读图特征。
 */
function buildIsland(cx: number, cz: number, radius: number, seed: number, lite: boolean): LandVoxel[] {
  // seed 必须是整数：树位选点用的是取模，喂浮点进去永远不会命中，一棵树都长不出来
  const out: LandVoxel[] = [];
  const trees: { x: number; z: number; y: number }[] = [];
  /**
   * 每退一环抬升多少（世界单位）。
   *
   * 1.0（正好一格）是量出来的：C 版岛屿的退台**踏面比踢面宽**——
   * 一级台阶横向一到两格、纵向只有半格上下，读起来是"缓缓摞起来的梯田"。
   * 给整格就成了陡峭的阶梯金字塔，也就是返工前那版岛看着像一堵墙的原因。
   * 岛屿与海面共用同一个 Y_STEP，这是两者颗粒对得上的前提。
   */
  const rise = 1.0;
  const peak = SEA_LEVEL + radius * rise;

  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      // 用切比雪夫距离而不是欧氏：方块世界里方的轮廓比圆的更对味，
      // 也天然给出"每级退台宽度一致"这个读图特征
      const d = Math.max(Math.abs(dx), Math.abs(dz));
      if (d > radius) continue;

      // 退台 + 确定性起伏。没有起伏就是一座标准金字塔，一眼假
      const wobble = Math.sin(dx * 0.9 + dz * 1.3 + seed) * 0.45 + Math.sin(dx * 1.7 - dz * 0.6 + seed * 2) * 0.3;
      const y = Math.round((peak - d * rise + wobble) / Y_STEP) * Y_STEP;
      // 吃水线以下不生成：岛脚淹在浅滩里，露出的最低一级刚好在平均水位上
      if (y <= SEA_LEVEL) continue;

      const rel = (y - SEA_LEVEL) / (peak - SEA_LEVEL);
      // 自下而上：浅色岩台 → 沙层 → 蓝灰岩带 → 一行深土 → 草皮顶盖。
      // 那一行 soil 不是装饰，是 README 读图规格第 3 条：草色不能直接切到岩色
      const material: MaterialId =
        rel > 0.76 ? "grass" : rel > 0.66 ? "soil" : rel > 0.58 ? "rockCool" : rel > 0.18 ? "sand" : "rock";

      out.push({
        x: cx + dx,
        y,
        z: cz + dz,
        // 一路填到水面以下：岛是实心的，退台的正面必须连续，不能露出下面的水
        depth: y - SEA_LEVEL + 1.5,
        material,
        ao: 1 - 0.05 * Math.max(0, 2 - d),
      });

      if (rel > 0.74 && (dx * 7 + dz * 13 + seed) % 9 === 0) trees.push({ x: cx + dx, z: cz + dz, y });
    }
  }

  for (const t of trees.slice(0, lite ? 1 : 3)) {
    // 树干一段两格，树冠两层：下层 3×3 深绿、上层十字亮绿。
    // 树是岛上的细节，一棵树的树冠不能比半座岛还宽——阶段 2 在这上面翻过一次车
    out.push({ x: t.x, y: t.y + 2, z: t.z, depth: 2, material: "wood", ao: 1 });
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        out.push({
          x: t.x + dx,
          y: t.y + 3,
          z: t.z + dz,
          depth: 1,
          material: "leafDeep",
          ao: 1 - 0.05 * (Math.abs(dx) + Math.abs(dz)),
        });
        if (Math.abs(dx) + Math.abs(dz) <= 1)
          out.push({ x: t.x + dx, y: t.y + 4, z: t.z + dz, depth: 1, material: "leaf", ao: 1 });
      }
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------

/** WebGL 路径的反照率。缺省回退到 SVG 路径那份，见 types.ts 的 albedo3d */
function albedoOf(id: MaterialId): string {
  const spec = MATERIALS[id];
  return spec.albedo3d ?? spec.albedo;
}

export function createOceanWorld(quality: "full" | "lite"): VoxelWorld {
  const lite = quality === "lite";
  let meshes: InstancedMeshType[] = [];
  let waterMaterial: MeshPhongMaterial | null = null;

  // 近端（动效）与远端（静止）分成两个网格：逐帧只需重写近端那一个的缓冲区
  let nearMesh: InstancedMeshType | null = null;
  let nearRows: WaterRow[] = [];

  const matrix = new Matrix4();
  const pos = new Vector3();
  const scale = new Vector3();
  // 必须是真的 Quaternion 实例：Matrix4.compose 读的是内部字段 _x/_y/_z/_w，
  // 传字面量 { x, y, z, w } 会让整个矩阵变成 NaN，画面上什么都不出现
  const quat = new Quaternion();
  const color = new Color();

  /** 把一批行写进实例缓冲。建场与逐帧动效走的是同一条路径 */
  const writeRows = (mesh: InstancedMeshType, rows: WaterRow[], t: number) => {
    sampleRows(rows, t);
    let n = 0;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const prev = rows[r - 1];
      const next = rows[r + 1];
      for (let i = 0; i < row.h.length; i++) {
        const x = row.x0 + i * row.step;
        const top = row.h[i];
        const left = i > 0 ? row.h[i - 1] : top;
        const right = i < row.h.length - 1 ? row.h[i + 1] : top;
        /**
         * `rows` 是 buildRows 从近往远铺的，所以 **`prev` 更近、`next` 更远**。
         *
         * 这两个名字曾经写反过，后果不是"少一点效果"而是整条规则做的是相反的事：
         * "迎面坡提一档"提的是**背坡**，亮青与白沫全跑到了浪的背面，
         * 而参考图里破碎的那一面朝着相机。写反了画面照样能看，只是永远对不上。
         */
        const front = pick(prev, x, top);
        const back = pick(next, x, top);

        const sy = row.slab * BOX_Y;
        scale.set(row.step * BOX_XZ, sy, row.step * BOX_XZ);
        pos.set(x, top - sy * TOP_OFFSET, -row.z);
        matrix.compose(pos, quat, scale);
        mesh.setMatrixAt(n, matrix);

        // 方块世界的 AO 只取决于邻居：被高邻居围得越多越暗。比 SSAO 便宜且更干净
        const taller = (left > top ? 1 : 0) + (right > top ? 1 : 0) + (back > top ? 1 : 0) + (front > top ? 1 : 0);
        const ao = 1 - 0.045 * taller;
        // facing：朝相机那面的落差。正值说明这一格比它前面那格高，也就是迎面坡
        const facing = (top - front) / row.step;
        const id = tierOf(top, facing, back, row.shore[i], foamMask(x, -row.z));
        // 固定 seed 的微色差：同一片水里逐格差一点点，去掉"整片纯色"的塑料感
        const jitter = 1 + 0.055 * (mask(x * 1.7, row.z * 2.3) - 0.5) * 2;
        color.set(albedoOf(id)).multiplyScalar(ao * jitter);
        mesh.setColorAt(n, color);
        n++;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  const countOf = (rows: WaterRow[]) => rows.reduce((sum, row) => sum + row.h.length, 0);

  return {
    mount(scene: Scene, setup: CameraSetup, aspect: number) {
      /**
       * 岛屿的位置。
       *
       * 距离决定颗粒：岛在 46 格外时一格约占画面高的 2%，
       * 比近景水面（5.7%）细一档、比远景水面粗——正是"岛是中景"该有的关系。
       * 半径 9 于是换算成约 19% 的画宽，和 C 版量到的岛屿宽度同档。
       * 但窄视口（竖屏）下 46 格处的视锥半宽只剩十四格，两座岛会在画面中央撞上，
       * 所以再按"视锥半宽至少是岛宽的 2.4 倍"往外推。
       */
      const radius = lite ? 7 : 9;
      let islandZ = 46;
      while (islandZ < 120 && frustumHalfWidth(islandZ, aspect, setup.fovDeg) < radius * 2.4) islandZ += 2;
      const edge = frustumHalfWidth(islandZ, aspect, setup.fovDeg);
      // 岛心压在画面边缘内侧半个岛：C 版两座岛都是被画框切掉外侧一半的
      const islandX = edge - radius + 0.5;
      const shores: Shore[] = [
        { x: -islandX, z: -islandZ, radius },
        { x: islandX, z: -islandZ, radius },
      ];

      // --- 海面 ---
      const rows = buildRows(setup, aspect, lite, shores);
      nearRows = rows.filter((row) => row.speed > 0);
      const staticRows = rows.filter((row) => row.speed === 0);

      const waterGeo = chamferBox(BEVEL);
      // Phong 而不是 Lambert：水面需要一道镜面高光。它同时兑现了两件事——
      // 正午太阳在远处水面上压出的亮带，和夜里的月光波道（§6 大海一行的"天体倒光"）。
      // 高光色在 onLight 里跟着光源走，所以拖时间时波道会跟着太阳/月亮移动。
      waterMaterial = new MeshPhongMaterial({ color: 0xffffff, specular: 0x101418, shininess: 50 });

      const water = new InstancedMesh(waterGeo, waterMaterial, countOf(nearRows));
      // **水面不投影**：一次阴影重烘等于把所有 castShadow 的实例在深度图上再画一遍，
      // 海面上万个实例全丢进去一次就是几十毫秒，正好撞穿 §9 的 32ms 线。
      // 而海面自投影的效果本来就由逐实例 AO 表达了。
      water.castShadow = false;
      water.receiveShadow = quality === "full";
      writeRows(water, nearRows, 0);
      scene.add(water);
      meshes.push(water);
      nearMesh = water;

      const waterFar = new InstancedMesh(waterGeo, waterMaterial, countOf(staticRows));
      waterFar.castShadow = false;
      waterFar.receiveShadow = false;
      writeRows(waterFar, staticRows, 0);
      scene.add(waterFar);
      meshes.push(waterFar);

      // --- 陆地 ---
      const land = [
        ...buildIsland(-islandX, -islandZ, radius, 3, lite),
        ...buildIsland(islandX, -islandZ, radius, 7, lite),
      ];
      const landGeo = chamferBox(BEVEL);
      const landMesh = new InstancedMesh(landGeo, new MeshLambertMaterial({ color: 0xffffff }), land.length);
      landMesh.castShadow = quality === "full";
      landMesh.receiveShadow = quality === "full";
      for (let i = 0; i < land.length; i++) {
        const v = land[i];
        const sy = v.depth * BOX_Y;
        scale.set(BOX_XZ, sy, BOX_XZ);
        pos.set(v.x, v.y - sy * TOP_OFFSET, v.z);
        matrix.compose(pos, quat, scale);
        landMesh.setMatrixAt(i, matrix);
        const jitter = 1 + 0.05 * Math.sin(v.x * 12.9898 + v.z * 78.233 + v.y * 3.7);
        color.set(albedoOf(v.material)).multiplyScalar(v.ao * jitter);
        landMesh.setColorAt(i, color);
      }
      landMesh.instanceMatrix.needsUpdate = true;
      if (landMesh.instanceColor) landMesh.instanceColor.needsUpdate = true;
      scene.add(landMesh);
      meshes.push(landMesh);

      // --- 远端兜底 ---
      // 网格之外还有一大片海。这块板子贴着平均水位，交给雾淡出到地平线色；
      // Z_FAR 处雾已经吃掉九成，所以它在画面上只是地平线下那条两个百分点的带子
      const farGeo = new BoxGeometry(6000, 1, 3000);
      const farMat = new MeshLambertMaterial({ color: new Color(albedoOf("waterFar")) });
      const far = new InstancedMesh(farGeo, farMat, 1);
      matrix.compose(pos.set(0, SEA_LEVEL - 0.5, -Z_FAR - 1500), quat, scale.set(1, 1, 1));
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
        nearMesh = null;
        nearRows = [];
        waterMaterial = null;
      };
    },

    animate(t: number) {
      // 0.55 是观感口径：一个固定点的水位周期约 11s、浪峰行进约 1.4 格/s——
      // 一瞥能看出浪在走，又不至于让下 1/3 画面跟 Hero 抢注意力。
      // 曾是 0.42（周期 15s），实机反馈"海水不动"后提了 30%
      if (nearMesh) writeRows(nearMesh, nearRows, t * 0.55);
    },

    onLight(render: SkyRender) {
      // 高光色跟着光源走：正午是太阳压在远处水面上的亮带，夜里就是月光波道。
      // 强度不能线性跟随 intensity——夜里 intensity 掉到接近 0，
      // 波道会一起消失，而真实的月光波道恰恰是夜景里最亮的东西
      if (!waterMaterial) return;
      const lit = render.light.intensity;
      /**
       * 高光要**白天收、夜里放**，和直觉相反。
       *
       * 镜面反射是加性的白光，加多了会把水的色度整片洗掉：
       * 第一版白天给到 0.38、光斑指数只有 26（很宽的一坨），
       * 实测正面从应有的 `#1b79ad` 洗成 `#5588b7` —— 红通道整整高了三倍，
       * 而这一档正是画面里面积最大的那一档，于是"整片海发灰"。
       * 白天该有的是太阳压在远处水面上那一道**窄亮带**，不是满屏泛白，
       * 所以强度压到 0.06、指数抬到 50。
       *
       * 夜里反过来：月光波道是夜景里最亮的东西，强度放到 0.2、指数再抬，
       * 光斑更窄更亮，正是"月光在水面上拉出一条道"的样子。
       */
      waterMaterial.specular.set(render.light.color).multiplyScalar(0.06 + 0.14 * (1 - lit));
      waterMaterial.shininess = 50 + 40 * (1 - lit);
    },
  };
}
