"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Calculator, Copy, History, Info, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { evaluate, formatNumber, type AngleMode } from "@/lib/calculator-engine"
import { useWindowContext } from "@/components/workspace/WindowContext"

interface HistoryItem {
  expr: string
  result: string
  ts: number
}

const HISTORY_KEY = "sci-calculator-history"
const SETTINGS_KEY = "sci-calculator-settings"
const MAX_HISTORY = 50

const OPERATOR_KEYS: Record<string, boolean> = { "+": true, "-": true, "*": true, "/": true }
const PLAIN_KEYS = "0123456789.()!%^".split("")

interface BtnDef {
  key: string
  label: string
  sub?: string
  onClick: () => void
  variant: "num" | "op" | "fn" | "eq" | "special" | "active"
  span?: number
  title?: string
}

function CalcButton({ btn }: { btn: BtnDef }) {
  const base =
    "h-full w-full min-h-0 rounded-lg text-sm sm:text-[15px] font-medium transition-colors select-none flex items-center justify-center active:scale-95"
  const variantClass: Record<BtnDef["variant"], string> = {
    num: "bg-background border hover:bg-muted",
    op: "bg-muted/70 border hover:bg-muted font-semibold",
    fn: "bg-muted/40 border text-muted-foreground hover:bg-muted hover:text-foreground text-xs sm:text-sm",
    eq: "bg-primary text-primary-foreground hover:bg-primary/90 font-semibold",
    special: "bg-background border text-destructive hover:bg-destructive/10",
    active: "bg-primary/15 border border-primary/40 text-primary text-xs sm:text-sm",
  }
  return (
    <button
      type="button"
      title={btn.title}
      onClick={btn.onClick}
      style={btn.span ? { gridColumn: `span ${btn.span} / span ${btn.span}` } : undefined}
      className={`${base} ${variantClass[btn.variant]}`}
    >
      {btn.label}
    </button>
  )
}

