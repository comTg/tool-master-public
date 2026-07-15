"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getContrastResult, normalizeHexColor, suggestForegroundColor } from "@/lib/color-accessibility";
import { cn } from "@/lib/utils";
import { Check, Contrast, Copy, Palette, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

type ColorRole = "foreground" | "background";

function PassBadge({ passed }: { passed: boolean }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-xs font-medium",
        passed ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700",
      )}
    >
      {passed ? "通过" : "未通过"}
    </span>
  );
}

export default function ColorAccessibilityPage() {
  const [foregroundInput, setForegroundInput] = useState("#2563eb");
  const [backgroundInput, setBackgroundInput] = useState("#ffffff");
  const [copied, setCopied] = useState<string | null>(null);

  const foreground = normalizeHexColor(foregroundInput);
  const background = normalizeHexColor(backgroundInput);
  const result = useMemo(
    () => (foreground && background ? getContrastResult(foreground, background) : null),
    [foreground, background],
  );
  const aaSuggestion = useMemo(
    () => (foreground && background ? suggestForegroundColor(foreground, background, 4.5) : null),
    [foreground, background],
  );
  const aaaSuggestion = useMemo(
    () => (foreground && background ? suggestForegroundColor(foreground, background, 7) : null),
    [foreground, background],
  );

  const copy = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(null), 1200);
      toast.success("颜色值已复制");
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const setColor = (role: ColorRole, value: string) => {
    if (role === "foreground") setForegroundInput(value);
    else setBackgroundInput(value);
  };

  const swapColors = () => {
    setForegroundInput(backgroundInput);
    setBackgroundInput(foregroundInput);
  };

  const colorFields: { role: ColorRole; title: string; value: string; valid: string | null }[] = [
    { role: "foreground", title: "前景色（文字 / 图标）", value: foregroundInput, valid: foreground },
    { role: "background", title: "背景色", value: backgroundInput, valid: background },
  ];

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex items-center justify-center gap-2 text-center">
          <Contrast className="size-5 sm:size-6" />
          <h1 className="text-lg font-bold sm:text-2xl">颜色无障碍检查器</h1>
          <span className="ml-1 hidden text-xs font-normal text-muted-foreground md:inline">
            依据 WCAG 2.x 对比度标准，本地计算不上传
          </span>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:gap-4">
          <Card className="min-w-0 p-4 sm:p-5">
            <div className="space-y-4">
              {colorFields.map((field) => (
                <div key={field.role} className="space-y-2">
                  <Label htmlFor={`${field.role}-color`}>{field.title}</Label>
                  <div className="flex min-w-0 gap-2">
                    <Input
                      id={`${field.role}-picker`}
                      type="color"
                      value={field.valid ?? "#000000"}
                      onChange={(event) => setColor(field.role, event.target.value)}
                      className="h-10 w-12 shrink-0 cursor-pointer p-1"
                      aria-label={`选择${field.title}`}
                    />
                    <Input
                      id={`${field.role}-color`}
                      value={field.value}
                      onChange={(event) => setColor(field.role, event.target.value)}
                      placeholder="#RRGGBB"
                      className={cn("min-w-0 font-mono", !field.valid && "border-red-500 focus-visible:ring-red-500")}
                      spellCheck={false}
                    />
                  </div>
                  {!field.valid && <p className="text-xs text-red-600">请输入 #RGB 或 #RRGGBB 格式的颜色。</p>}
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                onClick={swapColors}
                className="w-full gap-2"
                disabled={!foreground || !background}
              >
                <RefreshCw className="size-4" />
                交换前景与背景
              </Button>
            </div>

            <div
              className="mt-5 min-h-44 rounded-xl border p-5 shadow-inner"
              style={{ backgroundColor: background ?? "transparent", color: foreground ?? "inherit" }}
            >
              <div className="text-xl font-bold">可访问的设计，从对比度开始</div>
              <p className="mt-2 text-sm leading-6">这是正文文本预览。请同时检查常规文字、图标和重要操作的可读性。</p>
              <button type="button" className="mt-4 rounded-md border border-current px-3 py-1.5 text-sm font-medium">
                示例按钮
              </button>
            </div>
          </Card>

          <Card className="min-w-0 p-4 sm:p-5">
            {result ? (
              <div className="space-y-5">
                <div className="text-center">
                  <div className="font-mono text-4xl font-bold tabular-nums sm:text-5xl">
                    {result.ratio.toFixed(2)}:1
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">WCAG 相对亮度计算的对比度</p>
                </div>

                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full min-w-96 text-sm">
                    <thead className="bg-muted/60 text-left text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">标准</th>
                        <th className="px-3 py-2 font-medium">普通文本</th>
                        <th className="px-3 py-2 font-medium">大号文本*</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-t">
                        <td className="px-3 py-2 font-medium">AA</td>
                        <td className="px-3 py-2">
                          <PassBadge passed={result.aaNormal} />{" "}
                          <span className="ml-1 text-xs text-muted-foreground">≥ 4.5:1</span>
                        </td>
                        <td className="px-3 py-2">
                          <PassBadge passed={result.aaLarge} />{" "}
                          <span className="ml-1 text-xs text-muted-foreground">≥ 3:1</span>
                        </td>
                      </tr>
                      <tr className="border-t">
                        <td className="px-3 py-2 font-medium">AAA</td>
                        <td className="px-3 py-2">
                          <PassBadge passed={result.aaaNormal} />{" "}
                          <span className="ml-1 text-xs text-muted-foreground">≥ 7:1</span>
                        </td>
                        <td className="px-3 py-2">
                          <PassBadge passed={result.aaaLarge} />{" "}
                          <span className="ml-1 text-xs text-muted-foreground">≥ 4.5:1</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  * 大号文本指至少 24px 常规字重，或至少 18.66px（14pt）粗体。
                </p>

                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Palette className="size-4" />
                    <h2 className="font-medium">建议的前景色</h2>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    保持当前色相倾向，仅向黑或白微调，以达到指定标准。
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {[
                      { title: "AA 普通文本", color: aaSuggestion, target: 4.5 },
                      { title: "AAA 普通文本", color: aaaSuggestion, target: 7 },
                    ].map(({ title, color, target }) => (
                      <div key={title} className="rounded-lg border p-3">
                        <div className="text-xs text-muted-foreground">
                          {title}（≥ {target}:1）
                        </div>
                        {color ? (
                          <button
                            type="button"
                            onClick={() => copy(color, title)}
                            className="mt-2 flex w-full items-center gap-2 text-left"
                            title="点击复制"
                          >
                            <span className="size-7 shrink-0 rounded border" style={{ backgroundColor: color }} />
                            <code className="min-w-0 flex-1 font-mono text-sm">{color.toUpperCase()}</code>
                            {copied === title ? (
                              <Check className="size-4 text-emerald-600" />
                            ) : (
                              <Copy className="size-4 text-muted-foreground" />
                            )}
                          </button>
                        ) : (
                          <span className="mt-2 block text-sm text-muted-foreground">无法生成建议</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-80 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                <Contrast className="size-7" />
                输入两个有效的十六进制颜色后，显示对比度结果。
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
