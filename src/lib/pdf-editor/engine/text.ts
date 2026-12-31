import type { DonorLib, Face, Shaped } from "./donor";
import { type Mat, type Rect, apply, boundsOf, det, fmt, fmtMat, inv, mul } from "./geom";
import type { Color, RGB } from "./interp";
import { BLOCK_TAG } from "./interp";
import { hexStr } from "./lexer";
import type { PdfFont } from "./pdffont";

export interface Style {
  /** `pdf:<key>` 原文档字体，`donor:<family>` 供体字体 */
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: Color;
  alpha: number;
  hscale: number;
  /** 斜切量（合成斜体或原文自带） */
  skew: number;
  /** 字间距 pt */
  ls: number;
  /** 上标为正 */
  rise: number;
  tr: number;
  stroke?: Color;
  lw: number;
  /** 原文下划线/删除线的颜色、中心位置与粗细（em，向下为正）；没有则按默认画 */
  ul?: Stroke;
  sl?: Stroke;
}
export interface Stroke {
  color: Color;
  dy: number;
  t: number;
}

const pool = new Map<string, Style>();
/** 样式驻留：同样的样式是同一个对象，可以直接用 === 比较。 */
export function mk(s: Style): Style {
  const r = (v: number, p: number) => Math.round(v * p) / p;
  const n: Style = {
    ...s,
    size: r(s.size, 1000),
    hscale: r(s.hscale, 1000),
    skew: r(s.skew, 1000),
    ls: r(s.ls, 1000),
    rise: r(s.rise, 100),
    lw: r(s.lw, 1000),
  };
  const k = JSON.stringify(n);
  const hit = pool.get(k);
  if (hit) return hit;
  if (pool.size > 20000) pool.clear();
  pool.set(k, n);
  return n;
}

/** n：这个字形对应几个字符（连字 > 1） */
export interface Src {
  font: PdfFont;
  code: number;
  len: number;
  w: number;
  n: number;
}
export interface Cell {
  ch: string;
  st: Style;
  /** 原字体字形；没有则由供体字体整形 */
  src?: Src;
  /** 连字的后续字符，不单独出字形 */
  cont?: boolean;
  /** 由间距推断出的空格，不对应真实字形 */
  syn?: boolean;
  /** 原文中到下一个字形的实际距离 */
  adv?: number;
  /** 原始行号 / 行内序号，用来判断一行是否原封不动 */
  ol?: number;
  oi?: number;
  /** 字号等改过，位置不能再照搬原文 */
  mod?: boolean;
}
export interface OrigLine {
  count: number;
  x: number;
  pitch: number;
  hard: boolean;
}

export type Align = "left" | "center" | "right" | "justify";
export interface Para {
  width: number;
  wrap: boolean;
  align: Align;
  ratio: number;
  reflow: boolean;
}

export interface Placed {
  i: number;
  x: number;
  adv: number;
  code?: number;
  gid?: number;
  dx: number;
  dy: number;
  face?: Face;
}
export interface Line {
  from: number;
  to: number;
  x: number;
  y: number;
  w: number;
  size: number;
  /** 每个单元左边界的 x，末尾多一个右边界 */
  xs: number[];
  glyphs: Placed[];
  hard: boolean;
  /** 软换行处被吞掉的空格仍属于本行 */
}
export interface Layout {
  lines: Line[];
  width: number;
  height: number;
  missing: string[];
}

export const ASC = 0.88,
  DESC = 0.22;

const CJK =
  /[\u2e80-\u303f\u3040-\u30ff\u3100-\u312f\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]|[\ud840-\ud8bf][\udc00-\udfff]/;
export const isCjk = (c: string) => CJK.test(c);
const NO_START = "，。、；：？！）】》」』”’％‰…—～·,.;:?!)]}%”’\u3009\u3015\u3017";
const NO_END = "（【《「『“‘([{〈〔〖";
const AMBIGUOUS = /[“”‘’…—·]/;

export interface Env {
  lib: DonorLib;
  font(key: string): PdfFont | undefined;
}

