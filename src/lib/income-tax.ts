// 个人所得税（工资薪金 + 年终奖）计算的纯逻辑，延续 mortgage.ts 的中国本地化路线。
//
// 覆盖三件事：
//   1. **综合所得累计预扣预缴**：这是国内工资个税的实际扣法——按年累计算税，
//      再减去前几个月已扣的部分，所以同样的月薪在年初扣得少、年末扣得多（税率跳档）。
//   2. **年终奖两种计税方式对比**：单独计税（按月换算查月度税率表）vs 并入综合所得，
//      政策允许纳税人自行选择，两者差额可达上万元，「哪种更省」是本工具的核心输出。
//   3. 社保公积金个人缴纳部分（按基数上下限封顶）与专项附加扣除。
//
// **税率表与扣除标准集中在本文件顶部的常量里并注明适用年度**，政策变动时只改这一处。
// 全部为纯函数，便于验算；页面不做任何网络请求。

/** 适用年度说明，界面上要原样展示，避免用户拿旧口径对账。 */
export const TAX_POLICY_NOTE =
  "适用 2024 年起现行政策：基本减除费用 5000 元/月，专项附加扣除按 2023 年 8 月提高后的标准，年终奖单独计税政策延续至 2027 年底。";

/** 基本减除费用（俗称起征点），元/月。 */
export const BASIC_DEDUCTION_MONTHLY = 5000;

export interface TaxBracket {
  /** 该级的上限（含），最后一级为 Infinity */
  limit: number;
  rate: number;
  /** 速算扣除数 */
  quickDeduction: number;
}

/**
 * 综合所得年度税率表（工资薪金累计预扣预缴用）。
 * 「应纳税额 = 累计应纳税所得额 × 税率 − 速算扣除数」。
 */
export const ANNUAL_BRACKETS: TaxBracket[] = [
  { limit: 36000, rate: 0.03, quickDeduction: 0 },
  { limit: 144000, rate: 0.1, quickDeduction: 2520 },
  { limit: 300000, rate: 0.2, quickDeduction: 16920 },
  { limit: 420000, rate: 0.25, quickDeduction: 31920 },
  { limit: 660000, rate: 0.3, quickDeduction: 52920 },
  { limit: 960000, rate: 0.35, quickDeduction: 85920 },
  { limit: Number.POSITIVE_INFINITY, rate: 0.45, quickDeduction: 181920 },
];

/**
 * 按月换算后的综合所得税率表（年终奖单独计税用）。
 * 注意查表用的是「年终奖 ÷ 12」，但计税基数仍是年终奖全额——
 * 这正是年终奖存在「多发一元、到手反而变少」的雷区的原因。
 */
export const MONTHLY_BRACKETS: TaxBracket[] = [
  { limit: 3000, rate: 0.03, quickDeduction: 0 },
  { limit: 12000, rate: 0.1, quickDeduction: 210 },
  { limit: 25000, rate: 0.2, quickDeduction: 1410 },
  { limit: 35000, rate: 0.25, quickDeduction: 2660 },
  { limit: 55000, rate: 0.3, quickDeduction: 4410 },
  { limit: 80000, rate: 0.35, quickDeduction: 7160 },
  { limit: Number.POSITIVE_INFINITY, rate: 0.45, quickDeduction: 15160 },
];

function bracketOf(brackets: TaxBracket[], amount: number): TaxBracket {
  return brackets.find((bracket) => amount <= bracket.limit) ?? brackets[brackets.length - 1];
}

