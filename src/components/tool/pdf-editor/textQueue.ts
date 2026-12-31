// 文本会话的异步编辑队列：同一时刻只有一个请求在路上，排队中的相邻输入合并，
// 下标始终相对“本地文本”（textarea），所以顺序执行后引擎与本地一致。
import type { SessionModel, StyleInfo } from "@/lib/pdf-editor/protocol";
import type { KernelLike } from "./kernel";

export interface Edit {
  start: number;
  end: number;
  insert: string;
  style?: Partial<StyleInfo>;
  /** 输入法组合编号，同一次组合算一步撤销 */
  group?: number;
}

export type TextJob =
  | ({ t: "edit" } & Edit)
  | { t: "style"; start: number; end: number; patch: Partial<StyleInfo> }
  | { t: "para"; patch: ParaPatch; done?: () => void }
  | { t: "undo" }
  | { t: "redo" };

export interface ParaPatch {
  align?: SessionModel["align"];
  lineHeight?: number;
  width?: number;
  wrap?: boolean;
  frame?: { x: number; y: number; angle?: number };
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/**
 * 新旧文本 → 一次替换。prev 是输入前的选区，caret 是输入后的光标：
 * "aa" → "aaa" 这类歧义靠它们定位。
 */
export function diffText(old: string, next: string, caret = -1, prev?: [number, number]): Edit | null {
  if (old === next) return null;
  if (prev) {
    const [a, b] = prev;
    const tail = old.length - b;
    const inserted = next.length - tail - a;
    if (inserted >= 0 && next.startsWith(old.slice(0, a)) && next.endsWith(old.slice(b))) {
      return { start: a, end: b, insert: next.slice(a, a + inserted) };
    }
  }
  const max = Math.min(old.length, next.length);
  let suffix = 0;
  let prefix = 0;
  const after = next.length - caret;
  if (caret >= 0 && after >= 0 && after <= max && old.endsWith(next.slice(caret))) {
    suffix = after;
    const limit = Math.min(old.length - suffix, caret);
    while (prefix < limit && old[prefix] === next[prefix]) prefix++;
  } else {
    while (prefix < max && old[prefix] === next[prefix]) prefix++;
    while (suffix < max - prefix && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  }
  // 不能把代理对从中间切开
  if (prefix > 0 && isHigh(old.charCodeAt(prefix - 1))) prefix--;
  if (suffix > 0 && isLow(old.charCodeAt(old.length - suffix))) suffix--;
  return { start: prefix, end: old.length - suffix, insert: next.slice(prefix, next.length - suffix) };
}

/** b 的下标相对“应用 a 之后”的文本；两者相接或重叠时合成一次替换。 */
export function mergeEdits(a: Edit, b: Edit): Edit | null {
  const aEnd = a.start + a.insert.length;
  if (b.start > aEnd || b.end < a.start) return null;
  if (a.group !== b.group || JSON.stringify(a.style ?? null) !== JSON.stringify(b.style ?? null)) return null;
  const head = b.start > a.start ? a.insert.slice(0, b.start - a.start) : "";
  const tail = b.end < aEnd ? a.insert.slice(b.end - a.start) : "";
  return {
    start: Math.min(a.start, b.start),
    end: b.end > aEnd ? b.end - a.insert.length + (a.end - a.start) : a.end,
    insert: head + b.insert + tail,
    style: a.style,
    group: a.group,
  };
}

export const applyEdit = (text: string, e: Edit) => text.slice(0, e.start) + e.insert + text.slice(e.end);

export interface QueueHost {
  kernel: KernelLike;
  scale(): number;
  /** more 为 true 时本地文本还领先于引擎 */
  onModel(model: SessionModel, job: TextJob, more: boolean): void;
  onError(e: unknown): void;
}

export class TextQueue {
  private jobs: TextJob[] = [];
  private running = false;
  private waiters: (() => void)[] = [];
  private host: QueueHost;
  private sid: number;

  constructor(host: QueueHost, sid: number) {
    this.host = host;
    this.sid = sid;
  }

  get idle() {
    return !this.running && !this.jobs.length;
  }

  push(job: TextJob) {
    const last = this.jobs.at(-1);
    if (job.t === "edit" && last?.t === "edit") {
      const merged = mergeEdits(last, job);
      if (merged) {
        this.jobs[this.jobs.length - 1] = { t: "edit", ...merged };
        return;
      }
    }
    this.jobs.push(job);
    void this.pump();
  }

  /** 撤销返回后，排队中的输入要挪到新文本上 */
  rebase(before: string, after: string): string {
    const change = diffText(before, after);
    let text = after;
    for (const job of this.jobs) {
      if (job.t !== "edit" && job.t !== "style") continue;
      if (change) {
        const map = (p: number) =>
          p <= change.start
            ? p
            : p >= change.end
              ? p + change.insert.length - (change.end - change.start)
              : change.start + change.insert.length;
        job.start = map(job.start);
        job.end = map(job.end);
      }
      if (job.t === "edit") text = applyEdit(text, job);
    }
    return text;
  }

  drain(): Promise<void> {
    return this.idle ? Promise.resolve() : new Promise((r) => this.waiters.push(r));
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    while (this.jobs.length) {
      const job = this.jobs.shift()!;
      try {
        const model = await this.run(job);
        this.host.onModel(
          model,
          job,
          this.jobs.some((j) => j.t === "edit"),
        );
      } catch (e) {
        this.host.onError(e);
      }
      if (job.t === "para") job.done?.();
    }
    this.running = false;
    for (const w of this.waiters.splice(0)) w();
  }

  private run(job: TextJob): Promise<SessionModel> {
    const { kernel } = this.host;
    const sid = this.sid;
    const scale = this.host.scale();
    switch (job.t) {
      case "edit":
        return kernel.call("textEdit", {
          sid,
          start: job.start,
          end: job.end,
          insert: job.insert,
          style: job.style,
          group: job.group,
          scale,
        });
      case "style":
        return kernel.call("textStyle", { sid, start: job.start, end: job.end, patch: job.patch, scale });
      case "para":
        return kernel.call("textPara", { sid, scale, ...job.patch });
      case "undo":
        return kernel.call("textUndo", { sid, scale });
      case "redo":
        return kernel.call("textRedo", { sid, scale });
    }
  }
}
