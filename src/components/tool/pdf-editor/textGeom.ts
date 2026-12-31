// 会话内的光标、选区、命中测试：全部由 SessionModel.lines 推出。
// 局部坐标以 frame 左上角为原点；line.y 是基线。
import type { Point, Rect, SessionLine, SessionModel } from "@/lib/pdf-editor/protocol";

const ASC = 0.88;
const DESC = 0.22;

/** 软换行处同一个下标既是上一行尾也是下一行首，affinity 决定画在哪一行 */
export type Affinity = "up" | "down";

export const lineTop = (l: SessionLine) => l.y - ASC * l.size;
export const lineHeightOf = (l: SessionLine) => (ASC + DESC) * l.size;

export function lineAt(m: SessionModel, index: number, aff: Affinity): number {
  for (let i = 0; i < m.lines.length; i++) {
    const l = m.lines[i];
    if (index < l.start) return Math.max(0, i - 1);
    if (index <= l.end) {
      const next = m.lines[i + 1];
      return index === l.end && next && next.start === index && aff === "down" ? i + 1 : i;
    }
  }
  return m.lines.length - 1;
}

const xAt = (l: SessionLine, index: number) => l.xs[Math.max(0, Math.min(l.xs.length - 1, index - l.start))];

export interface Caret {
  x: number;
  top: number;
  height: number;
  line: number;
}

export function caretAt(m: SessionModel, index: number, aff: Affinity): Caret {
  const i = lineAt(m, index, aff);
  const l = m.lines[i];
  if (!l) return { x: 0, top: 0, height: 14, line: 0 };
  return { x: xAt(l, index), top: lineTop(l), height: lineHeightOf(l), line: i };
}

const wide = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFF60\u3000-\u303F]/;

/**
 * 引擎还没回来时的光标：model.text 落后于本地 text。
 * 共同前缀内直接用 model，之后按估算字宽往后推。
 */
export function optimisticCaret(m: SessionModel, text: string, index: number, aff: Affinity): Caret {
  if (m.text === text) return caretAt(m, index, aff);
  const max = Math.min(m.text.length, text.length);
  let p = 0;
  while (p < max && m.text.charCodeAt(p) === text.charCodeAt(p)) p++;
  if (index <= p) return caretAt(m, index, aff);
  let s = 0;
  while (s < max - p && m.text.charCodeAt(m.text.length - 1 - s) === text.charCodeAt(text.length - 1 - s)) s++;
  const tailStart = text.length - s;
  if (index > tailStart) return caretAt(m, m.text.length - (text.length - index), aff);
  const c = { ...caretAt(m, p, "up") };
  const size = m.lines[c.line]?.size ?? 14;
  for (const ch of text.slice(p, index)) {
    if (ch === "\n") {
      c.x = m.lines[c.line]?.xs[0] ?? 0;
      c.top += size * m.lineHeight;
    } else c.x += size * (wide.test(ch) ? 1 : ch === " " ? 0.28 : 0.52);
  }
  return c;
}

export function indexAtX(l: SessionLine, x: number): number {
  let i = 0;
  while (i < l.xs.length - 1 && x > (l.xs[i] + l.xs[i + 1]) / 2) i++;
  return l.start + i;
}

export function hitLine(m: SessionModel, line: number, x: number): { index: number; affinity: Affinity } {
  const l = m.lines[line];
  if (!l) return { index: 0, affinity: "down" };
  const index = indexAtX(l, x);
  return { index, affinity: index === l.end ? "up" : "down" };
}

export function hitText(m: SessionModel, x: number, y: number) {
  let line = 0;
  while (line < m.lines.length - 1) {
    const a = m.lines[line];
    const b = m.lines[line + 1];
    if (y < (lineTop(a) + lineHeightOf(a) + lineTop(b)) / 2) break;
    line++;
  }
  return hitLine(m, line, x);
}

export function rangeRects(m: SessionModel, from: number, to: number): Rect[] {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  if (a === b) return [];
  const out: Rect[] = [];
  for (let i = 0; i < m.lines.length; i++) {
    const l = m.lines[i];
    if (b < l.start || a > l.end) continue;
    const s = Math.max(a, l.start);
    const e = Math.min(b, l.end);
    const x0 = xAt(l, s);
    const x1 = xAt(l, e);
    // 选区跨过换行时给行尾补一小块，空行也看得见
    const tail = b > l.end && (m.lines[i + 1]?.start ?? l.end) > l.end ? l.size * 0.3 : 0;
    const w = x1 - x0 + tail;
    if (w > 0) out.push({ x: x0, y: lineTop(l), w, h: lineHeightOf(l) });
  }
  return out;
}

const words = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;

export function wordAt(text: string, index: number): [number, number] {
  if (words) {
    for (const s of words.segment(text)) {
      if (index >= s.index && index < s.index + s.segment.length) return [s.index, s.index + s.segment.length];
    }
  }
  return [index, index];
}

export function paragraphAt(text: string, index: number): [number, number] {
  const start = text.lastIndexOf("\n", index - 1) + 1;
  const end = text.indexOf("\n", index);
  return [index === 0 ? 0 : start, end < 0 ? text.length : end];
}

export function toView(m: SessionModel, x: number, y: number): Point {
  const c = Math.cos(m.frame.angle);
  const s = Math.sin(m.frame.angle);
  return [m.frame.x + x * c - y * s, m.frame.y + x * s + y * c];
}

export function toLocal(m: SessionModel, p: Point): Point {
  const c = Math.cos(m.frame.angle);
  const s = Math.sin(m.frame.angle);
  const dx = p[0] - m.frame.x;
  const dy = p[1] - m.frame.y;
  return [dx * c + dy * s, -dx * s + dy * c];
}
