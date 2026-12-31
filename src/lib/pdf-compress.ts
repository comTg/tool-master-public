// PDF 压缩：与框架无关的纯逻辑，全程在浏览器本地完成，文件不上传。
//
// 两条路线（UI 必须把当前走的是哪条、文本层保不保得住显式告诉用户）：
//
//   A 图像重压（默认）：遍历 PDF 的图像 XObject，把其中的 JPEG 解码 → 降采样/降质 → 换回去。
//     页面内容流一个字节都不动，所以**文本层完整保留**（仍可搜索、选中、复制），矢量不失真。
//     扫描件 90% 以上的体积来自这些 JPEG，投入产出比最高。
//   B 整页光栅化（兜底）：用 pdfjs 把每页渲染成位图再重建 PDF。压缩率可控但**文本层全丢**，
//     只在路线 A 压不动（例如体积来自矢量或 FlateDecode 位图）时才该用。
//
// v1 的路线 A 只处理 DCTDecode（JPEG）。FlateDecode 的原始位图要正确处理
// colorspace / bits-per-component / SMask，坑多收益小，留到 v2。

import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream } from "pdf-lib"
import { stripJpegExif } from "./jpeg-exif"
import { loadPdfDocument } from "./pdf-thumbnail"

export type PdfCompressRoute = "image" | "rasterize"

export interface PdfCompressOptions {
  route: PdfCompressRoute
  /** JPEG 质量 0.3~0.95 */
  quality: number
  /** 图像单边最大像素上限；0 表示只降质量不改尺寸 */
  maxImageSize: number
  /** 路线 B 的光栅化 DPI */
  rasterDpi: number
  /** 清除文档元数据（标题/作者/生产者等） */
  stripMetadata: boolean
  /** 转灰度：扫描件效果明显（色度通道被压平），彩色原稿会丢色彩 */
  grayscale: boolean
  onProgress?: (done: number, total: number, label: string) => void
}

export interface CompressedImageInfo {
  /** 第几个图像对象（从 1 开始，仅用于展示） */
  index: number
  width: number
  height: number
  newWidth: number
  newHeight: number
  beforeBytes: number
  afterBytes: number
  /** 有值表示这张图被跳过，内容是跳过原因 */
  skipped?: string
}

export interface PdfCompressResult {
  bytes: Uint8Array
  route: PdfCompressRoute
  originalSize: number
  compressedSize: number
  pageCount: number
  /** 文本层是否保留：路线 A 恒为 true，路线 B 恒为 false */
  textLayerPreserved: boolean
  images: CompressedImageInfo[]
  /** 给 UI 展示的说明（为什么没压动、跳过了什么） */
  notes: string[]
}

/** 小于这个体积的图像不值得折腾，重压省下的量还不够抵消额外的对象开销。 */
const MIN_IMAGE_BYTES = 16 * 1024
/** 太小的图（图标、分隔线）重压只会更糊，不碰。 */
const MIN_IMAGE_DIMENSION = 80
/** 光栅化单边像素上限，防止超大页面撑爆内存。 */
const MAX_RASTER_DIMENSION = 4000

export const DEFAULT_COMPRESS_OPTIONS: PdfCompressOptions = {
  route: "image",
  quality: 0.7,
  maxImageSize: 1600,
  rasterDpi: 144,
  stripMetadata: true,
  grayscale: false,
}

/** 取 dict 里的数字字段，自动解引用（这些字段允许写成间接引用）。 */
function readNumber(dict: PDFDict, key: string): number | undefined {
  const raw = dict.get(PDFName.of(key))
  if (raw instanceof PDFNumber) return raw.asNumber()
  if (raw instanceof PDFRef) {
    const resolved = dict.context.lookupMaybe(raw, PDFNumber)
    return resolved?.asNumber()
  }
  return undefined
}

/** Filter 可能写成 /DCTDecode，也可能写成数组 [/DCTDecode]，统一成字符串判断。 */
function filterText(dict: PDFDict): string {
  const raw = dict.get(PDFName.of("Filter"))
  if (!raw) return ""
  return raw.toString()
}

/**
 * 颜色空间是不是普通的灰度 / RGB。
 * 重压后的图一律是 RGB，CMYK、专色、索引色的分量另有含义（专色的 1 是满墨，灰度的 1 是白），
 * 直接换成 RGB 会偏色甚至反相，只能原样保留。
 */
