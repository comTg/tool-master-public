"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  BIT_OPS,
  BIT_WIDTHS,
  type BitOp,
  type BitWidth,
  RADIX_LIST,
  RADIX_META,
  type Radix,
  applyBitOp,
  flipBit,
  formatRadix,
  groupDigits,
  maskToWidth,
  parseRadix,
  signedRange,
  summarize,
  toByteRows,
  unsignedMax,
} from "@/lib/radix";
import { cn } from "@/lib/utils";
import { AlertTriangle, Binary, Copy, Info, RotateCcw, ShieldCheck } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

interface Editing {
  radix: Radix;
  text: string;
}

export default function RadixCalculatorPage() {
  const [raw, setRaw] = useState<bigint>(0n);
  const [width, setWidth] = useState<BitWidth>(32);
  const [signed, setSigned] = useState(false);
  // 正在手输的那一栏保留原文（否则「0x0f」会在敲第二个字符时被规范化成「f」，光标乱跳）
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [overflow, setOverflow] = useState(false);
  const [operandText, setOperandText] = useState("1");
  const [operandRadix, setOperandRadix] = useState<Radix>(10);
  // 历史记录可能出现完全相同的表达式，用自增 id 当 key 而不是数组下标
  const [history, setHistory] = useState<{ id: number; text: string }[]>([]);
  const historySeq = useRef(0);

  const summary = useMemo(() => summarize(raw, width), [raw, width]);
  const bytes = useMemo(() => toByteRows(raw, width), [raw, width]);
  const range = signedRange(width);

  const textOf = (radix: Radix) => (editing?.radix === radix ? editing.text : formatRadix(raw, radix, width, signed));

  const handleInput = (radix: Radix, text: string) => {
    setEditing({ radix, text });
    const outcome = parseRadix(text, radix, width, signed);
    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    setError(null);
    setOverflow(outcome.value.overflow);
    setRaw(outcome.value.raw);
  };

  const changeWidth = (next: BitWidth) => {
    const truncated = maskToWidth(raw, next);
    if (truncated !== raw) toast.warning(`已按 ${next} 位截断，高位被丢弃`);
    setWidth(next);
    setRaw(truncated);
    setEditing(null);
    setError(null);
    setOverflow(false);
  };

  const runOp = (op: BitOp) => {
    const meta = BIT_OPS[op];
    let operand = 0n;
    if (meta.binary) {
      const parsed = parseRadix(operandText, operandRadix, width, signed);
      if (!parsed.ok) {
        toast.error(`操作数无效：${parsed.message}`);
        return;
      }
      operand = parsed.value.raw;
    }
    const before = formatRadix(raw, 16, width, false);
    const next = applyBitOp(op, raw, operand, width);
    setRaw(next);
    setEditing(null);
    setError(null);
    setOverflow(false);
    const operandLabel = meta.binary ? ` ${operandText.trim() || "0"}` : "";
    historySeq.current += 1;
    const entry = {
      id: historySeq.current,
      text: `0x${before} ${meta.symbol}${operandLabel} = 0x${formatRadix(next, 16, width, false)}`,
    };
    setHistory((prev) => [entry, ...prev].slice(0, 8));
  };

  const reset = () => {
    setRaw(0n);
    setEditing(null);
    setError(null);
    setOverflow(false);
    setHistory([]);
  };

  const copy = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("已复制");
    } catch {
      toast.error("复制失败，请手动选择复制");
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Binary className="size-5 sm:size-6" />
            程序员计算器
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            2 / 8 / 10 / 16 进制同步互转、位运算与补码位图，全程 BigInt 计算不丢精度，纯本地不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2">
              <Label className="text-xs text-muted-foreground">位宽</Label>
              <div className="flex flex-wrap gap-1.5">
                {BIT_WIDTHS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={width === option}
                    onClick={() => changeWidth(option)}
                    className={cn(
                      "min-h-8 rounded-md border px-2.5 text-xs tabular-nums transition-colors",
                      width === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {option} 位
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="signed" className="text-xs font-normal text-muted-foreground">
                有符号（补码）
              </Label>
              <Switch id="signed" checked={signed} onCheckedChange={setSigned} />
            </div>
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              <Button variant="outline" size="sm" onClick={reset}>
                <RotateCcw className="size-4" />
                清零
              </Button>
            </div>
          </div>
          <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
            {signed
              ? `有符号范围 ${range.min} ~ ${range.max}，最高位为符号位；十六/八/二进制始终显示补码位模式。`
              : `无符号范围 0 ~ ${unsignedMax(width)}，切换到有符号只改变十进制读法，不改变位。`}
          </p>
        </Card>

        <Card className="p-3 sm:p-4">
          <div className="space-y-2.5">
            {RADIX_LIST.map((radix) => {
              const meta = RADIX_META[radix];
              const value = textOf(radix);
              const grouped = groupDigits(formatRadix(raw, radix, width, signed), meta.group);
              return (
                <div key={radix} className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="w-10 shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                      {meta.label}
                    </span>
                    <Input
                      value={value}
                      spellCheck={false}
                      autoComplete="off"
                      inputMode={radix === 10 ? "numeric" : "text"}
                      aria-invalid={editing?.radix === radix && Boolean(error)}
                      onChange={(event) => handleInput(radix, event.target.value)}
                      onBlur={() => setEditing(null)}
                      placeholder={meta.prefix ? `${meta.prefix}… 或直接输入` : "0"}
                      className="min-w-0 font-mono text-sm"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-9 shrink-0"
                      title={`复制 ${meta.label}`}
                      onClick={() => void copy(formatRadix(raw, radix, width, signed))}
                    >
                      <Copy className="size-4" />
                    </Button>
                  </div>
                  {grouped !== formatRadix(raw, radix, width, signed) && (
                    <p className="ml-12 mt-0.5 break-all font-mono text-[11px] leading-4 text-muted-foreground">
                      {grouped}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          {error && (
            <div className="mt-2 flex gap-2 rounded-md bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <p className="min-w-0 break-words">{error}</p>
            </div>
          )}
          {!error && overflow && (
            <div className="mt-2 flex gap-2 rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <p>输入超出当前位宽表示范围，已按 {width} 位截断（高位丢弃），可切换到更大位宽。</p>
            </div>
          )}
        </Card>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4">
          <Card className="min-w-0 p-3 sm:p-4">
            <p className="mb-2 text-sm font-medium">位图（点击任意位翻转）</p>
            <div className="flex flex-col gap-1.5">
              {bytes.map((byteBits, rowIndex) => {
                const high = width - rowIndex * 8 - 1;
                return (
                  <div key={high} className="flex items-center gap-1.5">
                    <span className="w-11 shrink-0 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                      {high}~{high - 7}
                    </span>
                    <div className="flex min-w-0 gap-0.5">
                      {byteBits.split("").map((bit, bitIndex) => {
                        const position = high - bitIndex;
                        const on = bit === "1";
                        return (
                          <button
                            key={position}
                            type="button"
                            title={`第 ${position} 位`}
                            onClick={() => {
                              setRaw((prev) => flipBit(prev, position, width));
                              setEditing(null);
                              setError(null);
                              setOverflow(false);
                            }}
                            className={cn(
                              "flex h-8 w-[1.65rem] shrink-0 items-center justify-center rounded border font-mono text-xs transition-colors sm:w-7",
                              on
                                ? "border-primary bg-primary/15 font-semibold text-primary"
                                : "text-muted-foreground hover:bg-muted/60",
                            )}
                          >
                            {bit}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
              左侧标注该字节的位序号（第 0 位为最低位）。置 1 位数：{summary.ones}
              {summary.powerOfTwo && " · 是 2 的幂"}
            </p>
          </Card>

          <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
            <Card className="min-w-0 p-3 sm:p-4">
              <p className="mb-2 text-sm font-medium">位运算</p>
              <div className="flex items-center gap-2">
                <div className="flex shrink-0 gap-1">
                  {RADIX_LIST.map((radix) => (
                    <button
                      key={radix}
                      type="button"
                      aria-pressed={operandRadix === radix}
                      onClick={() => setOperandRadix(radix)}
                      className={cn(
                        "min-h-8 rounded-md border px-1.5 text-[11px] transition-colors",
                        operandRadix === radix ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      {RADIX_META[radix].label}
                    </button>
                  ))}
                </div>
                <Input
                  value={operandText}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => setOperandText(event.target.value)}
                  placeholder="操作数 / 移位量"
                  className="min-w-0 font-mono text-sm"
                />
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {(Object.keys(BIT_OPS) as BitOp[]).map((op) => (
                  <Button key={op} variant="outline" size="sm" title={BIT_OPS[op].hint} onClick={() => runOp(op)}>
                    <span className="font-mono">{BIT_OPS[op].symbol}</span>
                    <span className="hidden sm:inline">{BIT_OPS[op].label}</span>
                  </Button>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                运算结果直接写回上方数值。移位量按位宽取模（移 {width} 位等于不移），结果一律按 {width} 位截断。
              </p>
              {history.length > 0 && (
                <div className="mt-2 space-y-0.5 border-t pt-2">
                  {history.map((entry) => (
                    <p key={entry.id} className="break-all font-mono text-[11px] leading-4 text-muted-foreground">
                      {entry.text}
                    </p>
                  ))}
                </div>
              )}
            </Card>

            <Card className="min-w-0 p-3 sm:p-4">
              <p className="mb-2 text-sm font-medium">当前值</p>
              <dl className="grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-[11px] text-muted-foreground">无符号十进制</dt>
                  <dd className="break-all font-mono tabular-nums">{summary.unsigned}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[11px] text-muted-foreground">有符号十进制</dt>
                  <dd className="break-all font-mono tabular-nums">{summary.signed}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[11px] text-muted-foreground">字节数</dt>
                  <dd className="font-mono tabular-nums">{width / 8}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[11px] text-muted-foreground">低位字节当 ASCII</dt>
                  <dd className="break-all font-mono">{summary.ascii ?? "—"}</dd>
                </div>
              </dl>
            </Card>
          </div>
        </div>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>全部计算在当前浏览器内用 BigInt 完成，不上传任何数据，64 位十六进制也不会出现精度丢失。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              输入可带 0x / 0o / 0b 前缀，也可用空格、下划线分组；负数按当前位宽的补码写回，因此 -1 在 8 位下显示为
              0xff。
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
