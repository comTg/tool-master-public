/** 批注与表单外观共用的文字排版：选字体、折行、生成 TJ。 */
import type { PDFRef } from "@cantoo/pdf-lib";
import type { DonorEmbeds, DonorLib, Face } from "./donor";
import { fmt } from "./geom";
import type { Store } from "./store";

export interface Fonts {
  lib: DonorLib;
  embeds: DonorEmbeds;
}

type Source = (store: Store) => Fonts | undefined;
const sources = new Set<Source>();
/** 引擎登记自己的字库；kernel 的批注接口只传 store，需要字体时从这里取 */
export function provideFonts(source: Source) {
  sources.add(source);
}
export function fontsFor(store: Store, given?: Fonts): Fonts {
  if (given) return given;
  for (const s of sources) {
    const f = s(store);
    if (f) return f;
  }
  throw new Error("没有可用的字体来源");
}

const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const NO_START = /[，。！？；：、）】》」』”’…,.!?;:)\]}%]/;
const NO_END = /[（【《「『“‘([{]/;

/** 可换行单元：西文按词、中日韩按字，标点不落在行首 */
function units(text: string): string[] {
  const chars = [...text];
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const next = chars[i + 1];
    cur += c;
    if (
      next === undefined ||
      (!/\s/.test(next) && !NO_START.test(next) && !NO_END.test(c) && (/\s/.test(c) || CJK.test(c) || CJK.test(next)))
    ) {
      out.push(cur);
      cur = "";
    }
  }
  return out;
}

/** 单位 em */
export const widthOf = (face: Face, s: string) => (s ? face.shape(s).reduce((w, g) => w + g.adv, 0) : 0);

/** max 单位 em */
export function wrap(face: Face, text: string, max: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    const fits = (s: string) => widthOf(face, s.trimEnd()) <= max;
    for (const u of units(para)) {
      if (fits(line + u)) {
        line += u;
        continue;
      }
      if (line) {
        lines.push(line.trimEnd());
        line = "";
      }
      if (fits(u)) {
        line = u;
        continue;
      }
      // 比整行还长的词只能按字拆
      for (const c of u) {
        if (line && !fits(line + c)) {
          lines.push(line);
          line = "";
        }
        line += c;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/** 一行字的 TJ 数组；gids 收集字形到原文的对应关系（用于 ToUnicode） */
function tj(face: Face, text: string, gids: Map<number, string>): string {
  const shaped = face.shape(text);
  const starts = [...new Set(shaped.map((g) => g.cluster))].sort((a, b) => a - b);
  const seen = new Set<number>();
  const parts: string[] = [];
  let run = "";
  const gap = (v: number) => {
    if (Math.abs(v) < 0.05) return;
    if (run) {
      parts.push(`<${run}>`);
      run = "";
    }
    parts.push(fmt(v));
  };
  for (const g of shaped) {
    const chunk = seen.has(g.cluster)
      ? ""
      : text.slice(g.cluster, starts[starts.indexOf(g.cluster) + 1] ?? text.length);
    seen.add(g.cluster);
    if (!gids.get(g.gid)) gids.set(g.gid, chunk);
    gap(-g.dx * 1000);
    run += g.gid.toString(16).padStart(4, "0");
    // TJ 正数表示左移；名义宽度与整形结果之差即字距调整
    gap((face.font.glyphHAdvance(g.gid) / face.upem - g.adv + g.dx) * 1000);
  }
  if (run) parts.push(`<${run}>`);
  return `[${parts.join(" ")}] TJ`;
}

export async function pickFace(lib: DonorLib, text: string, bold = false): Promise<Face> {
  const latin = await lib.load("arimo", bold, false);
  const covered = [...text].every((c) => c === "\n" || latin.has(c.codePointAt(0)!));
  return covered ? latin : lib.load("sans-sc", bold, false);
}

export function metrics(face: Face): { asc: number; desc: number } {
  const t = face.file.face.referenceTable("hhea");
  if (!t) return { asc: 0.9, desc: -0.2 };
  const v = new DataView(t.buffer, t.byteOffset);
  return { asc: v.getInt16(4) / face.upem, desc: v.getInt16(6) / face.upem };
}

/**
 * 一个外观流里的文字：先逐行 show()，最后 resources() 嵌入实际用到的字形。
 * flip 用于 y 轴向下的局部坐标系。
 */
export class Painter {
  private used = new Map<Face, { name: string; gids: Map<number, string> }>();
  private embeds: DonorEmbeds;
  constructor(embeds: DonorEmbeds) {
    this.embeds = embeds;
  }

  show(face: Face, text: string, x: number, y: number, size: number, flip = false): string {
    if (!text) return "";
    let u = this.used.get(face);
    if (!u) this.used.set(face, (u = { name: `PeF${this.used.size}`, gids: new Map() }));
    return `BT /${u.name} ${fmt(size)} Tf 1 0 0 ${flip ? -1 : 1} ${fmt(x)} ${fmt(y)} Tm ${tj(face, text, u.gids)} ET\n`;
  }

  resources(): Record<string, PDFRef> | undefined {
    if (!this.used.size) return undefined;
    return Object.fromEntries([...this.used].map(([face, u]) => [u.name, this.embeds.use(face, u.gids)]));
  }
}