function isPlainColorSpace(dict: PDFDict): boolean {
  const colorSpace = dict.lookup(PDFName.of("ColorSpace"))
  if (!colorSpace) return true
  if (!(colorSpace instanceof PDFArray)) {
    return ["/DeviceGray", "/DeviceRGB"].includes(colorSpace.toString())
  }
  const family = colorSpace.lookup(0)?.toString()
  if (family === "/CalGray" || family === "/CalRGB") return true
  if (family !== "/ICCBased") return false
  const profile = colorSpace.lookup(1)
  const components = profile instanceof PDFStream ? readNumber(profile.dict, "N") : undefined
  return components === 1 || components === 3
}

/** 是否带有改变像素含义的 Decode（例如 [1 0] 表示反相）。[0 1 0 1 …] 等于没写。 */
function hasCustomDecode(dict: PDFDict): boolean {
  const decode = dict.lookup(PDFName.of("Decode"))
  if (!(decode instanceof PDFArray)) return false
  return decode.asArray().some((_, index) => {
    const value = decode.lookup(index)
    return !(value instanceof PDFNumber) || value.asNumber() !== index % 2
  })
}

/** 用 canvas 把一张 JPEG 解码 → 可选降采样/灰度 → 重新编码成 JPEG。 */
async function recompressJpeg(
  bytes: Uint8Array,
  { quality, maxSize, grayscale }: { quality: number; maxSize: number; grayscale: boolean },
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  // 复制一份再包 Blob：底层 buffer 可能是 pdf-lib 的大缓冲区的一个视图
  // 去掉 EXIF：阅读器按原始像素摆放，浏览器解码却会照 EXIF 旋转，不去掉压完图片就转了向
  const blob = new Blob([stripJpegExif(bytes).slice() as unknown as BlobPart], { type: "image/jpeg" })
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(blob)
  } catch {
    // CMYK、算术编码等浏览器解不了的 JPEG 变体：放过，不要把好文件改坏
    return null
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height)
    const scale = maxSize > 0 && longest > maxSize ? maxSize / longest : 1
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))

    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    // JPEG 没有透明通道，先铺白底，避免带 alpha 的源被编码成黑块
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, width, height)
    if (grayscale) ctx.filter = "grayscale(1)"
    ctx.drawImage(bitmap, 0, 0, width, height)

    const out = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/jpeg", quality)
    })
    if (!out) return null
    return { bytes: new Uint8Array(await out.arrayBuffer()), width, height }
  } finally {
    bitmap.close()
  }
}

