// CSS 效果参数模型与输出：UI 只维护结构化数据，复制出的 CSS/Tailwind 片段始终来自同一份纯函数。

export type GradientKind = "linear" | "radial"

export interface GradientStop {
  id: string
  color: string
  position: number
}

export interface GradientConfig {
  kind: GradientKind
  angle: number
  shape: "ellipse" | "circle"
  stops: GradientStop[]
}

export interface ShadowLayer {
  id: string
  x: number
  y: number
  blur: number
  spread: number
  color: string
  opacity: number
  inset: boolean
}

export interface BoxConfig {
  borderWidth: number
  borderStyle: "solid" | "dashed" | "dotted" | "double" | "none"
  borderColor: string
  radiusTopLeft: number
  radiusTopRight: number
  radiusBottomRight: number
  radiusBottomLeft: number
}

export interface FilterConfig {
  blur: number
  brightness: number
  saturate: number
  contrast: number
  opacity: number
  backdropBlur: number
  glassColor: string
  glassOpacity: number
  glassBorderOpacity: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")
}

export function hexToRgba(hex: string, opacity = 1): string {
  const value = hex.replace("#", "")
  const expanded = value.length === 3 ? value.split("").map((part) => part + part).join("") : value
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return `rgba(0, 0, 0, ${formatNumber(opacity)})`
  const channels = [0, 2, 4].map((offset) => Number.parseInt(expanded.slice(offset, offset + 2), 16))
  return `rgba(${channels.join(", ")}, ${formatNumber(clamp(opacity, 0, 1))})`
}

export function gradientToCss(config: GradientConfig): string {
  const stops = config.stops
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((stop) => `${stop.color} ${formatNumber(clamp(stop.position, 0, 100))}%`)
    .join(", ")
  if (config.kind === "radial") return `radial-gradient(${config.shape}, ${stops})`
  return `linear-gradient(${formatNumber(config.angle)}deg, ${stops})`
}

export function gradientToTailwind(config: GradientConfig): string {
  return `bg-[${gradientToCss(config)}]`
}

export function shadowToCss(layer: ShadowLayer): string {
  const inset = layer.inset ? "inset " : ""
  return `${inset}${formatNumber(layer.x)}px ${formatNumber(layer.y)}px ${formatNumber(layer.blur)}px ${formatNumber(layer.spread)}px ${hexToRgba(layer.color, layer.opacity)}`
}

export function shadowsToCss(layers: ShadowLayer[]): string {
  return layers.length > 0 ? layers.map(shadowToCss).join(",\n") : "none"
}

export function shadowsToTailwind(layers: ShadowLayer[]): string {
  return `shadow-[${shadowsToCss(layers).replace(/\s+/g, "_").replace(/,/g, ",_")}]`
}

export function boxToCss(config: BoxConfig): { border: string; borderRadius: string } {
  return {
    border: `${formatNumber(config.borderWidth)}px ${config.borderStyle} ${config.borderColor}`,
    borderRadius: [
      config.radiusTopLeft,
      config.radiusTopRight,
      config.radiusBottomRight,
      config.radiusBottomLeft,
    ]
      .map((value) => `${formatNumber(Math.max(0, value))}px`)
      .join(" "),
  }
}

export function boxToTailwind(config: BoxConfig): string {
  const css = boxToCss(config)
  return `border-[${css.border.replace(/\s+/g, "_")}] rounded-[${css.borderRadius.replace(/\s+/g, "_")}]`
}

export function filterToCss(config: FilterConfig): { filter: string; backdropFilter: string; backgroundColor: string; borderColor: string } {
  return {
    filter: `blur(${formatNumber(Math.max(0, config.blur))}px) brightness(${formatNumber(config.brightness)}%) saturate(${formatNumber(config.saturate)}%) contrast(${formatNumber(config.contrast)}%) opacity(${formatNumber(config.opacity)}%)`,
    backdropFilter: `blur(${formatNumber(Math.max(0, config.backdropBlur))}px)`,
    backgroundColor: hexToRgba(config.glassColor, config.glassOpacity / 100),
    borderColor: hexToRgba("#ffffff", config.glassBorderOpacity / 100),
  }
}

export function filterToTailwind(config: FilterConfig): string {
  const css = filterToCss(config)
  return [
    `blur-[${formatNumber(config.blur)}px]`,
    `brightness-[${formatNumber(config.brightness)}%]`,
    `saturate-[${formatNumber(config.saturate)}%]`,
    `contrast-[${formatNumber(config.contrast)}%]`,
    `opacity-[${formatNumber(config.opacity)}%]`,
    `backdrop-blur-[${formatNumber(config.backdropBlur)}px]`,
    `bg-[${css.backgroundColor.replace(/\s+/g, "_")}]`,
  ].join(" ")
}

export function cssDeclarationText(declarations: Record<string, string>): string {
  return Object.entries(declarations)
    .map(([property, value]) => `  ${property}: ${value};`)
    .join("\n")
}
