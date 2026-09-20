// SVG 优化逻辑：客户端直接调用 SVGO，默认保留 viewBox，不删除可影响缩放的结构。
// 必须使用 SVGO 的 browser export；根入口会静态引入 fs/promises，导致 Next 客户端构建失败。
import { optimize } from "svgo/browser"

export interface SvgOptimizeOptions {
  floatPrecision: 2 | 3 | 5
  multipass: boolean
}

export interface SvgOptimizeResult {
  svg: string
  originalBytes: number
  optimizedBytes: number
  savedBytes: number
  savedRatio: number
}

const DEFAULT_OPTIONS: SvgOptimizeOptions = { floatPrecision: 3, multipass: true }

/** 默认不启用 removeViewBox；SVGO v4 的 preset-default 本身不会移除 viewBox。 */
export function optimizeSvg(input: string, options: Partial<SvgOptimizeOptions> = {}): SvgOptimizeResult {
  if (!/<svg(?:\s|>)/i.test(input)) throw new Error("输入不是 SVG 文本")
  const resolved = { ...DEFAULT_OPTIONS, ...options }
  const result = optimize(input, {
    multipass: resolved.multipass,
    plugins: [
      {
        name: "preset-default",
        params: {
          overrides: {
            convertPathData: { floatPrecision: resolved.floatPrecision },
            // ID 可能被页面 CSS 或外部引用，优化工具不应擅自重命名或删除。
            cleanupIds: false,
          },
        },
      },
    ],
  })
  const originalBytes = new TextEncoder().encode(input).byteLength
  const optimizedBytes = new TextEncoder().encode(result.data).byteLength
  return {
    svg: result.data,
    originalBytes,
    optimizedBytes,
    savedBytes: originalBytes - optimizedBytes,
    savedRatio: originalBytes === 0 ? 0 : (originalBytes - optimizedBytes) / originalBytes,
  }
}

export async function optimizeSvgFile(
  file: File,
  options: Partial<SvgOptimizeOptions> = {},
): Promise<SvgOptimizeResult & { name: string }> {
  const result = optimizeSvg(await file.text(), options)
  return { ...result, name: `${file.name.replace(/\.svg$/i, "")}.min.svg` }
}
