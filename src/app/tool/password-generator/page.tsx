"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  type PasswordOptions,
  analyzePassword,
  generatePassphrase,
  generateReadablePassword,
} from "@/lib/password-generator";
import { cn } from "@/lib/utils";
import { Check, Copy, Eye, EyeOff, KeyRound, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

type GeneratorMode = "password" | "passphrase";

const DEFAULT_OPTIONS: PasswordOptions = {
  length: 18,
  uppercase: true,
  lowercase: true,
  digits: true,
  symbols: true,
  excludeAmbiguous: true,
};

const LEVEL_COLORS = {
  弱: "bg-red-500",
  一般: "bg-amber-500",
  强: "bg-emerald-500",
  很强: "bg-sky-500",
};

export default function PasswordGeneratorPage() {
  const [mode, setMode] = useState<GeneratorMode>("password");
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [phraseCount, setPhraseCount] = useState(6);
  const [separator, setSeparator] = useState("-");
  const [password, setPassword] = useState("");
  const [entropyOverride, setEntropyOverride] = useState<number | undefined>();
  const [showPassword, setShowPassword] = useState(true);
  const [copied, setCopied] = useState(false);

  const analysis = useMemo(() => analyzePassword(password, entropyOverride), [password, entropyOverride]);

  const generate = () => {
    try {
      if (mode === "password") {
        setPassword(generateReadablePassword(options));
        setEntropyOverride(undefined);
      } else {
        const result = generatePassphrase(phraseCount, separator);
        setPassword(result.value);
        setEntropyOverride(result.entropy);
      }
      setCopied(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "生成失败");
    }
  };

  const copyPassword = async () => {
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
      toast.success("已复制到剪贴板");
    } catch {
      toast.error("复制失败，请检查浏览器剪贴板权限");
    }
  };

  const updateOption = <K extends keyof PasswordOptions>(key: K, value: PasswordOptions[K]) => {
    setOptions((current) => ({ ...current, [key]: value }));
  };

  const activeTypes = [options.uppercase, options.lowercase, options.digits, options.symbols].filter(Boolean).length;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="flex items-center justify-center gap-2 text-center">
          <KeyRound className="size-5 sm:size-6" />
          <h1 className="text-lg font-bold sm:text-2xl">密码生成器与强度检测</h1>
          <span className="ml-1 hidden text-xs font-normal text-muted-foreground md:inline">
            全程浏览器本地生成、检测与复制，不保存、不上传
          </span>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] lg:gap-4">
          <Card className="min-w-0 p-4 sm:p-5">
            <div className="mb-4 grid grid-cols-2 gap-2">
              {(
                [
                  ["password", "可读随机密码", "排除易混字符"],
                  ["passphrase", "密码短语", "随机单词，更易记"],
                ] as const
              ).map(([key, title, hint]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMode(key)}
                  className={cn(
                    "rounded-lg border p-3 text-left transition-colors",
                    mode === key ? "border-primary bg-primary/10" : "border-border hover:bg-muted",
                  )}
                >
                  <div className="text-sm font-medium">{title}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>
                </button>
              ))}
            </div>

            {mode === "password" ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="password-length">长度</Label>
                    <span className="font-mono text-sm tabular-nums">{options.length} 位</span>
                  </div>
                  <Slider
                    id="password-length"
                    min={Math.max(8, activeTypes)}
                    max={48}
                    value={[options.length]}
                    onValueChange={([value]) => updateOption("length", value)}
                  />
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      ["uppercase", "大写字母 A-Z"],
                      ["lowercase", "小写字母 a-z"],
                      ["digits", "数字 2-9"],
                      ["symbols", "符号 ! @ # …"],
                    ] as const
                  ).map(([key, label]) => (
                    <div
                      key={key}
                      className="flex min-h-9 items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
                    >
                      {label}
                      <Switch checked={options[key]} onCheckedChange={(value) => updateOption(key, value)} />
                    </div>
                  ))}
                </div>
                <div className="flex min-h-9 items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  排除易混淆字符（0/O、1/I/l 等）
                  <Switch
                    checked={options.excludeAmbiguous}
                    onCheckedChange={(value) => updateOption("excludeAmbiguous", value)}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="phrase-count">单词数</Label>
                    <span className="font-mono text-sm tabular-nums">{phraseCount} 个</span>
                  </div>
                  <Slider
                    id="phrase-count"
                    min={3}
                    max={10}
                    value={[phraseCount]}
                    onValueChange={([value]) => setPhraseCount(value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="phrase-separator">分隔符</Label>
                  <div className="flex flex-wrap gap-2">
                    {["-", ".", "_", " "].map((item) => (
                      <Button
                        key={item}
                        type="button"
                        size="sm"
                        variant={separator === item ? "default" : "outline"}
                        onClick={() => setSeparator(item)}
                      >
                        {item === " " ? "空格" : item}
                      </Button>
                    ))}
                  </div>
                </div>
                <p className="rounded-md bg-muted p-3 text-xs leading-5 text-muted-foreground">
                  短语由本地随机单词表组成。为抵抗离线猜测，建议至少使用 6 个词，并为每个网站生成不同短语。
                </p>
              </div>
            )}

            <Button className="mt-5 w-full gap-2" onClick={generate}>
              <RefreshCw className="size-4" />
              生成{mode === "password" ? "密码" : "短语"}
            </Button>
          </Card>

          <Card className="min-w-0 p-4 sm:p-5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <Label htmlFor="generated-password">密码与强度检测</Label>
              {password && <span className="text-sm font-medium">{analysis.level}</span>}
            </div>
            <div className="flex min-w-0 gap-2">
              <Input
                id="generated-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setEntropyOverride(undefined);
                }}
                placeholder="生成或输入密码以检测"
                className="min-w-0 font-mono"
                autoComplete="new-password"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setShowPassword((value) => !value)}
                aria-label="显示或隐藏密码"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={copyPassword}
                disabled={!password}
                aria-label="复制密码"
              >
                {copied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
              </Button>
            </div>

            {password ? (
              <div className="mt-5 space-y-4">
                <div>
                  <div className="mb-2 flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">估算熵值</span>
                    <span className="font-mono font-medium">{analysis.entropy.toFixed(1)} bits</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full transition-all", LEVEL_COLORS[analysis.level])}
                      style={{ width: `${Math.min(100, Math.max(8, (analysis.entropy / 100) * 100))}%` }}
                    />
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {entropyOverride === undefined
                      ? "按字符集随机独立的上限估算；人工规律会显著降低真实安全性。"
                      : "按随机单词表大小估算。"}
                  </p>
                </div>

                <div className="space-y-2">
                  {analysis.risks.map((risk) => (
                    <div key={risk} className="flex gap-2 rounded-md bg-muted/70 p-2.5 text-sm leading-5">
                      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
                      <span>{risk}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                <Sparkles className="size-6" />
                选择一种生成方式，或直接粘贴文本进行本地检测。
              </div>
            )}
          </Card>
        </div>

        <Card className="border-amber-200 bg-amber-50/60 p-4 text-sm leading-6 dark:border-amber-900 dark:bg-amber-950/20">
          <div className="flex gap-2">
            <ShieldAlert className="mt-1 size-4 shrink-0 text-amber-600" />
            <div>
              <span className="font-medium">泄露风险提示：</span>
              为保证密码不出本机，本工具不会查询在线泄露库，也无法确认某个现有密码是否已泄露。请勿复用旧密码；若怀疑泄露，请立即在对应服务中更换为新的、唯一的密码，并开启双重验证。
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
