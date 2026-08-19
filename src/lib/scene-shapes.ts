// 地表场景的轮廓生成器：把"山脊 / 丘陵 / 沙丘 / 云顶"这几类天际线生成为 SVG path。
//
// 所有生成器共用一套坐标约定，配合 SkyScene/scenes/_shared 的 <Band>：
//   - viewBox 固定为 0 0 100 100，preserveAspectRatio="none"
//   - x 从 -2 画到 102（左右各溢出 2 个单位），避免屏幕两端露出路径端点
//   - 返回 { d, edge }：d 是从轮廓一路填到 y=100 的闭合路径（近层因此能干净地盖住远层），
//     edge 是同一条轮廓线的开放版本，专供描边（山脊镶边、沙丘受光的脊线）用
//
// 为什么不用 preserveAspectRatio="slice"：那样图形会随屏幕比例被裁掉两侧，宽屏上
// 只剩中间一小段山脊。这里选择接受横向拉伸——地形横向拉长仍然读作地形，
// 而山脊被裁成半座山不行。振幅参数按 16:9 调，超宽屏上山会略扁，是可接受的代价。
//
// 纯函数模块：无 React、无 DOM。

import { mulberry32 } from "./prng";

/** 路径左右溢出量，保证两端不出现可见的端点 */
const OVERHANG = 2;

const round = (v: number) => Math.round(v * 100) / 100;

export interface Silhouette {
  /** 闭合路径：从轮廓一路填到 y=100。用来填色 */
  d: string;
  /**
   * 只有轮廓线本身的开放路径。用来描边——直接给 d 描边的话，
   * 闭合用的那条底边会在画面最下方留一道横线。
   */
  edge: string;
}

/** 把一串轮廓点包装成"填充路径 + 轮廓线"两份 */
function silhouette(points: string): Silhouette {
  return {
    d: `M${-OVERHANG} 100 L${-OVERHANG} ${points} L${100 + OVERHANG} 100 Z`,
    edge: `M${-OVERHANG} ${points}`,
  };
}

export interface RidgeOptions {
  seed: number;
  /** 主峰数量。越少越雄浑，越多越碎 */
  peaks: number;
  /** 山脊基准线（轮廓的最低处），viewBox 单位 */
  baseY: number;
  /** 峰顶相对基准线的最大抬升，viewBox 单位 */
  amplitude: number;
  /**
   * 峰形尖锐度 0~1。0 = 圆钝的老年山，1 = 刀劈斧削的雪线以上。
   * 实现上控制山腰折点向峰顶偏移的程度。
   */
  sharpness?: number;
  /** 次级碎峰的相对幅度 0~1，给山脊加细节 */
  roughness?: number;
}

/**
 * 锯齿山脊。用折线而非曲线：山体的边缘是岩石断面，任何平滑都会让它读成沙丘。
 *
 * 生成方式是"主峰 + 递归细分"：先按 peaks 均分出主峰位置与高度，再在相邻两点
 * 之间插入带随机扰动的中点（midpoint displacement），扰动幅度随层数指数衰减。
 * 这是分形地形的标准做法，比"叠正弦波"更像真山——正弦波再叠也带着周期性。
 */
export function ridgePath({
  seed,
  peaks,
  baseY,
  amplitude,
  sharpness = 0.6,
  roughness = 0.45,
}: RidgeOptions): Silhouette {
  const rnd = mulberry32(seed);
  const span = 100 + OVERHANG * 2;

  // 峰与垭口交替。只放峰不放垭口会得到一排高度相近的驼包——那是丘陵不是山脉，
  // 真正让人读出"山脉"的是峰之间那些沉下去的鞍部。
  const count = peaks * 2;
  const step = span / count;
  let nodes: Array<{ x: number; y: number }> = Array.from({ length: count + 1 }, (_, i) => {
    const isPeak = i % 2 === 1;
    // 峰位左右抖动，破掉均分带来的等距感；两端固定，保证路径能盖住屏幕边缘
    const jitter = i === 0 || i === count ? 0 : (rnd() - 0.5) * step * 0.7;
    const height = isPeak ? amplitude * (0.62 + 0.38 * rnd()) : amplitude * (0.15 + 0.35 * rnd());
    return { x: -OVERHANG + i * step + jitter, y: baseY - height };
  });

  // 三轮中点细分（midpoint displacement）。每轮扰动减半，第三轮之后的
  // 细节在屏幕上已不足一像素。这比"叠正弦波"更像真山——正弦波再叠也带着周期性。
  for (let level = 0; level < 3; level++) {
    const displaced = amplitude * roughness * 0.5 ** (level + 1);
    const next: Array<{ x: number; y: number }> = [nodes[0]];
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      // sharpness 把中点往"更高的那一端"拉，山腰因此不是直线而是折向峰顶的凹斜面
      const bias = (a.y < b.y ? -1 : 1) * sharpness * 0.16;
      next.push({
        x: (a.x + b.x) / 2 + (b.x - a.x) * bias,
        // 下限 0.5：细分有可能把靠近峰顶的点顶出 viewBox，那会在山尖处切出一条平边
        y: Math.max(0.5, (a.y + b.y) / 2 - displaced * (rnd() * 2 - 1)),
      });
      next.push(b);
    }
    nodes = next;
  }

  const line = nodes.map((p, i) => (i === 0 ? `${round(p.y)}` : `L${round(p.x)} ${round(p.y)}`)).join(" ");
  return silhouette(line);
}

