"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  UNIT_CATEGORIES,
  type UnitCategoryId,
  convertUnit,
  formatConvertedValue,
  getCategory,
} from "@/lib/unit-converter";
import { ArrowLeftRight, RotateCcw, Ruler } from "lucide-react";
import { useMemo, useState } from "react";

export default function UnitConverterPage() {
  const [categoryId, setCategoryId] = useState<UnitCategoryId>("length");
  const [value, setValue] = useState("1");
  const [fromId, setFromId] = useState("m");
  const [toId, setToId] = useState("km");

  const category = getCategory(categoryId);
  const numericValue = value.trim() === "" ? null : Number(value);
  const result = numericValue === null ? null : convertUnit(categoryId, numericValue, fromId, toId);

  const allConversions = useMemo(() => {
    if (numericValue === null || !Number.isFinite(numericValue)) return [];
    return category.units.map((unit) => ({
      ...unit,
      value: convertUnit(categoryId, numericValue, fromId, unit.id),
    }));
  }, [category, categoryId, fromId, numericValue]);

  const changeCategory = (nextId: UnitCategoryId) => {
    const next = getCategory(nextId);
    setCategoryId(nextId);
    setFromId(next.units[0].id);
    setToId(next.units[1]?.id ?? next.units[0].id);
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex items-center justify-center gap-2">
          <Ruler className="h-5 w-5 sm:h-6 sm:w-6" />
          <h1 className="text-lg font-bold sm:text-2xl">单位换算</h1>
          <span className="hidden text-xs text-muted-foreground md:inline">
            常用单位实时换算，计算完全在浏览器本地完成
          </span>
        </div>

        <Card className="p-3 sm:p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="unit-category">单位分类</Label>
              <select
                id="unit-category"
                value={categoryId}
                onChange={(e) => changeCategory(e.target.value as UnitCategoryId)}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring"
              >
                {UNIT_CATEGORIES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="unit-value">数值</Label>
              <Input
                id="unit-value"
                type="number"
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="输入数值"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="unit-from">从</Label>
              <select
                id="unit-from"
                value={fromId}
                onChange={(e) => setFromId(e.target.value)}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring"
              >
                {category.units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="unit-to">换算为</Label>
              <select
                id="unit-to"
                value={toId}
                onChange={(e) => setToId(e.target.value)}
                className="h-10 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring"
              >
                {category.units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFromId(toId);
                setToId(fromId);
              }}
              className="gap-1.5"
            >
              <ArrowLeftRight size={15} />
              交换单位
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setValue("1");
                setFromId(category.units[0].id);
                setToId(category.units[1]?.id ?? category.units[0].id);
              }}
              className="gap-1.5"
            >
              <RotateCcw size={15} />
              重置
            </Button>
          </div>
        </Card>

        <Card className="p-4 sm:p-5">
          <div className="text-center text-sm text-muted-foreground">换算结果</div>
          <div className="my-2 break-all text-center text-3xl font-semibold tabular-nums sm:text-4xl">
            {formatConvertedValue(result)}
          </div>
          <div className="text-center text-sm text-muted-foreground">
            {category.units.find((unit) => unit.id === toId)?.label ?? ""}
          </div>
        </Card>

        <Card className="min-w-0 p-3 sm:p-4">
          <h2 className="mb-3 font-semibold">{category.label}全部换算</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th className="px-2 py-2 font-medium">单位</th>
                  <th className="px-2 py-2 text-right font-medium">换算值</th>
                </tr>
              </thead>
              <tbody>
                {allConversions.map((unit) => (
                  <tr key={unit.id} className="border-b last:border-0">
                    <td className="px-2 py-2.5">{unit.label}</td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                      {formatConvertedValue(unit.value)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
