import { det } from "./geom";
import { DECO_TAG, type PageModel, type PathItem, type Rule, type Tag, type TextItem } from "./interp";
import type { Tok } from "./lexer";
import { ASC, type Align, type Cell, DESC, type OrigLine, type Para, type Style, isCjk, mk } from "./text";

/** 一段来自同一条显示操作符、同一基线上的连续字形 */
interface Piece {
  it: TextItem;
  g0: number;
  g1: number;
  st: Style;
  angle: number;
  /** 沿文字方向 / 垂直方向（局部轴，v 向下） */
  u0: number;
  u1: number;
  v: number;
  size: number;
  blank?: boolean;
}
interface LineBox {
  pieces: Piece[];
  u0: number;
  u1: number;
  v: number;
  size: number;
  peers: number;
  row: number;
  marked?: boolean;
  layers?: Piece[];
}

export interface Block {
  id: number;
  page: number;
  angle: number;
  x: number;
  y: number;
  width: number;
  height: number;
  cells: Cell[];
  orig: OrigLine[];
  para: Para;
  editable: boolean;
  text: string;
  /** 来源字形：文字项 id → 字形下标 */
  source: Map<number, Set<number>>;
  /** 归本块所有的下划线/删除线路径 */
  decor: PathItem[];
  tag: Tag | null;
  ci: number;
  lastOp: number;
}

const EPS = 1e-6;

function styleOf(it: TextItem): { st: Style; angle: number; size: number; mirrored: boolean } | null {
  const [a, b, c, d] = it.m;
  const xl = Math.hypot(a, b);
  const dt = det(it.m);
  if (xl < EPS || Math.abs(dt) < EPS) return null;
  const size = Math.abs(dt) / xl;
  let angle = Math.atan2(b, a);
  if (Math.abs(angle) < 1e-4) angle = 0;
  const skew = (c * a + d * b) / xl / size;
  const gs = it.gs;
  const f = gs.font!;
  const unit = gs.fs ? xl / Math.abs(gs.fs * gs.tz) : 1;
  // 填充 + 同色描边是常见的加粗手法，识别成 bold，改字时才能保持一致
  const fakeBold = gs.tr === 2 && gs.fill.rgb.every((v, i) => Math.abs(v - gs.stroke.rgb[i]) < 0.02);
  const st = mk({
    font: `pdf:${f.key}`,
    size,
    bold: f.bold || fakeBold,
    italic: f.italic || Math.abs(skew) > 0.1,
    underline: false,
    strike: false,
    color: gs.fill,
    alpha: gs.fa,
    hscale: Math.abs(xl / size - 1) < 0.004 ? 1 : xl / size,
    skew: Math.abs(skew) < 0.01 ? 0 : skew,
    ls: gs.tc * Math.abs(gs.tz) * unit,
    rise: gs.ts * unit,
    tr: fakeBold ? 0 : gs.tr & 3,
    stroke: !fakeBold && gs.tr !== 0 ? gs.stroke : undefined,
    lw: !fakeBold && gs.tr !== 0 ? gs.lw * unit : 0,
  });
  return { st, angle, size, mirrored: dt > 0 };
}

const styles = new WeakMap<TextItem, ReturnType<typeof styleOf>>();
const cachedStyle = (it: TextItem) => {
  if (!styles.has(it)) styles.set(it, styleOf(it));
  return styles.get(it)!;
};

const last = <T>(a: T[]) => a[a.length - 1];
const glyphText = (p: Piece) => {
  let s = "";
  for (let i = p.g0; i < p.g1; i++) s += p.it.glyphs[i].ch || "\ufffd";
  return s;
};

/**
 * part 选切哪一类文字：
 * hidden 是看不见的（扫描件的 OCR 层、被裁剪框完全遮住的），不能编辑，但要能查找、拖选和涂黑；
 * deco 是本引擎加的水印、页眉页脚、贝茨号，在各自的对话框里改，但查找和涂黑不能漏掉它们。
 */