/** 给一个字符挑供体字体族：跟随原字体的衬线/等宽特征，CJK 走思源。 */
export function donorFamily(env: Env, st: Style, ch: string, near: string): string {
  const cjk = isCjk(ch) || (AMBIGUOUS.test(ch) && isCjk(near));
  if (st.font.startsWith("donor:")) {
    const id = st.font.slice(6);
    const f = env.lib.family(id);
    if (f && (!cjk || f.cjk)) return id;
    return f?.serif ? "serif-sc" : "sans-sc";
  }
  const p = env.font(st.font.slice(4));
  if (cjk) return p?.serif ? "serif-sc" : "sans-sc";
  return p?.mono ? "cousine" : p?.serif ? "tinos" : "arimo";
}

/** 为没有字形来源的单元补上来源：优先原字体，否则标记为供体。返回需要预先加载的字体面。 */
export function resolve(cells: Cell[], env: Env) {
  for (const c of cells) {
    if (c.src || c.cont || c.syn || c.ch === "\n" || !c.st.font.startsWith("pdf:")) continue;
    const f = env.font(c.st.font.slice(4));
    const code = f?.encode(c.ch);
    if (f && code !== undefined) {
      const len = f.composite ? f.bytes(code).length : 1;
      c.src = { font: f, code, len, w: f.width(code, len), n: 1 };
    }
  }
}

export async function loadFaces(cells: Cell[], env: Env) {
  const need = new Map<string, [string, boolean, boolean]>();
  const want = (id: string, st: Style) => need.set(`${id}|${st.bold}|${st.italic}`, [id, st.bold, st.italic]);
  cells.forEach((c, i) => {
    if (c.src || c.cont || c.syn || c.ch === "\n") return;
    want(donorFamily(env, c.st, c.ch, cells[i - 1]?.ch ?? cells[i + 1]?.ch ?? ""), c.st);
  });
  await Promise.all([...need.values()].map((a) => env.lib.load(...a)));
  // 首选字体缺字时再退到思源
  const more = new Map<string, [string, boolean, boolean]>();
  cells.forEach((c, i) => {
    if (c.src || c.cont || c.syn || c.ch === "\n") return;
    const f = env.lib.face(
      donorFamily(env, c.st, c.ch, cells[i - 1]?.ch ?? cells[i + 1]?.ch ?? ""),
      c.st.bold,
      c.st.italic,
    );
    if (f && !f.has(c.ch.codePointAt(0)!)) more.set(`${c.st.bold}|${c.st.italic}`, ["sans-sc", c.st.bold, c.st.italic]);
  });
  await Promise.all([...more.values()].map((a) => env.lib.load(...a)));
}

const canBreak = (a: string, b: string): boolean => {
  if (!b || b === " ") return false;
  if (NO_START.includes(b) || NO_END.includes(a)) return false;
  if (a === " " || a === "-" || a === "\u2013" || a === "\u200b") return true;
  return isCjk(a) || isCjk(b);
};

