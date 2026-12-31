/** 条码：Code 128 自己编码，QR 借 qrcode-generator 算点阵，都画成矢量矩形。 */
import qrcode from "qrcode-generator";
import { fmt } from "./geom";

/** Code 128 的 107 个符号：条、空宽度交替，单位是模块 */
export const CODE128 = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 " +
  "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 " +
  "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 " +
  "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 " +
  "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 " +
  "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

const START_B = 104;
const START_C = 105;
const TO_C = 99;
const TO_B = 100;
const STOP = 106;

/** 字符集 B 为主，连续数字够长时切到 C（两位一个符号） */
export function code128Symbols(text: string): number[] {
  if (!/^[\x20-\x7e]*$/.test(text)) throw new Error("Code 128 只支持英文、数字和常见符号");
  const digitsAt = (i: number) => /^\d*/.exec(text.slice(i))![0].length;
  const out: number[] = [];
  let i = 0;
  let c = digitsAt(0) >= 4 || (digitsAt(0) === text.length && text.length >= 2 && text.length % 2 === 0);
  out.push(c ? START_C : START_B);
  while (i < text.length) {
    const n = digitsAt(i);
    if (c) {
      if (n >= 2) {
        out.push(Number(text.slice(i, i + 2)));
        i += 2;
      } else {
        out.push(TO_B);
        c = false;
      }
    } else if (n >= 6 || (n >= 4 && i + n === text.length)) {
      // 数字个数为奇数时先用 B 写掉一个
      if (n % 2) {
        out.push(text.charCodeAt(i) - 32);
        i++;
      }
      out.push(TO_C);
      c = true;
    } else {
      out.push(text.charCodeAt(i) - 32);
      i++;
    }
  }
  out.push(out.reduce((sum, v, k) => sum + v * Math.max(1, k), 0) % 103, STOP);
  return out;
}

/** 在 (0,0,w,h) 内画一维码，两侧各留 10 个模块的静区 */
function code128Ops(text: string, w: number, h: number): string {
  const widths = code128Symbols(text)
    .map((s) => CODE128[s])
    .join("");
  const modules = [...widths].reduce((n, d) => n + Number(d), 0) + 20;
  const unit = w / modules;
  const pad = Math.min(h * 0.08, 4);
  let x = 10 * unit;
  let ops = "";
  for (let i = 0; i < widths.length; i++) {
    const bar = Number(widths[i]) * unit;
    if (i % 2 === 0) ops += `${fmt(x)} ${fmt(pad)} ${fmt(bar)} ${fmt(Math.max(1, h - pad * 2))} re\n`;
    x += bar;
  }
  return `${ops}f\n`;
}

export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  // 库默认按单字节取字符码，这里先转成 UTF-8 字节串，中文才能扫出来
  qr.addData(String.fromCharCode(...new TextEncoder().encode(text)), "Byte");
  try {
    qr.make();
  } catch {
    throw new Error("内容太长，二维码放不下");
  }
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** 在 (0,0,w,h) 内居中画正方形二维码（y 向上），四周留 2 个模块 */
function qrOps(text: string, w: number, h: number): string {
  const m = qrMatrix(text);
  const n = m.length;
  const unit = Math.min(w, h) / (n + 4);
  const x0 = (w - n * unit) / 2;
  const y0 = (h - n * unit) / 2;
  let ops = "";
  m.forEach((row, r) => {
    // 同一行连续的黑点并成一条，避免相邻矩形之间露缝
    for (let c = 0; c < n; c++) {
      if (!row[c]) continue;
      let e = c;
      while (e + 1 < n && row[e + 1]) e++;
      ops += `${fmt(x0 + c * unit)} ${fmt(y0 + (n - 1 - r) * unit)} ${fmt((e - c + 1) * unit)} ${fmt(unit)} re\n`;
      c = e;
    }
  });
  return `${ops}f\n`;
}

export function barcodeOps(kind: "code128" | "qr", text: string, w: number, h: number): string {
  if (!text) return "";
  return `q 0 g\n${kind === "qr" ? qrOps(text, w, h) : code128Ops(text, w, h)}Q\n`;
}