export function segment(model: PageModel, part: "visible" | "hidden" | "deco" = "visible"): Block[] {
  const blocks: Block[] = [];
  const tagged = new Map<number, TextItem[]>();
  const groups: { ci: number; deg: number; pieces: Piece[] }[] = [];
  const locked: TextItem[] = [];

  for (const it of model.items) {
    if (it.kind !== "text" || !it.gs.font) continue;
    const kind =
      it.tag >= 0 && model.tags[it.tag].name === DECO_TAG
        ? "deco"
        : it.gs.tr === 3 || it.gs.tr === 7 || clippedAway(it)
          ? "hidden"
          : "visible";
    if (kind !== part) continue;
    if (it.glyphs.every((g) => !g.ch.trim() && g.w === 0)) continue;
    const s = cachedStyle(it);
    if (!s) continue;
    if (s.mirrored || it.gs.font.vertical) {
      locked.push(it);
      continue;
    }
    if (it.tag >= 0) {
      const l = tagged.get(it.tag);
      if (l) l.push(it);
      else tagged.set(it.tag, [it]);
      continue;
    }
    const deg = (s.angle * 180) / Math.PI;
    // 按角度归组，组内统一用同一个角度量坐标：离原点远时，零点几度的差别就是几个 pt。
    // 不同表单对象里的文字即使挨着也不合并，写回时它们属于不同的内容流
    let g = groups.find((k) => k.ci === it.ci && Math.abs(k.deg - deg) < 0.05);
    if (!g) groups.push((g = { ci: it.ci, deg, pieces: [] }));
    g.pieces.push(...split(it, s.st, (g.deg * Math.PI) / 180, s.size, 0.9));
  }

  for (const { deg, pieces } of groups) {
    const angle = pieces[0].angle;
    const rules = rotateRules(model.rules, angle, deg);
    const lines = toLines(pieces, rules);
    drawnBullets(model, lines, angle);
    for (const ls of toBlocks(lines, rules)) blocks.push(build(model, ls, angle, null));
  }
  for (const [id, items] of tagged) {
    const tag = model.tags[id];
    const angle = cachedStyle(items[0])!.angle;
    const pieces = items.flatMap((it) => {
      const s = cachedStyle(it)!;
      return split(it, s.st, angle, s.size, Number.POSITIVE_INFINITY);
    });
    if (pieces.length) blocks.push(build(model, rows(pieces), angle, tag));
  }
  for (const it of locked) blocks.push(lockedBlock(model, it));

  // 按首个来源在内容流里的先后编号，保证同一版本内稳定
  const firstOf = (b: Block) => Math.min(...b.source.keys());
  blocks.sort((a, b) => firstOf(a) - firstOf(b));
  blocks.forEach((b, i) => {
    b.id = i;
  });
  return blocks;
}

/** 整条文字都在裁剪框外：页面上看不见，也就不该被选中 */
function clippedAway(it: TextItem): boolean {
  const c = it.gs.clip;
  if (!c) return false;
  const [, , ux, uy] = it.m;
  return it.glyphs.every((g) => {
    const xs = [g.x, g.x + g.ax, g.x + ux, g.x + g.ax + ux];
    const ys = [g.y, g.y + g.ay, g.y + uy, g.y + g.ay + uy];
    return Math.max(...xs) < c.x || Math.min(...xs) > c.x + c.w || Math.max(...ys) < c.y || Math.min(...ys) > c.y + c.h;
  });
}

const axis = (angle: number) => ({ c: Math.cos(angle), s: Math.sin(angle) });

/** 一条 TJ 可能用大间距横跨多列，先按空隙切开。 */
function split(it: TextItem, st: Style, angle: number, size: number, gapEm: number): Piece[] {
  const { c, s } = axis(angle);
  const out: Piece[] = [];
  let cur: Piece | null = null;
  it.glyphs.forEach((g, i) => {
    const u = g.x * c + g.y * s;
    const v = -g.x * s + g.y * c + st.rise;
    const end = u + (g.ax * c + g.ay * s);
    if (cur && u - cur.u1 < gapEm * size && u - cur.u1 > -1.5 * size) {
      cur.g1 = i + 1;
      cur.u1 = end;
    } else out.push((cur = { it, g0: i, g1: i + 1, st, angle, u0: u, u1: end, v, size }));
  });
  // 首尾空白不撑大包围盒，但字形仍归这一段所有，删除时才不会留下残渣
  for (const p of out) {
    let a = p.g0;
    let b = p.g1;
    while (a < b && !it.glyphs[a].ch.trim()) a++;
    while (b > a && !it.glyphs[b - 1].ch.trim()) b--;
    if (a === b) {
      p.blank = true;
      continue;
    }
    const f = it.glyphs[a];
    const g = it.glyphs[b - 1];
    p.u0 = f.x * c + f.y * s;
    p.u1 = g.x * c + g.y * s + (g.ax * c + g.ay * s);
  }
  return out;
}

