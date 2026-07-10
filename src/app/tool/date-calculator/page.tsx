"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  addCalendarDays,
  calculateAge,
  countWeekdaysInclusive,
  differenceInCalendarDays,
  formatLocalDate,
  parseLocalDate,
} from "@/lib/date-calculator";
import { CalendarDays, CalendarPlus, Clock3, TimerReset } from "lucide-react";
import { useMemo, useState } from "react";

function Result({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3 sm:p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export default function DateCalculatorPage() {
  const today = formatLocalDate(new Date());
  const todayDate = parseLocalDate(today);
  const [startValue, setStartValue] = useState(today);
  const [endValue, setEndValue] = useState(today);
  const [addBaseValue, setAddBaseValue] = useState(today);
  const [offsetValue, setOffsetValue] = useState("7");
  const [birthdayValue, setBirthdayValue] = useState("");
  const [countdownValue, setCountdownValue] = useState(today);

  const start = useMemo(() => parseLocalDate(startValue), [startValue]);
  const end = useMemo(() => parseLocalDate(endValue), [endValue]);
  const intervalDays = start && end ? differenceInCalendarDays(start, end) : null;
  const weekdays = start && end ? countWeekdaysInclusive(start, end) : null;
  const addResult = useMemo(() => {
    const base = parseLocalDate(addBaseValue);
    const offset = Number(offsetValue);
    return base && Number.isFinite(offset) ? formatLocalDate(addCalendarDays(base, offset)) : null;
  }, [addBaseValue, offsetValue]);
  const birthday = useMemo(() => parseLocalDate(birthdayValue), [birthdayValue]);
  const age = birthday && todayDate ? calculateAge(birthday, todayDate) : null;
  const countdownDate = useMemo(() => parseLocalDate(countdownValue), [countdownValue]);
  const countdown = countdownDate && todayDate ? differenceInCalendarDays(todayDate, countdownDate) : null;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex items-center justify-center gap-2">
          <CalendarDays className="h-5 w-5 sm:h-6 sm:w-6" />
          <h1 className="text-lg font-bold sm:text-2xl">日期计算器</h1>
          <span className="hidden text-xs text-muted-foreground md:inline">
            日期间隔、工作日、加减日期和倒计时，均在本地计算
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <Card className="flex flex-col gap-4 p-3 sm:p-4">
            <h2 className="flex items-center gap-1.5 font-semibold">
              <CalendarDays size={17} />
              日期间隔与工作日
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="date-start">开始日期</Label>
                <Input id="date-start" type="date" value={startValue} onChange={(e) => setStartValue(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="date-end">结束日期</Label>
                <Input id="date-end" type="date" value={endValue} onChange={(e) => setEndValue(e.target.value)} />
              </div>
            </div>
            {intervalDays === null ? (
              <p className="text-sm text-destructive">请输入有效的开始与结束日期</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Result label="相隔天数" value={`${intervalDays} 天`} hint="结束日期 − 开始日期，不包含起始日" />
                <Result label="工作日" value={`${weekdays} 天`} hint="含起止日，排除周六和周日" />
              </div>
            )}
          </Card>

          <Card className="flex flex-col gap-4 p-3 sm:p-4">
            <h2 className="flex items-center gap-1.5 font-semibold">
              <CalendarPlus size={17} />
              日期加减
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="date-base">基准日期</Label>
                <Input
                  id="date-base"
                  type="date"
                  value={addBaseValue}
                  onChange={(e) => setAddBaseValue(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="date-offset">加减天数</Label>
                <Input
                  id="date-offset"
                  type="number"
                  inputMode="numeric"
                  value={offsetValue}
                  onChange={(e) => setOffsetValue(e.target.value)}
                  placeholder="正数后推，负数前移"
                />
              </div>
            </div>
            <Result label="计算结果" value={addResult ?? "—"} hint="输入正数向后推，负数向前移" />
          </Card>

          <Card className="flex flex-col gap-4 p-3 sm:p-4">
            <h2 className="flex items-center gap-1.5 font-semibold">
              <Clock3 size={17} />
              年龄计算
            </h2>
            <div className="space-y-1.5">
              <Label htmlFor="birthday">出生日期</Label>
              <Input
                id="birthday"
                type="date"
                value={birthdayValue}
                onChange={(e) => setBirthdayValue(e.target.value)}
                max={today}
              />
            </div>
            <Result
              label="截至今天的周岁"
              value={age === null ? "—" : `${age} 岁`}
              hint={birthday ? `参考日期：${today}` : "请选择出生日期"}
            />
          </Card>

          <Card className="flex flex-col gap-4 p-3 sm:p-4">
            <h2 className="flex items-center gap-1.5 font-semibold">
              <TimerReset size={17} />
              倒计时
            </h2>
            <div className="space-y-1.5">
              <Label htmlFor="countdown">目标日期</Label>
              <Input
                id="countdown"
                type="date"
                value={countdownValue}
                onChange={(e) => setCountdownValue(e.target.value)}
              />
            </div>
            <Result
              label={countdown !== null && countdown < 0 ? "已过去" : "距离目标"}
              value={countdown === null ? "—" : `${Math.abs(countdown)} 天`}
              hint="按本地日历日计算，以今天为起点"
            />
          </Card>
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setStartValue(today);
              setEndValue(today);
              setAddBaseValue(today);
              setCountdownValue(today);
            }}
          >
            重置为今天
          </Button>
        </div>
      </div>
    </div>
  );
}
