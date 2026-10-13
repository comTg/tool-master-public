"use client"
// PDF 手写签章：给合同签字盖章，纯浏览器本地处理，文件不上传。
//
// 信息设计上最重要的一条：**必须把「这不是数字签名」写在显眼处**。
// 本工具做的是视觉签章（把图片画到页面上），不具备 PAdES / PKI 的不可抵赖性
// 与防篡改校验。把两者混为一谈是这类工具最严重的误导。

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { saveAs } from "file-saver"
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  FileDown,
  Info,
  Loader2,
  PenTool,
  Stamp,
  Trash2,
  Type,
  Upload,
} from "lucide-react"
import { toast } from "sonner"
import { FileDropOverlay } from "@/components/shared/FileDropOverlay"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SignaturePad, type SignaturePadHandle } from "@/components/tool/pdf-sign/SignaturePad"
import { useFileDrop } from "@/hooks/use-file-drop"
import {
  applySignatures,
  HANDWRITING_FONTS,
  normalizeSignatureImage,
  renderTextSignature,
  type SignatureAsset,
  type SignaturePlacement,
} from "@/lib/pdf-sign"
import { openPdfDocument, type PdfDocumentHandle } from "@/lib/pdf-thumbnail"
import { cn, generateId } from "@/lib/utils"

interface PageView {
  url: string
  width: number
  height: number
}

/** 新签章默认占页面宽度的比例 */
const DEFAULT_WIDTH_RATIO = 0.24