function rotateRules(
  rules: Rule[],
  angle: number,
  key: number,
): { h: { u0: number; u1: number; v: number }[]; v: { u: number; v0: number; v1: number }[] } {
  const h: { u0: number; u1: number; v: number }[] = [];
  const v: { u: number; v0: number; v1: number }[] = [];
  if (Math.abs(key % 90) > 0.6) return { h, v };
  const { c, s } = axis(angle);
  for (const r of rules) {
    const a = [r.x0 * c + r.y0 * s, -r.x0 * s + r.y0 * c];
    const b = [r.x1 * c + r.y1 * s, -r.x1 * s + r.y1 * c];
    const du = Math.abs(a[0] - b[0]);
    const dv = Math.abs(a[1] - b[1]);
    if (du >= dv && du > 4) h.push({ u0: Math.min(a[0], b[0]), u1: Math.max(a[0], b[0]), v: (a[1] + b[1]) / 2 });
    else if (dv > 4) v.push({ u: (a[0] + b[0]) / 2, v0: Math.min(a[1], b[1]), v1: Math.max(a[1], b[1]) });
  }
  h.sort((x, y) => x.v - y.v);
  v.sort((x, y) => x.u - y.u);
  return { h, v };
}
type Rules = ReturnType<typeof rotateRules>;

const box = (all: Piece[], row: number): LineBox => {
  const ink = all.filter((p) => !p.blank);
  const pieces = ink.length ? ink : all;
  // 主字号按字数加权，上下标不影响
  const w = new Map<number, number>();
  for (const p of pieces) w.set(p.size, (w.get(p.size) ?? 0) + p.g1 - p.g0);
  const size = [...w].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  // 根号、分式等符号的基线偏离正文，取主字号里字数最多的那条基线
  const base = new Map<number, number>();
  for (const p of pieces)
    if (p.size === size) {
      const k = Math.round(p.v * 4) / 4;
      base.set(k, (base.get(k) ?? 0) + p.g1 - p.g0);
    }
  const top = [...base].sort((a, b) => b[1] - a[1])[0][0];
  const main = pieces.filter((p) => p.size === size && Math.abs(Math.round(p.v * 4) / 4 - top) < 0.01);
  return {
    pieces: all,
    u0: Math.min(...pieces.map((p) => p.u0)),
    u1: Math.max(...pieces.map((p) => p.u1)),
    v: main[0].v,
    size,
    peers: 1,
    row,
  };
};

/** 只按基线归行（自有标记块使用，不按空隙切分）。 */
function rows(pieces: Piece[]): LineBox[] {
  const out: Piece[][] = [];
  for (const p of pieces) {
    const l = last(out);
    if (l && Math.abs(l[0].v - p.v) < 0.35 * Math.min(l[0].size, p.size)) l.push(p);
    else out.push([p]);
  }
  return out.map((l, i) => box(l, i)).sort((a, b) => a.v - b.v);
}

/** 描边、阴影、伪粗体常把同一串字重叠画几遍：只保留最上面一层参与编辑，其余层记下来，改字时一起移除。 */
function flatten(row: Piece[]): { cl: Piece[]; layers: Piece[] } {
  const cl: Piece[] = [];
  const layers: Piece[] = [];
  for (const p of row) {
    const text = glyphText(p).trim();
    let twin = -1;
    for (let i = cl.length - 1; i >= 0 && i > cl.length - 6; i--) {
      if (
        Math.abs(cl[i].u0 - p.u0) < 0.2 * p.size &&
        Math.abs(cl[i].size - p.size) < 0.1 * p.size &&
        glyphText(cl[i]).trim() === text
      ) {
        twin = i;
        break;
      }
    }
    if (twin < 0) cl.push(p);
    else if (p.it.id > cl[twin].it.id) {
      layers.push(cl[twin]);
      cl[twin] = p;
    } else layers.push(p);
  }
  return { cl, layers };
}

/** 两端对齐会把词距撑大：按这一行的典型词距放宽切分阈值，否则句号后的词会被切走。 */
function wordGap(row: Piece[]): number {
  const { c, s } = axis(row[0].angle);
  const size = row[0].size;
  const gaps: number[] = [];
  for (const p of row) {
    for (let i = p.g0; i < p.g1; i++) {
      const g = p.it.glyphs[i];
      const n = p.it.glyphs[i + 1];
      const adv = g.ax * c + g.ay * s;
      if (g.ch === " ") gaps.push(adv);
      else if (n && i + 1 < p.g1) {
        const d = (n.x - g.x) * c + (n.y - g.y) * s - adv;
        if (d > 0.15 * size) gaps.push(d);
      }
    }
  }
  if (gaps.length < 4) return 0;
  const m = gaps.sort((a, b) => a - b)[gaps.length >> 1];
  return m < 0.8 * size ? Math.min(2.6 * m, 1.5 * size) : 0;
}

