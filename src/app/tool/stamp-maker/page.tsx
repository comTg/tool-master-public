"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { copyImageToClipboard } from "@/lib/clipboard-image";
import {
  DEFAULT_STAMP,
  STAMP_FONTS,
  STAMP_FONT_LIST,
  STAMP_PRESETS,
  type StampBackground,
  type StampCenterShape,
  type StampFontKey,
  type StampOptions,
  type StampShape,
  buildStampFileName,
  measureStampCanvas,
  normalizeStamp,
  pxPerMmForDpi,
  renderStampToCanvas,
  stampToPngBlob,
} from "@/lib/stamp-maker";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Copy, Dices, Download, RotateCcw, Stamp } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

/** 预览画布的目标 CSS 宽度（长边），再乘 devicePixelRatio 保证高分屏清晰 */
const PREVIEW_LONG_CSS_PX = 360;

const SHAPE_OPTIONS: { key: StampShape; label: string }[] = [
  { key: "circle", label: "圆章" },
  { key: "ellipse", label: "椭圆章" },
  { key: "rect", label: "方章 / 条章" },
];

const CENTER_OPTIONS: { key: StampCenterShape; label: string }[] = [
  { key: "star", label: "五角星" },
  { key: "none", label: "留空" },
  { key: "text", label: "文字" },
];

const COLOR_SWATCHES = ["#d9262c", "#c0392b", "#e2231a", "#1e50a2", "#2f6f4e", "#1a1a1a"];

const DPI_OPTIONS: { value: number; label: string }[] = [
  { value: 72, label: "72 屏幕" },
  { value: 150, label: "150 网页" },
  { value: 300, label: "300 印刷" },
  { value: 600, label: "600 高精" },
];

type Backdrop = "checker" | "paper" | "dark";

const BACKDROPS: { key: Backdrop; label: string }[] = [
  { key: "checker", label: "透明" },
  { key: "paper", label: "白纸" },
  { key: "dark", label: "深色" },
];

/** 棋盘格底，用来确认导出的 PNG 确实是透明背景 */
const CHECKER_STYLE: React.CSSProperties = {
  backgroundColor: "#ffffff",
  backgroundImage:
    "linear-gradient(45deg,#e2e8f0 25%,transparent 25%),linear-gradient(-45deg,#e2e8f0 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e2e8f0 75%),linear-gradient(-45deg,transparent 75%,#e2e8f0 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0,0 8px,8px -8px,-8px 0",
};

