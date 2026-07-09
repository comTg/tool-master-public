// 房贷计算引擎：支持等额本息 / 等额本金两种还款方式，
// 以及商业贷款 / 公积金贷款 / 组合贷款（两笔贷款合并）。
// 所有金额以「元」为单位参与计算，展示层负责万元与元的换算。

export type RepaymentMethod = "equal-installment" | "equal-principal"
// equal-installment = 等额本息，equal-principal = 等额本金

export interface ScheduleRow {
  period: number // 期数（第几个月）
  payment: number // 当期月供
  principal: number // 当期偿还本金
  interest: number // 当期偿还利息
  remaining: number // 偿还后剩余本金
}

export interface MortgageResult {
  principal: number // 贷款本金（元）
  months: number // 还款总期数
  monthlyPayment: number // 等额本息：每月月供；等额本金：首月月供
  lastMonthlyPayment: number // 末月月供（等额本息与首月相同）
  monthlyDecrease: number // 等额本金每月递减额（等额本息为 0）
  totalPayment: number // 还款总额（本金 + 利息）
  totalInterest: number // 支付利息总额
  schedule: ScheduleRow[] // 逐月还款计划
}

// 保留两位小数，规避浮点误差累积
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * 计算单笔贷款。
 * @param principal 贷款本金（元）
 * @param annualRatePct 年利率（百分数，如 3.1 表示 3.1%）
 * @param years 贷款年限（年）
 * @param method 还款方式
 */
export function calcMortgage(
  principal: number,
  annualRatePct: number,
  years: number,
  method: RepaymentMethod
): MortgageResult {
  const months = Math.round(years * 12)
  const monthlyRate = annualRatePct / 100 / 12

  const schedule: ScheduleRow[] = []
  let remaining = principal
  let totalPayment = 0

  if (method === "equal-installment") {
    // 等额本息：每月月供固定
    let monthly: number
    if (monthlyRate === 0) {
      monthly = principal / months
    } else {
      const pow = Math.pow(1 + monthlyRate, months)
      monthly = (principal * monthlyRate * pow) / (pow - 1)
    }

    for (let k = 1; k <= months; k++) {
      const interest = remaining * monthlyRate
      let principalPart = monthly - interest
      let payment = monthly
      if (k === months) {
        // 末期：用剩余本金对齐，避免残留分角误差
        principalPart = remaining
        payment = principalPart + interest
      }
      remaining = k === months ? 0 : remaining - principalPart
      schedule.push({
        period: k,
        payment: round2(payment),
        principal: round2(principalPart),
        interest: round2(interest),
        remaining: round2(remaining),
      })
      totalPayment += payment
    }

    const monthlyPayment = round2(monthly)
    return {
      principal,
      months,
      monthlyPayment,
      lastMonthlyPayment: schedule[schedule.length - 1]?.payment ?? monthlyPayment,
      monthlyDecrease: 0,
      totalPayment: round2(totalPayment),
      totalInterest: round2(totalPayment - principal),
      schedule,
    }
  }

  // 等额本金：每月偿还本金固定，利息随剩余本金递减
  const monthlyPrincipal = principal / months
  for (let k = 1; k <= months; k++) {
    const interest = remaining * monthlyRate
    const principalPart = k === months ? remaining : monthlyPrincipal
    const payment = principalPart + interest
    remaining = k === months ? 0 : remaining - principalPart
    schedule.push({
      period: k,
      payment: round2(payment),
      principal: round2(principalPart),
      interest: round2(interest),
      remaining: round2(remaining),
    })
    totalPayment += payment
  }

  return {
    principal,
    months,
    monthlyPayment: schedule[0]?.payment ?? 0,
    lastMonthlyPayment: schedule[schedule.length - 1]?.payment ?? 0,
    monthlyDecrease: round2(monthlyPrincipal * monthlyRate),
    totalPayment: round2(totalPayment),
    totalInterest: round2(totalPayment - principal),
    schedule,
  }
}

/**
 * 合并两笔贷款结果（用于组合贷款，两笔贷款年限相同）。
 * 逐期相加得到组合还款计划。
 */
export function combineResults(a: MortgageResult, b: MortgageResult): MortgageResult {
  const months = Math.max(a.months, b.months)
  const schedule: ScheduleRow[] = []
  for (let k = 0; k < months; k++) {
    const ra = a.schedule[k]
    const rb = b.schedule[k]
    schedule.push({
      period: k + 1,
      payment: round2((ra?.payment ?? 0) + (rb?.payment ?? 0)),
      principal: round2((ra?.principal ?? 0) + (rb?.principal ?? 0)),
      interest: round2((ra?.interest ?? 0) + (rb?.interest ?? 0)),
      remaining: round2((ra?.remaining ?? 0) + (rb?.remaining ?? 0)),
    })
  }
  return {
    principal: a.principal + b.principal,
    months,
    monthlyPayment: round2(a.monthlyPayment + b.monthlyPayment),
    lastMonthlyPayment: round2(a.lastMonthlyPayment + b.lastMonthlyPayment),
    monthlyDecrease: round2(a.monthlyDecrease + b.monthlyDecrease),
    totalPayment: round2(a.totalPayment + b.totalPayment),
    totalInterest: round2(a.totalInterest + b.totalInterest),
    schedule,
  }
}

// 金额格式化：千分位 + 两位小数
export function formatMoney(n: number): string {
  if (!Number.isFinite(n)) return "—"
  return n.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}
