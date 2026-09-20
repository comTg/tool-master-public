// 中文字体子集化：用 HarfBuzz 的 hb-subset（WASM）按实际用到的字符裁掉多余字形。
//
// 为什么是 HarfBuzz 而不是 opentype.js：子集化要重建 `glyf` / `loca` / `cmap` / `hmtx`
// 多张表，还要正确处理复合字形与 OpenType 布局特性（GSUB/GPOS）。hb-subset 是
// Google Fonts 线上用的同一套实现，CJK 是它的日常工况；自己用 JS 重建这些表，
// 出问题的方式会很隐蔽（某些字缺笔画、某些组合渲染错位）。
//
// 这个 wasm 的 imports 是空的——自包含，不需要 emscripten 胶水层，
// 直接 `WebAssembly.instantiate(bytes)` 就能调 C API。
//
// **一个必须知道的硬限制**：harfbuzz-subset.wasm 的线性内存上限是 65 MB。
// 字体本身要整份拷进这块内存，所以超过约 56 MB 的字体根本放不进去
// （实测 53 MB 的 STHeiti 可以，67 MB 的 Songti 直接 malloc 失败）。
// 这不是可以靠参数绕开的，只能明确拒绝并告诉用户。

import { readFontFamilyName } from "./font-name"

export const HARFBUZZ_VERSION = "1.6.1"
export const HARFBUZZ_WASM_URL = `/noprecache/harfbuzz/${HARFBUZZ_VERSION}/harfbuzz-subset.wasm`

/** wasm 线性内存上限 65 MB，留出输出与中间结构的余量后的输入上限。 */
export const MAX_FONT_BYTES = 56 * 1024 * 1024

/** hb_memory_mode_t：允许 harfbuzz 在需要时把这块只读内存改成可写。 */
const HB_MEMORY_MODE_READONLY_MAY_MAKE_WRITABLE = 2

interface HbSubsetExports {
  memory: WebAssembly.Memory
  malloc(size: number): number
  free(ptr: number): void
  hb_blob_create(data: number, length: number, mode: number, userData: number, destroy: number): number
  hb_blob_destroy(blob: number): void
  hb_blob_get_data(blob: number, lengthPtr: number): number
  hb_face_create(blob: number, index: number): number
  hb_face_destroy(face: number): void
  hb_face_reference_blob(face: number): number
  hb_set_add(set: number, codepoint: number): void
  hb_subset_input_create_or_fail(): number
  hb_subset_input_destroy(input: number): void
  hb_subset_input_unicode_set(input: number): number
  hb_subset_input_set_flags(input: number, flags: number): void
  hb_subset_or_fail(face: number, input: number): number
}

let modulePromise: Promise<WebAssembly.Module> | null = null

/** 编译一次，之后每次子集化都新建实例——实例是廉价的，而复用实例会让 wasm 堆越用越碎。 */
async function getModule(wasmUrl = HARFBUZZ_WASM_URL): Promise<WebAssembly.Module> {
  modulePromise ??= (async () => {
    const response = await fetch(wasmUrl)
    if (!response.ok) {
      throw new Error(
        response.status === 404
          ? "子集化引擎未就绪（部署时未复制 harfbuzz wasm）"
          : `子集化引擎加载失败：HTTP ${response.status}`,
      )
    }
    return WebAssembly.compile(await response.arrayBuffer())
  })().catch((error) => {
    modulePromise = null
    throw error
  })
  return modulePromise
}

export interface SubsetOptions {
  /** 要保留的字符（会自动去重）。与 codepoints 合并。 */
  text?: string
  /** 直接指定码点，用于 Unicode 区间这类批量场景 */
  codepoints?: Iterable<number>
  /** 字体集合（.ttc）里的第几个字体 */
  faceIndex?: number
  /** hb_subset_flags_t，默认 0 */
  flags?: number
}

export interface SubsetResult {
  bytes: Uint8Array
  /** 实际保留的码点数 */
  keptCodepoints: number
  originalBytes: number
  elapsedMs: number
}

/** 把一段文本拆成去重后的码点集合（按码点遍历，正确处理 emoji 等代理对）。 */
export function collectCodepoints(text: string, extra?: Iterable<number>): Set<number> {
  const set = new Set<number>()
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if (cp !== undefined) set.add(cp)
  }
  if (extra) for (const cp of extra) set.add(cp)
  return set
}

/**
 * 执行子集化。
 * @param font 原始字体字节（ttf / otf / ttc；woff/woff2 需先解开，harfbuzz 不认）
 */
