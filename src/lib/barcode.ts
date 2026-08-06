// 一维条形码生成的纯逻辑：码制元数据、输入合法性校验与校验位计算，外加对 JsBarcode 的渲染封装。
//
// 与二维码工具（src/lib/qr-code.ts）互补：那边是 QR，这里补一维码。
// **校验位是本文件的重点**：EAN-13 / EAN-8 / UPC-A / ITF-14 都用 GS1 mod-10，
// 缺了校验位或算错，生成出来的码扫描枪一律扫不出——所以宁可在输入阶段就报错，
// 也不要生成一个「看着像条码」的废图。
// 渲染在浏览器本地完成，内容不上传。

import { parseCsv } from "@/lib/qr-code";

export type BarcodeFormat = "CODE128" | "CODE39" | "EAN13" | "EAN8" | "UPC" | "ITF" | "ITF14";

export interface BarcodeFormatMeta {
  label: string;
  /** 传给 JsBarcode 的 format 值 */
  jsFormat: string;
  /** 用途与规则说明 */
  hint: string;
  sample: string;
  /** 只允许数字 */
  digitsOnly: boolean;
  /** 固定的数据位数（不含校验位）；null 表示变长 */
  payloadLength: number | null;
  /** 是否带 GS1 mod-10 校验位 */
  hasCheckDigit: boolean;
}

export const BARCODE_FORMATS: Record<BarcodeFormat, BarcodeFormatMeta> = {
  CODE128: {
    label: "Code 128",
    jsFormat: "CODE128",
    hint: "变长，支持字母、数字与常见符号，物流面单与仓储标签最常用",
    sample: "TOOL-MASTER-001",
    digitsOnly: false,
    payloadLength: null,
    hasCheckDigit: false,
  },
  CODE39: {
    label: "Code 39",
    jsFormat: "CODE39",
    hint: "大写字母、数字与 - . $ / + % 空格，工业与资产标签老标准",
    sample: "TOOLMASTER39",
    digitsOnly: false,
    payloadLength: null,
    hasCheckDigit: false,
  },
  EAN13: {
    label: "EAN-13",
    jsFormat: "EAN13",
    hint: "零售商品条码（中国大陆前缀 690~699），12 位数据 + 1 位校验",
    sample: "690123456789",
    digitsOnly: true,
    payloadLength: 12,
    hasCheckDigit: true,
  },
  EAN8: {
    label: "EAN-8",
    jsFormat: "EAN8",
    hint: "小包装商品短码，7 位数据 + 1 位校验",
    sample: "1234567",
    digitsOnly: true,
    payloadLength: 7,
    hasCheckDigit: true,
  },
  UPC: {
    label: "UPC-A",
    jsFormat: "UPC",
    hint: "北美零售商品码，11 位数据 + 1 位校验",
    sample: "01234567890",
    digitsOnly: true,
    payloadLength: 11,
    hasCheckDigit: true,
  },
  ITF: {
    label: "ITF（交叉 25 码）",
    jsFormat: "ITF",
    hint: "纯数字且必须为偶数位，常见于纸箱与仓储",
    sample: "1234567890",
    digitsOnly: true,
    payloadLength: null,
    hasCheckDigit: false,
  },
  ITF14: {
    label: "ITF-14",
    jsFormat: "ITF14",
    hint: "物流箱码（GTIN-14），13 位数据 + 1 位校验",
    sample: "1234567890123",
    digitsOnly: true,
    payloadLength: 13,
    hasCheckDigit: true,
  },
};

export const BARCODE_FORMAT_LIST = Object.keys(BARCODE_FORMATS) as BarcodeFormat[];

/** Code 39 的字符集（空格也合法，故单独判断）。 */
const CODE39_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";

/**
 * GS1 mod-10 校验位：从最右侧数据位起，权重按 3、1 交替，加权和补到 10 的整数倍。
 * EAN-13 / EAN-8 / UPC-A / ITF-14 共用这一套算法，区别只在数据位长度。
 */
