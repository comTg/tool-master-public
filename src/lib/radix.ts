// 程序员计算器的纯逻辑：进制互转、位运算、有符号/无符号与定宽补码。
//
// 设计要点：**内部状态只保存「原始位模式」**（一个 0 ≤ raw < 2^width 的 BigInt），
// 有符号只是同一份位模式的另一种「读法」，切换有符号/无符号不改变位，只改变十进制显示。
// 全程用 BigInt，避免 Number 在 32 位以上丢精度（0xFFFFFFFFFFFFFFFF 用 Number 会直接失真）。
// 纯本地计算，不涉及网络。

export type Radix = 2 | 8 | 10 | 16;
export type BitWidth = 8 | 16 | 32 | 64;

export const RADIX_LIST: Radix[] = [16, 10, 8, 2];
export const BIT_WIDTHS: BitWidth[] = [8, 16, 32, 64];

export interface RadixMeta {
  /** 界面标签 */
  label: string;
  /** 常见前缀，用于容错输入（0x / 0o / 0b） */
  prefix: string;
  /** 分组位数：十六进制 4 位一组、二进制 8 位一组、十进制 3 位一组 */
  group: number;
}

export const RADIX_META: Record<Radix, RadixMeta> = {
  16: { label: "HEX", prefix: "0x", group: 4 },
  10: { label: "DEC", prefix: "", group: 3 },
  8: { label: "OCT", prefix: "0o", group: 3 },
  2: { label: "BIN", prefix: "0b", group: 8 },
};

const DIGITS = "0123456789abcdef";

/** 各进制允许的字符集（小写比较前先 toLowerCase）。 */
function digitsOf(radix: Radix): string {
  return DIGITS.slice(0, radix);
}

// ---------------------------------------------------------------- 位宽与补码

/** 2^width，位宽相关运算的模数。 */
export function modulusOf(width: BitWidth): bigint {
  return 1n << BigInt(width);
}

/** 把任意整数按位宽取低 width 位（等价于 C 里的无符号截断，负数自动变成补码）。 */
export function maskToWidth(value: bigint, width: BitWidth): bigint {
  const modulus = modulusOf(width);
  const masked = value % modulus;
  return masked < 0n ? masked + modulus : masked;
}

/** 原始位模式按有符号解释：最高位为 1 时减去 2^width。 */
export function toSigned(raw: bigint, width: BitWidth): bigint {
  const modulus = modulusOf(width);
  return raw >= modulus >> 1n ? raw - modulus : raw;
}

/** 当前位宽下有符号数的取值范围，用于越界提示。 */
export function signedRange(width: BitWidth): { min: bigint; max: bigint } {
  const half = modulusOf(width) >> 1n;
  return { min: -half, max: half - 1n };
}

/** 当前位宽下无符号数的最大值。 */
export function unsignedMax(width: BitWidth): bigint {
  return modulusOf(width) - 1n;
}

// ---------------------------------------------------------------- 解析

export interface ParseResult {
  /** 截断到位宽后的原始位模式 */
  raw: bigint;
  /** 截断前的原值，用于判断是否溢出 */
  exact: bigint;
  /** 超出当前位宽（无符号）或超出有符号范围时为 true */
  overflow: boolean;
}

export type ParseOutcome = { ok: true; value: ParseResult } | { ok: false; message: string };

/**
 * 解析某个进制的输入。
 * 容错：忽略空格、下划线与分组用的逗号；容忍 0x / 0o / 0b 前缀；允许前导负号（十进制之外也允许，按补码写回）。
 * 不合法字符会明确指出是哪一个，而不是笼统地报「格式错误」。
 */
export function parseRadix(text: string, radix: Radix, width: BitWidth, signed: boolean): ParseOutcome {
  let body = text
    .trim()
    .toLowerCase()
    .replace(/[\s_,]/g, "");
  if (!body) return { ok: true, value: { raw: 0n, exact: 0n, overflow: false } };

  let negative = false;
  if (body.startsWith("-")) {
    negative = true;
    body = body.slice(1);
  } else if (body.startsWith("+")) {
    body = body.slice(1);
  }

  const prefix = RADIX_META[radix].prefix;
  if (prefix && body.startsWith(prefix)) body = body.slice(prefix.length);
  if (!body) return { ok: false, message: "只有符号或前缀，缺少数字" };

  const allowed = digitsOf(radix);
  for (const char of body) {
    if (!allowed.includes(char)) {
      return { ok: false, message: `「${char}」不是 ${RADIX_META[radix].label} 的合法字符（可用 ${allowed}）` };
    }
  }

  let exact: bigint;
  try {
    exact = BigInt(radix === 10 ? body : `${prefix}${body}`);
  } catch {
    return { ok: false, message: "数值解析失败" };
  }
  if (negative) exact = -exact;

  const raw = maskToWidth(exact, width);
  // 溢出判定按当前显示模式来：无符号看 [0, 2^w-1]，有符号看 [-2^(w-1), 2^(w-1)-1]。
  const overflow = signed
    ? exact < signedRange(width).min || exact > signedRange(width).max
    : exact < 0n || exact > unsignedMax(width);

  return { ok: true, value: { raw, exact, overflow } };
}

// ---------------------------------------------------------------- 格式化

/** 原始位模式 → 指定进制字符串（十进制在有符号模式下带负号，其余进制始终展示补码位模式）。 */
export function formatRadix(raw: bigint, radix: Radix, width: BitWidth, signed: boolean): string {
  if (radix === 10) return (signed ? toSigned(raw, width) : raw).toString(10);
  return raw.toString(radix);
}