export default function StampMakerPage() {
  const [options, setOptions] = useState<StampOptions>(DEFAULT_STAMP);
  const [presetKey, setPresetKey] = useState("company");
  const [dpi, setDpi] = useState(300);
  const [background, setBackground] = useState<StampBackground>("transparent");
  const [backdrop, setBackdrop] = useState<Backdrop>("checker");
  const [cssWidth, setCssWidth] = useState(0);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const patch = useCallback((next: Partial<StampOptions>) => {
    setOptions((prev) => normalizeStamp({ ...prev, ...next }));
  }, []);

  const applyPreset = (key: string) => {
    const preset = STAMP_PRESETS.find((item) => item.key === key);
    if (!preset) return;
    setPresetKey(key);
    setOptions((prev) => normalizeStamp({ ...prev, ...preset.patch }));
  };

  const isRing = options.shape !== "rect";

  // 预览：参数一变就重画。做旧是逐像素处理，预览刻意压到 ~360px 长边，滑杆拖动才跟手。
  useEffect(() => {
    const host = canvasRef.current;
    if (!host) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const longMm = Math.max(options.widthMm, options.heightMm, 1);
    try {
      const rendered = renderStampToCanvas(options, (PREVIEW_LONG_CSS_PX / longMm) * dpr);
      host.width = rendered.width;
      host.height = rendered.height;
      const ctx = host.getContext("2d");
      if (!ctx) throw new Error("当前浏览器不支持 Canvas");
      ctx.clearRect(0, 0, host.width, host.height);
      ctx.drawImage(rendered, 0, 0);
      setCssWidth(rendered.width / dpr);
      setRenderError(null);
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : "渲染失败");
    }
  }, [options]);

  const exportSize = useMemo(() => measureStampCanvas(options, pxPerMmForDpi(dpi)), [options, dpi]);

  const handleCopy = async () => {
    setBusy(true);
    try {
      // 直接把 Promise 交给剪贴板助手，Safari 才不会因为 await 打断用户手势而拒写
      await copyImageToClipboard(stampToPngBlob(options, dpi, background));
      toast.success("印章图片已复制，可直接粘贴到文档里");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "复制失败，请改用下载");
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async () => {
    setBusy(true);
    try {
      const blob = await stampToPngBlob(options, dpi, background);
      saveAs(blob, buildStampFileName(options, dpi));
      toast.success(`已导出 ${dpi}dpi PNG`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Stamp className="size-5 sm:size-6" />
            印章生成
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            自定义圆章 / 椭圆章 / 方章，透明底 PNG 一键复制或下载，纯浏览器本地生成不上传
          </p>
        </div>

        <Card className="gap-0 p-3 sm:p-4">
          <Label className="text-xs">章型预设</Label>
          <div className="mt-2 flex flex-wrap gap-2">
            {STAMP_PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                aria-pressed={presetKey === preset.key}
                title={preset.hint}
                onClick={() => applyPreset(preset.key)}
                className={cn(
                  "min-h-9 rounded-md border px-3 text-xs transition-colors",
                  presetKey === preset.key ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                )}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setOptions(DEFAULT_STAMP);
                setPresetKey("company");
              }}
              className="flex min-h-9 items-center gap-1 rounded-md border px-3 text-xs text-muted-foreground transition-colors hover:bg-muted/60"
            >
              <RotateCcw className="size-3.5" />
              恢复默认
            </button>
          </div>
          <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
            {STAMP_PRESETS.find((item) => item.key === presetKey)?.hint}
          </p>
        </Card>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,380px)_1fr] lg:gap-4">
          {/* 预览在窄屏排最前，边调边看；宽屏回到右栏并吸顶 */}
          <div className="order-1 min-w-0 lg:order-2">
            <Card className="gap-3 p-3 sm:p-4 lg:sticky lg:top-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">预览</p>
                <div className="flex gap-1">
                  {BACKDROPS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={backdrop === item.key}
                      onClick={() => setBackdrop(item.key)}
                      className={cn(
                        "min-h-8 rounded-md border px-2 text-[11px] transition-colors",
                        backdrop === item.key ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className="flex min-h-[14rem] w-full min-w-0 items-center justify-center overflow-hidden rounded-md border p-4"
                style={
                  backdrop === "checker"
                    ? CHECKER_STYLE
                    : { backgroundColor: backdrop === "paper" ? "#fdfbf5" : "#1f2937" }
                }
              >
                <canvas
                  ref={canvasRef}
                  aria-label="印章预览"
                  style={{ width: cssWidth ? `${cssWidth}px` : undefined, height: "auto", maxWidth: "100%" }}
                />
              </div>

              {renderError && (
                <p className="rounded-md bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">{renderError}</p>
              )}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <Label className="text-xs">导出精度</Label>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {DPI_OPTIONS.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        aria-pressed={dpi === item.value}
                        onClick={() => setDpi(item.value)}
                        className={cn(
                          "min-h-8 rounded-md border px-2 text-[11px] transition-colors",
                          dpi === item.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor="stamp-white-bg" className="text-xs font-normal text-muted-foreground">
                    补白底
                  </Label>
                  <Switch
                    id="stamp-white-bg"
                    checked={background === "white"}
                    onCheckedChange={(checked) => setBackground(checked ? "white" : "transparent")}
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy || !!renderError} onClick={() => void handleCopy()}>
                  <Copy className="size-4" />
                  复制图片
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !!renderError}
                  onClick={() => void handleDownload()}
                >
                  <Download className="size-4" />
                  下载 PNG
                </Button>
                <Button variant="ghost" size="sm" onClick={() => patch({ seed: Math.floor(Math.random() * 1e9) })}>
                  <Dices className="size-4" />
                  换个做旧
                </Button>
              </div>

              <p className="text-[11px] leading-4 text-muted-foreground">
                导出 {exportSize.width}×{exportSize.height}px（{options.widthMm}×{options.heightMm}mm @ {dpi}dpi）
                {background === "transparent" ? "，透明背景，可直接盖到文档上" : "，已补白底"}
              </p>
              <p className="text-[11px] leading-4 text-muted-foreground">
                章面内容全部由你输入，生成的只是普通图片，请仅用于设计稿、预览与个人用途。
              </p>
            </Card>
          </div>

          {/* 参数区 */}
          <div className="order-2 flex min-w-0 flex-col gap-3 sm:gap-4 lg:order-1">
            <Card className="gap-3 p-3 sm:p-4">
              <p className="text-sm font-medium">章体</p>
              <div className="flex flex-wrap gap-2">
                {SHAPE_OPTIONS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={options.shape === item.key}
                    onClick={() => patch({ shape: item.key })}
                    className={cn(
                      "min-h-9 flex-1 rounded-md border px-3 text-xs transition-colors",
                      options.shape === item.key ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <NumField
                label={options.shape === "circle" ? "直径" : "宽"}
                unit="mm"
                min={10}
                max={80}
                step={0.5}
                value={options.widthMm}
                onChange={(widthMm) => patch({ widthMm })}
              />
              {options.shape !== "circle" && (
                <NumField
                  label="高"
                  unit="mm"
                  min={8}
                  max={80}
                  step={0.5}
                  value={options.heightMm}
                  onChange={(heightMm) => patch({ heightMm })}
                />
              )}
              <NumField
                label="边框线宽"
                unit="mm"
                min={0}
                max={3}
                step={0.1}
                value={options.borderMm}
                onChange={(borderMm) => patch({ borderMm })}
              />
              <NumField
                label="内圈线宽"
                unit="mm"
                min={0}
                max={1.5}
                step={0.1}
                value={options.innerBorderMm}
                onChange={(innerBorderMm) => patch({ innerBorderMm })}
              />
              {options.innerBorderMm > 0 && (
                <NumField
                  label="内圈间距"
                  unit="mm"
                  min={0.2}
                  max={5}
                  step={0.1}
                  value={options.innerGapMm}
                  onChange={(innerGapMm) => patch({ innerGapMm })}
                />
              )}
              {options.shape === "rect" && (
                <NumField
                  label="圆角"
                  unit="mm"
                  min={0}
                  max={10}
                  step={0.5}
                  value={options.cornerMm}
                  onChange={(cornerMm) => patch({ cornerMm })}
                />
              )}
            </Card>

            <Card className="gap-3 p-3 sm:p-4">
              <p className="text-sm font-medium">字体</p>
              <div className="flex flex-wrap gap-2">
                {STAMP_FONT_LIST.map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={options.font === key}
                    onClick={() => patch({ font: key as StampFontKey })}
                    className={cn(
                      "min-h-9 rounded-md border px-3 text-xs transition-colors",
                      options.font === key ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                    )}
                    style={{ fontFamily: STAMP_FONTS[key].stack }}
                  >
                    {STAMP_FONTS[key].label}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="stamp-bold" className="text-xs font-normal text-muted-foreground">
                  加粗
                </Label>
                <Switch id="stamp-bold" checked={options.bold} onCheckedChange={(bold) => patch({ bold })} />
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">
                用的是系统已装字体，本机没装对应中文字体时浏览器会自动回退到相近字体。
              </p>
            </Card>

            {isRing ? (
              <>
                <Card className="gap-3 p-3 sm:p-4">
                  <p className="text-sm font-medium">环绕文字</p>
                  <Input
                    value={options.arcText}
                    spellCheck={false}
                    placeholder="公司或机构全称"
                    onChange={(event) => patch({ arcText: event.target.value })}
                    className="min-w-0 text-sm"
                  />
                  <NumField
                    label="字号"
                    unit="mm"
                    min={2}
                    max={10}
                    step={0.1}
                    value={options.arcFontMm}
                    onChange={(arcFontMm) => patch({ arcFontMm })}
                  />
                  <NumField
                    label="字间距"
                    unit="mm"
                    min={-1}
                    max={4}
                    step={0.1}
                    value={options.arcTrackingMm}
                    onChange={(arcTrackingMm) => patch({ arcTrackingMm })}
                  />
                  <NumField
                    label="距边框"
                    unit="mm"
                    min={0}
                    max={8}
                    step={0.1}
                    value={options.arcInsetMm}
                    onChange={(arcInsetMm) => patch({ arcInsetMm })}
                  />
                  <NumField
                    label="字形拉长"
                    unit="×"
                    min={0.8}
                    max={1.8}
                    step={0.05}
                    value={options.arcStretch}
                    onChange={(arcStretch) => patch({ arcStretch })}
                  />
                  <NumField
                    label="最大跨度"
                    unit="°"
                    min={60}
                    max={350}
                    step={5}
                    value={options.arcSpanDeg}
                    onChange={(arcSpanDeg) => patch({ arcSpanDeg })}
                  />
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    名称排不下时会自动横向压扁挤进这个跨度内，不会绕过两侧压到中间的文字。
                  </p>
                </Card>

                <Card className="gap-3 p-3 sm:p-4">
                  <p className="text-sm font-medium">中心</p>
                  <div className="flex flex-wrap gap-2">
                    {CENTER_OPTIONS.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        aria-pressed={options.centerShape === item.key}
                        onClick={() => patch({ centerShape: item.key })}
                        className={cn(
                          "min-h-9 flex-1 rounded-md border px-3 text-xs transition-colors",
                          options.centerShape === item.key
                            ? "border-primary bg-primary/10 text-primary"
                            : "hover:bg-muted/60",
                        )}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  {options.centerShape === "star" && (
                    <NumField
                      label="五角星直径"
                      unit="mm"
                      min={4}
                      max={30}
                      step={0.5}
                      value={options.starSizeMm}
                      onChange={(starSizeMm) => patch({ starSizeMm })}
                    />
                  )}
                  {options.centerShape === "text" && (
                    <>
                      <Input
                        value={options.centerText}
                        spellCheck={false}
                        placeholder="中心一行文字，如税号"
                        onChange={(event) => patch({ centerText: event.target.value })}
                        className="min-w-0 text-sm"
                      />
                      <NumField
                        label="字号"
                        unit="mm"
                        min={2}
                        max={10}
                        step={0.1}
                        value={options.centerFontMm}
                        onChange={(centerFontMm) => patch({ centerFontMm })}
                      />
                    </>
                  )}
                </Card>

                <Card className="gap-3 p-3 sm:p-4">
                  <p className="text-sm font-medium">横排文字</p>
                  <Input
                    value={options.midText}
                    spellCheck={false}
                    placeholder="如：合同专用章（留空则不显示）"
                    onChange={(event) => patch({ midText: event.target.value })}
                    className="min-w-0 text-sm"
                  />
                  <NumField
                    label="字号"
                    unit="mm"
                    min={2}
                    max={10}
                    step={0.1}
                    value={options.midFontMm}
                    onChange={(midFontMm) => patch({ midFontMm })}
                  />
                  <NumField
                    label="字间距"
                    unit="mm"
                    min={-1}
                    max={5}
                    step={0.1}
                    value={options.midTrackingMm}
                    onChange={(midTrackingMm) => patch({ midTrackingMm })}
                  />
                  <NumField
                    label="上下位置"
                    unit="mm"
                    min={-20}
                    max={20}
                    step={0.5}
                    value={options.midOffsetMm}
                    onChange={(midOffsetMm) => patch({ midOffsetMm })}
                  />
                </Card>

                <Card className="gap-3 p-3 sm:p-4">
                  <p className="text-sm font-medium">底部弧形文字</p>
                  <Input
                    value={options.bottomText}
                    spellCheck={false}
                    placeholder="如：编号 / 税号 / 英文名（留空则不显示）"
                    onChange={(event) => patch({ bottomText: event.target.value })}
                    className="min-w-0 font-mono text-sm"
                  />
                  <NumField
                    label="字号"
                    unit="mm"
                    min={1.5}
                    max={6}
                    step={0.1}
                    value={options.bottomFontMm}
                    onChange={(bottomFontMm) => patch({ bottomFontMm })}
                  />
                  <NumField
                    label="字间距"
                    unit="mm"
                    min={-1}
                    max={4}
                    step={0.1}
                    value={options.bottomTrackingMm}
                    onChange={(bottomTrackingMm) => patch({ bottomTrackingMm })}
                  />
                  <NumField
                    label="距边框"
                    unit="mm"
                    min={0}
                    max={8}
                    step={0.1}
                    value={options.bottomInsetMm}
                    onChange={(bottomInsetMm) => patch({ bottomInsetMm })}
                  />
                  <NumField
                    label="最大跨度"
                    unit="°"
                    min={60}
                    max={350}
                    step={5}
                    value={options.bottomSpanDeg}
                    onChange={(bottomSpanDeg) => patch({ bottomSpanDeg })}
                  />
                </Card>
              </>
            ) : (
              <Card className="gap-3 p-3 sm:p-4">
                <p className="text-sm font-medium">章面文字</p>
                <Textarea
                  value={options.gridText}
                  spellCheck={false}
                  rows={2}
                  placeholder={"如：张三之印\n换行可手动分列 / 分排"}
                  onChange={(event) => patch({ gridText: event.target.value })}
                  className="min-w-0 text-sm"
                />
                <p className="text-[11px] leading-4 text-muted-foreground">
                  不换行时按字数与章面比例自动排版（四字自动成 2×2）；换行则每行单独成一列（竖排）或一排（横排）。
                </p>
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="stamp-vertical" className="text-xs font-normal text-muted-foreground">
                    竖排右起（传统名章）
                  </Label>
                  <Switch
                    id="stamp-vertical"
                    checked={options.gridVertical}
                    onCheckedChange={(gridVertical) => patch({ gridVertical })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="stamp-inverted" className="text-xs font-normal text-muted-foreground">
                    白文（整块填色、文字镂空）
                  </Label>
                  <Switch
                    id="stamp-inverted"
                    checked={options.gridInverted}
                    onCheckedChange={(gridInverted) => patch({ gridInverted })}
                  />
                </div>
                <NumField
                  label="字号占格"
                  unit="×"
                  min={0.5}
                  max={1.2}
                  step={0.02}
                  value={options.gridFontScale}
                  onChange={(gridFontScale) => patch({ gridFontScale })}
                />
                <NumField
                  label="文字留白"
                  unit="mm"
                  min={0}
                  max={8}
                  step={0.1}
                  value={options.gridPaddingMm}
                  onChange={(gridPaddingMm) => patch({ gridPaddingMm })}
                />
              </Card>
            )}

            <Card className="gap-3 p-3 sm:p-4">
              <p className="text-sm font-medium">颜色与做旧</p>
              <div className="flex flex-wrap items-center gap-2">
                {COLOR_SWATCHES.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={`使用颜色 ${color}`}
                    aria-pressed={options.color.toLowerCase() === color}
                    onClick={() => patch({ color })}
                    className={cn(
                      "size-7 rounded-full border-2 transition-transform",
                      options.color.toLowerCase() === color
                        ? "border-foreground scale-110"
                        : "border-transparent hover:scale-105",
                    )}
                    style={{ backgroundColor: color }}
                  />
                ))}
                <input
                  type="color"
                  value={options.color}
                  aria-label="自定义印色"
                  onChange={(event) => patch({ color: event.target.value })}
                  className="h-8 w-12 cursor-pointer rounded border bg-transparent p-0.5"
                />
              </div>
              <NumField
                label="做旧磨损"
                unit=""
                min={0}
                max={1}
                step={0.02}
                digits={2}
                value={options.distress}
                onChange={(distress) => patch({ distress })}
              />
              <NumField
                label="不透明度"
                unit=""
                min={0.3}
                max={1}
                step={0.02}
                digits={2}
                value={options.opacity}
                onChange={(opacity) => patch({ opacity })}
              />
              <NumField
                label="旋转"
                unit="°"
                min={-30}
                max={30}
                step={1}
                value={options.rotationDeg}
                onChange={(rotationDeg) => patch({ rotationDeg })}
              />
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function NumField({
  label,
  unit,
  min,
  max,
  step,
  value,
  digits = 1,
  onChange,
}: {
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  value: number;
  digits?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-normal text-muted-foreground">{label}</Label>
        <span className="text-[11px] tabular-nums text-muted-foreground">
          {Number.isInteger(value) ? value : value.toFixed(digits)}
          {unit}
        </span>
      </div>
      <Slider
        className="mt-2"
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={(next) => onChange(next[0])}
      />
    </div>
  );
}
