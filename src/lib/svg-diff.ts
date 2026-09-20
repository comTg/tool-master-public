// SVG 像素验证：把优化前后文本分别渲染到同尺寸 canvas，再逐像素比较 RGBA。

export interface SvgDiffResult {
  identical: boolean
  diffPixels: number
  totalPixels: number
  diffRatio: number
  width: number
  height: number
  maxChannelDelta: number
}

interface SvgViewport {
  width: number
  height: number
}

function parseViewport(svg: string): SvgViewport {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml")
  const root = doc.documentElement
  if (root.nodeName.toLowerCase() !== "svg") throw new Error("SVG 根节点无效")
  const viewBox = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number)
  const width = Number.parseFloat(root.getAttribute("width") ?? "")
  const height = Number.parseFloat(root.getAttribute("height") ?? "")
  const sourceWidth = Number.isFinite(width) && width > 0 ? width : viewBox?.[2] || 300
  const sourceHeight = Number.isFinite(height) && height > 0 ? height : viewBox?.[3] || 150
  const scale = Math.min(1, 1200 / Math.max(sourceWidth, sourceHeight))
  return { width: Math.max(1, Math.round(sourceWidth * scale)), height: Math.max(1, Math.round(sourceHeight * scale)) }
}

async function renderSvg(svg: string, width: number, height: number): Promise<ImageData> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }))
  try {
    const image = new Image()
    image.decoding = "async"
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error("SVG 无法渲染，可能引用了不可用的外部资源"))
      image.src = url
    })
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) throw new Error("浏览器不支持 Canvas 2D")
    context.clearRect(0, 0, width, height)
    context.drawImage(image, 0, 0, width, height)
    return context.getImageData(0, 0, width, height)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function compareSvgPixels(before: string, after: string): Promise<SvgDiffResult> {
  const beforeViewport = parseViewport(before)
  const afterViewport = parseViewport(after)
  const width = Math.max(beforeViewport.width, afterViewport.width)
  const height = Math.max(beforeViewport.height, afterViewport.height)
  const [beforeData, afterData] = await Promise.all([
    renderSvg(before, width, height),
    renderSvg(after, width, height),
  ])
  let diffPixels = 0
  let maxChannelDelta = 0
  for (let i = 0; i < beforeData.data.length; i += 4) {
    const delta = Math.max(
      Math.abs(beforeData.data[i] - afterData.data[i]),
      Math.abs(beforeData.data[i + 1] - afterData.data[i + 1]),
      Math.abs(beforeData.data[i + 2] - afterData.data[i + 2]),
      Math.abs(beforeData.data[i + 3] - afterData.data[i + 3]),
    )
    maxChannelDelta = Math.max(maxChannelDelta, delta)
    if (delta > 0) diffPixels++
  }
  const totalPixels = width * height
  return {
    identical: diffPixels === 0,
    diffPixels,
    totalPixels,
    diffRatio: totalPixels === 0 ? 0 : diffPixels / totalPixels,
    width,
    height,
    maxChannelDelta,
  }
}
