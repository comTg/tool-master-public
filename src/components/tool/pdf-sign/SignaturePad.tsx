"use client"
// 手写签名画板：指针事件 + 速度驱动的笔锋粗细。
//
// 两个必须注意的点：
//   1. `touch-action: none` 不能少。否则在手机上按住画布划一笔，浏览器会当成
//      页面滚动手势，笔画断断续续甚至完全画不出来。
//   2. canvas 的位图尺寸要按 devicePixelRatio 放大，否则在高分屏上线条是糊的；
//      而绘制坐标仍用 CSS 像素，靠 ctx.scale 桥接。

import { useCallback, useEffect, useRef, useState } from "react"
import { Eraser, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface Point {
  x: number
  y: number
  /** 该点处的线宽 */
  w: number
}

export interface SignaturePadHandle {
  toBlob: () => Promise<Blob | null>
  isEmpty: () => boolean
}

export function SignaturePad({
  color = "#0b1f3a",
  baseWidth = 3,
  className,
  onChange,
  onReady,
}: {
  color?: string
  /** 基础线宽（CSS 像素） */
  baseWidth?: number
  className?: string
  /** 笔画数变化时回调，用来驱动「保存」按钮的可用状态 */
  onChange?: (strokeCount: number) => void
  onReady?: (handle: SignaturePadHandle) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const strokesRef = useRef<Point[][]>([])
  const currentRef = useRef<Point[] | null>(null)
  const lastRef = useRef<{ x: number; y: number; t: number; w: number } | null>(null)
  const [strokeCount, setStrokeCount] = useState(0)

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext("2d")
    if (!canvas || !ctx) return
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr)
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.strokeStyle = color
    const all = currentRef.current ? [...strokesRef.current, currentRef.current] : strokesRef.current
    for (const stroke of all) {
      if (stroke.length === 1) {
        // 单点也要画出来，否则点一下盖个句号什么都没有
        ctx.beginPath()
        ctx.fillStyle = color
        ctx.arc(stroke[0].x, stroke[0].y, stroke[0].w / 2, 0, Math.PI * 2)
        ctx.fill()
        continue
      }
      for (let i = 1; i < stroke.length; i += 1) {
        const a = stroke[i - 1]
        const b = stroke[i]
        ctx.beginPath()
        ctx.lineWidth = b.w
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
    }
  }, [color])

  // 画布尺寸跟随容器，且按 dpr 放大位图
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      redraw()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [redraw])

  useEffect(() => {
    onReady?.({
      toBlob: async () => {
        const canvas = canvasRef.current
        if (!canvas) return null
        return new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/png"))
      },
      isEmpty: () => strokesRef.current.length === 0,
    })
  }, [onReady])

  const pointFrom = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const now = performance.now()
    const last = lastRef.current
    let width = baseWidth
    if (e.pressure > 0 && e.pressure !== 0.5) {
      // 触控笔给的是真实压感（鼠标恒为 0.5，要排除掉）
      width = baseWidth * (0.4 + e.pressure * 1.6)
    } else if (last) {
      // 没有压感就用速度模拟笔锋：写得快线条细，收笔顿一下自然变粗
      const dist = Math.hypot(x - last.x, y - last.y)
      const dt = Math.max(1, now - last.t)
      const speed = dist / dt
      const target = baseWidth * Math.max(0.45, Math.min(1.6, 1.5 - speed * 0.9))
      // 与上一点做平滑，避免线宽跳变出现"竹节"
      width = last.w * 0.6 + target * 0.4
    }
    lastRef.current = { x, y, t: now, w: width }
    return { x, y, w: width }
  }

  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    lastRef.current = null
    currentRef.current = [pointFrom(e)]
    redraw()
  }
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!currentRef.current) return
    currentRef.current.push(pointFrom(e))
    redraw()
  }
  const end = () => {
    if (!currentRef.current) return
    strokesRef.current = [...strokesRef.current, currentRef.current]
    currentRef.current = null
    lastRef.current = null
    setStrokeCount(strokesRef.current.length)
    onChange?.(strokesRef.current.length)
    redraw()
  }

  const undo = () => {
    strokesRef.current = strokesRef.current.slice(0, -1)
    setStrokeCount(strokesRef.current.length)
    onChange?.(strokesRef.current.length)
    redraw()
  }
  const clear = () => {
    strokesRef.current = []
    currentRef.current = null
    setStrokeCount(0)
    onChange?.(0)
    redraw()
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <canvas
        ref={canvasRef}
        // touch-none 是移动端能正常书写的前提，别删
        className="h-40 w-full cursor-crosshair touch-none rounded-md border border-dashed border-border bg-white sm:h-48"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
        onPointerCancel={end}
      />
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={undo} disabled={strokeCount === 0}>
          <Undo2 className="mr-1 size-3.5" />
          撤销一笔
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={clear} disabled={strokeCount === 0}>
          <Eraser className="mr-1 size-3.5" />
          清空
        </Button>
        <span className="text-xs text-muted-foreground">
          {strokeCount === 0 ? "在白色区域里签名" : `${strokeCount} 笔`}
        </span>
      </div>
    </div>
  )
}
