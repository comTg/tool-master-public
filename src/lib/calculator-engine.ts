/**
 * 科学计算器表达式引擎
 * 支持四则运算、括号、乘方、阶乘、百分号、隐式乘法、
 * 三角/反三角/双曲函数、对数、组合数等常用科学计算函数。
 */

export type AngleMode = "deg" | "rad"

type TokenType = "num" | "ident" | "op" | "lparen" | "rparen" | "comma"

interface Token {
  type: TokenType
  value: string
}

const IDENT_START = /[a-zA-Zπ_]/
const IDENT_PART = /[a-zA-Z0-9π_]/

export function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const n = input.length

  while (i < n) {
    const c = input[i]
    if (c === " " || c === "\t") {
      i++
      continue
    }

    if ((c >= "0" && c <= "9") || c === ".") {
      let j = i
      let seenDot = false
      let seenExp = false
      while (j < n) {
        const cj = input[j]
        if (cj >= "0" && cj <= "9") {
          j++
          continue
        }
        if (cj === "." && !seenDot) {
          seenDot = true
          j++
          continue
        }
        if ((cj === "e" || cj === "E") && !seenExp && j > i) {
          const nextCh = input[j + 1]
          if ((nextCh >= "0" && nextCh <= "9") || nextCh === "+" || nextCh === "-") {
            seenExp = true
            j += 2
            continue
          }
          break
        }
        break
      }
      const raw = input.slice(i, j)
      if (raw === "." || raw === "") throw new Error(`无效的数字: ${raw || c}`)
      tokens.push({ type: "num", value: raw })
      i = j
      continue
    }

    if (IDENT_START.test(c)) {
      let j = i + 1
      while (j < n && IDENT_PART.test(input[j])) j++
      tokens.push({ type: "ident", value: input.slice(i, j) })
      i = j
      continue
    }

    if (c === "(") {
      tokens.push({ type: "lparen", value: c })
      i++
      continue
    }
    if (c === ")") {
      tokens.push({ type: "rparen", value: c })
      i++
      continue
    }
    if (c === ",") {
      tokens.push({ type: "comma", value: c })
      i++
      continue
    }
    if ("+-*/^!%".includes(c)) {
      tokens.push({ type: "op", value: c })
      i++
      continue
    }

    throw new Error(`无法识别的字符: "${c}"`)
  }

  return tokens
}

function factorial(n: number): number {
  if (!Number.isFinite(n) || n < 0) throw new Error("阶乘参数必须为非负数")
  if (Math.abs(n - Math.round(n)) > 1e-9) throw new Error("阶乘仅支持整数")
  const r = Math.round(n)
  if (r > 170) return Infinity
  let result = 1
  for (let i = 2; i <= r; i++) result *= i
  return result
}

function gcd(a: number, b: number): number {
  a = Math.abs(Math.round(a))
  b = Math.abs(Math.round(b))
  while (b) {
    ;[a, b] = [b, a % b]
  }
  return a
}

function nPr(n: number, r: number): number {
  n = Math.round(n)
  r = Math.round(r)
  if (r < 0 || n < 0 || r > n) throw new Error("排列数参数无效")
  let result = 1
  for (let i = 0; i < r; i++) result *= n - i
  return result
}

function nCr(n: number, r: number): number {
  return nPr(n, r) / factorial(r)
}

export const FUNCTION_NAMES = [
  "sin", "cos", "tan", "asin", "acos", "atan",
  "sinh", "cosh", "tanh", "asinh", "acosh", "atanh",
  "ln", "log", "log2", "logb", "sqrt", "cbrt", "root",
  "exp", "abs", "floor", "ceil", "round", "sign",
  "fact", "ncr", "npr", "gcd", "lcm", "mod", "max", "min",
]

function callFunction(name: string, args: number[], angleMode: AngleMode): number {
  const toRad = (x: number) => (angleMode === "deg" ? (x * Math.PI) / 180 : x)
  const fromRad = (x: number) => (angleMode === "deg" ? (x * 180) / Math.PI : x)
  const a = args[0]
  const b = args[1]

  switch (name) {
    case "sin": return Math.sin(toRad(a))
    case "cos": return Math.cos(toRad(a))
    case "tan": return Math.tan(toRad(a))
    case "asin": return fromRad(Math.asin(a))
    case "acos": return fromRad(Math.acos(a))
    case "atan": return fromRad(Math.atan(a))
    case "sinh": return Math.sinh(a)
    case "cosh": return Math.cosh(a)
    case "tanh": return Math.tanh(a)
    case "asinh": return Math.asinh(a)
    case "acosh": return Math.acosh(a)
    case "atanh": return Math.atanh(a)
    case "ln": return Math.log(a)
    case "log": return Math.log10(a)
    case "log2": return Math.log2(a)
    case "logb":
      if (b === undefined) throw new Error("logb 需要两个参数: logb(底数, 真数)")
      return Math.log(b) / Math.log(a)
    case "sqrt": return Math.sqrt(a)
    case "cbrt": return Math.cbrt(a)
    case "root":
      if (b === undefined) throw new Error("root 需要两个参数: root(被开方数, 次数)")
      return Math.pow(a, 1 / b)
    case "exp": return Math.exp(a)
    case "abs": return Math.abs(a)
    case "floor": return Math.floor(a)
    case "ceil": return Math.ceil(a)
    case "round": return Math.round(a)
    case "sign": return Math.sign(a)
    case "fact": return factorial(a)
    case "ncr":
      if (b === undefined) throw new Error("ncr 需要两个参数: ncr(n, r)")
      return nCr(a, b)
    case "npr":
      if (b === undefined) throw new Error("npr 需要两个参数: npr(n, r)")
      return nPr(a, b)
    case "gcd":
      if (b === undefined) throw new Error("gcd 需要两个参数: gcd(a, b)")
      return gcd(a, b)
    case "lcm":
      if (b === undefined) throw new Error("lcm 需要两个参数: lcm(a, b)")
      return Math.abs(a * b) / gcd(a, b)
    case "mod":
      if (b === undefined) throw new Error("mod 需要两个参数: mod(a, b)")
      return a % b
    case "max": return Math.max(...args)
    case "min": return Math.min(...args)
    default:
      throw new Error(`未知函数: ${name}`)
  }
}

