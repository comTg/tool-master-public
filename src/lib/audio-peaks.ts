// 波形峰值：把 FFmpeg 解出来的单声道 s16le PCM 按视口分桶，算出每个像素列的
// 峰值（max）与有效值（rms）。纯函数，不碰 DOM，便于单独推理与测试。
//
// 为什么要两层包络：只画 max 的话，48 分钟缩到 900px 每列覆盖几千个采样点，
// 峰值几乎恒为满幅，画出来是一整块实心；叠一层 rms 才看得出强弱起伏。

/** 单声道 PCM 及其采样率。峰值数据常驻内存，缩放时只重新分桶，不重新解码。 */
export interface PeakSource {
  samples: Int16Array;
  sampleRate: number;
  /** 源文件时长（秒）。PCM 长度算出来的时长可能有零点几秒偏差，以探测值为准。 */
  duration: number;
}

export interface PeakBuckets {
  /** 每列的绝对值峰值，0~1 */
  max: Float32Array;
  /** 每列的均方根，0~1 */
  rms: Float32Array;
}

const INT16_SCALE = 1 / 32_768;

/**
 * 按时长自适应选峰值解码采样率，把常驻内存钉在 ~30 MB 以内。
 * 1 小时 @ 2000 Hz ≈ 7.2M 采样 × 2 字节 ≈ 14 MB。
 */
export function pickPeakSampleRate(duration: number): number {
  if (!(duration > 0)) return 8000;
  if (duration <= 10 * 60) return 8000;
  if (duration <= 30 * 60) return 4000;
  return 2000;
}

/** 把 FFmpeg 读回的裸字节按小端 16 位整数解释。s16le 与 JS 的 TypedArray 字节序一致，直接套壳即可。 */
export function decodeS16Le(bytes: Uint8Array): Int16Array {
  // byteOffset 不一定 2 字节对齐（readFile 返回的 buffer 可能带偏移），不对齐时复制一份。
  const usable = bytes.byteLength - (bytes.byteLength % 2);
  if (bytes.byteOffset % 2 === 0) {
    return new Int16Array(bytes.buffer, bytes.byteOffset, usable / 2);
  }
  const copy = new Uint8Array(usable);
  copy.set(bytes.subarray(0, usable));
  return new Int16Array(copy.buffer);
}

/**
 * 把 `[startSec, endSec)` 区间的 PCM 分成 `buckets` 个桶，逐桶求 max 与 rms。
 *
 * 每桶采样数超过 `maxSamplesPerBucket` 时按固定步长跳采：视口拉到全曲时
 * 每列可能覆盖上万个点，全遍历会让缩放掉帧，而跳采对包络形状几乎无影响。
 */
export function computePeaks(
  source: PeakSource,
  startSec: number,
  endSec: number,
  buckets: number,
  maxSamplesPerBucket = 512,
): PeakBuckets {
  const count = Math.max(1, Math.floor(buckets));
  const max = new Float32Array(count);
  const rms = new Float32Array(count);
  const total = source.samples.length;
  if (total === 0 || !(endSec > startSec)) return { max, rms };

  const from = Math.max(0, Math.min(total, Math.floor(startSec * source.sampleRate)));
  const to = Math.max(from, Math.min(total, Math.ceil(endSec * source.sampleRate)));
  const span = to - from;
  if (span <= 0) return { max, rms };

  const perBucket = span / count;
  const step = Math.max(1, Math.ceil(perBucket / maxSamplesPerBucket));

  for (let i = 0; i < count; i++) {
    const a = from + Math.floor(i * perBucket);
    // 每桶至少取一个采样点，避免放大到「一列不足一个采样」时出现空洞。
    const b = Math.max(a + 1, from + Math.floor((i + 1) * perBucket));
    let peak = 0;
    let sum = 0;
    let n = 0;
    for (let k = a; k < b && k < to; k += step) {
      const v = source.samples[k] * INT16_SCALE;
      const abs = v < 0 ? -v : v;
      if (abs > peak) peak = abs;
      sum += v * v;
      n++;
    }
    max[i] = peak > 1 ? 1 : peak;
    rms[i] = n > 0 ? Math.sqrt(sum / n) : 0;
  }

  return { max, rms };
}

/**
 * 全曲峰值（0~1）。手机录音、会议记录常年在 -30 dBFS 上下，按真实幅度画就是一条直线，
 * 什么都看不出来；用它算一个显示增益把包络撑开（只影响显示，不影响导出）。
 */
export function computeGlobalPeak(source: PeakSource): number {
  const { samples } = source;
  if (samples.length === 0) return 0;
  // 采样点可能上千万，隔点取样足够估准峰值，别为了画图卡住主线程。
  const step = Math.max(1, Math.floor(samples.length / 400_000));
  let peak = 0;
  for (let i = 0; i < samples.length; i += step) {
    const v = samples[i] < 0 ? -samples[i] : samples[i];
    if (v > peak) peak = v;
  }
  return Math.min(1, peak * INT16_SCALE);
}

/** 显示增益：把峰值撑到约 90% 高度，最多放大 16 倍，安静素材也能看出包络。 */
export function computeDisplayGain(globalPeak: number): number {
  if (!(globalPeak > 0.001)) return 1;
  return Math.min(16, Math.max(1, 0.9 / globalPeak));
}