/** 路线 A：只换图像像素数据，页面内容流原样保留，因此文本层不受影响。 */
async function compressByImages(
  source: ArrayBuffer,
  options: PdfCompressOptions,
): Promise<PdfCompressResult> {
  const doc = await PDFDocument.load(source)
  const ctx = doc.context
  const notes: string[] = []

  // 先收集目标，再逐个处理：enumerateIndirectObjects 返回的是快照，
  // 但替换过程中再遍历容易踩到自己刚写进去的新对象。
  const targets: { ref: PDFRef; stream: PDFRawStream }[] = []
  // 被别的图片当作蒙版引用的图：规范要求单通道灰度，而 canvas 只能编出三通道 JPEG，
  // 换进去阅读器会解码失败，连主图一起消失，所以蒙版一律不动。
  const maskRefs = new Set<PDFRef>()
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue
    if (obj.dict.get(PDFName.of("Subtype"))?.toString() !== "/Image") continue
    for (const key of ["SMask", "Mask"]) {
      const mask = obj.dict.get(PDFName.of(key))
      if (mask instanceof PDFRef) maskRefs.add(mask)
    }
    targets.push({ ref, stream: obj })
  }

  const images: CompressedImageInfo[] = []
  let index = 0
  for (const { ref, stream } of targets) {
    index += 1
    options.onProgress?.(index - 1, targets.length, `处理第 ${index}/${targets.length} 张图像`)
    const dict = stream.dict
    const width = readNumber(dict, "Width") ?? 0
    const height = readNumber(dict, "Height") ?? 0
    const beforeBytes = stream.contents.length
    const base: CompressedImageInfo = {
      index,
      width,
      height,
      newWidth: width,
      newHeight: height,
      beforeBytes,
      afterBytes: beforeBytes,
    }

    if (maskRefs.has(ref)) {
      images.push({ ...base, skipped: "透明蒙版，保持原样" })
      continue
    }
    const filter = filterText(dict)
    if (!filter.includes("DCTDecode")) {
      images.push({ ...base, skipped: `暂不支持的编码 ${filter || "(无)"}` })
      continue
    }
    if (beforeBytes < MIN_IMAGE_BYTES) {
      images.push({ ...base, skipped: "体积太小，压了也省不下" })
      continue
    }
    if (width < MIN_IMAGE_DIMENSION || height < MIN_IMAGE_DIMENSION) {
      images.push({ ...base, skipped: "尺寸太小" })
      continue
    }
    if (!isPlainColorSpace(dict)) {
      images.push({ ...base, skipped: "CMYK / 专色图像，重压会偏色" })
      continue
    }
    if (hasCustomDecode(dict) || dict.lookup(PDFName.of("Mask")) instanceof PDFArray) {
      images.push({ ...base, skipped: "带反相或透明色设置，重压会改变显示效果" })
      continue
    }

    // 带软蒙版的图像：蒙版是另一条独立的流，v1 不跟着缩放它，
    // 只降质量不改尺寸，避免蒙版与图像分辨率不一致带来的边界问题。
    const hasSMask = !!dict.get(PDFName.of("SMask"))
    const recompressed = await recompressJpeg(stream.contents, {
      quality: options.quality,
      maxSize: hasSMask ? 0 : options.maxImageSize,
      grayscale: options.grayscale,
    })
    if (!recompressed) {
      images.push({ ...base, skipped: "浏览器无法解码这张图" })
      continue
    }
    if (recompressed.bytes.length >= beforeBytes) {
      images.push({ ...base, skipped: "重压后反而更大，保留原图" })
      continue
    }

    // 复制原 dict 再改必要字段。ColorSpace 必须跟着改成 DeviceRGB——
    // canvas 编出来的一定是三通道 JPEG，原来若是 DeviceGray / Indexed 就对不上了。
    const nextDict = dict.clone(ctx)
    nextDict.set(PDFName.of("Width"), ctx.obj(recompressed.width))
    nextDict.set(PDFName.of("Height"), ctx.obj(recompressed.height))
    nextDict.set(PDFName.of("Length"), ctx.obj(recompressed.bytes.length))
    nextDict.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB"))
    nextDict.set(PDFName.of("BitsPerComponent"), ctx.obj(8))
    nextDict.set(PDFName.of("Filter"), PDFName.of("DCTDecode"))
    // 这两个是给原编码用的，换成新的 JPEG 后必须删掉，否则渲染器会按旧参数解释像素
    // （有实际作用的 Decode 前面已经跳过，走到这里的都等于没写）
    nextDict.delete(PDFName.of("DecodeParms"))
    nextDict.delete(PDFName.of("Decode"))
    ctx.assign(ref, PDFRawStream.of(nextDict, recompressed.bytes))

    images.push({
      ...base,
      newWidth: recompressed.width,
      newHeight: recompressed.height,
      afterBytes: recompressed.bytes.length,
    })
  }
  options.onProgress?.(targets.length, targets.length, "写出文件")

  if (options.stripMetadata) stripDocumentMetadata(doc)

  const bytes = await doc.save({ useObjectStreams: true })
  const handled = images.filter((it) => !it.skipped).length
  if (targets.length === 0) {
    notes.push("这个 PDF 里没有图像对象，体积主要来自文字与矢量内容——图像重压对它没用，可以改用整页光栅化。")
  } else if (handled === 0) {
    notes.push("所有图像都被跳过（见下表原因），文件没有实质变化。若必须减小体积，改用整页光栅化。")
  }
  return {
    bytes,
    route: "image",
    originalSize: source.byteLength,
    compressedSize: bytes.length,
    pageCount: doc.getPageCount(),
    textLayerPreserved: true,
    images,
    notes,
  }
}