function getConstant(name: string, ans: number): number {
  switch (name) {
    case "pi":
    case "π": return Math.PI
    case "e": return Math.E
    case "phi": return (1 + Math.sqrt(5)) / 2
    case "ans": return ans
    default:
      throw new Error(`未知常量或函数: ${name}`)
  }
}

class Parser {
  private pos = 0
  constructor(
    private tokens: Token[],
    private angleMode: AngleMode,
    private ans: number
  ) {}

  parse(): number {
    if (this.tokens.length === 0) throw new Error("请输入表达式")
    const value = this.parseExpr()
    if (this.pos < this.tokens.length) {
      throw new Error(`表达式语法错误，位置：${this.peek()?.value ?? ""}`)
    }
    return value
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos]
  }

  private next(): Token {
    return this.tokens[this.pos++]
  }

  private parseExpr(): number {
    let left = this.parseTerm()
    while (this.peek()?.type === "op" && (this.peek()!.value === "+" || this.peek()!.value === "-")) {
      const op = this.next().value
      const right = this.parseTerm()
      left = op === "+" ? left + right : left - right
    }
    return left
  }

  private canStartImplicitFactor(): boolean {
    const t = this.peek()
    if (!t) return false
    return t.type === "num" || t.type === "ident" || t.type === "lparen"
  }

  private parseTerm(): number {
    let left = this.parseUnary()
    while (true) {
      const t = this.peek()
      if (t?.type === "op" && (t.value === "*" || t.value === "/")) {
        const op = this.next().value
        const right = this.parseUnary()
        left = op === "*" ? left * right : left / right
      } else if (this.canStartImplicitFactor()) {
        const right = this.parseUnary()
        left = left * right
      } else {
        break
      }
    }
    return left
  }

  private parseUnary(): number {
    const t = this.peek()
    if (t?.type === "op" && (t.value === "-" || t.value === "+")) {
      const op = this.next().value
      const val = this.parseUnary()
      return op === "-" ? -val : val
    }
    return this.parsePower()
  }

  private parsePower(): number {
    const base = this.parsePostfix()
    if (this.peek()?.type === "op" && this.peek()!.value === "^") {
      this.next()
      const exp = this.parseUnary()
      return Math.pow(base, exp)
    }
    return base
  }

  private parsePostfix(): number {
    let val = this.parsePrimary()
    while (this.peek()?.type === "op" && (this.peek()!.value === "!" || this.peek()!.value === "%")) {
      const op = this.next().value
      val = op === "!" ? factorial(val) : val / 100
    }
    return val
  }

  private parsePrimary(): number {
    const t = this.peek()
    if (!t) throw new Error("表达式不完整")

    if (t.type === "num") {
      this.next()
      return parseFloat(t.value)
    }

    if (t.type === "lparen") {
      this.next()
      const val = this.parseExpr()
      if (this.peek()?.type !== "rparen") throw new Error("括号不匹配")
      this.next()
      return val
    }

    if (t.type === "ident") {
      this.next()
      const name = t.value.toLowerCase()
      if (this.peek()?.type === "lparen") {
        this.next()
        const args = [this.parseExpr()]
        while (this.peek()?.type === "comma") {
          this.next()
          args.push(this.parseExpr())
        }
        if (this.peek()?.type !== "rparen") throw new Error("括号不匹配")
        this.next()
        return callFunction(name, args, this.angleMode)
      }
      return getConstant(name, this.ans)
    }

    throw new Error(`表达式语法错误，位置：${t.value}`)
  }
}

function autoBalanceParens(input: string): string {
  let open = 0
  for (const ch of input) {
    if (ch === "(") open++
    else if (ch === ")") open--
  }
  if (open > 0) return input + ")".repeat(open)
  return input
}

export function evaluate(rawExpr: string, angleMode: AngleMode, ans: number): number {
  const trimmed = rawExpr.trim()
  if (!trimmed) throw new Error("请输入表达式")
  const balanced = autoBalanceParens(trimmed)
  const tokens = tokenize(balanced)
  const parser = new Parser(tokens, angleMode, ans)
  const result = parser.parse()
  if (Number.isNaN(result)) throw new Error("结果不是有效数字")
  return result
}

export function formatNumber(n: number): string {
  if (Number.isNaN(n)) return "NaN"
  if (!Number.isFinite(n)) return n > 0 ? "∞" : "-∞"
  if (Object.is(n, -0)) n = 0
  const abs = Math.abs(n)
  if (abs !== 0 && (abs < 1e-9 || abs >= 1e15)) {
    return n.toExponential(8).replace(/\.?0+e/, "e").replace("e+", "e+")
  }
  const rounded = parseFloat(n.toPrecision(12))
  return rounded.toString()
}