/** 四舍五入到分，避免浮点尾数堆积成「0.0000001 元」。 */
export function roundYuan(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 综合所得应纳税额（年度口径）。 */
export function annualTax(taxable: number): number {
  if (taxable <= 0) return 0;
  const bracket = bracketOf(ANNUAL_BRACKETS, taxable);
  return Math.max(0, taxable * bracket.rate - bracket.quickDeduction);
}

/** 综合所得对应的适用税率（用于展示「当前处在第几档」）。 */
export function annualRateOf(taxable: number): number {
  return taxable <= 0 ? 0 : bracketOf(ANNUAL_BRACKETS, taxable).rate;
}

/** 年终奖单独计税：按 bonus/12 查月度税率表，再对全额计税。 */
export function separateBonusTax(bonus: number): { tax: number; rate: number; quickDeduction: number } {
  if (bonus <= 0) return { tax: 0, rate: 0, quickDeduction: 0 };
  const bracket = bracketOf(MONTHLY_BRACKETS, bonus / 12);
  return {
    tax: roundYuan(Math.max(0, bonus * bracket.rate - bracket.quickDeduction)),
    rate: bracket.rate,
    quickDeduction: bracket.quickDeduction,
  };
}

// ---------------------------------------------------------------- 社保公积金

export interface SocialConfig {
  /** 是否计入计算（部分人群自行缴纳或不缴） */
  enabled: boolean;
  /** 缴费基数；null 表示直接按月薪 */
  base: number | null;
  /** 基数下限（当地社平工资的 60%） */
  baseFloor: number;
  /** 基数上限（当地社平工资的 300%） */
  baseCeiling: number;
  /** 个人缴纳比例 */
  pensionRate: number;
  medicalRate: number;
  unemploymentRate: number;
  housingFundRate: number;
  /** 大病/补充医疗等固定金额（元/月） */
  medicalExtra: number;
}

export const DEFAULT_SOCIAL_CONFIG: SocialConfig = {
  enabled: true,
  base: null,
  baseFloor: 4000,
  baseCeiling: 36000,
  pensionRate: 0.08,
  medicalRate: 0.02,
  unemploymentRate: 0.005,
  housingFundRate: 0.12,
  medicalExtra: 3,
};

export interface SocialBreakdown {
  /** 实际使用的缴费基数（已按上下限封顶） */
  base: number;
  pension: number;
  medical: number;
  unemployment: number;
  housingFund: number;
  /** 个人合计（元/月） */
  total: number;
  /** 基数是否被上下限调整过，用于界面提示 */
  clamped: "floor" | "ceiling" | null;
}

/**
 * 计算个人每月缴纳的社保公积金。
 * 基数按「max(下限, min(上限, 申报基数))」封顶——高收入者社保不随工资无限增长，
 * 这一步不做的话高薪场景会算出明显偏高的扣除额。
 */
export function computeSocial(monthlySalary: number, config: SocialConfig): SocialBreakdown {
  if (!config.enabled) {
    return { base: 0, pension: 0, medical: 0, unemployment: 0, housingFund: 0, total: 0, clamped: null };
  }
  const declared = config.base ?? monthlySalary;
  let base = declared;
  let clamped: SocialBreakdown["clamped"] = null;
  if (declared < config.baseFloor) {
    base = config.baseFloor;
    clamped = "floor";
  } else if (declared > config.baseCeiling) {
    base = config.baseCeiling;
    clamped = "ceiling";
  }

  const pension = roundYuan(base * config.pensionRate);
  const medical = roundYuan(base * config.medicalRate + config.medicalExtra);
  const unemployment = roundYuan(base * config.unemploymentRate);
  const housingFund = roundYuan(base * config.housingFundRate);

  return {
    base,
    pension,
    medical,
    unemployment,
    housingFund,
    total: roundYuan(pension + medical + unemployment + housingFund),
    clamped,
  };
}

// ---------------------------------------------------------------- 专项附加扣除

export type SpecialDeductionKey =
  | "childEducation"
  | "infantCare"
  | "continuingEducation"
  | "housingLoan"
  | "housingRent"
  | "elderlyCare"
  | "privatePension";

export interface SpecialDeductionMeta {
  key: SpecialDeductionKey;
  label: string;
  /** 单项每月上限（元） */
  max: number;
  step: number;
  hint: string;
}

/** 专项附加扣除标准（元/月），2023 年 8 月起提高子女教育、婴幼儿照护、赡养老人三项。 */
export const SPECIAL_DEDUCTIONS: SpecialDeductionMeta[] = [
  { key: "childEducation", label: "子女教育", max: 20000, step: 2000, hint: "每个子女 2000 元/月，可由父母各扣 50%" },
  { key: "infantCare", label: "3 岁以下婴幼儿照护", max: 20000, step: 2000, hint: "每个婴幼儿 2000 元/月" },
  {
    key: "continuingEducation",
    label: "继续教育",
    max: 400,
    step: 400,
    hint: "学历继续教育 400 元/月（最长 48 个月）；职业资格证书为取得当年一次性 3600 元",
  },
  {
    key: "housingLoan",
    label: "住房贷款利息",
    max: 1000,
    step: 500,
    hint: "首套房贷 1000 元/月，与住房租金不可同时享受",
  },
  {
    key: "housingRent",
    label: "住房租金",
    max: 1500,
    step: 100,
    hint: "直辖市/省会等 1500，市区户籍人口超 100 万的城市 1100，其余 800",
  },
  {
    key: "elderlyCare",
    label: "赡养老人",
    max: 3000,
    step: 500,
    hint: "独生子女 3000 元/月；非独生子女分摊，单人不超过 1500",
  },
  { key: "privatePension", label: "个人养老金", max: 1000, step: 100, hint: "全年不超过 12000 元，按 1000 元/月折算" },
];

export type SpecialDeductionValues = Record<SpecialDeductionKey, number>;

export const EMPTY_SPECIAL_DEDUCTIONS: SpecialDeductionValues = {
  childEducation: 0,
  infantCare: 0,
  continuingEducation: 0,
  housingLoan: 0,
  housingRent: 0,
  elderlyCare: 0,
  privatePension: 0,
};

/** 专项附加扣除合计（元/月），逐项按上限裁剪，避免误填出不可能的扣除额。 */
export function sumSpecialDeductions(values: SpecialDeductionValues): number {
  return SPECIAL_DEDUCTIONS.reduce((sum, meta) => {
    const value = Number(values[meta.key]) || 0;
    return sum + Math.min(Math.max(0, value), meta.max);
  }, 0);
}

// ---------------------------------------------------------------- 年度测算

export type BonusMode = "separate" | "combined";

export interface IncomeTaxInput {
  /** 每月税前工资（元），按 12 个月等额估算 */
  monthlySalary: number;
  /** 年终奖（元） */
  bonus: number;
  /** 年终奖发放月份（1~12），只影响逐月现金流，不影响全年合计 */
  bonusMonth: number;
  /** 每月专项附加扣除合计（元） */
  specialDeductionMonthly: number;
  /** 每月其他扣除（商业健康险等，元） */
  otherDeductionMonthly: number;
  social: SocialConfig;
}

export interface MonthlyRow {
  month: number;
  /** 当月税前收入（含并入的年终奖） */
  income: number;
  /** 当月计入的年终奖（并入综合所得时才有值） */
  bonusIncluded: number;
  /** 当月个人社保公积金 */
  social: number;
  /** 累计应纳税所得额（负数按 0 处理） */
  cumulativeTaxable: number;
  /** 当月工资部分预扣个税 */
  tax: number;
  /** 当月单独计税的年终奖个税（仅发放月有值） */
  bonusTax: number;
  /** 当月到手 */
  net: number;
}

export interface YearSummary {
  /** 全年税前（工资 + 年终奖） */
  grossTotal: number;
  socialTotal: number;
  /** 全年基本减除 + 专项附加 + 其他扣除 */
  deductionTotal: number;
  /** 全年应纳税所得额（工资部分） */
  taxableTotal: number;
  /** 工资部分个税 */
  salaryTax: number;
  /** 年终奖个税 */
  bonusTax: number;
  taxTotal: number;
  netTotal: number;
  /** 实际税负 = 全年个税 / 全年税前 */
  effectiveRate: number;
  /** 平均每月到手 */
  monthlyNetAverage: number;
}

export interface YearResult {
  rows: MonthlyRow[];
  summary: YearSummary;
}

/**
 * 按累计预扣预缴法逐月推算全年。
 *
 * 每月预扣 = 累计应纳税所得额对应的应纳税额 − 此前月份已预扣合计。
 * 累计应纳税所得额 = 累计收入 − 累计基本减除 − 累计社保公积金 − 累计专项附加扣除 − 累计其他扣除。
 */
export function computeYear(input: IncomeTaxInput, mode: BonusMode): YearResult {
  const salary = Math.max(0, input.monthlySalary);
  const bonus = Math.max(0, input.bonus);
  const bonusMonth = Math.min(12, Math.max(1, Math.round(input.bonusMonth) || 12));
  const social = computeSocial(salary, input.social);
  const specialMonthly = Math.max(0, input.specialDeductionMonthly);
  const otherMonthly = Math.max(0, input.otherDeductionMonthly);

  const rows: MonthlyRow[] = [];
  let cumulativeIncome = 0;
  let cumulativeDeduction = 0;
  let cumulativeTaxPaid = 0;

  const separate = mode === "separate" ? separateBonusTax(bonus) : { tax: 0, rate: 0, quickDeduction: 0 };

  for (let month = 1; month <= 12; month += 1) {
    const bonusIncluded = mode === "combined" && month === bonusMonth ? bonus : 0;
    const income = salary + bonusIncluded;
    cumulativeIncome += income;
    cumulativeDeduction += BASIC_DEDUCTION_MONTHLY + social.total + specialMonthly + otherMonthly;

    const cumulativeTaxable = Math.max(0, cumulativeIncome - cumulativeDeduction);
    const cumulativeTax = roundYuan(annualTax(cumulativeTaxable));
    // 累计法可能出现「本月应补为负」（如年中调薪或年终奖并入后又回落），按规定当月预扣为 0，
    // 差额留到年度汇算退税，因此这里不允许出现负数预扣。
    const tax = Math.max(0, roundYuan(cumulativeTax - cumulativeTaxPaid));
    cumulativeTaxPaid += tax;

    const bonusTax = mode === "separate" && month === bonusMonth ? separate.tax : 0;
    const bonusCash = mode === "separate" && month === bonusMonth ? bonus : bonusIncluded;

    rows.push({
      month,
      income: roundYuan(salary + bonusCash),
      bonusIncluded,
      social: social.total,
      cumulativeTaxable: roundYuan(cumulativeTaxable),
      tax,
      bonusTax,
      net: roundYuan(salary + bonusCash - social.total - tax - bonusTax),
    });
  }

  const salaryTax = roundYuan(rows.reduce((sum, row) => sum + row.tax, 0));
  const bonusTax = roundYuan(rows.reduce((sum, row) => sum + row.bonusTax, 0));
  const socialTotal = roundYuan(social.total * 12);
  const grossTotal = roundYuan(salary * 12 + bonus);
  const deductionTotal = roundYuan((BASIC_DEDUCTION_MONTHLY + specialMonthly + otherMonthly) * 12);
  const taxTotal = roundYuan(salaryTax + bonusTax);

  return {
    rows,
    summary: {
      grossTotal,
      socialTotal,
      deductionTotal,
      taxableTotal: roundYuan(
        Math.max(0, grossTotal - (mode === "separate" ? bonus : 0) - socialTotal - deductionTotal),
      ),
      salaryTax,
      bonusTax,
      taxTotal,
      netTotal: roundYuan(grossTotal - socialTotal - taxTotal),
      effectiveRate: grossTotal > 0 ? taxTotal / grossTotal : 0,
      monthlyNetAverage: roundYuan((grossTotal - socialTotal - taxTotal) / 12),
    },
  };
}

export interface BonusComparison {
  separate: YearResult;
  combined: YearResult;
  /** 更省税的方案；两者相同（如没有年终奖）时为 equal */
  better: BonusMode | "equal";
  /** 更省的方案比另一种少缴多少税 */
  saving: number;
}

/** 两种年终奖计税方式的全量对比，直接给出「哪种更省」的结论。 */
export function compareBonusModes(input: IncomeTaxInput): BonusComparison {
  const separate = computeYear(input, "separate");
  const combined = computeYear(input, "combined");
  const diff = roundYuan(combined.summary.taxTotal - separate.summary.taxTotal);
  return {
    separate,
    combined,
    better: diff === 0 ? "equal" : diff > 0 ? "separate" : "combined",
    saving: Math.abs(diff),
  };
}

/**
 * 年终奖「多发一元、到手反而变少」的雷区区间。
 * 单独计税查表用 bonus/12，但计税用全额，导致每档临界点之上有一段「税增幅大于奖金增幅」的区域。
 * 返回每档临界点及其无效区间上界（该上界之内到手都不如临界点）。
 */
export interface BonusTrap {
  threshold: number;
  /** 无效区间上界（含），落在 (threshold, upper] 内的年终奖到手不如 threshold */
  upper: number;
}

export function bonusTraps(): BonusTrap[] {
  const traps: BonusTrap[] = [];
  for (let index = 0; index < MONTHLY_BRACKETS.length - 1; index += 1) {
    const threshold = MONTHLY_BRACKETS[index].limit * 12;
    const baseNet = threshold - separateBonusTax(threshold).tax;
    // 下一档：解 x - (x*rate2 - deduction2) = baseNet
    const next = MONTHLY_BRACKETS[index + 1];
    const upper = (baseNet - next.quickDeduction) / (1 - next.rate);
    traps.push({ threshold, upper: Math.floor(upper) });
  }
  return traps;
}

/** 判断某个年终奖数额是否落在雷区，并给出建议数额。 */
export function checkBonusTrap(bonus: number): { inTrap: boolean; suggest: number; upper: number } | null {
  for (const trap of bonusTraps()) {
    if (bonus > trap.threshold && bonus <= trap.upper) {
      return { inTrap: true, suggest: trap.threshold, upper: trap.upper };
    }
  }
  return null;
}

/** 金额格式化：千分位 + 两位小数，表格与汇总统一用它。 */
export function formatYuan(value: number, fractionDigits = 2): string {
  return value.toLocaleString("zh-CN", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}