/** 清掉文档信息字典里的元数据，顺带删掉 XMP 流。属于零风险的体积优化。 */
function stripDocumentMetadata(doc: PDFDocument) {
  doc.setTitle("")
  doc.setAuthor("")
  doc.setSubject("")
  doc.setKeywords([])
  doc.setProducer("")
  doc.setCreator("")
  const catalog = doc.catalog
  catalog.delete(PDFName.of("Metadata"))
}

/** 路线 B：每页渲染成位图后重建 PDF。压缩率可控，代价是文本层全部丢失。 */
async function compressByRasterize(
  source: ArrayBuffer,
  options: PdfCompressOptions,
): Promise<PdfCompressResult> {
  // pdfjs 会转移（detach）传入的 buffer，必须给它独立副本，否则后面拿不到 byteLength
  const loadingTask = await loadPdfDocument(source.slice(0))
  const src = await loadingTask.promise
  const out = await PDFDocument.create()

  try {
    for (let i = 1; i <= src.numPages; i += 1) {
      options.onProgress?.(i - 1, src.numPages, `光栅化第 ${i}/${src.numPages} 页`)
      const page = await src.getPage(i)
      try {
        // viewport(scale=1) 的尺寸已经把页面的 /Rotate 算进去了，
        // 直接拿它当新页面的 pt 尺寸，旋转过的页面才不会躺倒。
        const base = page.getViewport({ scale: 1 })
        let scale = options.rasterDpi / 72
        const longest = Math.max(base.width, base.height) * scale
        if (longest > MAX_RASTER_DIMENSION) scale *= MAX_RASTER_DIMENSION / longest
        const viewport = page.getViewport({ scale })

        const canvas = document.createElement("canvas")
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const ctx2d = canvas.getContext("2d")
        if (!ctx2d) throw new Error("无法创建绘图上下文")
        ctx2d.fillStyle = "#ffffff"
        ctx2d.fillRect(0, 0, canvas.width, canvas.height)
        await page.render({ canvas, viewport }).promise
        if (options.grayscale) {
          // 光栅化路线下灰度必须在像素上做：canvas filter 只影响后续绘制，这里已经画完了
          const data = ctx2d.getImageData(0, 0, canvas.width, canvas.height)
          const px = data.data
          for (let p = 0; p < px.length; p += 4) {
            const gray = (px[p] * 299 + px[p + 1] * 587 + px[p + 2] * 114) / 1000
            px[p] = gray
            px[p + 1] = gray
            px[p + 2] = gray
          }
          ctx2d.putImageData(data, 0, 0)
        }

        const blob = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob((b) => resolve(b), "image/jpeg", options.quality)
        })
        if (!blob) throw new Error(`第 ${i} 页编码失败`)
        const embedded = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()))
        const newPage = out.addPage([base.width, base.height])
        newPage.drawImage(embedded, { x: 0, y: 0, width: base.width, height: base.height })
      } finally {
        page.cleanup()
      }
    }
  } finally {
    void src.cleanup()
    await loadingTask.destroy()
  }

  options.onProgress?.(src.numPages, src.numPages, "写出文件")
  const bytes = await out.save({ useObjectStreams: true })
  return {
    bytes,
    route: "rasterize",
    originalSize: source.byteLength,
    compressedSize: bytes.length,
    pageCount: out.getPageCount(),
    textLayerPreserved: false,
    images: [],
    notes: ["整页光栅化：每页已变成一张图片，原来的文字不能再搜索、选中或复制。"],
  }
}

/**
 * 压缩一个 PDF。
 * @param source 原始字节。注意两条路线都会读它的 byteLength，调用方不要传已被转移的 buffer。
 */
export async function compressPdf(
  source: ArrayBuffer,
  options: PdfCompressOptions = DEFAULT_COMPRESS_OPTIONS,
): Promise<PdfCompressResult> {
  if (source.byteLength === 0) throw new Error("文件是空的")
  if (options.route === "rasterize") return compressByRasterize(source, options)
  return compressByImages(source, options)
}

/** 判断一个 PDF 是否加密。加密文件 v1 直接拒绝，不做口令处理。 */
export async function isEncryptedPdf(source: ArrayBuffer): Promise<boolean> {
  try {
    const doc = await PDFDocument.load(source.slice(0), { ignoreEncryption: true })
    return doc.isEncrypted
  } catch {
    return false
  }
}

export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(2)} MB`
}