function toLines(pieces: Piece[], rules: Rules): LineBox[] {
  const sorted = [...pieces].sort((a, b) => a.v - b.v);
  // 1. 基线聚类
  const clusters: Piece[][] = [];
  for (const p of sorted) {
    const l = last(clusters);
    if (l && p.v - l[0].v < 0.18 * Math.max(p.size, l[0].size)) l.push(p);
    else clusters.push([p]);
  }
  // 2. 同一基线按空隙与竖线切开
  const lines: LineBox[] = [];
  const cut = (from: number, to: number, v: number, size: number) =>
    rules.v.some((r) => r.u > from - 0.5 && r.u < to + 0.5 && r.v0 < v - 0.2 * size && r.v1 > v - 0.5 * size);
  clusters.forEach((all, row) => {
    all.sort((a, b) => a.u0 - b.u0);
    const { cl, layers } = flatten(all);
    const loose = wordGap(cl);
    let cur: Piece[] = [];
    let end = Number.NEGATIVE_INFINITY;
    const frags: Piece[][] = [];
    for (const p of cl) {
      const size = Math.max(p.size, last(cur)?.size ?? 0);
      const gap = p.u0 - end;
      const ruled = gap > 0 && cut(end, p.u0, p.v, p.size);
      // 「3.2.1  标题」：编号后的空隙比词距大，但仍是同一个标题
      const numbered =
        gap < 1.8 * size &&
        p.st.bold &&
        cur.length > 0 &&
        cur.every((q) => q.st.bold) &&
        /^[A-Z]?\d*(\.\d+)*\.?$/.test(cur.map(glyphText).join("").trim());
      if (cur.length && gap < Math.max(0.9 * size, loose, numbered ? 1.8 * size : 0) && gap > -1.5 * size && !ruled)
        cur.push(p);
      else {
        if (cur.length) frags.push(cur);
        cur = [p];
      }
      end = cur.length === 1 ? p.u1 : Math.max(end, p.u1);
    }
    if (cur.length) frags.push(cur);
    for (const f of frags) {
      const l = { ...box(f, row), peers: frags.length };
      l.layers = layers.filter((p) => p.u0 > l.u0 - 0.5 * l.size && p.u1 < l.u1 + 0.5 * l.size);
      lines.push(l);
    }
  });
  // 3. 上下标并回主行
  for (const s of [...lines]) {
    const host = lines.find(
      (h) =>
        h !== s &&
        s.size < 0.82 * h.size &&
        s.v > h.v - 0.75 * h.size &&
        s.v < h.v + 0.35 * h.size &&
        Math.abs(s.v - h.v) > 0.01 &&
        h.pieces.some((p, i) => {
          const next = h.pieces[i + 1];
          const reach = Math.max(0.3 * h.size, Math.min(1.2 * h.size, wordGap(h.pieces)));
          return s.u0 - p.u1 > -0.15 * h.size && s.u0 - p.u1 < reach && (!next || s.u1 < next.u0 + 0.3 * h.size);
        }),
    );
    if (!host) continue;
    for (const p of s.pieces) p.st = mk({ ...p.st, rise: p.st.rise + host.v - s.v });
    host.pieces = [...host.pieces, ...s.pieces].sort((a, b) => a.u0 - b.u0);
    host.u0 = Math.min(host.u0, s.u0);
    host.u1 = Math.max(host.u1, s.u1);
    lines.splice(lines.indexOf(s), 1);
  }
  // 上标把同一行劈成两半时重新接起来
  for (let i = 0; i < lines.length; i++) {
    for (let j = 0; j < lines.length; j++) {
      const a = lines[i];
      const b = lines[j];
      if (i === j || !a || !b || a.row !== b.row) continue;
      const gap = b.u0 - a.u1;
      if (
        gap > -0.2 * a.size &&
        gap < Math.max(0.4 * a.size, Math.min(wordGap([...a.pieces, ...b.pieces]), 0.9 * a.size)) &&
        !cut(a.u1, b.u0, a.v, a.size)
      ) {
        const m = {
          ...box(
            [...a.pieces, ...b.pieces].sort((x, y) => x.u0 - y.u0),
            a.row,
          ),
          peers: Math.max(1, a.peers - 1),
          layers: [...(a.layers ?? []), ...(b.layers ?? [])],
        };
        lines[i] = m;
        lines.splice(j, 1);
        if (j < i) i--;
        j = -1;
      }
    }
  }
  return lines;
}

const lineText = (l: LineBox) => l.pieces.map(glyphText).join("");
const BULLET =
  /^\s*([•●○■□◆◇▪▫‣⁃–—·*]|[-]\s|\(?\d{1,3}[.)、．](?!\d)|[（(][一二三四五六七八九十\d]{1,3}[）)]|[一二三四五六七八九十]{1,3}、|[a-zA-Z][.)]\s)/;

