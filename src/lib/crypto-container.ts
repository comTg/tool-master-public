// TMENC1 自定义容器：使用 PBKDF2 派生 AES-GCM 密钥，并按块处理 Blob。
// 这是浏览器本地工具的私有格式，不与 GPG、7z 或 OpenSSL 互通。

const MAGIC_TEXT = "TMENC1"
const MAGIC = new TextEncoder().encode(MAGIC_TEXT)
const VERSION = 1
const FIXED_HEADER_SIZE = 57
const SALT_SIZE = 16
const IV_SIZE = 12
const GCM_TAG_SIZE = 16

/** OWASP 2023 建议的 PBKDF2-HMAC-SHA-256 迭代次数；以后调整时要同步升级容器版本。 */
export const PBKDF2_ITERATIONS = 210_000
export const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024

export interface CryptoProgress {
  processed: number
  total: number
  ratio: number
}

export interface EncryptOptions {
  fileName?: string
  chunkSize?: number
  onProgress?: (progress: CryptoProgress) => void
}

export interface DecryptedBlob {
  blob: Blob
  fileName: string
}

interface ContainerHeader {
  version: number
  iterations: number
  salt: Uint8Array
  baseIv: Uint8Array
  chunkSize: number
  chunkCount: number
  fileSize: number
  fileName: string
}

export class CryptoContainerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CryptoContainerError"
  }
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.byteLength
  }
  return result
}

function uint32Bytes(value: number): Uint8Array {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, false)
  return bytes
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return bytes
}

function deriveIv(baseIv: Uint8Array, index: number): Uint8Array {
  const iv = new Uint8Array(baseIv)
  // 12 字节 IV 的后 4 字节写入块序号；同一文件内每块都不会重复。
  new DataView(iv.buffer).setUint32(8, index, false)
  return iv
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  if (!password) throw new CryptoContainerError("请输入口令")
  const passwordKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  )
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  )
}

function encodeHeader(header: ContainerHeader): Uint8Array {
  const fileNameBytes = new TextEncoder().encode(header.fileName)
  if (fileNameBytes.byteLength > 0xffff) {
    throw new CryptoContainerError("文件名过长，无法写入容器")
  }

  const bytes = new Uint8Array(FIXED_HEADER_SIZE + fileNameBytes.byteLength)
  const view = new DataView(bytes.buffer)
  bytes.set(MAGIC, 0)
  view.setUint8(6, header.version)
  view.setUint32(7, header.iterations, false)
  bytes.set(header.salt, 11)
  bytes.set(header.baseIv, 27)
  view.setUint32(39, header.chunkSize, false)
  view.setUint32(43, header.chunkCount, false)
  view.setBigUint64(47, BigInt(header.fileSize), false)
  view.setUint16(55, fileNameBytes.byteLength, false)
  bytes.set(fileNameBytes, FIXED_HEADER_SIZE)
  return bytes
}

function readHeaderBytes(bytes: Uint8Array): ContainerHeader {
  if (bytes.byteLength < FIXED_HEADER_SIZE) {
    throw new CryptoContainerError("文件不是有效的 TMENC1 加密容器")
  }
  for (let i = 0; i < MAGIC.byteLength; i++) {
    if (bytes[i] !== MAGIC[i]) throw new CryptoContainerError("文件不是有效的 TMENC1 加密容器")
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const version = view.getUint8(6)
  if (version !== VERSION) throw new CryptoContainerError(`不支持的容器版本：${version}`)
  const iterations = view.getUint32(7, false)
  if (iterations < 1_000 || iterations > 1_000_000) {
    throw new CryptoContainerError("加密容器的 KDF 参数无效")
  }
  const fileNameLength = view.getUint16(55, false)
  if (bytes.byteLength !== FIXED_HEADER_SIZE + fileNameLength) {
    throw new CryptoContainerError("加密容器头长度不正确")
  }

  const fileSizeBig = view.getBigUint64(47, false)
  if (fileSizeBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new CryptoContainerError("文件大小超出浏览器可处理范围")
  }
  const chunkSize = view.getUint32(39, false)
  const chunkCount = view.getUint32(43, false)
  const fileSize = Number(fileSizeBig)
  if (chunkSize < 1 || chunkSize > 64 * 1024 * 1024) {
    throw new CryptoContainerError("加密容器的分块大小无效")
  }
  const expectedCount = fileSize === 0 ? 0 : Math.ceil(fileSize / chunkSize)
  if (chunkCount !== expectedCount) throw new CryptoContainerError("加密容器的分块信息损坏")

  let fileName: string
  try {
    fileName = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(FIXED_HEADER_SIZE),
    )
  } catch {
    throw new CryptoContainerError("加密容器的文件名损坏")
  }

  return {
    version,
    iterations,
    salt: bytes.slice(11, 27),
    baseIv: bytes.slice(27, 39),
    chunkSize,
    chunkCount,
    fileSize,
    fileName,
  }
}