export default function PdfSign() {
  const [file, setFile] = useState<File | null>(null)
  const [assets, setAssets] = useState<SignatureAsset[]>([])
  const [activeAssetId, setActiveAssetId] = useState<string | null>(null)
  const [placements, setPlacements] = useState<SignaturePlacement[]>([])
  // 素材预览 URL 建一次就存下来。放在 render 里 createObjectURL 会每帧漏一个，
  // 拖动签章时一秒能漏掉几十个，很快把内存吃满。
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pageIndex, setPageIndex] = useState(0)
  const [pageCount, setPageCount] = useState(0)
  const [pageView, setPageView] = useState<PageView | null>(null)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState("")
  const [fontCss, setFontCss] = useState<string>(HANDWRITING_FONTS[0].css)

  const sourceRef = useRef<ArrayBuffer | null>(null)
  const docRef = useRef<PdfDocumentHandle | null>(null)
  const padRef = useRef<SignaturePadHandle | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const pdfInputRef = useRef<HTMLInputElement | null>(null)
  const imgInputRef = useRef<HTMLInputElement | null>(null)
  // 预览图 URL 逐页缓存，翻回上一页不必重新渲染
  const pageCacheRef = useRef<Map<number, PageView>>(new Map())

  const activeAsset = useMemo(
    () => assets.find((it) => it.id === activeAssetId) ?? null,
    [assets, activeAssetId],
  )
  const selected = useMemo(
    () => placements.find((it) => it.id === selectedId) ?? null,
    [placements, selectedId],
  )
  const pagePlacements = useMemo(
    () => placements.filter((it) => it.pageIndex === pageIndex),
    [placements, pageIndex],
  )

  // 卸载时回收所有 object URL 与 pdfjs 文档句柄
  useEffect(() => {
    const cache = pageCacheRef.current
    return () => {
      for (const view of cache.values()) URL.revokeObjectURL(view.url)
      cache.clear()
      void docRef.current?.destroy()
    }
  }, [])

  // 组件卸载时回收素材预览 URL（用 ref 读最新值，避免每次新增素材都重跑清理）
  const assetUrlsRef = useRef(assetUrls)
  assetUrlsRef.current = assetUrls
  useEffect(() => {
    return () => {
      for (const url of Object.values(assetUrlsRef.current)) URL.revokeObjectURL(url)
    }
  }, [])

  const showPage = useCallback(async (index: number) => {
    const handle = docRef.current
    if (!handle) return
    const cached = pageCacheRef.current.get(index)
    if (cached) {
      setPageView(cached)
      return
    }
    // 缓存未命中时先清空：否则翻页瞬间画面还是上一页的图，
    // 用户会对着旧页面定位签章，而落点按的是新页面的尺寸。
    setPageView(null)
    // 渲染宽度给足，预览要能看清签名落在合同的哪一行
    const thumb = await handle.renderPage(index, 900)
    const view = { url: URL.createObjectURL(thumb.blob), width: thumb.width, height: thumb.height }
    pageCacheRef.current.set(index, view)
    setPageView(view)
  }, [])

  useEffect(() => {
    if (pageCount > 0) void showPage(pageIndex)
  }, [pageIndex, pageCount, showPage])

  const acceptPdf = async (next: File) => {
    if (!next.name.toLowerCase().endsWith(".pdf")) return toast.error("请选择 PDF 文件")
    setBusy(true)
    try {
      const buffer = await next.arrayBuffer()
      // pdfjs 会转移传入的 buffer，这里给它独立副本，原始字节留着导出时用
      const handle = await openPdfDocument(buffer.slice(0))
      void docRef.current?.destroy()
      for (const view of pageCacheRef.current.values()) URL.revokeObjectURL(view.url)
      pageCacheRef.current.clear()
      docRef.current = handle
      sourceRef.current = buffer
      setFile(next)
      setPageCount(handle.numPages)
      setPageIndex(0)
      setPlacements([])
      setSelectedId(null)
      setPageView(null)
    } catch {
      toast.error("这个 PDF 打不开，可能带口令或已损坏")
    } finally {
      setBusy(false)
    }
  }

  const { dragging, dropTarget } = useFileDrop((files) => {
    const dropped = files[0]
    if (dropped) void acceptPdf(dropped)
  })

  const addAsset = async (blob: Blob, source: SignatureAsset["source"], label: string) => {
    try {
      const normalized = await normalizeSignatureImage(blob)
      const asset: SignatureAsset = {
        id: generateId(),
        bytes: normalized.bytes,
        width: normalized.width,
        height: normalized.height,
        source,
        label,
      }
      const url = URL.createObjectURL(
        new Blob([normalized.bytes.slice() as unknown as BlobPart], { type: "image/png" }),
      )
      setAssets((prev) => [...prev, asset])
      setAssetUrls((prev) => ({ ...prev, [asset.id]: url }))
      setActiveAssetId(asset.id)
      toast.success(`已添加「${label}」，点右侧页面即可盖上`)
      return asset
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "签名处理失败")
      return null
    }
  }

  const saveDrawing = async () => {
    const pad = padRef.current
    if (!pad || pad.isEmpty()) return toast.error("先在画板上签个名")
    const blob = await pad.toBlob()
    if (blob) await addAsset(blob, "draw", `手写签名 ${assets.length + 1}`)
  }

  const saveText = async () => {
    try {
      const blob = await renderTextSignature(text, { fontCss })
      await addAsset(blob, "text", text.trim().slice(0, 12))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "文字签名生成失败")
    }
  }

  /** 按归一化中心点盖一枚签章。点击与键盘/按钮两条路都走它。 */
  const placeAtRatio = (cxRatio: number, cyRatio: number) => {
    if (!activeAsset || !pageView) {
      toast.error("先在左边做一枚签章")
      return
    }
    const nw = DEFAULT_WIDTH_RATIO
    // nw/nh 分别相对视觉页面的宽和高，换算时要把页面自身的宽高比带上，
    // 否则签章会被拉成扁的或竖的
    const nh = (nw * pageView.width) / ((activeAsset.width / activeAsset.height) * pageView.height)
    const nx = Math.min(1 - nw, Math.max(0, cxRatio - nw / 2))
    const ny = Math.min(1 - nh, Math.max(0, cyRatio - nh / 2))
    const placement: SignaturePlacement = {
      id: generateId(),
      assetId: activeAsset.id,
      pageIndex,
      nx,
      ny,
      nw,
      nh,
      opacity: 1,
      rotation: 0,
    }
    setPlacements((prev) => [...prev, placement])
    setSelectedId(placement.id)
  }

  const placeAtClient = (clientX: number, clientY: number) => {
    const box = previewRef.current?.getBoundingClientRect()
    if (!box) return
    placeAtRatio((clientX - box.left) / box.width, (clientY - box.top) / box.height)
  }

  const updateSelected = (patch: Partial<SignaturePlacement>) => {
    if (!selectedId) return
    setPlacements((prev) => prev.map((it) => (it.id === selectedId ? { ...it, ...patch } : it)))
  }

  /** 拖动移动 / 右下角把手缩放。指针事件挂到 window 上，拖出容器也不会断。 */
  const startDrag = (
    e: React.PointerEvent,
    placement: SignaturePlacement,
    mode: "move" | "resize",
  ) => {
    e.preventDefault()
    e.stopPropagation()
    setSelectedId(placement.id)
    const box = previewRef.current?.getBoundingClientRect()
    if (!box) return
    const startX = e.clientX
    const startY = e.clientY
    const origin = { ...placement }
    const ratio = origin.nh / origin.nw

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / box.width
      const dy = (ev.clientY - startY) / box.height
      if (mode === "move") {
        setPlacements((prev) =>
          prev.map((it) =>
            it.id === origin.id
              ? {
                  ...it,
                  nx: Math.min(1 - it.nw, Math.max(0, origin.nx + dx)),
                  ny: Math.min(1 - it.nh, Math.max(0, origin.ny + dy)),
                }
              : it,
          ),
        )
      } else {
        const nw = Math.min(1 - origin.nx, Math.max(0.04, origin.nw + dx))
        setPlacements((prev) =>
          prev.map((it) => (it.id === origin.id ? { ...it, nw, nh: nw * ratio } : it)),
        )
      }
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  const copyToAllPages = () => {
    if (!selected) return
    const others = Array.from({ length: pageCount }, (_, i) => i).filter((i) => i !== selected.pageIndex)
    setPlacements((prev) => [
      ...prev,
      ...others.map((index) => ({ ...selected, id: generateId(), pageIndex: index })),
    ])
    toast.success(`已复制到其余 ${others.length} 页`)
  }

  const exportPdf = async () => {
    const source = sourceRef.current
    if (!file || !source) return toast.error("请先选择 PDF")
    if (placements.length === 0) return toast.error("还没有放置任何签章")
    setBusy(true)
    try {
      const result = await applySignatures(source.slice(0), assets, placements)
      saveAs(
        new Blob([result.bytes.slice() as unknown as BlobPart], { type: "application/pdf" }),
        `${file.name.replace(/\.pdf$/i, "")}-signed.pdf`,
      )
      toast.success(`已写入 ${result.placedCount} 处签章`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl p-2 sm:p-4 md:p-6">
        <header className="mb-3">
          <h1 className="text-xl font-bold sm:text-2xl">PDF 手写签章</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            给合同签字盖章，不用打印扫描。
            <span className="hidden md:inline">文件只在你的浏览器里处理，不上传。</span>
          </p>
        </header>

        {/* 这段免责说明必须显眼，不能折叠 */}
        <div className="mb-4 flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <Info className="mt-0.5 size-4 shrink-0" />
          <p>
            本工具做的是<strong>视觉签章</strong>——把签名图片画到页面上，等同于「打印后手签再扫描」。
            它<strong>不是数字签名</strong>：没有 CA 证书，不具备法律意义上的不可抵赖性，也不能证明文件未被篡改。
            需要具备这些效力的场景，请使用支持 PAdES / PKI 的签署服务。
          </p>
        </div>

        {/* 上传 */}
        <Card
          className="mb-4 flex cursor-pointer items-center justify-center gap-2 border-2 border-dashed p-4 text-center text-sm sm:p-6"
          onClick={() => pdfInputRef.current?.click()}
        >
          <Upload className="size-4 text-muted-foreground" />
          {file ? (
            <span className="font-medium">
              {file.name} · {pageCount} 页
            </span>
          ) : (
            <span>把要签的 PDF 拖到这里，或点击选择</span>
          )}
          <input
            ref={pdfInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0]
              if (picked) void acceptPdf(picked)
              e.target.value = ""
            }}
          />
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,340px)_1fr]">
          {/* 左栏：做签章 */}
          <div className="flex flex-col gap-4">
            <Card className="p-3">
              <Tabs defaultValue="draw">
                <TabsList className="mb-3 h-auto w-full flex-wrap">
                  <TabsTrigger value="draw" className="flex-1">
                    <PenTool className="mr-1 size-3.5" />
                    手写
                  </TabsTrigger>
                  <TabsTrigger value="upload" className="flex-1">
                    <Stamp className="mr-1 size-3.5" />
                    图片
                  </TabsTrigger>
                  <TabsTrigger value="text" className="flex-1">
                    <Type className="mr-1 size-3.5" />
                    文字
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="draw">
                  <SignaturePad onReady={(handle) => { padRef.current = handle }} />
                  <Button className="mt-2 w-full" size="sm" onClick={saveDrawing}>
                    存为签名
                  </Button>
                </TabsContent>

                <TabsContent value="upload">
                  <p className="mb-2 text-xs text-muted-foreground">
                    透明底 PNG 效果最好。可以先用
                    <a href="/tool/stamp-maker" className="mx-1 underline underline-offset-2">
                      印章生成
                    </a>
                    做一枚公章再拿过来。
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => imgInputRef.current?.click()}
                  >
                    <Upload className="mr-1 size-3.5" />
                    选择签名 / 印章图片
                  </Button>
                  <input
                    ref={imgInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const picked = e.target.files?.[0]
                      e.target.value = ""
                      if (picked) await addAsset(picked, "upload", picked.name.slice(0, 14))
                    }}
                  />
                </TabsContent>

                <TabsContent value="text">
                  <Input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="输入姓名"
                    className="mb-2"
                  />
                  <div className="mb-2 flex flex-wrap gap-1">
                    {HANDWRITING_FONTS.map((font) => (
                      <button
                        key={font.label}
                        type="button"
                        onClick={() => setFontCss(font.css)}
                        style={{ fontFamily: font.css }}
                        className={cn(
                          "rounded border px-2 py-1 text-sm transition",
                          fontCss === font.css ? "border-primary bg-primary/10" : "border-border",
                        )}
                      >
                        {font.label}
                      </button>
                    ))}
                  </div>
                  <p className="mb-2 text-xs text-muted-foreground">
                    用你系统里已装的字体渲染，不下载额外字体文件
                  </p>
                  <Button size="sm" className="w-full" onClick={saveText} disabled={!text.trim()}>
                    生成文字签名
                  </Button>
                </TabsContent>
              </Tabs>
            </Card>

            {/* 素材列表 */}
            {assets.length > 0 && (
              <Card className="p-3">
                <Label className="mb-2 block text-sm">我的签章（点选后再点右侧页面盖章）</Label>
                <div className="flex flex-wrap gap-2">
                  {assets.map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => setActiveAssetId(asset.id)}
                      className={cn(
                        "relative rounded border bg-[repeating-conic-gradient(#f3f4f6_0_25%,#fff_0_50%)] bg-[length:12px_12px] p-1 transition",
                        activeAssetId === asset.id
                          ? "border-primary ring-2 ring-primary/30"
                          : "border-border",
                      )}
                      title={asset.label}
                    >
                      {/* 本地 object URL 预览，不走 next/image */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={assetUrls[asset.id]}
                        alt={asset.label}
                        className="h-10 w-auto max-w-28 object-contain"
                      />
                    </button>
                  ))}
                </div>
              </Card>
            )}

            {/* 选中签章的属性 */}
            {selected && (
              <Card className="p-3">
                <Label className="mb-2 block text-sm">选中的签章</Label>
                <div className="mb-3">
                  <Label className="mb-1 flex justify-between text-xs">
                    <span>透明度</span>
                    <span className="font-mono">{Math.round(selected.opacity * 100)}%</span>
                  </Label>
                  <Slider
                    value={[selected.opacity]}
                    min={0.1}
                    max={1}
                    step={0.05}
                    onValueChange={([v]) => updateSelected({ opacity: v })}
                  />
                </div>
                <div className="mb-3">
                  <Label className="mb-1 flex justify-between text-xs">
                    <span>旋转</span>
                    <span className="font-mono">{selected.rotation}°</span>
                  </Label>
                  <Slider
                    value={[selected.rotation]}
                    min={-45}
                    max={45}
                    step={1}
                    onValueChange={([v]) => updateSelected({ rotation: v })}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={copyToAllPages} disabled={pageCount < 2}>
                    <Copy className="mr-1 size-3.5" />
                    复制到所有页
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setPlacements((prev) => prev.filter((it) => it.id !== selected.id))
                      setSelectedId(null)
                    }}
                  >
                    <Trash2 className="mr-1 size-3.5" />
                    删除
                  </Button>
                </div>
              </Card>
            )}
          </div>

          {/* 右栏：页面预览与定位 */}
          <Card className="p-3">
            {pageCount === 0 ? (
              <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
                选择 PDF 后在这里定位签章
              </div>
            ) : (
              <>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-8"
                    onClick={() => setPageIndex((i) => Math.max(0, i - 1))}
                    disabled={pageIndex === 0}
                    aria-label="上一页"
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  <span className="text-sm">
                    第 {pageIndex + 1} / {pageCount} 页
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-8"
                    onClick={() => setPageIndex((i) => Math.min(pageCount - 1, i + 1))}
                    disabled={pageIndex >= pageCount - 1}
                    aria-label="下一页"
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {activeAsset ? "点击页面盖章，拖动可调位置、拖右下角改大小" : "先在左边做一枚签章"}
                  </span>
                </div>

                {/* 画布式交互：点哪儿盖哪儿。不能做成 <button>——内部还有可拖拽的签章元素，
                    交互元素嵌套会导致 hydration 失败。键盘用户走下方的「盖到本页中央」按钮，功能等价。 */}
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: 键盘路径由「盖到本页中央」按钮提供 */}
                <div
                  ref={previewRef}
                  className="relative mx-auto w-full max-w-[760px] select-none overflow-hidden rounded border bg-white"
                  onClick={(e) => {
                    // 点空白处盖章；点已有签章由其自身的 pointerdown 处理
                    if (e.target === e.currentTarget || (e.target as HTMLElement).tagName === "IMG") {
                      placeAtClient(e.clientX, e.clientY)
                    }
                  }}
                >
                  {pageView ? (
                    // 预览是本地 object URL，不走 next/image
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pageView.url} alt={`第 ${pageIndex + 1} 页`} className="block w-full" />
                  ) : (
                    <div className="flex h-80 items-center justify-center text-sm text-muted-foreground">
                      <Loader2 className="mr-2 size-4 animate-spin" />
                      渲染中…
                    </div>
                  )}

                  {pagePlacements.map((placement) => {
                    const asset = assets.find((it) => it.id === placement.assetId)
                    if (!asset) return null
                    return (
                      <div
                        key={placement.id}
                        onPointerDown={(e) => startDrag(e, placement, "move")}
                        className={cn(
                          "absolute cursor-move touch-none",
                          selectedId === placement.id
                            ? "outline outline-2 outline-primary"
                            : "outline outline-1 outline-dashed outline-primary/40",
                        )}
                        style={{
                          left: `${placement.nx * 100}%`,
                          top: `${placement.ny * 100}%`,
                          width: `${placement.nw * 100}%`,
                          height: `${placement.nh * 100}%`,
                          opacity: placement.opacity,
                          transform: `rotate(${-placement.rotation}deg)`,
                        }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={assetUrls[asset.id]}
                          alt={asset.label}
                          className="pointer-events-none h-full w-full object-fill"
                          draggable={false}
                        />
                        {selectedId === placement.id && (
                          <span
                            onPointerDown={(e) => startDrag(e, placement, "resize")}
                            className="absolute -bottom-1.5 -right-1.5 size-3.5 cursor-nwse-resize touch-none rounded-sm border border-white bg-primary"
                            aria-hidden
                          />
                        )}
                      </div>
                    )
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => placeAtRatio(0.5, 0.5)}
                    disabled={!activeAsset}
                  >
                    <Stamp className="mr-1 size-4" />
                    盖到本页中央
                  </Button>
                  <Button onClick={exportPdf} disabled={busy || placements.length === 0}>
                    {busy ? <Loader2 className="mr-1 size-4 animate-spin" /> : <FileDown className="mr-1 size-4" />}
                    导出已签 PDF
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    共放置 {placements.length} 处
                  </span>
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
      <FileDropOverlay show={dragging} target={dropTarget}>
        松开即可打开 PDF
      </FileDropOverlay>
    </div>
  )
}