/** 两行在某个样式特征上完全没有交集，才说明是不同段落；行内强调不算。 */
function disjoint(a: LineBox, b: LineBox, f: (s: Style) => string): boolean {
  const seen = new Set(a.pieces.filter((p) => !p.blank).map((p) => f(p.st)));
  return b.pieces.every((p) => p.blank || !seen.has(f(p.st)));
}
const hue = (s: Style) => s.color.rgb.map((v) => Math.round(v * 8)).join();

/** 行首左侧的小图形（圆点、方块）：由路径画出的项目符号。 */
function drawnBullets(model: PageModel, lines: LineBox[], angle: number) {
  const { c, s } = axis(angle);
  const dots: { u: number; v: number; d: number }[] = [];
  for (const it of model.items) {
    if (it.kind !== "path" || it.clipping || it.tag >= 0) continue;
    const { w, h } = it.rect;
    if (w < 0.8 || h < 0.8 || w > 9 || h > 9 || w / h > 1.6 || h / w > 1.6) continue;
    const x = it.rect.x + w / 2;
    const y = it.rect.y + h / 2;
    dots.push({ u: x * c + y * s, v: -x * s + y * c, d: Math.max(w, h) });
  }
  if (!dots.length) return;
  for (const l of lines) {
    l.marked = dots.some(
      (q) => q.d < 0.75 * l.size && q.u < l.u0 && q.u > l.u0 - 2.2 * l.size && q.v < l.v && q.v > l.v - 0.75 * l.size,
    );
  }
}

/** 整行均匀加宽的字距（标题里常见）：识别成 letter-spacing，否则每个字之间都会冒出空格。 */
function tracking(l: LineBox): number {
  const { c, s } = axis(l.pieces[0].angle);
  const gaps: number[] = [];
  let end: number | null = null;
  let prev = "";
  for (const p of l.pieces)
    for (let i = p.g0; i < p.g1; i++) {
      const g = p.it.glyphs[i];
      const u = g.x * c + g.y * s;
      if (end !== null && prev !== " " && g.ch !== " ") gaps.push(u - end);
      end = u + g.ax * c + g.ay * s;
      prev = g.ch;
    }
  if (gaps.length < 3) return 0;
  const m = gaps.toSorted((a, b) => a - b)[gaps.length >> 1];
  if (m < 0.06 * l.size) return 0;
  return gaps.filter((g) => Math.abs(g - m) < 0.07 * l.size).length >= 0.7 * gaps.length ? m : 0;
}

function toBlocks(all: LineBox[], rules: Rules): LineBox[][] {
  const lines = all.filter((l) => l.pieces.some((p) => !p.blank));
  lines.sort((a, b) => a.v - b.v || a.u0 - b.u0);
  const done: LineBox[][] = [];
  for (const l of lines) {
    let best: LineBox[] | null = null;
    let bestDv = Number.POSITIVE_INFINITY;
    for (let k = done.length - 1; k >= 0; k--) {
      const b = done[k];
      const p = last(b);
      const dv = l.v - p.v;
      if (dv > 3 * l.size && done.length - k > 60) break;
      if (dv < bestDv && joins(b, l, rules)) {
        best = b;
        bestDv = dv;
      }
    }
    if (best) best.push(l);
    else done.push([l]);
  }
  return done;
}