export async function subsetFont(font: Uint8Array, options: SubsetOptions): Promise<SubsetResult> {
  if (font.byteLength > MAX_FONT_BYTES) {
    throw new Error(
      `字体 ${(font.byteLength / 1024 / 1024).toFixed(1)} MB，超过子集化引擎 ${(MAX_FONT_BYTES / 1024 / 1024).toFixed(0)} MB 的内存上限，无法处理`,
    )
  }
  const codepoints = collectCodepoints(options.text ?? "", options.codepoints)
  if (codepoints.size === 0) throw new Error("请先给出要保留的文字")

  const module = await getModule()
  const instance = await WebAssembly.instantiate(module, {})
  const hb = instance.exports as unknown as HbSubsetExports
  // 每次 malloc / grow 之后旧的 ArrayBuffer 可能已经失效，视图必须现取
  const heap = () => new Uint8Array(hb.memory.buffer)

  const started = performance.now()
  let fontPtr = 0
  let blob = 0
  let face = 0
  let input = 0
  let newFace = 0
  let resultBlob = 0
  let lenPtr = 0
  try {
    fontPtr = hb.malloc(font.byteLength)
    if (!fontPtr) throw new Error("子集化引擎内存不足，字体太大了")
    heap().set(font, fontPtr)

    blob = hb.hb_blob_create(
      fontPtr,
      font.byteLength,
      HB_MEMORY_MODE_READONLY_MAY_MAKE_WRITABLE,
      0,
      0,
    )
    if (!blob) throw new Error("字体数据读取失败")
    face = hb.hb_face_create(blob, options.faceIndex ?? 0)
    if (!face) throw new Error("这个文件不是可识别的字体")

    input = hb.hb_subset_input_create_or_fail()
    if (!input) throw new Error("子集化初始化失败")
    if (options.flags) hb.hb_subset_input_set_flags(input, options.flags)

    const unicodeSet = hb.hb_subset_input_unicode_set(input)
    for (const cp of codepoints) hb.hb_set_add(unicodeSet, cp)

    newFace = hb.hb_subset_or_fail(face, input)
    if (!newFace) throw new Error("子集化失败：这个字体可能有损坏或不受支持的表结构")

    resultBlob = hb.hb_face_reference_blob(newFace)
    lenPtr = hb.malloc(4)
    const dataPtr = hb.hb_blob_get_data(resultBlob, lenPtr)
    const length = new Uint32Array(hb.memory.buffer, lenPtr, 1)[0]
    if (!dataPtr || !length) throw new Error("子集化结果为空")
    // slice 会复制一份出来，之后 wasm 内存被回收也不影响
    const bytes = heap().slice(dataPtr, dataPtr + length)
    return {
      bytes,
      keptCodepoints: codepoints.size,
      originalBytes: font.byteLength,
      elapsedMs: performance.now() - started,
    }
  } finally {
    if (lenPtr) hb.free(lenPtr)
    if (resultBlob) hb.hb_blob_destroy(resultBlob)
    if (newFace) hb.hb_face_destroy(newFace)
    if (input) hb.hb_subset_input_destroy(input)
    if (face) hb.hb_face_destroy(face)
    if (blob) hb.hb_blob_destroy(blob)
    if (fontPtr) hb.free(fontPtr)
  }
}

// ---------------------------------------------------------------- 字符集预设

export interface CharsetPreset {
  id: string
  label: string
  hint: string
  chars: string
}

const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("")
const CN_PUNCT = "，。、；：？！…—～·《》〈〉「」『』【】（）〔〕［］｛｝“”‘’￥％＃＆＊＋－／＝"
const DIGITS_CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩"

export const CHARSET_PRESETS: CharsetPreset[] = [
  {
    id: "ascii",
    label: "英文数字与符号",
    hint: "可打印 ASCII（字母、数字、常用标点）",
    chars: ASCII,
  },
  {
    id: "cn-punct",
    label: "中文标点",
    hint: "全角标点、书名号、括号等",
    chars: CN_PUNCT + DIGITS_CIRCLED,
  },
]

/** 生成可直接粘进项目的 @font-face 片段。 */
export function buildFontFaceSnippet(
  familyName: string,
  fileName: string,
  format: "truetype" | "opentype" | "woff2",
): string {
  const family = familyName.replace(/"/g, '\\"')
  return `@font-face {
  font-family: "${family}";
  src: url("./${fileName}") format("${format}");
  font-display: swap;
}`
}

/** 读字体的基本信息，用于界面展示与命名。 */
export async function describeFont(blob: Blob): Promise<{ family: string | null; faces: number }> {
  const family = await readFontFamilyName(blob).catch(() => null)
  const header = new DataView(await blob.slice(0, 16).arrayBuffer())
  let faces = 1
  if (header.byteLength >= 12) {
    const tag = String.fromCharCode(
      header.getUint8(0),
      header.getUint8(1),
      header.getUint8(2),
      header.getUint8(3),
    )
    if (tag === "ttcf") faces = header.getUint32(8)
  }
  return { family, faces }
}

export function formatFontSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}
