"use client";
// 地表场景的公共契约与配色工具。
//
// 每个场景组件收到同一份 SkyRender，自己决定画什么。约定只有三条：
//   1. 用绝对定位铺在 fixed 的场景容器里，自己不假设外层有 overflow。
//   2. 后画的图层更靠近观察者。近层的地表色更暗更饱和（大气透视更弱），
//      这是"远近"唯一可靠的视觉线索——别的都能省，这个不能。
//   3. 像素场景统一落在 320 × 180 的整数网格，并以 crispEdges 渲染。
//      不能给地形图层加模糊滤镜或非整数尺寸，否则方块边缘会重新发虚。

import type { SkyRender } from "@/lib/sky-scene";
import { HORIZON_PCT, mixColor, withAlpha } from "@/lib/sky-scene";

export { HORIZON_PCT, mixColor, withAlpha };

export interface SceneProps {
  render: SkyRender;
  /** lite 档需要砍掉纯装饰图层、减少节点数 */
  quality: "full" | "lite";
  /** prefers-reduced-motion 时为 false，此时不得挂任何动画 */
  animate: boolean;
  /**
   * 时间正在被逐帧改写（拖天体 / 拖时间胶囊 / 搁浅浮回）。
   *
   * 体素场景据此把材质配色量化到 2~5 分钟一档（方案 §5.3）：拖拽时每帧重算一次
   * 全套材质色，等于每帧让浏览器把整幅画重新上一遍色，2K/4K 下这是掉帧主因。
   * 天空、雾霭那些是低成本的 div 渐变，不受这个开关影响，仍然逐帧。
   */
  scrubbing?: boolean;
  /**
   * 截图入口的相位冻结（`?freeze=1`，方案阶段 0）。
   *
   * SVG 场景不用管它：全局那条 `animation-play-state: paused` 已经把 CSS 动画钉住了。
   * 但 **rAF 不受那条 CSS 管辖**，WebGL 场景必须自己看这个标志停下动效，
   * 否则同一参数两次截图逐像素对不上，§11.2 的可重现条款直接失守。
   */
  freeze?: boolean;
}

/**
 * Band 内 1 个 y 单位相当于多少个 x 单位。
 *
 * 这是画地表时最容易踩的坑：viewBox 的 x 单位是**视口宽度**的 1%，y 单位却是
 * **这条 band 高度**的 1%，两者的像素尺度差着好几倍。地形（山脊、沙丘）横向被
 * 拉伸无所谓，但只要画"有固有比例的东西"——树、楼、冰塔——就必须换算，
 * 否则一棵 200px 高的树会摊成 400px 宽的一坨。
 *
 * 基准取 16:9；更宽的屏上物体会略瘦，更窄的略胖，都在可接受范围内。
 */
export function bandAspect(topPct: number, viewportAspect = 16 / 9): number {
  return (100 - topPct) / 100 / viewportAspect;
}

/** 把"占视口高度的百分比"换算成某条 band 内部的 y 单位 */
export function vp(pct: number, topPct: number): number {
  return (pct / (100 - topPct)) * 100;
}

/**
 * 大气透视：远处的地形被空气柱染上天空色、对比度下降。
 * 少了这一步，多层剪影只会读成"几块深浅不同的色卡"，没有纵深。
 *
 * 强度刻意收在 0.62：mixColor 在 gamma 空间插值，往浅色天空混得再多一点，
 * 整个地表就会一起漂白成"雾里的一张纸"，层与层之间反而分不开了。
 *
 * @param depth 0 = 贴地平线的最远层，1 = 观察者脚下
 */
export function aerial(base: string, horizon: string, depth: number): string {
  return mixColor(base, horizon, 0.62 * (1 - depth) ** 1.5);
}

function parse(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function toHex(rgb: number[]): string {
  return `#${rgb
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * 地表受光色 = 反照率 × 光色 × 曝光。
 *
 * 关键在于**乘**而不是**混**。直觉上"被白光照亮"像是往光色方向插值，但 mixColor
 * 是在线性光空间里插的，往纯白混 25% 就能把 RGB(30,53,36) 的针叶林顶成 (132,…)
 * 的中灰——正午的森林、草地、湿土会一起漂成同一种奶灰，材质的身份全丢了。
 * 逐通道相乘则永远不会让物体比自身的反照率更亮，深色始终是深色，
 * 光色只改变色相；亮度差交给 gain 这一个标量控制。
 *
 * 光色本身从"天顶色"（夜里只剩天光）过渡到"主光源色"（白天太阳直射），
 * 所以夜晚的地表自动被染成天空的冷蓝，不需要额外写一套夜间配色。
 *
 * @param albedo   材质本身的颜色（雪白、沙黄、草绿……）
 * @param exposure 这种材质对直射光的敏感度。雪 >1，针叶林 <1
 */
export function litSurface(albedo: string, light: SkyRender["light"], zenith: string, exposure = 1): string {
  const t = Math.max(0, Math.min(1, light.intensity));
  const [ar, ag, ab] = parse(albedo);
  const [lr, lg, lb] = parse(mixColor(zenith, light.color, t));
  // 夜里 0.34 倍（月光下人眼看到的是压暗且去饱和的世界），正午约 1.2 倍
  const gain = 0.34 + 0.86 * t * exposure;
  return toHex([((ar * lr) / 255) * gain, ((ag * lg) / 255) * gain, ((ab * lb) / 255) * gain]);
}

/**
 * 主光源在画面里的水平偏向，-1（最左）~ 1（最右）。
 * 决定山体哪一侧是受光面、投影往哪边倒。
 */
export function lightBias(light: SkyRender["light"]): number {
  return Math.max(-1, Math.min(1, (light.xPct - 50) / 42));
}