function joins(b: LineBox[], l: LineBox, rules: Rules): boolean {
  const p = last(b);
  const size = Math.max(p.size, l.size);
  const dv = l.v - p.v;
  if (Math.abs(p.size - l.size) > 0.08 * size) return false;
  if (dv < 0.75 * size || dv > 2.05 * size) return false;
  const left = Math.min(...b.map((x) => x.u0));
  const right = Math.max(...b.map((x) => x.u1));
  if (l.u1 < left || l.u0 > right) return false;
  if (b.length > 1) {
    const step = dv - (p.v - b[b.length - 2].v);
    // 行内分式、上标会把某一行撑开；上一行写满且左边对齐时仍是同一段
    const math = [...p.pieces, ...l.pieces].some(
      (x) => !x.blank && (x.st.rise !== 0 || Math.abs(x.size - size) > 0.1 * size),
    );
    const flows = right - p.u1 < 0.4 * size && Math.abs(l.u0 - left) < 0.35 * size;
    if (Math.abs(step) > (math && flows ? 0.6 : 0.16) * size) return false;
  }
  const tol = 0.35 * size;
  const sameLeft = Math.abs(l.u0 - p.u0) < tol || (b.length > 1 && Math.abs(l.u0 - left) < tol);
  // 段首缩进：只有第一行比后面靠右
  const indent = b.length === 1 && p.u0 - l.u0 > 0 && p.u0 - l.u0 < 4.3 * size && p.u1 > l.u1 - 2 * size;
  // 悬挂缩进：项目符号后的续行
  const hang =
    b.length === 1 && l.u0 > p.u0 && l.u0 - p.u0 < 3 * size && BULLET.test(lineText(p)) && p.u1 > l.u1 - 2 * size;
  const mid = Math.abs((l.u0 + l.u1) / 2 - (p.u0 + p.u1) / 2) < tol;
  const sameRight = Math.abs(l.u1 - p.u1) < tol && b.every((x) => Math.abs(x.u1 - right) < tol);
  if (!sameLeft && !indent && !hang && !mid && !sameRight) return false;
  if (l.marked || (BULLET.test(lineText(l)) && !(mid && !sameLeft))) return false;
  if (disjoint(p, l, (x) => String(x.bold)) || disjoint(p, l, hue)) return false;
  // 表格线隔开的两行不是同一段
  if (
    rules.h.some(
      (r) =>
        r.v > p.v + 0.05 * size &&
        r.v < l.v - 0.6 * l.size + 0.05 * size &&
        r.u0 < Math.min(p.u1, l.u1) - 1 &&
        r.u1 > Math.max(p.u0, l.u0) + 1 &&
        r.u1 - r.u0 > 0.98 * Math.max(p.u1 - p.u0, l.u1 - l.u0) &&
        !(Math.abs(r.u1 - r.u0 - (p.u1 - p.u0)) < 0.4 * size && r.v < p.v + 0.32 * size),
    )
  )
    return false;
  // 无框表格：同一行有多列、上一行又没写满，视作独立单元格
  if (p.peers > 1 || l.peers > 1) {
    const w = p.u1 - p.u0;
    if (w < 9 * size && (!mid || dv > 1.45 * size)) return false;
    if (!mid && right - p.u1 > firstWord(l) + 0.3 * size) return false;
  }
  // 行距很松又没写满：是并列的短句，不是折行
  if (dv > 1.5 * size && !mid && l.u1 > p.u1 + firstWord(l) + 0.3 * size) return false;
  // 缩进开头的新段落独立成块
  if (b.length > 1 && l.u0 - left > 0.9 * size && !mid && !sameRight) return false;
  return true;
}

function firstWord(l: LineBox): number {
  const { c, s } = axis(l.pieces[0].angle);
  let w = 0;
  let any = false;
  for (const p of l.pieces)
    for (let i = p.g0; i < p.g1; i++) {
      const g = p.it.glyphs[i];
      if (g.ch === " " && any) return w;
      w += g.ax * c + g.ay * s;
      any = true;
      if (isCjk(g.ch)) return w;
    }
  return w;
}