export default function ScientificCalculator() {
  const [expr, setExpr] = useState("")
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ans, setAns] = useState<number | null>(null)
  const [memory, setMemory] = useState(0)
  const [angleMode, setAngleMode] = useState<AngleMode>("deg")
  const [isSecond, setIsSecond] = useState(false)
  const [justEvaluated, setJustEvaluated] = useState(false)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [mounted, setMounted] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  // 工作台里可能同时开多个组件模式工具。仅在本窗口为激活窗口时才接管全局键盘，
  // 避免多实例互相串键。独立路由下 isActive 默认为 true，行为不变。
  const { isActive } = useWindowContext()

  // 读取本地存储
  useEffect(() => {
    setMounted(true)
    try {
      const savedHistory = localStorage.getItem(HISTORY_KEY)
      if (savedHistory) {
        const parsed = JSON.parse(savedHistory) as HistoryItem[]
        if (Array.isArray(parsed)) setHistory(parsed)
      }
      const savedSettings = localStorage.getItem(SETTINGS_KEY)
      if (savedSettings) {
        const s = JSON.parse(savedSettings) as { angleMode?: AngleMode }
        if (s.angleMode === "deg" || s.angleMode === "rad") setAngleMode(s.angleMode)
      }
    } catch {
      /* 忽略解析错误 */
    }
  }, [])

  useEffect(() => {
    if (!mounted) return
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history))
    } catch {
      /* 存储不可用时静默忽略 */
    }
  }, [history, mounted])

  useEffect(() => {
    if (!mounted) return
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ angleMode }))
    } catch {
      /* 存储不可用时静默忽略 */
    }
  }, [angleMode, mounted])

  // 实时预览计算结果
  useEffect(() => {
    if (!expr.trim()) {
      setPreview(null)
      return
    }
    try {
      const val = evaluate(expr, angleMode, ans ?? 0)
      setPreview(formatNumber(val))
    } catch {
      setPreview(null)
    }
  }, [expr, angleMode, ans])

  const focusInput = useCallback((pos: number) => {
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(pos, pos)
    })
  }, [])

  const handleInsert = useCallback(
    (token: string, opts: { continueFromResult?: boolean } = {}) => {
      setError(null)
      let base = expr
      let start = inputRef.current?.selectionStart ?? expr.length
      let end = inputRef.current?.selectionEnd ?? expr.length

      if (justEvaluated) {
        if (opts.continueFromResult) {
          start = expr.length
          end = expr.length
        } else {
          base = ""
          start = 0
          end = 0
        }
        setJustEvaluated(false)
      }

      const newVal = base.slice(0, start) + token + base.slice(end)
      setExpr(newVal)
      focusInput(start + token.length)
    },
    [expr, justEvaluated, focusInput]
  )

  const handleClear = useCallback(() => {
    setExpr("")
    setError(null)
    setPreview(null)
    setJustEvaluated(false)
    focusInput(0)
  }, [focusInput])

  const handleBackspace = useCallback(() => {
    setError(null)
    setJustEvaluated(false)
    const el = inputRef.current
    const start = el?.selectionStart ?? expr.length
    const end = el?.selectionEnd ?? expr.length
    if (start === end) {
      if (start === 0) return
      setExpr(expr.slice(0, start - 1) + expr.slice(end))
      focusInput(start - 1)
    } else {
      setExpr(expr.slice(0, start) + expr.slice(end))
      focusInput(start)
    }
  }, [expr, focusInput])

  const toggleSign = useCallback(() => {
    if (!expr) return
    setJustEvaluated(false)
    if (expr.startsWith("-(") && expr.endsWith(")")) {
      setExpr(expr.slice(2, -1))
    } else {
      setExpr(`-(${expr})`)
    }
  }, [expr])

  const handleEquals = useCallback(() => {
    if (!expr.trim()) return
    try {
      const val = evaluate(expr, angleMode, ans ?? 0)
      const resStr = formatNumber(val)
      setHistory((prev) => [{ expr, result: resStr, ts: Date.now() }, ...prev].slice(0, MAX_HISTORY))
      setAns(val)
      setExpr(resStr)
      setPreview(null)
      setError(null)
      setJustEvaluated(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : "计算出错")
    }
  }, [expr, angleMode, ans])

  const withCurrentValue = useCallback(
    (fn: (val: number) => void) => () => {
      if (!expr.trim()) return
      try {
        const val = evaluate(expr, angleMode, ans ?? 0)
        fn(val)
      } catch (e) {
        setError(e instanceof Error ? e.message : "计算出错")
      }
    },
    [expr, angleMode, ans]
  )

  const handleMR = useCallback(() => {
    if (!Number.isFinite(memory)) return
    handleInsert(formatNumber(memory))
  }, [memory, handleInsert])

  const handleCopy = useCallback(() => {
    if (ans === null) return
    navigator.clipboard.writeText(formatNumber(ans)).then(() => {
      toast.success("结果已复制")
    })
  }, [ans])

  const loadHistory = useCallback((item: HistoryItem) => {
    setExpr(item.expr)
    setError(null)
    setJustEvaluated(false)
    focusInput(item.expr.length)
  }, [focusInput])

  const clearHistory = useCallback(() => {
    setHistory([])
  }, [])

  // 键盘直接输入：数字、运算符、括号等键与对应按钮行为保持一致
  useEffect(() => {
    if (!isActive) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && target !== inputRef.current && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return

      if (e.key === "Enter" || e.key === "=") {
        e.preventDefault()
        handleEquals()
      } else if (e.key === "Backspace") {
        e.preventDefault()
        handleBackspace()
      } else if (e.key === "Escape") {
        e.preventDefault()
        handleClear()
      } else if (e.key in OPERATOR_KEYS) {
        e.preventDefault()
        handleInsert(e.key, { continueFromResult: true })
      } else if (PLAIN_KEYS.includes(e.key)) {
        e.preventDefault()
        handleInsert(e.key)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, handleEquals, handleBackspace, handleClear, handleInsert])

  const trigRow: BtnDef[] = useMemo(() => {
    if (isSecond) {
      return [
        { key: "asin", label: "sin⁻¹", onClick: () => handleInsert("asin("), variant: "fn" },
        { key: "acos", label: "cos⁻¹", onClick: () => handleInsert("acos("), variant: "fn" },
        { key: "atan", label: "tan⁻¹", onClick: () => handleInsert("atan("), variant: "fn" },
        { key: "10x", label: "10ˣ", onClick: () => handleInsert("10^("), variant: "fn" },
        { key: "ex", label: "eˣ", onClick: () => handleInsert("exp("), variant: "fn" },
      ]
    }
    return [
      { key: "sin", label: "sin", onClick: () => handleInsert("sin("), variant: "fn" },
      { key: "cos", label: "cos", onClick: () => handleInsert("cos("), variant: "fn" },
      { key: "tan", label: "tan", onClick: () => handleInsert("tan("), variant: "fn" },
      { key: "log", label: "log", onClick: () => handleInsert("log("), variant: "fn", title: "以10为底的对数" },
      { key: "ln", label: "ln", onClick: () => handleInsert("ln("), variant: "fn", title: "自然对数" },
    ]
  }, [isSecond, handleInsert])

  const rows: BtnDef[][] = useMemo(
    () => [
      [
        { key: "mc", label: "MC", onClick: () => setMemory(0), variant: "fn", title: "清除内存" },
        { key: "mr", label: "MR", onClick: handleMR, variant: "fn", title: "调用内存" },
        { key: "m+", label: "M+", onClick: withCurrentValue((v) => setMemory((m) => m + v)), variant: "fn", title: "加到内存" },
        { key: "m-", label: "M-", onClick: withCurrentValue((v) => setMemory((m) => m - v)), variant: "fn", title: "从内存减去" },
        { key: "ms", label: "MS", onClick: withCurrentValue((v) => setMemory(v)), variant: "fn", title: "存入内存" },
      ],
      [
        { key: "2nd", label: "2nd", onClick: () => setIsSecond((s) => !s), variant: isSecond ? "active" : "fn" },
        {
          key: "mode",
          label: angleMode === "deg" ? "DEG" : "RAD",
          onClick: () => setAngleMode((m) => (m === "deg" ? "rad" : "deg")),
          variant: "active",
          title: "切换角度制/弧度制",
        },
        { key: "lparen", label: "(", onClick: () => handleInsert("("), variant: "op" },
        { key: "rparen", label: ")", onClick: () => handleInsert(")"), variant: "op" },
        { key: "ac", label: "AC", onClick: handleClear, variant: "special" },
      ],
      [
        { key: "sq", label: "x²", onClick: () => handleInsert("^2"), variant: "fn" },
        { key: "cube", label: "x³", onClick: () => handleInsert("^3"), variant: "fn" },
        { key: "pow", label: "xʸ", onClick: () => handleInsert("^"), variant: "fn" },
        { key: "sqrt", label: "√", onClick: () => handleInsert("sqrt("), variant: "fn" },
        { key: "cbrt", label: "∛", onClick: () => handleInsert("cbrt("), variant: "fn" },
      ],
      trigRow,
      [
        { key: "inv", label: "1/x", onClick: () => handleInsert("1/("), variant: "fn" },
        { key: "fact", label: "x!", onClick: () => handleInsert("!"), variant: "fn" },
        { key: "pi", label: "π", onClick: () => handleInsert("π"), variant: "fn" },
        { key: "econst", label: "e", onClick: () => handleInsert("e"), variant: "fn" },
        { key: "ans", label: "Ans", onClick: () => handleInsert("ans"), variant: "fn" },
      ],
      [
        { key: "7", label: "7", onClick: () => handleInsert("7"), variant: "num" },
        { key: "8", label: "8", onClick: () => handleInsert("8"), variant: "num" },
        { key: "9", label: "9", onClick: () => handleInsert("9"), variant: "num" },
        { key: "div", label: "÷", onClick: () => handleInsert("/", { continueFromResult: true }), variant: "op" },
        { key: "back", label: "⌫", onClick: handleBackspace, variant: "special" },
      ],
      [
        { key: "4", label: "4", onClick: () => handleInsert("4"), variant: "num" },
        { key: "5", label: "5", onClick: () => handleInsert("5"), variant: "num" },
        { key: "6", label: "6", onClick: () => handleInsert("6"), variant: "num" },
        { key: "mul", label: "×", onClick: () => handleInsert("*", { continueFromResult: true }), variant: "op" },
        { key: "percent", label: "%", onClick: () => handleInsert("%"), variant: "op" },
      ],
      [
        { key: "1", label: "1", onClick: () => handleInsert("1"), variant: "num" },
        { key: "2", label: "2", onClick: () => handleInsert("2"), variant: "num" },
        { key: "3", label: "3", onClick: () => handleInsert("3"), variant: "num" },
        { key: "sub", label: "−", onClick: () => handleInsert("-", { continueFromResult: true }), variant: "op" },
        { key: "sign", label: "+/-", onClick: toggleSign, variant: "op" },
      ],
      [
        { key: "0", label: "0", onClick: () => handleInsert("0"), variant: "num", span: 2 },
        { key: "dot", label: ".", onClick: () => handleInsert("."), variant: "num" },
        { key: "eq", label: "=", onClick: handleEquals, variant: "eq" },
        { key: "add", label: "+", onClick: () => handleInsert("+", { continueFromResult: true }), variant: "op" },
      ],
    ],
    [angleMode, isSecond, trigRow, handleInsert, handleMR, withCurrentValue, handleClear, handleBackspace, toggleSign, handleEquals]
  )

  return (
    <div className="h-full min-h-0 flex flex-col p-2 sm:p-4 md:p-6 gap-2 sm:gap-3 max-w-5xl mx-auto w-full">
      <div className="shrink-0 flex items-center justify-center gap-2">
        <Calculator className="w-5 h-5 sm:w-6 sm:h-6" />
        <h1 className="text-lg sm:text-2xl font-bold">科学计算器</h1>
        <span className="hidden md:inline text-xs text-muted-foreground font-normal ml-1">
          三角函数 / 对数 / 幂运算 / 阶乘 / 组合数
        </span>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-2 sm:gap-4">
        <Card className="h-full min-h-0 p-2 sm:p-3 flex flex-col gap-2 sm:gap-3">
          <div className="shrink-0 rounded-lg border bg-muted/30 p-2 sm:p-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-1 h-4">
              <span>
                {angleMode.toUpperCase()}
                {memory !== 0 && " M"}
              </span>
              <div className="flex items-center gap-2">
                {ans !== null && <span>Ans = {formatNumber(ans)}</span>}
                <button
                  type="button"
                  onClick={handleCopy}
                  disabled={ans === null}
                  title="复制结果"
                  className="disabled:opacity-30 hover:text-foreground"
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>
            <input
              ref={inputRef}
              value={expr}
              onChange={(e) => {
                setExpr(e.target.value)
                setError(null)
                setJustEvaluated(false)
              }}
              placeholder="0"
              spellCheck={false}
              autoComplete="off"
              className="w-full bg-transparent text-right text-xl sm:text-3xl font-mono outline-none tabular-nums"
            />
            <div className="text-right text-xs sm:text-sm h-4 sm:h-5 mt-0.5 font-mono">
              {error ? (
                <span className="text-destructive">{error}</span>
              ) : preview !== null && preview !== expr ? (
                <span className="text-muted-foreground">= {preview}</span>
              ) : (
                " "
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 grid grid-cols-5 grid-rows-[repeat(9,minmax(0,1fr))] gap-1 sm:gap-1.5">
            {rows.flat().map((btn) => (
              <CalcButton key={btn.key} btn={btn} />
            ))}
          </div>
        </Card>

        <Card className="h-full min-h-0 p-3 flex flex-col gap-2 max-h-40 lg:max-h-none">
          <div className="shrink-0 flex items-center justify-between">
            <h2 className="font-semibold text-sm flex items-center gap-1.5">
              <History size={15} />
              历史记录
            </h2>
            <Button variant="ghost" size="sm" onClick={clearHistory} disabled={history.length === 0}>
              <Trash2 size={14} />
              清空
            </Button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1">
            {!mounted || history.length === 0 ? (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                暂无历史记录
              </div>
            ) : (
              history.map((h, i) => (
                <button
                  key={h.ts + "-" + i}
                  onClick={() => loadHistory(h)}
                  className="text-left rounded-md px-2 py-1.5 hover:bg-muted transition-colors shrink-0"
                >
                  <div className="text-xs text-muted-foreground truncate">{h.expr}</div>
                  <div className="font-mono font-medium text-sm">= {h.result}</div>
                </button>
              ))
            )}
          </div>
        </Card>
      </div>

      <details className="shrink-0 text-xs sm:text-sm text-muted-foreground border rounded-lg px-3 py-1.5 sm:px-4 sm:py-2">
        <summary className="cursor-pointer font-medium text-foreground select-none flex items-center gap-1.5">
          <Info size={14} />
          支持的输入与函数说明
        </summary>
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 leading-relaxed">
          <p>四则运算：<code>+ - * /</code>，乘方：<code>^</code>，阶乘：<code>5!</code>，百分号：<code>50%</code></p>
          <p>括号可自动补全缺失的右括号，支持隐式乘法，如 <code>2(3+4)</code>、<code>2π</code></p>
          <p>三角函数：sin cos tan asin acos atan（受 DEG/RAD 影响），双曲函数：sinh cosh tanh asinh acosh atanh</p>
          <p>对数：ln（自然对数）、log（以10为底）、log2、logb(底数, 真数)</p>
          <p>幂与根：sqrt cbrt root(x, n)，其他：exp abs floor ceil round sign</p>
          <p>组合数学：fact(n)、ncr(n, r)、npr(n, r)、gcd(a, b)、lcm(a, b)、mod(a, b)</p>
          <p>常量：pi (π)、e、phi（黄金分割比）、ans（上一次结果）</p>
          <p>键盘：Enter 计算，Esc 清空，可直接在输入框中打字编辑表达式</p>
        </div>
      </details>
    </div>
  )
}
