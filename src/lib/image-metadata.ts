// 图片元数据读取与清除：全部在浏览器本地完成，文件不上传。
// 读取用 exifr（支持 JPEG/TIFF/HEIC/PNG）；清除优先无损（按字节剔除 JPEG APP 段 / PNG 元数据块），
// 无法无损处理的格式回退到 canvas 重新编码（会去除全部元数据但重编码图像）。

import exifr from "exifr"

export interface MetadataEntry {
  key: string
  value: string
}

export interface MetadataResult {
  entries: MetadataEntry[]
  gps?: { latitude: number; longitude: number } // 若含定位信息
  hasMetadata: boolean
  error?: string
}

function formatValue(value: unknown): string {
  if (value == null) return ""
  if (value instanceof Date) return value.toLocaleString("zh-CN", { hour12: false })
  if (Array.isArray(value)) return value.map(formatValue).join(", ")
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(4)
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

/** 读取图片全部可解析的元数据。 */
export async function readMetadata(file: File): Promise<MetadataResult> {
  try {
    const parsed = (await exifr.parse(file, true)) as Record<string, unknown> | undefined
    if (!parsed) return { entries: [], hasMetadata: false }

    const entries: MetadataEntry[] = []
    for (const [key, raw] of Object.entries(parsed)) {
      const value = formatValue(raw)
      if (value !== "") entries.push({ key, value })
    }
    entries.sort((a, b) => a.key.localeCompare(b.key))

    let gps: MetadataResult["gps"]
    try {
      const g = await exifr.gps(file)
      if (g && Number.isFinite(g.latitude) && Number.isFinite(g.longitude)) {
        gps = { latitude: g.latitude, longitude: g.longitude }
      }
    } catch {
      // 无 GPS 或解析失败，忽略
    }

    return { entries, gps, hasMetadata: entries.length > 0 }
  } catch (e) {
    return { entries: [], hasMetadata: false, error: (e as Error).message }
  }
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8
}
function isPng(bytes: Uint8Array): boolean {
  return (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  )
}

/**
 * 无损剔除 JPEG 中的元数据段：APP1(Exif/XMP)、APP13(IPTC/Photoshop)、APP2(ICC 之外的)不动，
 * 仅移除携带隐私信息的 APP1、APP13、以及 Adobe(APPE) 段，图像压缩数据原样保留。
 */
function stripJpeg(bytes: Uint8Array): Uint8Array {
  const out: number[] = [0xff, 0xd8]
  let i = 2
  const DROP = new Set([0xe1, 0xed, 0xee]) // APP1(Exif/XMP), APP13(IPTC), APPE(Adobe)
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) {
      // 结构异常：保守地把剩余字节原样拷贝
      for (let k = i; k < bytes.length; k++) out.push(bytes[k])
      break
    }
    const marker = bytes[i + 1]
    // SOS：图像扫描数据开始，从此到文件末尾整体拷贝
    if (marker === 0xda) {
      for (let k = i; k < bytes.length; k++) out.push(bytes[k])
      break
    }
    // 无长度字段的标记（RSTn / TEM）
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(bytes[i], bytes[i + 1])
      i += 2
      continue
    }
    const length = (bytes[i + 2] << 8) | bytes[i + 3]
    const segEnd = i + 2 + length
    if (!DROP.has(marker)) {
      for (let k = i; k < segEnd; k++) out.push(bytes[k])
    }
    i = segEnd
  }
  return new Uint8Array(out)
}

/** 无损剔除 PNG 的元数据块（eXIf/tEXt/iTXt/zTXt/tIME），保留图像与关键块。 */
function stripPng(bytes: Uint8Array): Uint8Array {
  const DROP = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"])
  const out: number[] = []
  for (let k = 0; k < 8; k++) out.push(bytes[k]) // 签名
  let i = 8
  const decoder = new TextDecoder("latin1")
  while (i < bytes.length) {
    const length = (bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]
    const type = decoder.decode(bytes.subarray(i + 4, i + 8))
    const chunkEnd = i + 12 + length // length + type(4) + data + crc(4)
    if (!DROP.has(type)) {
      for (let k = i; k < chunkEnd; k++) out.push(bytes[k])
    }
    i = chunkEnd
    if (type === "IEND") break
  }
  return new Uint8Array(out)
}

// canvas 重编码回退：去除全部元数据（重新绘制），用于非 JPEG/PNG 格式。
async function reencode(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement("canvas")
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("无法创建绘图上下文")
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("图像编码失败"))), "image/png")
  })
}

export interface StripResult {
  blob: Blob
  method: string // 处理方式说明
  lossless: boolean
  fileName: string
}

/** 清除图片元数据，返回可下载的干净副本。 */
export async function stripMetadata(file: File): Promise<StripResult> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const base = file.name.replace(/\.[^.]+$/, "")

  if (isJpeg(bytes)) {
    return {
      blob: new Blob([stripJpeg(bytes)], { type: "image/jpeg" }),
      method: "无损移除 JPEG 元数据段（图像质量不变）",
      lossless: true,
      fileName: `${base}-clean.jpg`,
    }
  }
  if (isPng(bytes)) {
    return {
      blob: new Blob([stripPng(bytes)], { type: "image/png" }),
      method: "无损移除 PNG 元数据块（图像质量不变）",
      lossless: true,
      fileName: `${base}-clean.png`,
    }
  }
  return {
    blob: await reencode(file),
    method: "该格式不支持无损处理，已重新编码为 PNG 以去除元数据",
    lossless: false,
    fileName: `${base}-clean.png`,
  }
}