function build(model: PageModel, lines: LineBox[], angle: number, tag: Tag | null): Block {
  const { c, s } = axis(angle);
  const left = Math.min(...lines.map((l) => l.u0));
  const right = Math.max(...lines.map((l) => l.u1));
  const cells: Cell[] = [];
  const orig: OrigLine[] = [];
  const source = new Map<number, Set<number>>();
  const props = tag ? readProps(tag.props) : null;
  const boxLeft = props ? left - props.left : left;
  let width = props ? props.width : right - left + 0.05;
  const pitches: number[] = [];
  let ci = -1;
  let lastOp = -1;

  lines.forEach((l, li) => {
    const prev = lines[li - 1];
    if (prev) {
      const pitch = l.v - prev.v;
      const prevText = lineText(prev);
      const a = prevText.at(-1) ?? "";
      const b = lineText(l)[0] ?? "";
      let breaks: number;
      if (props) breaks = props.breaks[li - 1] ?? 0;
      else {
        const full = right - prev.u1 < firstWord(l) + (isCjk(b) ? 0.05 : 0.2) * l.size;
        const centered =
          Math.abs(prev.u0 - left) > 0.5 * l.size && Math.abs(prev.u0 + prev.u1 - (left + right)) < l.size;
        breaks = full && !(centered && prev.u1 - prev.u0 < 0.7 * (right - left)) ? 0 : 1;
      }
      if (breaks) {
        orig[li - 1].hard = true;
        for (let k = 0; k < breaks; k++) cells.push({ ch: "\n", st: last(cells).st });
      } else if (a !== " " && b !== " " && !(isCjk(a) && isCjk(b)) && !/[-\u2010\u00ad]$/.test(prevText)) {
        // 折行处补一个空格，否则重排后单词会粘连
        cells.push({
          ch: " ",
          st: last(cells).st,
          syn: true,
          ol: li - 1,
          oi: orig[li - 1].count,
          adv: 0.25 * prev.size,
        });
        orig[li - 1].count++;
      }
      pitches.push(pitch / Math.max(1, props ? breaks || 1 : 1) / l.size);
    }
    // pos[k] 是本行第 k 个单元的起点；相邻起点之差才是实际前进量（含字距与对齐拉伸）
    const from = cells.length;
    const pos: number[] = [];
    const put = (x: Omit<Cell, "ol" | "oi">, u: number) => {
      cells.push({ ...x, ol: li, oi: pos.length });
      pos.push(u);
    };
    let end = 0;
    const track = tag ? 0 : tracking(l);
    for (const p of l.pieces) {
      if (track) p.st = mk({ ...p.st, ls: p.st.ls + track });
      let set = source.get(p.it.id);
      if (!set) source.set(p.it.id, (set = new Set()));
      if (p.it.ci > ci || (p.it.ci === ci && p.it.op > lastOp)) {
        ci = p.it.ci;
        lastOp = p.it.op;
      }
      for (let i = p.g0; i < p.g1; i++) {
        const g = p.it.glyphs[i];
        const u = g.x * c + g.y * s;
        if (pos.length) {
          const gap = u - end - track;
          const pc = last(cells).ch;
          if (gap > 0.17 * p.size && pc !== " " && g.ch !== " " && !(isCjk(pc) && isCjk(g.ch) && gap < 0.6 * p.size)) {
            put({ ch: " ", st: p.st, syn: true }, end);
          }
        }
        set.add(i);
        const chars = [...(g.ch || "\ufffd")];
        put(
          { ch: chars[0], st: p.st, src: { font: p.it.gs.font!, code: g.code, len: g.len, w: g.w, n: chars.length } },
          u,
        );
        for (const x of chars.slice(1)) put({ ch: x, st: p.st, cont: true }, u);
        end = u + (g.ax * c + g.ay * s);
      }
    }
    for (const p of l.layers ?? []) {
      const set = source.get(p.it.id) ?? new Set<number>();
      for (let i = p.g0; i < p.g1; i++) set.add(i);
      source.set(p.it.id, set);
    }
    const n = pos.length;
    for (let k = 0; k < n; k++) {
      const cell = cells[from + k];
      let j = k + 1;
      while (j < n && cells[from + j].cont) j++;
      cell.adv = cell.cont ? 0 : (j < n ? pos[j] : end) - pos[k];
    }
    orig.push({ count: n, x: pos[0] - boxLeft, pitch: prev ? l.v - prev.v : 0, hard: li === lines.length - 1 });
  });

  const align = props ? props.align : guessAlign(lines, left, right, orig);
  const size0 = Math.max(...lines[0].pieces.map((p) => (p.st.rise ? 0 : p.size)), 0) || lines[0].size;
  pitches.sort((a, b) => a - b);
  const ratio = props ? props.ratio : pitches.length ? pitches[pitches.length >> 1] : 1.3;
  const wrap = props ? props.wrap : lines.length > 1;
  if (!props && wrap && align === "left") width += 0.3 * lines[0].size;
  const lv = last(lines);
  const top = lines[0].v - ASC * size0;
  const block: Block = {
    id: 0,
    page: model.index,
    angle,
    x: boxLeft * c - top * s,
    y: boxLeft * s + top * c,
    width,
    height: lv.v + DESC * lv.size - top,
    cells,
    orig,
    para: { width, wrap, align, ratio, reflow: false },
    editable: true,
    text: "",
    source,
    decor: [],
    tag,
    ci,
    lastOp,
  };
  decorate(model, block, lines, boxLeft);
  block.text = cells.map((x) => x.ch).join("");
  return block;
}

function readProps(p: Map<string, Tok>) {
  const n = (k: string, d: number) => {
    const t = p.get(k);
    return t?.t === "num" ? t.v : d;
  };
  const b = p.get("B");
  return {
    width: n("W", 100),
    left: n("L", 0),
    wrap: n("M", 1) === 1,
    ratio: n("R", 1.3),
    align: (["left", "center", "right", "justify"] as Align[])[n("A", 0)] ?? "left",
    breaks: b?.t === "arr" ? b.v.map((t) => (t.t === "num" ? t.v : 0)) : [],
  };
}