export function gs1CheckDigit(digits: string): number {
  let sum = 0;
  let weight = 3;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    sum += Number(digits[index]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  return (10 - (sum % 10)) % 10;
}

export type BarcodeValidation =
  | {
      ok: true;
      /** 补全校验位后可直接交给 JsBarcode 的完整内容 */
      value: string;
      /** 自动补齐或确认的校验位 */
      checkDigit?: string;
      /** 提示（如「已自动补校验位」） */
      note?: string;
    }
  | { ok: false; message: string };

/**
 * 校验并规范化输入。
 * 数字类码制会先去掉空格与连字符（用户常从单据上照抄带分隔符的号码），
 * 缺校验位时自动补齐并在 note 里说明，带了校验位则核对，不一致直接报错。
 */
export function validateBarcode(format: BarcodeFormat, input: string): BarcodeValidation {
  const meta = BARCODE_FORMATS[format];
  const raw = input.trim();
  if (!raw) return { ok: false, message: "请输入条码内容" };

  if (!meta.digitsOnly) {
    if (format === "CODE39") {
      const upper = raw.toUpperCase();
      const bad = [...upper].find((char) => !CODE39_CHARS.includes(char));
      if (bad) {
        return { ok: false, message: `Code 39 不支持「${bad}」，可用字符：0-9 A-Z 与 - . $ / + % 空格` };
      }
      return { ok: true, value: upper, note: upper === raw ? undefined : "小写字母已自动转成大写" };
    }
    // Code 128 支持 ASCII 0~127，中文等多字节字符会导致扫描结果乱码，直接拦下
    const bad = [...raw].find((char) => (char.codePointAt(0) ?? 0) > 127);
    if (bad) return { ok: false, message: `Code 128 只支持 ASCII 字符，「${bad}」超出范围（中文请改用二维码）` };
    return { ok: true, value: raw };
  }

  const digits = raw.replace(/[\s-]/g, "");
  const bad = [...digits].find((char) => char < "0" || char > "9");
  if (bad) return { ok: false, message: `${meta.label} 只能是数字，出现了「${bad}」` };

  if (format === "ITF") {
    if (digits.length < 2) return { ok: false, message: "ITF 至少需要 2 位数字" };
    if (digits.length % 2 !== 0) {
      return { ok: false, message: `ITF 要求偶数位数字，当前 ${digits.length} 位（可在最前面补一个 0）` };
    }
    return { ok: true, value: digits };
  }

  const payload = meta.payloadLength;
  if (payload === null) return { ok: true, value: digits };

  if (digits.length === payload) {
    const check = gs1CheckDigit(digits);
    return {
      ok: true,
      value: `${digits}${check}`,
      checkDigit: String(check),
      note: `已自动补上校验位 ${check}`,
    };
  }
  if (digits.length === payload + 1) {
    const body = digits.slice(0, payload);
    const expected = gs1CheckDigit(body);
    const actual = Number(digits[payload]);
    if (expected !== actual) {
      return {
        ok: false,
        message: `校验位不正确：前 ${payload} 位对应的校验位应为 ${expected}，当前是 ${actual}`,
      };
    }
    return { ok: true, value: digits, checkDigit: String(expected), note: "校验位正确" };
  }
  return {
    ok: false,
    message: `${meta.label} 需要 ${payload} 位数字（或 ${payload + 1} 位含校验位），当前 ${digits.length} 位`,
  };
}

// ---------------------------------------------------------------- 渲染

export interface BarcodeStyleOptions {
  /** 单个最窄条的宽度（px），越大越好扫但整体越宽 */
  barWidth: number;
  /** 条码高度（px，不含文字） */
  height: number;
  /** 是否在下方显示可读文字 */
  showText: boolean;
  fontSize: number;
  /** 四周留白（px）。一维码两侧的空白区是扫描必需的，不建议设为 0 */
  margin: number;
  lineColor: string;
  background: string;
}

export const DEFAULT_BARCODE_STYLE: BarcodeStyleOptions = {
  barWidth: 2,
  height: 100,
  showText: true,
  fontSize: 20,
  margin: 10,
  lineColor: "#000000",
  background: "#ffffff",
};

type JsBarcodeFn = (element: unknown, data: string, options?: Record<string, unknown>) => void;

let jsBarcodePromise: Promise<JsBarcodeFn> | null = null;

/** 懒加载 JsBarcode（CommonJS `export =`，兼容 default 与命名空间两种取法）。 */
async function loadJsBarcode(): Promise<JsBarcodeFn> {
  jsBarcodePromise ??= import("jsbarcode").then((module) => {
    const candidate = (module as unknown as { default?: unknown }).default ?? module;
    if (typeof candidate !== "function") throw new Error("条码渲染库加载失败");
    return candidate as JsBarcodeFn;
  });
  return jsBarcodePromise;
}

/** style 里的像素值统一乘以 scale，用于导出高分辨率 PNG（打印用）。 */
function toJsBarcodeOptions(format: BarcodeFormat, style: BarcodeStyleOptions, scale = 1) {
  return {
    format: BARCODE_FORMATS[format].jsFormat,
    width: Math.max(1, style.barWidth * scale),
    height: Math.max(10, style.height * scale),
    displayValue: style.showText,
    fontSize: Math.max(8, style.fontSize * scale),
    textMargin: 2 * scale,
    margin: Math.max(0, style.margin * scale),
    lineColor: style.lineColor,
    background: style.background,
    // 交给我们自己的校验流程处理错误，避免 JsBarcode 直接往控制台抛
    valid: () => undefined,
  };
}

/**
 * 渲染到既有的 SVG 或 Canvas 元素上（预览用）。
 * value 必须是 validateBarcode 返回的完整内容，本函数不再做校验。
 */
export async function renderBarcodeTo(
  element: SVGSVGElement | HTMLCanvasElement,
  format: BarcodeFormat,
  value: string,
  style: BarcodeStyleOptions,
  scale = 1,
): Promise<void> {
  const jsBarcode = await loadJsBarcode();
  jsBarcode(element, value, toJsBarcodeOptions(format, style, scale));
}

/** 生成独立的 SVG 源码字符串（矢量导出，印刷首选）。 */
export async function barcodeToSvgString(
  format: BarcodeFormat,
  value: string,
  style: BarcodeStyleOptions,
): Promise<string> {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  await renderBarcodeTo(svg, format, value, style);
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return new XMLSerializer().serializeToString(svg);
}

/** 生成 PNG Blob（批量打包与位图下载用）。scale 提升到 2~4 可满足打印。 */
export async function barcodeToPngBlob(
  format: BarcodeFormat,
  value: string,
  style: BarcodeStyleOptions,
  scale = 2,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  await renderBarcodeTo(canvas, format, value, style, scale);
  if (canvas.width === 0 || canvas.height === 0) throw new Error("条码渲染失败，请检查内容是否符合码制要求");
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("导出 PNG 失败");
  return blob;
}

// ---------------------------------------------------------------- 批量

export interface BarcodeBatchRow {
  index: number;
  /** 原始输入 */
  source: string;
  /** 校验通过后的完整内容 */
  value: string;
  /** 用于文件名的标签（CSV 第一列） */
  label: string;
}

export interface BarcodeBatchPlan {
  rows: BarcodeBatchRow[];
  /** 校验失败的行（行号 + 原因），批量时逐行报错而不是整批失败 */
  errors: { index: number; source: string; message: string }[];
}

/**
 * 把 CSV 的某一列转成批量任务，并逐行做码制校验。
 * 失败的行不会中断整批，而是收集起来在界面里列出来——一批几百个码时，
 * 「哪几行不合规」比「整批失败」有用得多。
 */
export function planBarcodeBatch(
  rows: string[][],
  columnIndex: number,
  hasHeader: boolean,
  format: BarcodeFormat,
): BarcodeBatchPlan {
  const start = hasHeader ? 1 : 0;
  const plan: BarcodeBatchPlan = { rows: [], errors: [] };

  rows.slice(start).forEach((row, offset) => {
    const index = offset + 1;
    const source = (row[columnIndex] ?? "").trim();
    if (!source) return;
    const outcome = validateBarcode(format, source);
    if (!outcome.ok) {
      plan.errors.push({ index, source, message: outcome.message });
      return;
    }
    plan.rows.push({ index, source, value: outcome.value, label: (row[0] ?? "").trim() });
  });

  return plan;
}

/** 去掉 UTF-8 BOM（Excel 导出的 CSV 常带），否则首列表头会多一个不可见字符。 */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** 生成 ZIP 内的安全文件名（与二维码批量保持同一命名风格）。 */
export function safeBarcodeFileName(value: string, index: number, extension = "png"): string {
  const compact = value
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "-")
    .slice(0, 48)
    .replace(/^-+|-+$/g, "");
  return `${String(index).padStart(3, "0")}-${compact || "barcode"}.${extension}`;
}

export { parseCsv };
