"use client"

import { useEffect, useId, useState, type CSSProperties } from "react"
import { Blend, GripVertical, Paintbrush, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import {
  boxToCss,
  boxToTailwind,
  cssDeclarationText,
  filterToCss,
  filterToTailwind,
  gradientToCss,
  gradientToTailwind,
  shadowToCss,
  shadowsToCss,
  shadowsToTailwind,
  type BoxConfig,
  type FilterConfig,
  type GradientConfig,
  type ShadowLayer,
} from "@/lib/css-effects"

function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`
}

const INITIAL_GRADIENT: GradientConfig = {
  kind: "linear",
  angle: 135,
  shape: "ellipse",
  stops: [
    { id: "gradient-start", color: "#7c3aed", position: 0 },
    { id: "gradient-end", color: "#06b6d4", position: 100 },
  ],
}

const INITIAL_SHADOWS: ShadowLayer[] = [
  { id: "shadow-main", x: 0, y: 12, blur: 30, spread: -8, color: "#0f172a", opacity: 0.22, inset: false },
  { id: "shadow-highlight", x: 0, y: 2, blur: 5, spread: 0, color: "#ffffff", opacity: 0.35, inset: true },
]

const INITIAL_BOX: BoxConfig = {
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "#c4b5fd",
  radiusTopLeft: 18,
  radiusTopRight: 18,
  radiusBottomRight: 18,
  radiusBottomLeft: 18,
}

const INITIAL_FILTER: FilterConfig = {
  blur: 0,
  brightness: 100,
  saturate: 100,
  contrast: 100,
  opacity: 100,
  backdropBlur: 14,
  glassColor: "#ffffff",
  glassOpacity: 28,
  glassBorderOpacity: 45,
}

function NumberControl({ label, value, onChange, min, max, step = 1, unit = "" }: { label: string; value: number; onChange: (value: number) => void; min: number; max: number; step?: number; unit?: string }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      <Label htmlFor={id}>{label}{unit && `（${unit}）`}</Label>
      <Input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-9" />
    </div>
  )
}

function CodeOutput({ css, tailwind }: { css: string; tailwind: string }) {
  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-2">
      <div className="min-w-0"><Label className="text-xs text-muted-foreground">CSS</Label><Textarea readOnly value={css} className="mt-1.5 min-h-28 whitespace-pre font-mono text-xs" /></div>
      <div className="min-w-0"><Label className="text-xs text-muted-foreground">Tailwind 任意值语法</Label><Textarea readOnly value={tailwind} className="mt-1.5 min-h-28 whitespace-pre font-mono text-xs" /></div>
    </div>
  )
}

function PreviewCard({ style, backgroundUrl, backgroundMode }: { style: CSSProperties; backgroundUrl: string; backgroundMode: "light" | "dark" | "image" }) {
  const background = backgroundMode === "dark" ? "#111827" : backgroundMode === "light" ? "#f8fafc" : undefined
  return (
    <div className="flex min-h-48 items-center justify-center overflow-hidden rounded-xl border p-5 sm:min-h-56" style={{ backgroundColor: background, backgroundImage: backgroundMode === "image" && backgroundUrl ? `url(${backgroundUrl})` : undefined, backgroundPosition: "center", backgroundSize: "cover" }}>
      <div className="flex min-h-28 w-full max-w-sm items-center justify-center p-6 text-center text-sm font-semibold transition-all" style={style}>效果预览 · 拖动参数实时更新</div>
    </div>
  )
}

function BackgroundPicker({ mode, setMode, setBackgroundUrl }: { mode: "light" | "dark" | "image"; setMode: (value: "light" | "dark" | "image") => void; setBackgroundUrl: (value: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">预览底色</span>
      <Button type="button" size="sm" variant={mode === "light" ? "default" : "outline"} onClick={() => setMode("light")}>浅色</Button>
      <Button type="button" size="sm" variant={mode === "dark" ? "default" : "outline"} onClick={() => setMode("dark")}>深色</Button>
      <Button type="button" size="sm" variant={mode === "image" ? "default" : "outline"} onClick={() => setMode("image")}>背景图</Button>
      <Input type="file" accept="image/*" className="h-auto w-full py-1.5 text-xs sm:w-52" onChange={(e) => { const file = e.target.files?.[0]; if (file) { setBackgroundUrl(URL.createObjectURL(file)); setMode("image") } }} />
    </div>
  )
}

function GradientPanel({ config, setConfig, preview }: { config: GradientConfig; setConfig: (value: GradientConfig) => void; preview: (style: CSSProperties, css: string, tailwind: string) => React.ReactNode }) {
  const updateStop = (id: string, patch: Partial<GradientConfig["stops"][number]>) => setConfig({ ...config, stops: config.stops.map((stop) => stop.id === id ? { ...stop, ...patch } : stop) })
  const css = gradientToCss(config)
  return <Card className="gap-4 p-4 sm:p-5"><div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="flex flex-col gap-1 text-xs text-muted-foreground"><span>渐变类型</span><select value={config.kind} onChange={(e) => setConfig({ ...config, kind: e.target.value as GradientConfig["kind"] })} className="h-9 rounded-md border bg-background px-3 text-sm"><option value="linear">线性渐变</option><option value="radial">径向渐变</option></select></label>{config.kind === "linear" ? <NumberControl label="角度" unit="deg" value={config.angle} onChange={(angle) => setConfig({ ...config, angle })} min={0} max={360} /> : <label className="flex flex-col gap-1 text-xs text-muted-foreground"><span>形状</span><select value={config.shape} onChange={(e) => setConfig({ ...config, shape: e.target.value as GradientConfig["shape"] })} className="h-9 rounded-md border bg-background px-3 text-sm"><option value="ellipse">ellipse</option><option value="circle">circle</option></select></label>}</div><div className="flex flex-col gap-2"><div className="flex items-center justify-between"><Label className="text-muted-foreground">颜色节点</Label><Button type="button" variant="outline" size="sm" onClick={() => setConfig({ ...config, stops: [...config.stops, { id: newId("stop"), color: "#f97316", position: 50 }] })}><Plus className="mr-1 size-3.5" />添加节点</Button></div>{config.stops.map((stop) => <div key={stop.id} className="grid grid-cols-[44px_minmax(0,1fr)_88px_32px] items-center gap-2"><Input type="color" value={stop.color} onChange={(e) => updateStop(stop.id, { color: e.target.value })} className="h-9 w-11 p-1" /><code className="truncate text-xs">{stop.color}</code><Input type="number" min={0} max={100} value={stop.position} onChange={(e) => updateStop(stop.id, { position: Number(e.target.value) })} className="h-9" /><Button type="button" variant="ghost" size="icon" onClick={() => config.stops.length > 2 && setConfig({ ...config, stops: config.stops.filter((item) => item.id !== stop.id) })} disabled={config.stops.length <= 2} aria-label="删除节点"><Trash2 className="size-4" /></Button></div>)}</div>{preview({ background: css }, cssDeclarationText({ background: css }), gradientToTailwind(config))}</Card>
}

function ShadowRow({ layer, index, total, update, remove, move, reorder }: { layer: ShadowLayer; index: number; total: number; update: (patch: Partial<ShadowLayer>) => void; remove: () => void; move: (direction: -1 | 1) => void; reorder: (from: number, to: number) => void }) {
  return <div draggable onDragStart={(e) => e.dataTransfer.setData("text/shadow-index", String(index))} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const from = Number(e.dataTransfer.getData("text/shadow-index")); if (Number.isInteger(from) && from !== index) reorder(from, index) }} className="flex flex-col gap-2 rounded-lg border p-3"><div className="flex items-center gap-2"><GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" /><span className="text-sm font-medium">第 {index + 1} 层</span><code className="ml-auto hidden truncate text-xs text-muted-foreground sm:block">{shadowToCss(layer)}</code><Button type="button" variant="ghost" size="icon" onClick={() => move(-1)} disabled={index === 0} aria-label="上移">↑</Button><Button type="button" variant="ghost" size="icon" onClick={() => move(1)} disabled={index === total - 1} aria-label="下移">↓</Button><Button type="button" variant="ghost" size="icon" onClick={remove} aria-label="删除阴影"><Trash2 className="size-4" /></Button></div><div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><NumberControl label="X" value={layer.x} onChange={(x) => update({ x })} min={-100} max={100} unit="px" /><NumberControl label="Y" value={layer.y} onChange={(y) => update({ y })} min={-100} max={100} unit="px" /><NumberControl label="模糊" value={layer.blur} onChange={(blur) => update({ blur })} min={0} max={200} unit="px" /><NumberControl label="扩散" value={layer.spread} onChange={(spread) => update({ spread })} min={-100} max={100} unit="px" /></div><div className="flex flex-wrap items-center gap-3"><Input type="color" value={layer.color} onChange={(e) => update({ color: e.target.value })} className="h-9 w-11 p-1" /><label className="flex min-w-28 flex-1 flex-col gap-1 text-xs text-muted-foreground"><span>不透明度 {Math.round(layer.opacity * 100)}%</span><input type="range" min={0} max={1} step={0.01} value={layer.opacity} onChange={(e) => update({ opacity: Number(e.target.value) })} /></label><div className="flex items-center gap-2 text-xs"><Switch checked={layer.inset} onCheckedChange={(inset) => update({ inset })} />内阴影</div></div></div>
}

function ShadowPanel({ layers, setLayers, preview }: { layers: ShadowLayer[]; setLayers: (value: ShadowLayer[]) => void; preview: (style: CSSProperties, css: string, tailwind: string) => React.ReactNode }) {
  const css = shadowsToCss(layers)
  const move = (index: number, direction: -1 | 1) => { const target = index + direction; if (target < 0 || target >= layers.length) return; const next = [...layers]; [next[index], next[target]] = [next[target], next[index]]; setLayers(next) }
  const reorder = (from: number, to: number) => { if (from < 0 || from >= layers.length || to < 0 || to >= layers.length) return; const next = [...layers]; const [moved] = next.splice(from, 1); next.splice(to, 0, moved); setLayers(next) }
  return <Card className="gap-4 p-4 sm:p-5"><div><h2 className="font-semibold">多层阴影</h2><p className="text-xs text-muted-foreground">可拖动左侧手柄排序，也可用 ↑ ↓ 调整层级。</p></div><div className="flex flex-col gap-2">{layers.map((layer, index) => <ShadowRow key={layer.id} layer={layer} index={index} total={layers.length} update={(patch) => setLayers(layers.map((item) => item.id === layer.id ? { ...item, ...patch } : item))} remove={() => setLayers(layers.filter((item) => item.id !== layer.id))} move={(direction) => move(index, direction)} reorder={reorder} />)}</div><Button type="button" variant="outline" onClick={() => setLayers([...layers, { id: newId("shadow"), x: 0, y: 4, blur: 12, spread: 0, color: "#000000", opacity: 0.18, inset: false }])}><Plus className="mr-1.5 size-4" />添加阴影层</Button>{preview({ boxShadow: css }, cssDeclarationText({ boxShadow: css }), shadowsToTailwind(layers))}</Card>
}

function BoxPanel({ config, setConfig, preview }: { config: BoxConfig; setConfig: (value: BoxConfig) => void; preview: (style: CSSProperties, css: string, tailwind: string) => React.ReactNode }) {
  const css = boxToCss(config)
  const set = (patch: Partial<BoxConfig>) => setConfig({ ...config, ...patch })
  return <Card className="gap-4 p-4 sm:p-5"><div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><NumberControl label="边框宽度" value={config.borderWidth} onChange={(borderWidth) => set({ borderWidth })} min={0} max={20} unit="px" /><label className="flex flex-col gap-1 text-xs text-muted-foreground"><span>边框样式</span><select value={config.borderStyle} onChange={(e) => set({ borderStyle: e.target.value as BoxConfig["borderStyle"] })} className="h-9 rounded-md border bg-background px-3 text-sm"><option value="solid">solid</option><option value="dashed">dashed</option><option value="dotted">dotted</option><option value="double">double</option><option value="none">none</option></select></label></div><div className="flex items-center gap-2"><Input type="color" value={config.borderColor} onChange={(e) => set({ borderColor: e.target.value })} className="h-9 w-11 p-1" /><code className="text-xs text-muted-foreground">{config.borderColor}</code></div><div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><NumberControl label="左上圆角" value={config.radiusTopLeft} onChange={(radiusTopLeft) => set({ radiusTopLeft })} min={0} max={100} unit="px" /><NumberControl label="右上圆角" value={config.radiusTopRight} onChange={(radiusTopRight) => set({ radiusTopRight })} min={0} max={100} unit="px" /><NumberControl label="右下圆角" value={config.radiusBottomRight} onChange={(radiusBottomRight) => set({ radiusBottomRight })} min={0} max={100} unit="px" /><NumberControl label="左下圆角" value={config.radiusBottomLeft} onChange={(radiusBottomLeft) => set({ radiusBottomLeft })} min={0} max={100} unit="px" /></div>{preview({ border: css.border, borderRadius: css.borderRadius }, cssDeclarationText(css), boxToTailwind(config))}</Card>
}

function FilterPanel({ config, setConfig, preview }: { config: FilterConfig; setConfig: (value: FilterConfig) => void; preview: (style: CSSProperties, css: string, tailwind: string) => React.ReactNode }) {
  const set = (patch: Partial<FilterConfig>) => setConfig({ ...config, ...patch })
  const css = filterToCss(config)
  return <Card className="gap-4 p-4 sm:p-5"><div className="grid grid-cols-2 gap-2 sm:grid-cols-3"><NumberControl label="模糊" value={config.blur} onChange={(blur) => set({ blur })} min={0} max={40} unit="px" /><NumberControl label="亮度" value={config.brightness} onChange={(brightness) => set({ brightness })} min={0} max={200} unit="%" /><NumberControl label="饱和度" value={config.saturate} onChange={(saturate) => set({ saturate })} min={0} max={300} unit="%" /><NumberControl label="对比度" value={config.contrast} onChange={(contrast) => set({ contrast })} min={0} max={300} unit="%" /><NumberControl label="不透明度" value={config.opacity} onChange={(opacity) => set({ opacity })} min={0} max={100} unit="%" /><NumberControl label="背景模糊" value={config.backdropBlur} onChange={(backdropBlur) => set({ backdropBlur })} min={0} max={50} unit="px" /></div><div className="grid grid-cols-1 gap-3 sm:grid-cols-3"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Input id="glass-color" type="color" value={config.glassColor} onChange={(e) => set({ glassColor: e.target.value })} className="h-9 w-11 p-1" /><Label htmlFor="glass-color">玻璃色</Label></div><NumberControl label="玻璃不透明度" value={config.glassOpacity} onChange={(glassOpacity) => set({ glassOpacity })} min={0} max={100} unit="%" /><NumberControl label="玻璃边框不透明度" value={config.glassBorderOpacity} onChange={(glassBorderOpacity) => set({ glassBorderOpacity })} min={0} max={100} unit="%" /></div>{preview({ filter: css.filter, backdropFilter: css.backdropFilter, backgroundColor: css.backgroundColor, border: `1px solid ${css.borderColor}`, borderRadius: "18px" }, cssDeclarationText(css), filterToTailwind(config))}</Card>
}

export default function CssEffects() {
  const [gradient, setGradient] = useState(INITIAL_GRADIENT)
  const [shadows, setShadows] = useState(INITIAL_SHADOWS)
  const [box, setBox] = useState(INITIAL_BOX)
  const [filter, setFilter] = useState(INITIAL_FILTER)
  const [backgroundMode, setBackgroundMode] = useState<"light" | "dark" | "image">("light")
  const [backgroundUrl, setBackgroundUrl] = useState("")
  useEffect(() => () => { if (backgroundUrl.startsWith("blob:")) URL.revokeObjectURL(backgroundUrl) }, [backgroundUrl])
  const preview = (style: CSSProperties, css: string, tailwind: string) => <div className="flex flex-col gap-3"><BackgroundPicker mode={backgroundMode} setMode={setBackgroundMode} setBackgroundUrl={setBackgroundUrl} /><PreviewCard style={style} backgroundUrl={backgroundUrl} backgroundMode={backgroundMode} /><CodeOutput css={css} tailwind={tailwind} /></div>
  const header = <div className="flex shrink-0 items-center justify-center gap-2"><Paintbrush className="size-5 sm:size-6" /><h1 className="text-lg font-bold sm:text-2xl">CSS 效果生成器</h1><span className="ml-1 hidden text-xs font-normal text-muted-foreground md:inline">渐变、阴影、圆角、滤镜与玻璃拟态，纯本地生成不上传</span></div>
  return <div className="h-full min-h-0 overflow-y-auto"><div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">{header}<Tabs defaultValue="gradient" className="w-full"><TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-4"><TabsTrigger value="gradient" className="min-h-9 px-1 text-xs sm:text-sm">渐变</TabsTrigger><TabsTrigger value="shadow" className="min-h-9 px-1 text-xs sm:text-sm">多层阴影</TabsTrigger><TabsTrigger value="box" className="min-h-9 px-1 text-xs sm:text-sm">圆角 / 边框</TabsTrigger><TabsTrigger value="filter" className="min-h-9 px-1 text-xs sm:text-sm"><Blend className="mr-1 size-3.5" />滤镜 / 玻璃</TabsTrigger></TabsList><TabsContent value="gradient"><GradientPanel config={gradient} setConfig={setGradient} preview={preview} /></TabsContent><TabsContent value="shadow"><ShadowPanel layers={shadows} setLayers={setShadows} preview={preview} /></TabsContent><TabsContent value="box"><BoxPanel config={box} setConfig={setBox} preview={preview} /></TabsContent><TabsContent value="filter"><FilterPanel config={filter} setConfig={setFilter} preview={preview} /></TabsContent></Tabs></div></div>
}
