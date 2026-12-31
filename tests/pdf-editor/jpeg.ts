// 测试用的 JPEG 编码器（基线、4:4:4）：Node 里没有画布，用它顶替浏览器的 OffscreenCanvas
import type { Bitmap } from "../../src/lib/pdf-editor/protocol";

export function encodeJpeg(b: Bitmap, quality: number): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  const seg = (marker: number, data: number[]) =>
    out.push(0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255, ...data);
  const q = quality < 0.5 ? 50 / (quality * 100) : 2 - quality * 2;
  const table = Array.from({ length: 64 }, (_, i) =>
    Math.min(255, Math.max(1, Math.round((10 + 2 * ((i % 8) + (i >> 3))) * q))),
  );
  const zig = [...Array(64).keys()].sort((a, c) => {
    const k = (i: number) => {
      const x = i % 8,
        y = i >> 3,
        d = x + y;
      return d * 16 + (d % 2 ? y : x);
    };
    return k(a) - k(c);
  });
  seg(0xdb, [0, ...zig.map((i) => table[i])]);
  seg(0xc0, [8, b.height >> 8, b.height & 255, b.width >> 8, b.width & 255, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
  // 规整的定长哈夫曼表：DC 用 4 位，AC 用 8/9 位，压缩率一般但合法
  const dcSyms = [...Array(12).keys()];
  const acSyms = [0x00, 0xf0];
  for (let run = 0; run < 16; run++) for (let size = 1; size <= 10; size++) acSyms.push((run << 4) | size);
  const counts = (at: Record<number, number>) => Array.from({ length: 16 }, (_, i) => at[i + 1] ?? 0);
  seg(0xc4, [0x00, ...counts({ 4: 12 }), ...dcSyms, 0x10, ...counts({ 8: 100, 9: 62 }), ...acSyms]);
  const dc = new Map(dcSyms.map((s, i) => [s, [i, 4]]));
  const ac = new Map(acSyms.map((s, i) => [s, i < 100 ? [i, 8] : [(100 << 1) + i - 100, 9]]));
  seg(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]);
  let acc = 0,
    n = 0;
  const put = (code: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      acc = (acc << 1) | ((code >> i) & 1);
      if (++n === 8) {
        out.push(acc);
        if (acc === 0xff) out.push(0);
        acc = 0;
        n = 0;
      }
    }
  };
  const value = (v: number) => {
    const size = v ? 32 - Math.clz32(Math.abs(v)) : 0;
    return [size, v < 0 ? v + (1 << size) - 1 : v];
  };
  const cos = Array.from(
    { length: 64 },
    (_, i) => Math.cos(((2 * (i % 8) + 1) * (i >> 3) * Math.PI) / 16) * (i >> 3 ? 0.5 : Math.SQRT1_2 / 2),
  );
  const prev = [0, 0, 0];
  for (let by = 0; by < b.height; by += 8)
    for (let bx = 0; bx < b.width; bx += 8) {
      const planes = [new Float64Array(64), new Float64Array(64), new Float64Array(64)];
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          const i = (Math.min(b.height - 1, by + y) * b.width + Math.min(b.width - 1, bx + x)) * 4;
          const [r, g, bl] = [b.data[i], b.data[i + 1], b.data[i + 2]];
          planes[0][y * 8 + x] = 0.299 * r + 0.587 * g + 0.114 * bl - 128;
          planes[1][y * 8 + x] = -0.1687 * r - 0.3313 * g + 0.5 * bl;
          planes[2][y * 8 + x] = 0.5 * r - 0.4187 * g - 0.0813 * bl;
        }
      planes.forEach((p, c) => {
        const coef = new Array<number>(64);
        for (let v = 0; v < 8; v++)
          for (let u = 0; u < 8; u++) {
            let s = 0;
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) s += p[y * 8 + x] * cos[u * 8 + x] * cos[v * 8 + y];
            coef[v * 8 + u] = Math.round(s / table[v * 8 + u]);
          }
        const [size, bits] = value(coef[0] - prev[c]);
        prev[c] = coef[0];
        put(...(dc.get(size) as [number, number]));
        put(bits, size);
        let run = 0;
        for (let k = 1; k < 64; k++) {
          const v = coef[zig[k]];
          if (!v) {
            run++;
            continue;
          }
          for (; run > 15; run -= 16) put(...(ac.get(0xf0) as [number, number]));
          const [sz, bt] = value(v);
          put(...(ac.get((run << 4) | sz) as [number, number]));
          put(bt, sz);
          run = 0;
        }
        if (run) put(...(ac.get(0) as [number, number]));
      });
    }
  while (n) put(1, 1);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}