async function readHeader(input: Blob): Promise<{ header: ContainerHeader; bytes: Uint8Array }> {
  const fixed = new Uint8Array(await input.slice(0, FIXED_HEADER_SIZE).arrayBuffer())
  if (fixed.byteLength < FIXED_HEADER_SIZE) throw new CryptoContainerError("加密文件过短")
  const fileNameLength = new DataView(fixed.buffer, fixed.byteOffset, fixed.byteLength).getUint16(55, false)
  const headerLength = FIXED_HEADER_SIZE + fileNameLength
  const bytes = new Uint8Array(await input.slice(0, headerLength).arrayBuffer())
  if (bytes.byteLength !== headerLength) throw new CryptoContainerError("加密容器头不完整")
  return { header: readHeaderBytes(bytes), bytes }
}

function chunkPlainSize(header: ContainerHeader, index: number): number {
  if (index < 0 || index >= header.chunkCount) throw new CryptoContainerError("加密块序号越界")
  return index === header.chunkCount - 1
    ? header.fileSize - index * header.chunkSize
    : header.chunkSize
}

function report(onProgress: EncryptOptions["onProgress"], processed: number, total: number): void {
  onProgress?.({ processed, total, ratio: total === 0 ? 1 : processed / total })
}

/** 将 Blob 加密为 TMENC1 容器；读取过程始终只载入一个分块。 */
export async function encryptBlob(
  input: Blob,
  password: string,
  options: EncryptOptions = {},
): Promise<Blob> {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 64 * 1024 * 1024) {
    throw new CryptoContainerError("分块大小必须在 1B 到 64MB 之间")
  }
  const chunkCount = input.size === 0 ? 0 : Math.ceil(input.size / chunkSize)
  if (chunkCount > 0xffffffff) throw new CryptoContainerError("文件分块数量超出格式限制")

  const header = {
    version: VERSION,
    iterations: PBKDF2_ITERATIONS,
    salt: randomBytes(SALT_SIZE),
    baseIv: randomBytes(IV_SIZE),
    chunkSize,
    chunkCount,
    fileSize: input.size,
    fileName: options.fileName ?? "encrypted.bin",
  }
  const headerBytes = encodeHeader(header)
  const key = await deriveKey(password, header.salt, header.iterations)
  const parts: BlobPart[] = [headerBytes]
  let processed = 0
  report(options.onProgress, 0, input.size)

  for (let index = 0; index < chunkCount; index++) {
    const start = index * chunkSize
    const plain = new Uint8Array(await input.slice(start, start + chunkPlainSize(header, index)).arrayBuffer())
    const encrypted = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: deriveIv(header.baseIv, index),
        additionalData: concatBytes(headerBytes, uint32Bytes(index)),
        tagLength: 128,
      },
      key,
      plain,
    )
    parts.push(encrypted)
    processed += plain.byteLength
    report(options.onProgress, processed, input.size)
  }
  if (input.size === 0) report(options.onProgress, 0, 0)
  return new Blob(parts, { type: "application/octet-stream" })
}

/** 解密 TMENC1 容器；任意块被删除、重排或修改都会在认证时失败。 */
export async function decryptBlob(
  input: Blob,
  password: string,
  onProgress?: (progress: CryptoProgress) => void,
): Promise<DecryptedBlob> {
  const { header, bytes: headerBytes } = await readHeader(input)
  const key = await deriveKey(password, header.salt, header.iterations)
  const parts: BlobPart[] = []
  const headerLength = headerBytes.byteLength
  let offset = headerLength
  let processed = 0
  onProgress?.({ processed: 0, total: header.fileSize, ratio: header.fileSize === 0 ? 1 : 0 })

  for (let index = 0; index < header.chunkCount; index++) {
    const plainSize = chunkPlainSize(header, index)
    const encryptedSize = plainSize + GCM_TAG_SIZE
    if (offset + encryptedSize > input.size) throw new CryptoContainerError("加密文件被截断")
    const encrypted = new Uint8Array(await input.slice(offset, offset + encryptedSize).arrayBuffer())
    try {
      const plain = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: deriveIv(header.baseIv, index),
          additionalData: concatBytes(headerBytes, uint32Bytes(index)),
          tagLength: 128,
        },
        key,
        encrypted,
      )
      if (plain.byteLength !== plainSize) throw new Error("size mismatch")
      parts.push(plain)
      offset += encryptedSize
      processed += plainSize
      onProgress?.({ processed, total: header.fileSize, ratio: header.fileSize === 0 ? 1 : processed / header.fileSize })
    } catch {
      throw new CryptoContainerError("口令错误，或加密内容已被篡改/重排/截断")
    }
  }
  if (offset !== input.size) throw new CryptoContainerError("加密文件包含多余或损坏的数据")
  return { blob: new Blob(parts, { type: "application/octet-stream" }), fileName: header.fileName }
}

/** 仅检查魔数，供文件选择器在开始耗时解密前给出更明确提示。 */
export async function isCryptoContainer(input: Blob): Promise<boolean> {
  const bytes = new Uint8Array(await input.slice(0, MAGIC.byteLength).arrayBuffer())
  return bytes.byteLength === MAGIC.byteLength && bytes.every((byte, index) => byte === MAGIC[index])
}
