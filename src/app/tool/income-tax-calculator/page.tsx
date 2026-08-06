"use client";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  BASIC_DEDUCTION_MONTHLY,
  type BonusMode,
  DEFAULT_SOCIAL_CONFIG,
  EMPTY_SPECIAL_DEDUCTIONS,
  type IncomeTaxInput,
  SPECIAL_DEDUCTIONS,
  type SocialConfig,
  type SpecialDeductionValues,
  TAX_POLICY_NOTE,
  annualRateOf,
  checkBonusTrap,
  compareBonusModes,
  computeSocial,
  formatYuan,
  sumSpecialDeductions,
} from "@/lib/income-tax";
import { cn } from "@/lib/utils";
import { AlertTriangle, Info, Landmark, ShieldCheck, TrendingDown, Wallet } from "lucide-react";
import { useMemo, useState } from "react";

/** 输入框统一走字符串状态，避免「0」无法删除、以及中途输入「1.」被清成 1 的问题。 */
function toNum(text: string): number {
  const value = Number.parseFloat(text);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function NumberField({
  label,
  value,
  onChange,
  unit,
  step,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit?: string;
  step?: string;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="relative">
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          step={step}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          className={cn("min-w-0", unit && "pr-10")}
        />
        {unit && (
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
            {unit}
          </span>
        )}
      </div>
      {hint && <p className="text-[11px] leading-4 text-muted-foreground">{hint}</p>}
    </div>
  );
}

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

export default function IncomeTaxCalculatorPage() {
  const [salary, setSalary] = useState("20000");
  const [bonus, setBonus] = useState("50000");
  const [bonusMonth, setBonusMonth] = useState(12);
  const [special, setSpecial] = useState<SpecialDeductionValues>(EMPTY_SPECIAL_DEDUCTIONS);
  const [other, setOther] = useState("0");
  const [social, setSocial] = useState<SocialConfig>(DEFAULT_SOCIAL_CONFIG);
  const [customBase, setCustomBase] = useState("");
  const [detailMode, setDetailMode] = useState<BonusMode>("separate");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const specialMonthly = useMemo(() => sumSpecialDeductions(special), [special]);

  const input: IncomeTaxInput = useMemo(
    () => ({
      monthlySalary: toNum(salary),
      bonus: toNum(bonus),
      bonusMonth,
      specialDeductionMonthly: specialMonthly,
      otherDeductionMonthly: toNum(other),
      social: { ...social, base: customBase.trim() ? toNum(customBase) : null },
    }),
    [salary, bonus, bonusMonth, specialMonthly, other, social, customBase],
  );

  const comparison = useMemo(() => compareBonusModes(input), [input]);
  const socialDetail = useMemo(() => computeSocial(input.monthlySalary, input.social), [input]);
  const active = detailMode === "separate" ? comparison.separate : comparison.combined;
  const trap = useMemo(() => checkBonusTrap(input.bonus), [input.bonus]);
  const monthlyTaxable = Math.max(
    0,
    input.monthlySalary - BASIC_DEDUCTION_MONTHLY - socialDetail.total - specialMonthly - input.otherDeductionMonthly,
  );

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Landmark className="size-5 sm:size-6" />
            个税 / 年终奖计算器
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            按累计预扣预缴法逐月测算工资个税，并对比年终奖单独计税与并入综合所得哪种更省，纯本地计算不上传
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,380px)_1fr] lg:gap-4">
          <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
            <Card className="min-w-0 p-3 sm:p-4">
              <p className="mb-3 text-sm font-medium">收入</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <NumberField label="每月税前工资" value={salary} onChange={setSalary} unit="元" step="500" />
                <NumberField label="年终奖" value={bonus} onChange={setBonus} unit="元" step="1000" />
              </div>
              <div className="mt-3">
                <Label className="text-xs text-muted-foreground">年终奖发放月份</Label>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {MONTHS.map((month) => (
                    <button
                      key={month}
                      type="button"
                      aria-pressed={bonusMonth === month}
                      onClick={() => setBonusMonth(month)}
                      className={cn(
                        "min-h-8 w-9 rounded-md border text-[11px] tabular-nums transition-colors",
                        bonusMonth === month ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      {month}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
                  只影响逐月现金流，不改变全年应纳税额合计。
                </p>
              </div>
            </Card>

            <Card className="min-w-0 p-3 sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-sm font-medium">专项附加扣除</p>
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  合计 {formatYuan(specialMonthly, 0)} 元/月
                </span>
              </div>
              <div className="space-y-2.5">
                {SPECIAL_DEDUCTIONS.map((meta) => (
                  <div key={meta.key} className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Label className="min-w-0 flex-1 truncate text-xs font-normal" title={meta.hint}>
                        {meta.label}
                      </Label>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={meta.max}
                        step={meta.step}
                        value={special[meta.key] === 0 ? "" : String(special[meta.key])}
                        placeholder="0"
                        onChange={(event) => setSpecial((prev) => ({ ...prev, [meta.key]: toNum(event.target.value) }))}
                        className="h-9 w-24 shrink-0 text-right tabular-nums"
                      />
                    </div>
                    <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{meta.hint}</p>
                  </div>
                ))}
                <NumberField
                  label="其他扣除（商业健康险等）"
                  value={other}
                  onChange={setOther}
                  unit="元"
                  step="100"
                  hint="大病医疗须在次年年度汇算时扣除，此处不计入。"
                />
              </div>
            </Card>

            <Card className="min-w-0 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">社保与公积金（个人部分）</p>
                <Switch
                  aria-label="是否计入社保公积金"
                  checked={social.enabled}
                  onCheckedChange={(enabled) => setSocial((prev) => ({ ...prev, enabled }))}
                />
              </div>
              {social.enabled && (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <NumberField
                      label="养老"
                      value={String(social.pensionRate * 100)}
                      onChange={(value) => setSocial((prev) => ({ ...prev, pensionRate: toNum(value) / 100 }))}
                      unit="%"
                      step="0.5"
                    />
                    <NumberField
                      label="公积金"
                      value={String(social.housingFundRate * 100)}
                      onChange={(value) => setSocial((prev) => ({ ...prev, housingFundRate: toNum(value) / 100 }))}
                      unit="%"
                      step="1"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAdvanced((prev) => !prev)}
                    className="mt-2 text-[11px] text-primary underline-offset-2 hover:underline"
                  >
                    {showAdvanced ? "收起" : "展开"}医疗、失业与缴费基数设置
                  </button>
                  {showAdvanced && (
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      <NumberField
                        label="医疗"
                        value={String(social.medicalRate * 100)}
                        onChange={(value) => setSocial((prev) => ({ ...prev, medicalRate: toNum(value) / 100 }))}
                        unit="%"
                        step="0.5"
                      />
                      <NumberField
                        label="失业"
                        value={String(social.unemploymentRate * 100)}
                        onChange={(value) => setSocial((prev) => ({ ...prev, unemploymentRate: toNum(value) / 100 }))}
                        unit="%"
                        step="0.1"
                      />
                      <NumberField
                        label="大病等固定额"
                        value={String(social.medicalExtra)}
                        onChange={(value) => setSocial((prev) => ({ ...prev, medicalExtra: toNum(value) }))}
                        unit="元"
                        step="1"
                      />
                      <NumberField
                        label="缴费基数"
                        value={customBase}
                        onChange={setCustomBase}
                        unit="元"
                        step="500"
                        placeholder="默认同月薪"
                      />
                      <NumberField
                        label="基数下限"
                        value={String(social.baseFloor)}
                        onChange={(value) => setSocial((prev) => ({ ...prev, baseFloor: toNum(value) }))}
                        unit="元"
                        step="100"
                      />
                      <NumberField
                        label="基数上限"
                        value={String(social.baseCeiling)}
                        onChange={(value) => setSocial((prev) => ({ ...prev, baseCeiling: toNum(value) }))}
                        unit="元"
                        step="1000"
                      />
                    </div>
                  )}
                  <div className="mt-3 space-y-1 border-t pt-2 text-[11px] leading-4 text-muted-foreground">
                    <p className="tabular-nums">
                      缴费基数 {formatYuan(socialDetail.base, 0)} 元 · 个人每月合计{" "}
                      <span className="font-medium text-foreground">{formatYuan(socialDetail.total)} 元</span>
                    </p>
                    <p className="tabular-nums">
                      养老 {formatYuan(socialDetail.pension)} · 医疗 {formatYuan(socialDetail.medical)} · 失业{" "}
                      {formatYuan(socialDetail.unemployment)} · 公积金 {formatYuan(socialDetail.housingFund)}
                    </p>
                    {socialDetail.clamped === "ceiling" && <p>月薪高于基数上限，已按上限封顶计算。</p>}
                    {socialDetail.clamped === "floor" && <p>月薪低于基数下限，已按下限计算。</p>}
                    <p>各地社平工资与公积金比例不同，请按当地社保公告调整上下限与比例。</p>
                  </div>
                </>
              )}
            </Card>
          </div>

          <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
            <Card className="min-w-0 p-3 sm:p-4">
              <p className="mb-3 flex items-center gap-2 text-sm font-medium">
                <TrendingDown className="size-4" />
                年终奖计税方式对比
              </p>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                {(["separate", "combined"] as BonusMode[]).map((mode) => {
                  const result = mode === "separate" ? comparison.separate : comparison.combined;
                  const isBetter = comparison.better === mode;
                  // 并入综合所得时年终奖的税无法单独拆出，用「合计 − 不含年终奖的工资税」倒推
                  const bonusPart =
                    mode === "separate"
                      ? result.summary.bonusTax
                      : Math.max(0, result.summary.taxTotal - comparison.separate.summary.salaryTax);
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={detailMode === mode}
                      onClick={() => setDetailMode(mode)}
                      className={cn(
                        "min-w-0 rounded-lg border p-3 text-left transition-colors",
                        detailMode === mode ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium">
                          {mode === "separate" ? "年终奖单独计税" : "并入综合所得"}
                        </span>
                        {isBetter && comparison.better !== "equal" && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            更省
                          </span>
                        )}
                      </div>
                      <p className="mt-2 text-lg font-semibold tabular-nums">
                        {formatYuan(result.summary.taxTotal)}
                        <span className="ml-1 text-xs font-normal text-muted-foreground">元 全年个税</span>
                      </p>
                      <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                        工资部分{" "}
                        {formatYuan(
                          mode === "separate" ? result.summary.salaryTax : result.summary.taxTotal - bonusPart,
                        )}{" "}
                        · 年终奖部分 {formatYuan(bonusPart)}
                      </p>
                      <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                        全年到手 {formatYuan(result.summary.netTotal)} 元
                      </p>
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 rounded-md bg-muted/60 p-2.5 text-xs leading-5">
                {input.bonus <= 0 ? (
                  <p className="text-muted-foreground">填入年终奖后这里会给出「哪种更省」的结论。</p>
                ) : comparison.better === "equal" ? (
                  <p>两种方式全年个税相同，任选其一即可。</p>
                ) : (
                  <p>
                    <span className="font-medium">
                      {comparison.better === "separate" ? "年终奖单独计税" : "年终奖并入综合所得"}更省
                    </span>
                    ，全年少缴 <span className="font-medium tabular-nums">{formatYuan(comparison.saving)}</span> 元。
                    汇算清缴时可在个税 App 里自行选择这一方式。
                  </p>
                )}
              </div>
              {trap && (
                <div className="mt-2 flex gap-2 rounded-md bg-amber-50 p-2.5 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <p>
                    当前年终奖落在单独计税的「税率跳档雷区」（{formatYuan(trap.suggest, 0)} ~{" "}
                    {formatYuan(trap.upper, 0)} 元）：发 {formatYuan(trap.suggest, 0)} 元到手反而比现在多。
                    可与公司商量把超出部分并入月薪发放。
                  </p>
                </div>
              )}
            </Card>

            <Card className="min-w-0 p-3 sm:p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Wallet className="size-4" />
                  全年汇总（{detailMode === "separate" ? "单独计税" : "并入综合所得"}）
                </p>
                <span className="text-[11px] text-muted-foreground">点击上方卡片切换方案</span>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <SummaryItem label="全年税前" value={`${formatYuan(active.summary.grossTotal, 0)} 元`} />
                <SummaryItem label="社保公积金" value={`${formatYuan(active.summary.socialTotal, 0)} 元`} />
                <SummaryItem label="全年个税" value={`${formatYuan(active.summary.taxTotal)} 元`} emphasis />
                <SummaryItem label="全年到手" value={`${formatYuan(active.summary.netTotal, 0)} 元`} emphasis />
                <SummaryItem label="平均每月到手" value={`${formatYuan(active.summary.monthlyNetAverage, 0)} 元`} />
                <SummaryItem label="实际税负" value={`${(active.summary.effectiveRate * 100).toFixed(2)}%`} />
                <SummaryItem label="月应纳税所得额" value={`${formatYuan(monthlyTaxable, 0)} 元`} />
                <SummaryItem label="工资适用税率" value={`${(annualRateOf(monthlyTaxable * 12) * 100).toFixed(0)}%`} />
              </dl>
            </Card>

            <Card className="min-w-0 p-3 sm:p-4">
              <p className="mb-2 text-sm font-medium">逐月明细</p>
              <div className="-mx-3 overflow-x-auto px-3 sm:-mx-4 sm:px-4">
                <table className="w-full min-w-[34rem] border-collapse text-xs tabular-nums">
                  <thead>
                    <tr className="border-b text-muted-foreground">
                      <th className="py-1.5 pr-2 text-left font-normal">月份</th>
                      <th className="py-1.5 pr-2 text-right font-normal">税前收入</th>
                      <th className="py-1.5 pr-2 text-right font-normal">社保公积金</th>
                      <th className="py-1.5 pr-2 text-right font-normal">累计应纳税所得额</th>
                      <th className="py-1.5 pr-2 text-right font-normal">工资个税</th>
                      <th className="py-1.5 pr-2 text-right font-normal">年终奖个税</th>
                      <th className="py-1.5 text-right font-normal">到手</th>
                    </tr>
                  </thead>
                  <tbody>
                    {active.rows.map((row) => (
                      <tr key={row.month} className="border-b last:border-0">
                        <td className="py-1.5 pr-2">{row.month} 月</td>
                        <td className="py-1.5 pr-2 text-right">{formatYuan(row.income, 0)}</td>
                        <td className="py-1.5 pr-2 text-right text-muted-foreground">{formatYuan(row.social)}</td>
                        <td className="py-1.5 pr-2 text-right text-muted-foreground">
                          {formatYuan(row.cumulativeTaxable, 0)}
                        </td>
                        <td className="py-1.5 pr-2 text-right">{formatYuan(row.tax)}</td>
                        <td className="py-1.5 pr-2 text-right">{row.bonusTax > 0 ? formatYuan(row.bonusTax) : "—"}</td>
                        <td className="py-1.5 text-right font-medium">{formatYuan(row.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                同样的月薪，个税从年初到年末逐月递增——这是累计预扣预缴法下累计所得跳到更高税率档造成的，属正常现象。
              </p>
            </Card>
          </div>
        </div>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>所有数据仅在当前浏览器内计算，工资等敏感信息不会上传服务器。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              {TAX_POLICY_NOTE}本工具按 12 个月等额工资估算，未考虑年中调薪、离职跳槽、劳务报酬与股权激励等情形，
              <span className="font-medium">结果仅供参考，以税务机关计算为准</span>。
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}

function SummaryItem({ label, value, emphasis }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 break-all tabular-nums", emphasis ? "text-base font-semibold" : "font-medium")}>
        {value}
      </dd>
    </div>
  );
}