function guessAlign(lines: LineBox[], left: number, right: number, orig: OrigLine[]): Align {
  if (lines.length < 2) return "left";
  const size = lines[0].size;
  const tol = 0.12 * size;
  const body = lines.slice(1);
  const lefts = body.every((l) => Math.abs(l.u0 - left) < tol);
  const soft = lines.filter((_, i) => !orig[i].hard);
  if (lefts) return soft.length >= 2 && soft.every((l) => Math.abs(l.u1 - right) < tol) ? "justify" : "left";
  if (lines.every((l) => Math.abs(l.u1 - right) < tol)) return "right";
  if (lines.every((l) => Math.abs((l.u0 + l.u1) / 2 - (left + right) / 2) < 2 * tol)) return "center";
  return "left";
}

/** 把紧贴文字的细横线认作下划线/删除线，编辑和移动时跟着文字走。 */
function decorate(model: PageModel, b: Block, lines: LineBox[], boxLeft: number) {
  const { c, s } = axis(b.angle);
  const { cells } = b;
  const cand: { it: PathItem; u0: number; u1: number; v: number; t: number }[] = [];
  for (const it of model.items) {
    if (it.kind !== "path" || it.clipping) continue;
    if (b.tag ? it.tag !== b.tag.id : it.tag >= 0) continue;
    const r = it.rect;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const along = Math.abs(c) > 0.7 ? r.w : r.h;
    const across = Math.abs(c) > 0.7 ? r.h : r.w;
    if (across > 2.5 || along < 2) continue;
    const u = cx * c + cy * s;
    const v = -cx * s + cy * c;
    cand.push({ it, u0: u - along / 2, u1: u + along / 2, v, t: across });
  }
  if (!cand.length) return;
  let at = 0;
  lines.forEach((l, li) => {
    while (cells[at] && cells[at].ol === undefined) at++;
    let n = 0;
    while (cells[at + n]?.ol !== undefined && cells[at + n].ol === cells[at].ol) n++;
    const xs: number[] = [b.orig[li].x + boxLeft];
    for (let i = 0; i < n; i++) xs.push(xs[i] + (cells[at + i].adv ?? 0));
    for (const k of cand) {
      const dv = k.v - l.v;
      const kind =
        dv > 0.01 * l.size && dv < 0.32 * l.size
          ? "underline"
          : dv < -0.18 * l.size && dv > -0.42 * l.size
            ? "strike"
            : null;
      if (!kind || k.u0 < l.u0 - 0.3 * l.size || k.u1 > l.u1 + 0.3 * l.size) continue;
      const near = (u: number) => xs.reduce((m, x, i) => (Math.abs(x - u) < Math.abs(xs[m] - u) ? i : m), 0);
      const i0 = near(k.u0);
      const i1 = near(k.u1);
      const tol = b.tag ? 1 : 0.3 * l.size;
      if (i1 <= i0 || Math.abs(xs[i0] - k.u0) > tol || Math.abs(xs[i1] - k.u1) > tol) continue;
      const color = k.it.paint.includes("f") ? k.it.gs.fill : { rgb: k.it.gs.stroke.rgb };
      for (let i = i0; i < i1; i++) {
        const st = cells[at + i].st;
        const r = (x: number) => Math.round((x / st.size) * 1e4) / 1e4;
        cells[at + i].st = mk({
          ...st,
          [kind]: true,
          [kind === "underline" ? "ul" : "sl"]: { color, dy: r(dv), t: r(k.t) },
        });
      }
      if (!b.decor.includes(k.it)) b.decor.push(k.it);
    }
    at += n;
  });
}
function lockedBlock(model: PageModel, it: TextItem): Block {
  const g = it.glyphs;
  const size = Math.hypot(it.m[2], it.m[3]);
  const xs = g.flatMap((q) => [q.x, q.x + q.ax]);
  const ys = g.flatMap((q) => [q.y, q.y + q.ay]);
  const v = it.gs.font!.vertical;
  const x = Math.min(...xs);
  const y = Math.min(...ys) - size * (v ? 0.88 : 0.9);
  const st = cachedStyle(it)!.st;
  return {
    id: 0,
    page: model.index,
    angle: 0,
    x,
    y,
    width: Math.max(...xs) - Math.min(...xs) + (v ? size : 0),
    height: Math.max(...ys) - Math.min(...ys) + size,
    cells: g.map((q) => ({ ch: q.ch || "\ufffd", st })),
    orig: [],
    para: { width: 0, wrap: false, align: "left", ratio: 1.3, reflow: false },
    editable: false,
    text: g.map((q) => q.ch || "\ufffd").join(""),
    source: new Map([[it.id, new Set(g.keys())]]),
    decor: [],
    tag: null,
    ci: it.ci,
    lastOp: it.op,
  };
}
