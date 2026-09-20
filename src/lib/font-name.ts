// 从字体文件里读出家族名（sfnt 的 `name` 表）。纯函数，不依赖任何字体库。
//
// 为什么需要它：项目用的 FFmpeg WASM core 没有编 fontconfig，libass 因此
// 「can't find selected font provider」——它能把 fontsdir 里的字体文件加载进来，
// 但只能按**家族名**去匹配。SRT 转成 ASS 时默认样式写的是 Arial，
// 和用户上传的中文字体对不上，结果是一个字形都不渲染、还不报错。
// 所以必须把字体的真实家族名填进 force_style 的 FontName。
//
// 支持 TrueType(0x00010000)、OpenType('OTTO') 与字体集合('ttcf'，取第一个字体)。

interface NameRecord {
  platformId: number
  encodingId: number
  languageId: number
  nameId: number
  length: number
  offset: number
}

/** name 表里我们关心的两个 ID：16 是排版家族名（更准），1 是传统家族名。 */
const NAME_ID_TYPOGRAPHIC_FAMILY = 16
const NAME_ID_FAMILY = 1

function readTag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  )
}

/** Windows 平台的字符串是 UTF-16BE，Mac 平台按 MacRoman 近似成 Latin-1。 */
function decodeName(bytes: Uint8Array, platformId: number): string {
  if (platformId === 3 || platformId === 0) {
    let out = ""
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1])
    }
    return out
  }
  let out = ""
  for (const byte of bytes) out += String.fromCharCode(byte)
  return out
}

/** 找到某个字体（sfnt 起点）里的 name 表位置。 */
function findNameTable(view: DataView, sfntOffset: number): { offset: number; length: number } | null {
  const numTables = view.getUint16(sfntOffset + 4)
  for (let i = 0; i < numTables; i += 1) {
    const rec = sfntOffset + 12 + i * 16
    if (readTag(view, rec) === "name") {
      return { offset: view.getUint32(rec + 8), length: view.getUint32(rec + 12) }
    }
  }
  return null
}

/**
 * 读出字体的家族名。
 * 优先级：Windows 英文排版家族名 → Windows 英文家族名 → 任意排版家族名 → 任意家族名。
 * 优先英文是因为 libass 的匹配对 ASCII 家族名最稳，中文名在某些环境下会因编码差异匹配不上。
 */
export async function readFontFamilyName(source: Blob): Promise<string | null> {
  const buffer = await source.arrayBuffer()
  if (buffer.byteLength < 12) return null
  const view = new DataView(buffer)

  let sfntOffset = 0
  const tag = readTag(view, 0)
  if (tag === "ttcf") {
    // 字体集合：只取第一个字体，够用了——用户上传 .ttc 时通常也只想用里面的主字体
    const numFonts = view.getUint32(8)
    if (numFonts === 0) return null
    sfntOffset = view.getUint32(12)
  } else if (tag !== "OTTO" && view.getUint32(0) !== 0x00010000 && tag !== "true") {
    return null
  }

  const nameTable = findNameTable(view, sfntOffset)
  if (!nameTable) return null

  const base = nameTable.offset
  const count = view.getUint16(base + 2)
  const stringOffset = base + view.getUint16(base + 4)

  const records: NameRecord[] = []
  for (let i = 0; i < count; i += 1) {
    const rec = base + 6 + i * 12
    records.push({
      platformId: view.getUint16(rec),
      encodingId: view.getUint16(rec + 2),
      languageId: view.getUint16(rec + 4),
      nameId: view.getUint16(rec + 6),
      length: view.getUint16(rec + 8),
      offset: view.getUint16(rec + 10),
    })
  }

  const pick = (predicate: (r: NameRecord) => boolean): string | null => {
    const found = records.find(predicate)
    if (!found) return null
    const start = stringOffset + found.offset
    if (start + found.length > buffer.byteLength) return null
    const text = decodeName(new Uint8Array(buffer, start, found.length), found.platformId).trim()
    return text.length > 0 ? text : null
  }

  const isEnglish = (r: NameRecord) =>
    (r.platformId === 3 && r.languageId === 0x409) || (r.platformId === 1 && r.languageId === 0)

  return (
    pick((r) => r.nameId === NAME_ID_TYPOGRAPHIC_FAMILY && isEnglish(r)) ??
    pick((r) => r.nameId === NAME_ID_FAMILY && isEnglish(r)) ??
    pick((r) => r.nameId === NAME_ID_TYPOGRAPHIC_FAMILY) ??
    pick((r) => r.nameId === NAME_ID_FAMILY)
  )
}