export function layout(cells: Cell[], para: Para, orig: OrigLine[], env: Env): Layout {
  const n = cells.length;
  const nat = new Float64Array(n);
  const donor: (Shaped & { face: Face })[][] = [];
  const missing = new Set<string>();

  // ---- 自然宽度 ----
  for (let i = 0; i < n; ) {
    const c = cells[i];
    const st = c.st;
    if (c.ch === "\n" || c.cont) {
      i++;
      continue;
    }
    if (c.syn) {
      nat[i] = 0.25 * st.size;
      i++;
      continue;
    }
    if (c.src) {
      nat[i] = c.src.w * st.size * st.hscale + st.ls;
      i++;
      continue;
    }
    const faceOf = (k: number) => {
      const fam = donorFamily(env, cells[k].st, cells[k].ch, cells[k - 1]?.ch ?? cells[k + 1]?.ch ?? "");
      const cp = cells[k].ch.codePointAt(0)!;
      const f = env.lib.face(fam, st.bold, st.italic);
      if (f?.has(cp)) return f;
      const alt = env.lib.face("sans-sc", st.bold, st.italic);
      if (alt?.has(cp)) return alt;
      if (cp > 32) missing.add(cells[k].ch);
      return f ?? alt;
    };
    const face = faceOf(i);
    let j = i + 1;
    while (
      j < n &&
      !cells[j].src &&
      !cells[j].syn &&
      !cells[j].cont &&
      cells[j].ch !== "\n" &&
      cells[j].st === st &&
      faceOf(j) === face
    )
      j++;
    if (!face) {
      for (; i < j; i++) nat[i] = 0.5 * st.size;
      continue;
    }
    const starts: number[] = [];
    let text = "";
    for (let k = i; k < j; k++) {
      starts.push(text.length);
      text += cells[k].ch;
    }
    const at = (cl: number) => {
      let lo = 0;
      for (let k = 0; k < starts.length; k++) if (starts[k] <= cl) lo = k;
      return i + lo;
    };
    for (const g of face.shape(text)) {
      const k = at(g.cluster);
      (donor[k] ??= []).push({ ...g, face });
      nat[k] += g.adv * st.size * st.hscale;
    }
    for (let k = i; k < j; k++) if (donor[k]) nat[k] += st.ls;
    i = j;
  }

  const successor = (i: number) => {
    const a = cells[i];
    const b = cells[i + 1];
    return a.adv !== undefined && b?.ol === a.ol && b?.oi === (a.oi ?? 0) + 1;
  };
  /** 重排过的行里：保留小幅字距微调，丢弃两端对齐撑开的部分 */
  const advOf = (i: number): number => {
    const c = cells[i];
    if (successor(i) && para.align !== "justify") {
      const d = c.adv! - nat[i];
      if (c.syn ? c.adv! < 0.6 * c.st.size : Math.abs(d) < 0.12 * c.st.size) return c.adv!;
    }
    return nat[i];
  };
  const intact = (p: number): OrigLine | null => {
    const c = cells[p];
    if (para.reflow || c?.ol === undefined || c.oi !== 0 || c.mod) return null;
    const L = orig[c.ol];
    if (!L || p + L.count > n) return null;
    for (let k = 1; k < L.count; k++)
      if (cells[p + k].ol !== c.ol || cells[p + k].oi !== k || cells[p + k].mod) return null;
    const nx = cells[p + L.count];
    if (!nx || nx.ch === "\n") return L;
    return !L.hard && nx.oi === 0 && nx.ol === c.ol + 1 ? L : null;
  };

  const lines: Line[] = [];
  const width = para.width;
  let prevOrig = -2;
  let paraStart = true;
  const push = (from: number, to: number, L: OrigLine | null, hard: boolean, indent: number) => {
    let size = 0;
    for (let i = from; i < to; i++)
      if (cells[i].st.rise === 0 || to - from === 1) size = Math.max(size, cells[i].st.size);
    if (!size) size = (cells[from] ?? cells[from - 1] ?? cells[0])?.st.size ?? 12;
    const adv: number[] = [];
    for (let i = from; i < to; i++) adv.push(L ? (cells[i].adv ?? nat[i]) : advOf(i));
    let vis = to;
    while (vis > from && cells[vis - 1].ch === " ") vis--;
    const sum = (e: number) => {
      let s = 0;
      for (let i = from; i < e; i++) s += adv[i - from];
      return s;
    };
    let w = sum(vis);
    if (!L && para.align === "justify" && !hard && para.wrap) {
      const slack = width - indent - w;
      if (slack > 0 && slack < 0.5 * width) {
        const gaps: number[] = [];
        const han: number[] = [];
        for (let i = from; i < vis - 1; i++) {
          if (cells[i].ch === " ") gaps.push(i);
          else if (!cells[i].cont && isCjk(cells[i].ch) && isCjk(cells[i + 1].ch)) han.push(i);
        }
        // 中文为主的行，余量要摊到字间；只撑开零星几个空格会很难看
        if (han.length > gaps.length) gaps.push(...han);
        for (const g of gaps) adv[g - from] += slack / gaps.length;
        if (gaps.length) w += slack;
      }
    }
    const x =
      L && !para.reflow ? L.x : para.align === "center" ? (width - w) / 2 : para.align === "right" ? width - w : indent;
    const line: Line = { from, to, x, y: 0, w, size, xs: [], glyphs: [], hard };
    let pen = x;
    for (let i = from; i < to; i++) {
      const c = cells[i];
      line.xs.push(pen);
      if (c.src) line.glyphs.push({ i, x: pen, adv: adv[i - from], code: c.src.code, dx: 0, dy: 0 });
      else if (donor[i]) {
        let p = pen;
        for (const g of donor[i]) {
          line.glyphs.push({
            i,
            x: p,
            adv: g.adv * c.st.size,
            gid: g.gid,
            dx: g.dx * c.st.size,
            dy: g.dy * c.st.size,
            face: g.face,
          });
          p += g.adv * c.st.size * c.st.hscale;
        }
      }
      pen += adv[i - from];
    }
    line.xs.push(pen);
    // 连字内部的光标位置按等分处理
    for (let i = from; i < to; i++) {
      if (cells[i].cont || !cells[i + 1]?.cont || i + 1 >= to) continue;
      let e = i + 1;
      while (e < to && cells[e].cont) e++;
      const a = line.xs[i - from];
      const b = line.xs[e - from];
      for (let k = i + 1; k < e; k++) line.xs[k - from] = a + ((b - a) * (k - i)) / (e - i);
    }
    const ol = L ? cells[from].ol! : -2;
    const prev = lines.at(-1);
    line.y = !prev ? ASC * size : prev.y + (L && ol === prevOrig + 1 && L.pitch > 0 ? L.pitch : para.ratio * size);
    prevOrig = L ? ol : -2;
    lines.push(line);
  };

  let p = 0;
  for (;;) {
    if (p >= n || cells[p].ch === "\n") {
      push(p, p, null, true, 0);
      if (p >= n) break;
      p++;
      paraStart = true;
      if (p >= n) {
        push(p, p, null, true, 0);
        break;
      }
      continue;
    }
    const L = intact(p);
    let e: number;
    let indent = 0;
    if (L) e = p + L.count;
    else {
      const c = cells[p];
      // 首行缩进：段首仍是原来的行首时保留
      if (paraStart && c.ol !== undefined && c.oi === 0 && para.align !== "center" && para.align !== "right")
        indent = Math.max(0, orig[c.ol]?.x ?? 0);
      let w = indent;
      let last = -1;
      e = p;
      while (e < n && cells[e].ch !== "\n") {
        const a = cells[e].ch === " " ? 0 : nat[e] < advOf(e) ? advOf(e) : nat[e];
        if (para.wrap && w + a > width + 0.02 * cells[e].st.size && e > p && !cells[e].cont) {
          if (last > p) e = last;
          break;
        }
        w += advOf(e);
        e++;
        if (e < n && !cells[e].cont && canBreak(cells[e - 1].ch, cells[e].ch)) last = e;
      }
    }
    const hard = e >= n || cells[e].ch === "\n";
    push(p, e, L, hard, indent);
    paraStart = false;
    if (e >= n) break;
    if (cells[e].ch === "\n") {
      p = e + 1;
      paraStart = true;
      if (p >= n) {
        push(p, p, null, true, 0);
        break;
      }
    } else p = e;
  }

  const wide = Math.max(
    1,
    ...lines.map((l) => (para.wrap ? l.w : l.w) + (para.align === "left" || para.align === "justify" ? l.x : 0)),
  );
  const w = para.wrap ? width : wide;
  if (!para.wrap && (para.align === "center" || para.align === "right")) {
    const f = para.align === "center" ? 0.5 : 1;
    for (const l of lines) {
      const d = (w - l.w) * f - l.x;
      l.x += d;
      l.xs = l.xs.map((x) => x + d);
      for (const g of l.glyphs) g.x += d;
    }
  }
  const lastLine = lines.at(-1)!;
  return { lines, width: w, height: lastLine.y + DESC * lastLine.size, missing: [...missing] };
}

