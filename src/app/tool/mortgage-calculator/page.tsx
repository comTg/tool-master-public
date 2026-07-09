"use client"

import { useMemo, useState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Landmark, Info, TrendingDown, Wallet } from "lucide-react"
import {
  calcMortgage,
  combineResults,
  formatMoney,
  type MortgageResult,
  type RepaymentMethod,
} from "@/lib/mortgage"

type LoanType = "commercial" | "fund" | "combo"

const YEAR_PRESETS = [5, 10, 15, 20, 25, 30]

// 便于解析：把输入字符串转为非负数字，非法时返回 0
function toNum(v: string): number {
  const n = Number.parseFloat(v)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

interface FieldProps {
  label: string
  value: string
  onChange: (v: string) => void
  unit?: string
  step?: string
  placeholder?: string
}

function NumberField({ label, value, onChange, unit, step, placeholder }: FieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label className="text-muted-foreground">{label}</Label>
      <div className="relative">
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          step={step}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={unit ? "pr-12" : undefined}
        />
        {unit && (
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
            {unit}
          </span>
        )}
      </div>
    </div>
  )
}

function StatCard({
  label,
  value,
  unit = "元",
  highlight = false,
  hint,
}: {
  label: string
  value: string
  unit?: string
  highlight?: boolean
  hint?: string
}) {
  return (
    <div
      className={`rounded-lg border p-3 sm:p-4 ${
        highlight ? "bg-primary/10 border-primary/40" : "bg-muted/30"
      }`}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={`mt-1 font-mono font-semibold tabular-nums ${
          highlight ? "text-primary text-xl sm:text-2xl" : "text-base sm:text-lg"
        }`}
      >
        {value}
        <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span>
      </div>
      {hint && <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  )
}

export default function MortgageCalculator() {
  const [loanType, setLoanType] = useState<LoanType>("commercial")
  const [method, setMethod] = useState<RepaymentMethod>("equal-installment")

  // 商业贷款
  const [commAmount, setCommAmount] = useState("100")
  const [commRate, setCommRate] = useState("3.1")
  // 公积金贷款
  const [fundAmount, setFundAmount] = useState("60")
  const [fundRate, setFundRate] = useState("2.85")
  // 共用年限
  const [years, setYears] = useState("30")

  const [showSchedule, setShowSchedule] = useState(false)

  const yearsNum = toNum(years)

  const result = useMemo<MortgageResult | null>(() => {
    if (yearsNum <= 0) return null
    const parts: MortgageResult[] = []

    if (loanType === "commercial" || loanType === "combo") {
      const p = toNum(commAmount) * 10000
      if (p > 0) parts.push(calcMortgage(p, toNum(commRate), yearsNum, method))
    }
    if (loanType === "fund" || loanType === "combo") {
      const p = toNum(fundAmount) * 10000
      if (p > 0) parts.push(calcMortgage(p, toNum(fundRate), yearsNum, method))
    }

    if (parts.length === 0) return null
    return parts.length === 1 ? parts[0] : combineResults(parts[0], parts[1])
  }, [loanType, method, commAmount, commRate, fundAmount, fundRate, yearsNum])

  const isEqualPrincipal = method === "equal-principal"

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="flex flex-col p-2 sm:p-4 md:p-6 gap-3 sm:gap-4 max-w-6xl mx-auto w-full">
        <div className="shrink-0 flex items-center justify-center gap-2">
          <Landmark className="w-5 h-5 sm:w-6 sm:h-6" />
          <h1 className="text-lg sm:text-2xl font-bold">房贷计算器</h1>
          <span className="hidden md:inline text-xs text-muted-foreground font-normal ml-1">
            商业 / 公积金 / 组合贷款，等额本息与等额本金
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,360px)_1fr] gap-3 sm:gap-4">
          {/* 输入区 */}
          <Card className="p-4 sm:p-5 gap-4">
            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground">贷款类型</Label>
              <Tabs value={loanType} onValueChange={(v) => setLoanType(v as LoanType)}>
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="commercial">商业贷款</TabsTrigger>
                  <TabsTrigger value="fund">公积金</TabsTrigger>
                  <TabsTrigger value="combo">组合贷款</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground">还款方式</Label>
              <Tabs value={method} onValueChange={(v) => setMethod(v as RepaymentMethod)}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="equal-installment">等额本息</TabsTrigger>
                  <TabsTrigger value="equal-principal">等额本金</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {(loanType === "commercial" || loanType === "combo") && (
              <div className="grid grid-cols-2 gap-3">
                <NumberField
                  label={loanType === "combo" ? "商业贷款额" : "贷款金额"}
                  value={commAmount}
                  onChange={setCommAmount}
                  unit="万元"
                  step="1"
                />
                <NumberField
                  label="商业年利率"
                  value={commRate}
                  onChange={setCommRate}
                  unit="%"
                  step="0.01"
                />
              </div>
            )}

            {(loanType === "fund" || loanType === "combo") && (
              <div className="grid grid-cols-2 gap-3">
                <NumberField
                  label={loanType === "combo" ? "公积金贷款额" : "贷款金额"}
                  value={fundAmount}
                  onChange={setFundAmount}
                  unit="万元"
                  step="1"
                />
                <NumberField
                  label="公积金年利率"
                  value={fundRate}
                  onChange={setFundRate}
                  unit="%"
                  step="0.01"
                />
              </div>
            )}

            <div className="flex flex-col gap-2">
              <NumberField label="贷款年限" value={years} onChange={setYears} unit="年" step="1" />
              <div className="flex flex-wrap gap-1.5">
                {YEAR_PRESETS.map((y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => setYears(String(y))}
                    className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                      yearsNum === y
                        ? "bg-primary/15 border-primary/40 text-primary"
                        : "hover:bg-muted"
                    }`}
                  >
                    {y}年
                  </button>
                ))}
              </div>
            </div>
          </Card>

          {/* 结果区 */}
          <Card className="p-4 sm:p-5 gap-4">
            {result ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <StatCard
                    label={isEqualPrincipal ? "首月月供" : "每月月供"}
                    value={formatMoney(result.monthlyPayment)}
                    highlight
                    hint={
                      isEqualPrincipal
                        ? `每月递减 ${formatMoney(result.monthlyDecrease)} 元`
                        : undefined
                    }
                  />
                  {isEqualPrincipal ? (
                    <StatCard label="末月月供" value={formatMoney(result.lastMonthlyPayment)} />
                  ) : (
                    <StatCard label="还款月数" value={String(result.months)} unit="期" />
                  )}
                  <StatCard label="贷款总额" value={formatMoney(result.principal)} />
                  <StatCard label="支付利息总额" value={formatMoney(result.totalInterest)} />
                </div>

                <div className="rounded-lg border bg-muted/30 p-3 sm:p-4 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Wallet size={16} />
                    还款总额（本金 + 利息）
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-base sm:text-lg">
                    {formatMoney(result.totalPayment)}
                    <span className="ml-1 text-xs font-normal text-muted-foreground">元</span>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <h2 className="font-semibold text-sm flex items-center gap-1.5">
                    <TrendingDown size={15} />
                    还款计划明细
                    <span className="text-xs font-normal text-muted-foreground">
                      （共 {result.months} 期）
                    </span>
                  </h2>
                  <Button variant="outline" size="sm" onClick={() => setShowSchedule((s) => !s)}>
                    {showSchedule ? "收起" : "展开"}
                  </Button>
                </div>

                {showSchedule && (
                  <div className="rounded-lg border overflow-hidden">
                    <div className="max-h-[420px] overflow-y-auto">
                      <table className="w-full text-xs sm:text-sm tabular-nums">
                        <thead className="sticky top-0 bg-muted z-10">
                          <tr className="text-muted-foreground">
                            <th className="px-2 py-2 text-left font-medium">期数</th>
                            <th className="px-2 py-2 text-right font-medium">月供</th>
                            <th className="px-2 py-2 text-right font-medium">本金</th>
                            <th className="px-2 py-2 text-right font-medium">利息</th>
                            <th className="px-2 py-2 text-right font-medium">剩余本金</th>
                          </tr>
                        </thead>
                        <tbody>
                          {result.schedule.map((row) => (
                            <tr key={row.period} className="border-t hover:bg-muted/40">
                              <td className="px-2 py-1.5 text-left text-muted-foreground">
                                {row.period}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {formatMoney(row.payment)}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {formatMoney(row.principal)}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {formatMoney(row.interest)}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono text-muted-foreground">
                                {formatMoney(row.remaining)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">
                请输入贷款金额与年限
              </div>
            )}
          </Card>
        </div>

        <details className="shrink-0 text-xs sm:text-sm text-muted-foreground border rounded-lg px-3 py-1.5 sm:px-4 sm:py-2">
          <summary className="cursor-pointer font-medium text-foreground select-none flex items-center gap-1.5">
            <Info size={14} />
            计算说明
          </summary>
          <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 leading-relaxed">
            <p>
              <b>等额本息</b>：每月还款额固定，前期利息占比高、本金占比低，总利息相对更多。
            </p>
            <p>
              <b>等额本金</b>：每月偿还本金固定，月供逐月递减，总利息相对更少但前期还款压力大。
            </p>
            <p>
              <b>组合贷款</b>：商业贷款与公积金贷款分别按各自利率计算后合并，两者年限相同。
            </p>
            <p>利率为年利率，计算时按月利率 = 年利率 ÷ 12 折算，结果仅供参考，以银行实际审批为准。</p>
          </div>
        </details>
      </div>
    </div>
  )
}