export interface HillOptions {
  seed: number;
  /** 起伏个数 */
  waves: number;
  baseY: number;
  amplitude: number;
}

/**
 * 平滑丘陵。三次贝塞尔、控制点水平——水平控制点保证每个节点处切线是水平的，
 * 于是起伏的顶和谷都圆润收口，不会出现草原地形不该有的尖角。
 */
export function hillPath({ seed, waves, baseY, amplitude }: HillOptions): Silhouette {
  const rnd = mulberry32(seed);
  const span = 100 + OVERHANG * 2;
  const step = span / waves;

  const nodes = Array.from({ length: waves + 1 }, (_, i) => ({
    x: -OVERHANG + i * step,
    y: baseY - amplitude * (0.2 + 0.8 * rnd()),
  }));

  let line = `${round(nodes[0].y)}`;
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const cp = (b.x - a.x) * 0.45;
    line += ` C${round(a.x + cp)} ${round(a.y)} ${round(b.x - cp)} ${round(b.y)} ${round(b.x)} ${round(b.y)}`;
  }
  return silhouette(line);
}

export interface DuneOptions {
  seed: number;
  /** 沙丘个数 */
  dunes: number;
  baseY: number;
  amplitude: number;
  /** 落沙面朝向：太阳在左时背风面在右 */
  facing: "left" | "right";
}

/**
 * 沙丘脊线。关键在**不对称**：迎风坡长而缓（约 30°），背风的落沙面短而陡
 * （沙的休止角，约 34°，视觉上接近垂直）。左右对称的包在沙漠里一眼假。
 */
export function dunePath({ seed, dunes, baseY, amplitude, facing }: DuneOptions): Silhouette {
  const rnd = mulberry32(seed);
  const span = 100 + OVERHANG * 2;
  const step = span / dunes;
  const flip = facing === "left";

  let line = `${round(baseY)}`;
  let x = -OVERHANG;
  let y = baseY;

  for (let i = 0; i < dunes; i++) {
    const w = step * (0.7 + 0.6 * rnd());
    const h = amplitude * (0.45 + 0.55 * rnd());
    // 迎风坡占整宽的 ~72%，落沙面只占 ~28%
    const windward = w * (flip ? 0.28 : 0.72);
    const crestX = x + windward;
    const crestY = baseY - h;
    const endX = x + w;

    // 迎风坡：外凸的缓坡；落沙面：内凹后迅速落回基线
    line += ` C${round(x + windward * 0.55)} ${round(y)} ${round(crestX - windward * 0.25)} ${round(crestY)} ${round(crestX)} ${round(crestY)}`;
    line += ` C${round(crestX + (endX - crestX) * 0.3)} ${round(crestY + h * 0.55)} ${round(endX - (endX - crestX) * 0.15)} ${round(baseY)} ${round(endX)} ${round(baseY)}`;

    x = endX;
    y = baseY;
  }

  // 最后一个沙丘可能没铺满，补一段平沙
  if (x < 100 + OVERHANG) line += ` L${100 + OVERHANG} ${round(baseY)}`;
  return silhouette(line);
}

export interface ScallopOptions {
  seed: number;
  /** 云朵团数 */
  puffs: number;
  baseY: number;
  amplitude: number;
}

/**
 * 扇贝状云顶。一串半径不等的椭圆弧首尾相接，是积云顶部最经济的近似。
 *
 * 横半径必须正好取弦长的一半。取大了 SVG 会画成一段大圆的浅弧——鼓包立刻塌成
 * 波浪线，整片云海读作"叠在一起的纸条"；取小了 SVG 会把半径放大到刚好够，
 * 等价于弦长一半。所以 rx = w/2 是唯一有饱满度的取法，鼓多高单独由 ry 说了算。
 */
export function scallopPath({ seed, puffs, baseY, amplitude }: ScallopOptions): Silhouette {
  const rnd = mulberry32(seed);
  const span = 100 + OVERHANG * 2;

  let line = `${round(baseY)}`;
  let x = -OVERHANG;
  let i = 0;
  while (x < 100 + OVERHANG) {
    // 偶尔来一个特别宽的团，破掉"一排大小相仿的包子"
    const w = (span / puffs) * (rnd() > 0.86 ? 1.5 + rnd() : 0.5 + 0.7 * rnd());
    const endX = Math.min(x + w, 100 + OVERHANG);
    const chord = (endX - x) / 2;
    const lift = amplitude * (0.55 + 0.45 * rnd());
    // 相邻鼓包的落点上下错开，云顶才有起伏而不是一条直线上串珠
    const drop = baseY - (rnd() - 0.5) * amplitude * 0.5;
    line += ` A${round(chord)} ${round(lift)} 0 0 1 ${round(endX)} ${round(drop)}`;
    x = endX;
    i++;
    if (i > puffs * 4) break;
  }
  return silhouette(line);
}