// ---------------------------------------------------------------- 写回

export interface Frame {
  x: number;
  y: number;
  angle: number;
}
export const frameMat = (f: Frame): Mat => {
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  return [c, s, -s, c, f.x, f.y];
};

export interface Sink {
  pdfFont(font: PdfFont): string;
  donorFont(face: Face, gids: Map<number, string>): string;
  alpha(a: number): string;
  /** 原始颜色操作符引用了容器资源时，只能在同一容器里复用 */
  sameContainer: boolean;
}

export const rgbOp = (c: RGB, stroke = false) =>
  `${c.map((v) => fmt(Math.round(v * 1000) / 1000)).join(" ")} ${stroke ? "RG" : "rg"}`;
const colorOp = (c: Color, same: boolean, stroke = false) =>
  c.raw && (same || !c.raw.includes("/")) ? c.raw : rgbOp(c.rgb, stroke);

/** 段落级元数据：重新打开时据此还原折行与段宽，不必再猜。 */
export function blockProps(lay: Layout, para: Para): string {
  const minX = Math.min(...lay.lines.filter((l) => l.to > l.from).map((l) => l.x), Number.POSITIVE_INFINITY);
  const br: number[] = [];
  let blanks = 0;
  let seen = false;
  for (const l of lay.lines) {
    if (l.to > l.from) {
      if (seen) br.push(blanks);
      seen = true;
      blanks = l.hard ? 1 : 0;
    } else if (seen) blanks++;
  }
  return `<</W ${fmt(para.width)} /L ${fmt(Number.isFinite(minX) ? minX : 0)} /M ${para.wrap ? 1 : 0} /A ${["left", "center", "right", "justify"].indexOf(para.align)} /R ${fmt(para.ratio)} /B [${br.join(" ")}]>>`;
}