/** 从低位起按 size 分组插入分隔符，便于肉眼读长串二进制/十六进制。 */
export function groupDigits(text: string, size: number, separator = " "): string {
  if (size <= 0) return text;
  const negative = text.startsWith("-");
  const body = negative ? text.slice(1) : text;
  const chunks: string[] = [];
  for (let end = body.length; end > 0; end -= size) {
    chunks.unshift(body.slice(Math.max(0, end - size), end));
  }
  return `${negative ? "-" : ""}${chunks.join(separator)}`;
}

/** 补齐到位宽的完整二进制串（高位补 0），位图可视化用。 */
export function toBinaryString(raw: bigint, width: BitWidth): string {
  return raw.toString(2).padStart(width, "0");
}

/** 位图按 8 位一字节切块，返回从高位到低位的字节数组（每项 8 个 "0"/"1"）。 */
export function toByteRows(raw: bigint, width: BitWidth): string[] {
  const bits = toBinaryString(raw, width);
  const bytes: string[] = [];
  for (let index = 0; index < bits.length; index += 8) bytes.push(bits.slice(index, index + 8));
  return bytes;
}

/** 翻转第 index 位（index 0 为最低位）。 */
export function flipBit(raw: bigint, index: number, width: BitWidth): bigint {
  if (index < 0 || index >= width) return raw;
  return maskToWidth(raw ^ (1n << BigInt(index)), width);
}

/** 置 1 的位的个数（popcount），做掩码调试时常用。 */
export function popCount(raw: bigint): number {
  let count = 0;
  let value = raw;
  while (value > 0n) {
    if (value & 1n) count += 1;
    value >>= 1n;
  }
  return count;
}

// ---------------------------------------------------------------- 位运算

export type BitOp = "and" | "or" | "xor" | "not" | "shl" | "shr" | "sar";

export interface BitOpMeta {
  label: string;
  symbol: string;
  /** 是否需要第二个操作数（NOT 不需要） */
  binary: boolean;
  hint: string;
}

export const BIT_OPS: Record<BitOp, BitOpMeta> = {
  and: { label: "AND", symbol: "&", binary: true, hint: "按位与，常用于取掩码" },
  or: { label: "OR", symbol: "|", binary: true, hint: "按位或，常用于置位" },
  xor: { label: "XOR", symbol: "^", binary: true, hint: "按位异或，常用于翻转指定位" },
  not: { label: "NOT", symbol: "~", binary: false, hint: "按位取反（结果按当前位宽截断）" },
  shl: { label: "SHL", symbol: "<<", binary: true, hint: "左移，低位补 0，高位溢出被截断" },
  shr: { label: "SHR", symbol: ">>>", binary: true, hint: "逻辑右移，高位一律补 0" },
  sar: { label: "SAR", symbol: ">>", binary: true, hint: "算术右移，高位补符号位" },
};

/**
 * 执行位运算，结果一律按位宽截断。
 * 移位量取 operand 的低位数值并**按位宽取模**（对齐 x86/JS 的 `<<` 语义，移位 32 位的 32 位整数结果为原值），
 * 移位量为负时视为 0。
 */
export function applyBitOp(op: BitOp, raw: bigint, operand: bigint, width: BitWidth): bigint {
  const widthBig = BigInt(width);
  switch (op) {
    case "and":
      return maskToWidth(raw & operand, width);
    case "or":
      return maskToWidth(raw | operand, width);
    case "xor":
      return maskToWidth(raw ^ operand, width);
    case "not":
      return maskToWidth(~raw, width);
    case "shl": {
      const shift = shiftAmount(operand, widthBig);
      return maskToWidth(raw << shift, width);
    }
    case "shr": {
      const shift = shiftAmount(operand, widthBig);
      return maskToWidth(raw >> shift, width);
    }
    case "sar": {
      const shift = shiftAmount(operand, widthBig);
      // 算术右移要用有符号值移，负数的 BigInt >> 本身就是向下取整的算术移位
      return maskToWidth(toSigned(raw, width) >> shift, width);
    }
  }
}

function shiftAmount(operand: bigint, width: bigint): bigint {
  if (operand <= 0n) return 0n;
  return operand % width;
}

// ---------------------------------------------------------------- 派生信息

export interface ValueSummary {
  /** 无符号十进制 */
  unsigned: string;
  /** 有符号十进制（补码解释） */
  signed: string;
  /** 置 1 的位数 */
  ones: number;
  /** 按 UTF-8 视角把低位字节当字符看（≤ 4 字节且可打印时给出），排查协议字节序时有用 */
  ascii: string | null;
  /** 是否是 2 的幂（掩码/对齐排查常看） */
  powerOfTwo: boolean;
}

export function summarize(raw: bigint, width: BitWidth): ValueSummary {
  const bytes: number[] = [];
  let value = raw;
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn));
    value >>= 8n;
  }
  // 只在全部落在可见 ASCII 区间时展示，否则给 null 而不是一串乱码或问号
  const printable = bytes.length > 0 && bytes.length <= 4 && bytes.every((byte) => byte >= 0x20 && byte <= 0x7e);

  return {
    unsigned: raw.toString(10),
    signed: toSigned(raw, width).toString(10),
    ones: popCount(raw),
    ascii: printable ? bytes.map((byte) => String.fromCharCode(byte)).join("") : null,
    powerOfTwo: raw > 0n && (raw & (raw - 1n)) === 0n,
  };
}
