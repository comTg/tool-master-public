// 哈希计算工具:SHA-1/256/512 使用浏览器原生 SubtleCrypto,MD5 不在其算法列表中,
// 因此按 RFC 1321 手写一份基于字节数组的实现(同时支持文本与文件二进制输入)。
export type HashAlgo = "MD5" | "SHA-1" | "SHA-256" | "SHA-512"

export const HASH_ALGOS: HashAlgo[] = ["MD5", "SHA-1", "SHA-256", "SHA-512"]

const MD5_K = new Int32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee,
  0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
  0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa,
  0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
  0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
  0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05,
  0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039,
  0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
  0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
])

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]

function leftRotate(x: number, c: number): number {
  return (x << c) | (x >>> (32 - c))
}

function uint32ToHexLE(n: number): string {
  let hex = ""
  for (let i = 0; i < 4; i++) {
    hex += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, "0")
  }
  return hex
}

function md5(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data)
  const bitLen = bytes.length * 8

  let paddedLen = bytes.length + 1
  while (paddedLen % 64 !== 56) paddedLen++
  paddedLen += 8

  const padded = new Uint8Array(paddedLen)
  padded.set(bytes)
  padded[bytes.length] = 0x80

  const view = new DataView(padded.buffer)
  view.setUint32(paddedLen - 8, bitLen >>> 0, true)
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  const M = new Array<number>(16)
  for (let chunkStart = 0; chunkStart < paddedLen; chunkStart += 64) {
    for (let i = 0; i < 16; i++) {
      M[i] = view.getUint32(chunkStart + i * 4, true)
    }

    let A = a0
    let B = b0
    let C = c0
    let D = d0

    for (let i = 0; i < 64; i++) {
      let F: number
      let g: number
      if (i < 16) {
        F = (B & C) | (~B & D)
        g = i
      } else if (i < 32) {
        F = (D & B) | (~D & C)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        F = B ^ C ^ D
        g = (3 * i + 5) % 16
      } else {
        F = C ^ (B | ~D)
        g = (7 * i) % 16
      }
      F = (F + A + MD5_K[i] + M[g]) | 0
      A = D
      D = C
      C = B
      B = (B + leftRotate(F, MD5_S[i])) | 0
    }

    a0 = (a0 + A) | 0
    b0 = (b0 + B) | 0
    c0 = (c0 + C) | 0
    d0 = (d0 + D) | 0
  }

  return [a0, b0, c0, d0].map(uint32ToHexLE).join("")
}

function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

export async function hashBuffer(data: ArrayBuffer, algo: HashAlgo): Promise<string> {
  if (algo === "MD5") return md5(data)
  const digest = await crypto.subtle.digest(algo, data)
  return bufferToHex(digest)
}

export async function hashText(text: string, algo: HashAlgo): Promise<string> {
  return hashBuffer(new TextEncoder().encode(text).buffer as ArrayBuffer, algo)
}

export async function hashAllText(text: string): Promise<Record<HashAlgo, string>> {
  const entries = await Promise.all(HASH_ALGOS.map(async (algo) => [algo, await hashText(text, algo)] as const))
  return Object.fromEntries(entries) as Record<HashAlgo, string>
}

export async function hashAllBuffer(data: ArrayBuffer): Promise<Record<HashAlgo, string>> {
  const entries = await Promise.all(HASH_ALGOS.map(async (algo) => [algo, await hashBuffer(data, algo)] as const))
  return Object.fromEntries(entries) as Record<HashAlgo, string>
}
