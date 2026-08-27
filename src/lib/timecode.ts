// 时间码的解析、格式化与选区规范化。
// 原本住在 video-trim.ts 里，音频剪切也要用，抽出来作为公共模块；
// video-trim.ts 改为 re-export，其调用方无需改动。

/** 秒 → `HH:MM:SS.mmm`。用于填充输入框与 FFmpeg 参数。 */
export function formatTimecode(seconds: number, withMillis = true): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMillis = Math.round(safe * 1000);
  const h = Math.floor(totalMillis / 3_600_000);
  const m = Math.floor((totalMillis % 3_600_000) / 60_000);
  const s = Math.floor((totalMillis % 60_000) / 1000);
  const ms = totalMillis % 1000;
  const base = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return withMillis ? `${base}.${String(ms).padStart(3, "0")}` : base;
}

/**
 * 秒 → 紧凑时间码：不足 1 小时用 `MM:SS.d`，超过则 `H:MM:SS.d`。
 * 波形刻度、分段列表这类要塞进窄列的地方用它，`formatTimecode` 的定长形式太占宽。
 */
export function formatClock(seconds: number, withTenth = true): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const tenths = Math.round(safe * 10);
  const h = Math.floor(tenths / 36_000);
  const m = Math.floor((tenths % 36_000) / 600);
  const s = Math.floor((tenths % 600) / 10);
  const d = tenths % 10;
  const body = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${withTenth ? `.${d}` : ""}`;
  return h > 0 ? `${h}:${body}` : body;
}

/**
 * 解析时间码，支持 `SS`、`MM:SS`、`HH:MM:SS`，毫秒用 `.` 或 `,` 分隔。
 * 解析失败返回 null（调用方据此保留旧值并提示），不抛异常。
 */
export function parseTimecode(input: string): number | null {
  const text = input.trim().replace(",", ".");
  if (!text) return null;
  if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(text)) return null;

  const parts = text.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return null;

  let seconds = 0;
  for (const part of parts) seconds = seconds * 60 + part;
  return seconds;
}

/** 把选区钳制到 [0, duration] 且保证至少 0.1 秒，返回规范化后的起止点。 */
export function normalizeRange(start: number, end: number, duration: number): { start: number; end: number } {
  const max = duration > 0 ? duration : Math.max(start, end, 0.1);
  const safeStart = Math.min(Math.max(0, start), Math.max(0, max - 0.1));
  const safeEnd = Math.min(Math.max(safeStart + 0.1, end), max);
  return { start: safeStart, end: safeEnd };
}
