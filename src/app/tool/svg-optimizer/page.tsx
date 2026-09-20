"use client"

import { useState } from "react"
import { CheckCircle2, FileDown, FileImage, Loader2, Upload, XCircle } from "lucide-react"
import { saveAs } from "file-saver"
import JSZip from "jszip"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { compareSvgPixels, type SvgDiffResult } from "@/lib/svg-diff"
import { optimizeSvg, type SvgOptimizeOptions, type SvgOptimizeResult } from "@/lib/svg-optimize"

interface OptimizedItem extends SvgOptimizeResult {
  id: string
  sourceName: string
  name: string
  diff?: SvgDiffResult
  diffError?: string
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function downloadText(text: string, name: string): void {
  saveAs(new Blob([text], { type: "image/svg+xml;charset=utf-8" }), name)
}

export default function SvgOptimizer() {
  const [files, setFiles] = useState<File[]>([])
  const [pastedSvg, setPastedSvg] = useState("")
  const [floatPrecision, setFloatPrecision] = useState<2 | 3 | 5>(3)
  const [multipass, setMultipass] = useState(true)
  const [items, setItems] = useState<OptimizedItem[]>([])
  const [working, setWorking] = useState(false)
  const [current, setCurrent] = useState("")

  const run = async () => {
    const sources: Array<{ name: string; text: string }> = []
    for (const file of files) sources.push({ name: file.name, text: await file.text() })
    if (pastedSvg.trim()) sources.push({ name: "pasted.svg", text: pastedSvg })
    if (sources.length === 0) return toast.error("请上传 SVG 或粘贴 SVG 文本")
    setWorking(true)
    setItems([])
    const options: SvgOptimizeOptions = { floatPrecision, multipass }
    const next: OptimizedItem[] = []
    try {
      for (const source of sources) {
        setCurrent(source.name)
        try {
          const result = optimizeSvg(source.text, options)
          let diff: SvgDiffResult | undefined
          let diffError: string | undefined
          try { diff = await compareSvgPixels(source.text, result.svg) } catch (error) { diffError = error instanceof Error ? error.message : "像素 diff 失败" }
          next.push({ ...result, id: `${source.name}-${next.length}`, sourceName: source.name, name: `${source.name.replace(/\.svg$/i, "")}.min.svg`, diff, diffError })
          setItems([...next])
        } catch (error) {
          toast.error(`${source.name}：${error instanceof Error ? error.message : "不是有效 SVG"}`)
        }
      }
      if (next.length > 0) toast.success(`已优化 ${next.length} 个 SVG`)
    } finally {
      setCurrent("")
      setWorking(false)
    }
  }

  const downloadZip = async () => {
    if (items.length === 0) return
    const zip = new JSZip()
    for (const item of items) zip.file(item.name, item.svg)
    saveAs(await zip.generateAsync({ type: "blob" }), "optimized-svgs.zip")
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex shrink-0 items-center justify-center gap-2"><FileImage className="size-5 sm:size-6" /><h1 className="text-lg font-bold sm:text-2xl">SVG 优化压缩</h1><span className="ml-1 hidden text-xs font-normal text-muted-foreground md:inline">安全保留 viewBox，优化前后做像素级验证，纯浏览器本地处理不上传</span></div>
        <Card className="gap-4 p-4 sm:p-5">
          <div className="flex flex-col gap-2"><Label htmlFor="svg-files">上传 SVG（支持批量）</Label><Input id="svg-files" type="file" accept="image/svg+xml,.svg" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []))} className="h-auto min-h-10 py-2" />{files.length > 0 && <div className="text-xs text-muted-foreground">已选 {files.length} 个文件：{files.map((file) => file.name).join("、")}</div>}</div>
          <div className="flex flex-col gap-2"><Label htmlFor="svg-paste">或粘贴 SVG</Label><Textarea id="svg-paste" value={pastedSvg} onChange={(e) => setPastedSvg(e.target.value)} placeholder={'<svg viewBox="0 0 100 100">…</svg>'} spellCheck={false} className="min-h-28 font-mono text-xs" /></div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="flex flex-col gap-1.5 text-sm"><span className="text-xs text-muted-foreground">路径小数精度</span><select value={String(floatPrecision)} onChange={(e) => setFloatPrecision(Number(e.target.value) as 2 | 3 | 5)} className="h-10 rounded-md border bg-background px-3 text-sm"><option value="2">2 位（体积更小）</option><option value="3">3 位（推荐）</option><option value="5">5 位（更保守）</option></select></label><label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={multipass} onChange={(e) => setMultipass(e.target.checked)} className="size-4" />多轮优化（压缩率更高）</label></div>
          <div className="flex flex-wrap gap-2"><Button type="button" onClick={run} disabled={working}><Upload className="mr-1.5 size-4" />{working ? `处理中：${current}` : "开始优化"}</Button><Button type="button" variant="outline" onClick={downloadZip} disabled={working || items.length === 0}><FileDown className="mr-1.5 size-4" />全部 ZIP 下载</Button><Button type="button" variant="ghost" onClick={() => { setFiles([]); setPastedSvg(""); setItems([]) }} disabled={working}>清空</Button></div>
          <p className="text-xs leading-relaxed text-muted-foreground">默认使用 SVGO 安全预设，保留 `viewBox`，不主动删除外部依赖可能用到的 ID。像素 diff 是严格比较渲染后的 RGBA，若 SVG 引用了外部字体或图片，浏览器可能无法完成验证。</p>
        </Card>
        {working && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />正在处理 {current}，请保持页面打开</div>}
        {items.length > 0 && <div className="flex flex-col gap-3">{items.map((item) => <Card key={item.id} className="gap-3 p-4 sm:p-5"><div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div className="flex min-w-0 items-center gap-2"><FileImage className="size-4 shrink-0 text-muted-foreground" /><span className="truncate font-medium">{item.sourceName}</span></div><Button type="button" variant="outline" size="sm" onClick={() => downloadText(item.svg, item.name)} className="w-full sm:w-fit"><FileDown className="mr-1.5 size-4" />下载优化结果</Button></div><div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3"><div>原始：<strong>{formatBytes(item.originalBytes)}</strong></div><div>优化后：<strong>{formatBytes(item.optimizedBytes)}</strong></div><div className={item.savedBytes >= 0 ? "text-emerald-600" : "text-amber-600"}>{item.savedBytes >= 0 ? `减少 ${formatBytes(item.savedBytes)}（${(item.savedRatio * 100).toFixed(1)}%）` : `增大 ${formatBytes(-item.savedBytes)}，建议保留原文件`}</div></div>{item.diff ? <div className={`flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm ${item.diff.identical ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300" : "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300"}`}>{item.diff.identical ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}{item.diff.identical ? "像素级一致" : `发现 ${item.diff.diffPixels.toLocaleString()} 个像素差异（${(item.diff.diffRatio * 100).toFixed(3)}%，最大通道差 ${item.diff.maxChannelDelta}）`}<span className="text-xs opacity-75">渲染尺寸 {item.diff.width}×{item.diff.height}</span></div> : <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:border-amber-900 dark:bg-amber-950/30">无法完成像素验证：{item.diffError}</div>}<details><summary className="cursor-pointer text-xs text-muted-foreground">查看优化后的 SVG</summary><Textarea readOnly value={item.svg} className="mt-2 min-h-32 font-mono text-xs" /></details></Card>)}</div>}
      </div>
    </div>
  )
}