export function emit(
  cells: Cell[],
  lay: Layout,
  para: Para,
  frame: Frame,
  ctm: Mat,
  ambientAlpha: number,
  sink: Sink,
): string {
  const toUser = mul(frameMat(frame), inv(ctm));
  // 视图 → 当前用户空间的缩放放进字号里，Tm 保持单位矩阵，避免取整误差沿行累积
  const k = Math.sqrt(Math.abs(det(toUser)));
  const faces = new Map<Face, Map<number, string>>();
  for (const l of lay.lines)
    for (const g of l.glyphs) {
      if (!g.face) continue;
      let m = faces.get(g.face);
      if (!m) faces.set(g.face, (m = new Map()));
      if (!m.has(g.gid!)) {
        // 一个簇拆成多个字形时，只让第一个承载文字
        const first = l.glyphs.find((o) => o.i === g.i) === g;
        let t = first ? cells[g.i].ch : "";
        if (first)
          for (
            let k = g.i + 1;
            k < l.to &&
            !cells[k].src &&
            !cells[k].syn &&
            !l.glyphs.some((o) => o.i === k) &&
            cells[k].st === cells[g.i].st;
            k++
          )
            t += cells[k].ch;
        m.set(g.gid!, t);
      }
    }
  const names = new Map<Face, string>();
  for (const [f, g] of faces) names.set(f, sink.donorFont(f, g));

  const out: string[] = [];
  const deco: string[] = [];
  let cur: { st: Style; font: string; dy: number } | null = null;
  let state = "";
  // PDFium 会把 /Widths 与 /W 里的小数截断成整数，别的阅读器不会。drift 记录两者的累计差，
  // 超过阈值就重新定位，保证同一份内容在哪个阅读器里都落在同一位置。
  let pen = 0;
  let drift = 0;
  let buf: string[] = [];
  let hex: number[] = [];
  const flushHex = () => {
    if (hex.length) {
      buf.push(hexStr(hex));
      hex = [];
    }
  };
  const flush = () => {
    flushHex();
    if (buf.length) out.push(`[${buf.join(" ")}] TJ`);
    buf = [];
  };

  for (const l of lay.lines) {
    cur = null;
    for (const g of l.glyphs) {
      const c = cells[g.i];
      const st = c.st;
      const font = g.face ? names.get(g.face)! : sink.pdfFont(c.src!.font);
      const x = g.x + g.dx;
      if (!cur || cur.st !== st || cur.font !== font || cur.dy !== g.dy || Math.abs(drift) > 0.03) {
        flush();
        const inherentItalic = g.face ? !g.face.synItalic : c.src!.font.italic;
        const skew = st.skew || (st.italic && !inherentItalic ? 0.2126 : 0);
        const inherentBold = g.face ? !g.face.synBold : c.src!.font.bold;
        const synBold = st.bold && !inherentBold && st.tr === 0;
        const tm = mul([1 / k, 0, skew / k, -1 / k, x, l.y], toUser);
        const s: string[] = [];
        const fill = colorOp(st.color, sink.sameContainer);
        const tr = synBold ? 2 : st.tr;
        const want = [
          `${font} ${fmt(st.size)}`,
          fill,
          tr,
          tr === 1 || tr === 2 ? (synBold ? fill + "s" : st.stroke?.raw) : "",
          st.hscale,
          st.rise + g.dy,
          st.alpha,
        ].join("|");
        if (want !== state) {
          s.push(
            `/${font} ${fmt(st.size * k)} Tf`,
            fill,
            `${tr} Tr`,
            `${fmt(st.hscale * 100)} Tz`,
            `${fmt((st.rise + g.dy) * k)} Ts`,
          );
          if (synBold) s.push(rgbOp(st.color.rgb, true), `${fmt(st.size * 0.03 * k)} w`);
          else if (tr === 1 || tr === 2)
            s.push(
              st.stroke ? colorOp(st.stroke, sink.sameContainer, true) : rgbOp(st.color.rgb, true),
              `${fmt(st.lw * k)} w`,
            );
          if (st.alpha !== ambientAlpha || state) s.push(`/${sink.alpha(st.alpha)} gs`);
          state = want;
        }
        out.push(`${s.join(" ")}${s.length ? " " : ""}${fmtMat(tm)} Tm`);
        cur = { st, font, dy: g.dy };
        pen = x;
        drift = 0;
      }
      const em = st.size * st.hscale;
      const d = Math.round(((pen - x) / em) * 1e5) / 100;
      if (Math.abs(d) >= 0.05) {
        flushHex();
        buf.push(fmt(d));
        pen -= (d * em) / 1000;
      }
      if (g.face) {
        hex.push(g.gid! >> 8, g.gid! & 255);
        pen += (Math.round((g.face.font.glyphHAdvance(g.gid!) * 1000) / g.face.upem) / 1000) * em;
      } else {
        const { font: f, code, len, w } = c.src!;
        hex.push(...f.bytes(code, len));
        pen += w * em;
        if (f.type !== "Type3") drift += (w - Math.trunc(w * 1000 + 1e-6) / 1000) * em;
      }
    }
    flush();
    // 下划线 / 删除线
    for (const kind of ["underline", "strike"] as const) {
      const own0 = (o: Style) => JSON.stringify(kind === "underline" ? o.ul : o.sl);
      for (let i = l.from; i < l.to; ) {
        const st = cells[i].st;
        if (!st[kind]) {
          i++;
          continue;
        }
        let j = i;
        const same = (o: Style) =>
          o[kind] && o.size === st.size && (own0(o) ? own0(o) === own0(st) : !own0(st) && o.color === st.color);
        while (j < l.to && same(cells[j].st)) j++;
        let e = j;
        while (e > i && e === l.to && cells[e - 1].ch === " ") e--;
        if (e > i) {
          const own = kind === "underline" ? st.ul : st.sl;
          const x0 = l.xs[i - l.from];
          const x1 = l.xs[e - l.from];
          const t = own ? own.t * st.size : Math.max(0.4, st.size * 0.055);
          const y = l.y + (own ? own.dy * st.size - t / 2 : (kind === "underline" ? 0.12 : -0.3) * st.size);
          deco.push(`${colorOp(own?.color ?? st.color, sink.sameContainer)} ${rectPath(toUser, x0, y, x1 - x0, t)} f`);
        }
        i = j;
      }
    }
  }
  const body = out.length ? `BT 0 Tc 0 Tw\n${out.join("\n")}\nET` : "";
  return `/${BLOCK_TAG} ${blockProps(lay, para)} BDC\nq\n${body}${deco.length ? "\n" + deco.join("\n") : ""}\nQ\nEMC`;
}

export function rectPath(m: Mat, x: number, y: number, w: number, h: number): string {
  if (Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9) {
    const a = apply(m, x, y);
    const b = apply(m, x + w, y + h);
    return `${fmt(Math.min(a[0], b[0]))} ${fmt(Math.min(a[1], b[1]))} ${fmt(Math.abs(b[0] - a[0]))} ${fmt(Math.abs(b[1] - a[1]))} re`;
  }
  const p = [apply(m, x, y), apply(m, x + w, y), apply(m, x + w, y + h), apply(m, x, y + h)];
  return `${p.map((q, i) => `${fmt(q[0])} ${fmt(q[1])} ${i ? "l" : "m"}`).join(" ")} h`;
}

export function layoutBounds(lay: Layout, f: Frame): Rect {
  const m = frameMat(f);
  let x0 = 0;
  let x1 = lay.width;
  for (const l of lay.lines) {
    x0 = Math.min(x0, l.xs[0]);
    x1 = Math.max(x1, l.xs.at(-1)!);
  }
  return boundsOf([apply(m, x0, 0), apply(m, x1, 0), apply(m, x0, lay.height), apply(m, x1, lay.height)]);
}
