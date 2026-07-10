// ID / 随机字符串生成：与框架无关的纯逻辑，基于 Web Crypto 的密码学安全随机源，全部本地生成。

const HEX = "0123456789abcdef"

function bytesToUuid(bytes: Uint8Array): string {
  let s = ""
  for (let i = 0; i < 16; i++) {
    s += HEX[bytes[i] >> 4] + HEX[bytes[i] & 0x0f]
    if (i === 3 || i === 5 || i === 7 || i === 9) s += "-"
  }
  return s
}

/** UUID v4：完全随机。 */
export function uuidV4(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return bytesToUuid(bytes)
}

/** UUID v7：前 48 位为毫秒时间戳，可按时间排序。nowMs 便于测试注入。 */
export function uuidV7(nowMs: number = Date.now()): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const tsHigh = Math.floor(nowMs / 0x10000) // 高 32 位
  const tsLow = nowMs % 0x10000 // 低 16 位
  bytes[0] = (tsHigh >>> 24) & 0xff
  bytes[1] = (tsHigh >>> 16) & 0xff
  bytes[2] = (tsHigh >>> 8) & 0xff
  bytes[3] = tsHigh & 0xff
  bytes[4] = (tsLow >>> 8) & 0xff
  bytes[5] = tsLow & 0xff
  bytes[6] = (bytes[6] & 0x0f) | 0x70 // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // variant
  return bytesToUuid(bytes)
}

export const NANOID_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"

/**
 * 从给定字母表安全随机取样，用拒绝采样消除取模偏差。alphabet 长度需 1..256。
 */
export function secureRandomString(length: number, alphabet: string): string {
  const chars = [...alphabet]
  const n = chars.length
  if (n < 1 || n > 256) throw new Error("字母表长度需在 1-256 之间")
  if (length <= 0) return ""
  const threshold = Math.floor(256 / n) * n // 超过此值的字节丢弃，避免偏差
  const out: string[] = []
  const buf = new Uint8Array(length * 2)
  while (out.length < length) {
    crypto.getRandomValues(buf)
    for (let i = 0; i < buf.length && out.length < length; i++) {
      if (buf[i] < threshold) out.push(chars[buf[i] % n])
    }
  }
  return out.join("")
}

/** NanoID：URL 安全字母表的随机短 ID。 */
export function nanoId(length = 21): string {
  return secureRandomString(length, NANOID_ALPHABET)
}

export interface RandomStringOptions {
  length: number
  uppercase: boolean
  lowercase: boolean
  digits: boolean
  symbols: boolean
  excludeAmbiguous: boolean // 排除易混淆字符 0O1lI 等
}

const CHARSET = {
  uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lowercase: "abcdefghijklmnopqrstuvwxyz",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?",
}
const AMBIGUOUS = new Set("0O1lI|`")

/** 按选项构造字母表并生成随机串（可用作密码）。 */
export function randomString(opts: RandomStringOptions): string {
  let alphabet = ""
  if (opts.uppercase) alphabet += CHARSET.uppercase
  if (opts.lowercase) alphabet += CHARSET.lowercase
  if (opts.digits) alphabet += CHARSET.digits
  if (opts.symbols) alphabet += CHARSET.symbols
  if (opts.excludeAmbiguous) {
    alphabet = [...alphabet].filter((c) => !AMBIGUOUS.has(c)).join("")
  }
  if (!alphabet) return ""
  return secureRandomString(opts.length, alphabet)
}
