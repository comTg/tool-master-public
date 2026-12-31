/** 内容流 / CMap 共用的词法器。保留每个记号的字节区间，编辑时才能只替换需要动的那几个字节。 */

export type Tok =
  | { t: "num"; v: number }
  | { t: "name"; v: string }
  | { t: "str"; v: Uint8Array }
  | { t: "arr"; v: Tok[] }
  | { t: "dict"; v: Map<string, Tok> }
  | { t: "op"; v: string };

export interface Op {
  name: string;
  args: Tok[];
  start: number;
  end: number;
  /** 仅 BI：内联图片字典 */
  inline?: Map<string, Tok>;
}

const WS = new Uint8Array(256);
const DELIM = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
for (const c of "()<>[]{}/%") DELIM[c.charCodeAt(0)] = 1;
const hexVal = (c: number) =>
  c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;

export class Lexer {
  p = 0;
  start = 0;
  b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }

  private skip() {
    const b = this.b;
    for (;;) {
      while (this.p < b.length && WS[b[this.p]]) this.p++;
      if (b[this.p] !== 37) return;
      while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p++;
    }
  }

  next(): Tok | null {
    this.skip();
    const at = this.p;
    const t = this.token();
    // 嵌套的数组/字典会改写 start，这里还原成整个记号的起点
    this.start = at;
    return t;
  }

  private token(): Tok | null {
    const b = this.b;
    if (this.p >= b.length) return null;
    const c = b[this.p];
    if (c === 47) return { t: "name", v: this.name() };
    if (c === 40) return { t: "str", v: this.literal() };
    if (c === 60) {
      if (b[this.p + 1] === 60) {
        this.p += 2;
        return this.dict();
      }
      return { t: "str", v: this.hex() };
    }
    if (c === 91) {
      this.p++;
      const v: Tok[] = [];
      for (;;) {
        this.skip();
        if (this.p >= b.length) break;
        if (b[this.p] === 93) {
          this.p++;
          break;
        }
        const t = this.next();
        if (!t) break;
        v.push(t);
      }
      return { t: "arr", v };
    }
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      const n = this.number();
      if (n !== null) return { t: "num", v: n };
    }
    if (DELIM[c]) {
      this.p++;
      if (c === 62 && b[this.p] === 62) this.p++;
      return { t: "op", v: String.fromCharCode(c) };
    }
    const s = this.p;
    while (this.p < b.length && !WS[b[this.p]] && !DELIM[b[this.p]]) this.p++;
    let v = "";
    for (let i = s; i < this.p; i++) v += String.fromCharCode(b[i]);
    return { t: "op", v };
  }

  private number(): number | null {
    const b = this.b;
    const s = this.p;
    let i = s;
    let sign = 1;
    let v = 0;
    let digits = 0;
    while (b[i] === 43 || b[i] === 45) {
      if (b[i] === 45) sign = -1;
      i++;
    }
    while (b[i] >= 48 && b[i] <= 57) {
      v = v * 10 + b[i++] - 48;
      digits++;
    }
    if (b[i] === 46) {
      i++;
      let f = 0.1;
      while (b[i] >= 48 && b[i] <= 57) {
        v += (b[i++] - 48) * f;
        f /= 10;
        digits++;
      }
    }
    // 个别生成器会写出 "12-34" 这种坏数字，按 PDFium 的习惯忽略后半截
    if (digits && b[i] === 45) while (i < b.length && !WS[b[i]] && !DELIM[b[i]]) i++;
    if (!digits && i < b.length && !WS[b[i]] && !DELIM[b[i]]) return null;
    if (digits && i < b.length && !WS[b[i]] && !DELIM[b[i]]) return null;
    this.p = i;
    return sign * v;
  }

  private name(): string {
    const b = this.b;
    this.p++;
    let s = "";
    while (this.p < b.length && !WS[b[this.p]] && !DELIM[b[this.p]]) {
      if (b[this.p] === 35) {
        const h = hexVal(b[this.p + 1]);
        const l = hexVal(b[this.p + 2]);
        if (h >= 0 && l >= 0) {
          s += String.fromCharCode(h * 16 + l);
          this.p += 3;
          continue;
        }
      }
      s += String.fromCharCode(b[this.p++]);
    }
    return s;
  }

  private literal(): Uint8Array {
    const b = this.b;
    const out: number[] = [];
    this.p++;
    let depth = 1;
    while (this.p < b.length) {
      let c = b[this.p++];
      if (c === 40) depth++;
      else if (c === 41) {
        if (--depth === 0) break;
      } else if (c === 92) {
        c = b[this.p++];
        if (c === 110) c = 10;
        else if (c === 114) c = 13;
        else if (c === 116) c = 9;
        else if (c === 98) c = 8;
        else if (c === 102) c = 12;
        else if (c === 13) {
          if (b[this.p] === 10) this.p++;
          continue;
        } else if (c === 10) continue;
        else if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let k = 0; k < 2 && b[this.p] >= 48 && b[this.p] <= 55; k++) v = v * 8 + b[this.p++] - 48;
          c = v & 255;
        }
      }
      out.push(c);
    }
    return Uint8Array.from(out);
  }

  private hex(): Uint8Array {
    const b = this.b;
    const out: number[] = [];
    this.p++;
    let hi = -1;
    while (this.p < b.length) {
      const c = b[this.p++];
      if (c === 62) break;
      const v = hexVal(c);
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else {
        out.push(hi * 16 + v);
        hi = -1;
      }
    }
    if (hi >= 0) out.push(hi * 16);
    return Uint8Array.from(out);
  }

  private dict(): Tok {
    const v = new Map<string, Tok>();
    for (;;) {
      this.skip();
      if (this.p >= this.b.length) break;
      if (this.b[this.p] === 62) {
        this.p += this.b[this.p + 1] === 62 ? 2 : 1;
        break;
      }
      const k = this.next();
      if (!k || k.t !== "name") {
        if (!k) break;
        continue;
      }
      this.skip();
      if (this.b[this.p] === 62) continue;
      const val = this.next();
      if (val) v.set(k.v, val);
    }
    return { t: "dict", v };
  }

  /** 逐条产出操作符。 */
  *ops(): Generator<Op> {
    let args: Tok[] = [];
    let from = -1;
    for (;;) {
      const t = this.next();
      if (!t) return;
      if (from < 0) from = this.start;
      if (t.t !== "op") {
        args.push(t);
        // 垃圾数据保护
        if (args.length > 4096) {
          args = [];
          from = -1;
        }
        continue;
      }
      if (t.v === "true" || t.v === "false" || t.v === "null") {
        args.push({ t: "name", v: t.v });
        continue;
      }
      if (t.v === "BI") {
        const inline = new Map<string, Tok>();
        for (;;) {
          const k = this.next();
          if (!k || (k.t === "op" && k.v === "ID")) break;
          const v = this.next();
          if (k.t === "name" && v) inline.set(k.v, v);
        }
        this.p++;
        this.skipInlineData();
        yield { name: "BI", args: [], start: from, end: this.p, inline };
      } else {
        yield { name: t.v, args, start: from, end: this.p };
      }
      args = [];
      from = -1;
    }
  }

  private skipInlineData() {
    const b = this.b;
    for (let i = this.p; i < b.length - 1; i++) {
      if (b[i] === 69 && b[i + 1] === 73 && WS[b[i - 1]] && (i + 2 >= b.length || WS[b[i + 2]] || DELIM[b[i + 2]])) {
        // EI 之后的几个字节应当像正常内容流，否则是图像数据里的巧合
        let ok = true;
        for (let k = i + 2; k < Math.min(i + 12, b.length); k++)
          if (b[k] > 127 || (b[k] < 32 && !WS[b[k]])) {
            ok = false;
            break;
          }
        if (ok) {
          this.p = i + 2;
          return;
        }
      }
    }
    this.p = b.length;
  }
}

export const tokNum = (t: Tok | undefined) => (t?.t === "num" ? t.v : 0);

export function tokText(t: Tok): string {
  switch (t.t) {
    case "num":
      return String(Math.round(t.v * 1e6) / 1e6);
    case "name":
      return "/" + t.v.replace(/[^!-~]|[()<>[\]{}/%#]/g, (c) => "#" + c.charCodeAt(0).toString(16).padStart(2, "0"));
    case "str":
      return hexStr(t.v);
    case "arr":
      return `[${t.v.map(tokText).join(" ")}]`;
    case "dict":
      return `<<${[...t.v].map(([k, v]) => `${tokText({ t: "name", v: k })} ${tokText(v)}`).join(" ")}>>`;
    case "op":
      return t.v;
  }
}
export function hexStr(b: Uint8Array | number[]): string {
  let s = "<";
  for (const c of b) s += (c < 16 ? "0" : "") + c.toString(16).toUpperCase();
  return s + ">";
}
