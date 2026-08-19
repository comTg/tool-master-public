/**
 * mulberry32：短小的确定性伪随机数发生器。
 *
 * 装饰性图层（星空、粼光、山脊、楼宇窗户……）都需要"看起来随机但每次渲染一致"的布局：
 * 用 Math.random 会让元素在每次重算时整体抖动，把布局写死又会露出人工痕迹。
 * 固定种子 + 模块加载时生成一次，是这两者之间唯一正确的解。
 */
export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
