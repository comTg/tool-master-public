"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  BARCODE_FORMATS,
  BARCODE_FORMAT_LIST,
  type BarcodeBatchPlan,
  type BarcodeFormat,
  type BarcodeStyleOptions,
  DEFAULT_BARCODE_STYLE,
  barcodeToPngBlob,
  barcodeToSvgString,
  parseCsv,
  planBarcodeBatch,
  renderBarcodeTo,
  safeBarcodeFileName,
  stripBom,
  validateBarcode,
} from "@/lib/barcode";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import JSZip from "jszip";
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Info,
  LoaderCircle,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

export default function BarcodeGeneratorPage() {
  const [format, setFormat] = useState<BarcodeFormat>("CODE128");
  const [text, setText] = useState(BARCODE_FORMATS.CODE128.sample);
  const [style, setStyle] = useState<BarcodeStyleOptions>(DEFAULT_BARCODE_STYLE);
  const svgRef = useRef<SVGSVGElement>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // 批量
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  // 列信息带上稳定的 key 与列号，渲染时就不必再用数组下标当 key
  const [headers, setHeaders] = useState<{ key: string; label: string; index: number }[]>([]);
  const [column, setColumn] = useState(0);
  const [hasHeader, setHasHeader] = useState(true);
  const [batching, setBatching] = useState(false);
  const [batchDone, setBatchDone] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const meta = BARCODE_FORMATS[format];
  const validation = useMemo(() => validateBarcode(format, text), [format, text]);

  // 预览：内容或样式变化时重画。SVG 预览可无损缩放，比 canvas 在高分屏上更清晰。
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    if (!validation.ok) {
      svg.replaceChildren();
      return;
    }
    let cancelled = false;
    renderBarcodeTo(svg, format, validation.value, style)
      .then(() => {
        if (cancelled) return;
        setRenderError(null);
        // JsBarcode 写死了 width/height 属性，这里改成按容器自适应，窄屏才不会横向溢出。
        // 注意它写的是带单位的「420px」，viewBox 只接受纯数字，必须先剥掉单位。
        const width = Number.parseFloat(svg.getAttribute("width") ?? "");
        const height = Number.parseFloat(svg.getAttribute("height") ?? "");
        if (!Number.isFinite(width) || !Number.isFinite(height)) return;
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        svg.style.width = "100%";
        svg.style.height = "auto";
        svg.style.maxWidth = `${width}px`;
      })
      .catch(() => {
        if (!cancelled) setRenderError("渲染失败，请检查内容是否符合该码制要求");
      });
    return () => {
      cancelled = true;
    };
  }, [format, validation, style]);

  const switchFormat = (next: BarcodeFormat) => {
    setFormat(next);
    // 切换码制后旧内容多半不合规（如字母内容切到 EAN-13），直接换成对应示例更省事
    const current = validateBarcode(next, text);
    if (!current.ok) setText(BARCODE_FORMATS[next].sample);
  };

  const downloadPng = async (scale: number) => {
    if (!validation.ok) return;
    setExporting(true);
    try {
      const blob = await barcodeToPngBlob(format, validation.value, style, scale);
      saveAs(blob, safeBarcodeFileName(validation.value, 1));
      toast.success(`已导出 ${scale}x PNG`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExporting(false);
    }
  };

  const downloadSvg = async () => {
    if (!validation.ok) return;
    setExporting(true);
    try {
      const source = await barcodeToSvgString(format, validation.value, style);
      saveAs(
        new Blob([source], { type: "image/svg+xml;charset=utf-8" }),
        safeBarcodeFileName(validation.value, 1, "svg"),
      );
      toast.success("已导出矢量 SVG");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExporting(false);
    }
  };

  const pickCsv = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("CSV 文件请控制在 2MB 以内");
      return;
    }
    try {
      // 去掉 Excel 导出常见的 UTF-8 BOM，否则第一列表头会多一个不可见字符
      const rows = parseCsv(stripBom(await file.text()));
      if (rows.length === 0) {
        toast.error("CSV 中没有可读取的内容");
        return;
      }
      setCsvRows(rows);
      setHeaders(
        rows[0].map((value, index) => ({
          key: `col-${index}`,
          label: value.trim() || `第 ${index + 1} 列`,
          index,
        })),
      );
      setColumn(0);
      setBatchDone(0);
      toast.success(`已读取 ${rows.length} 行`);
    } catch {
      toast.error("CSV 解析失败，请确认是逗号分隔的文本文件");
    }
  };

  const plan: BarcodeBatchPlan = useMemo(
    () => (csvRows.length > 0 ? planBarcodeBatch(csvRows, column, hasHeader, format) : { rows: [], errors: [] }),
    [csvRows, column, hasHeader, format],
  );

  const runBatch = async () => {
    if (plan.rows.length === 0) {
      toast.error("没有可生成的行，请先上传 CSV 并选择内容列");
      return;
    }
    setBatching(true);
    setBatchDone(0);
    try {
      const zip = new JSZip();
      for (const [index, row] of plan.rows.entries()) {
        const blob = await barcodeToPngBlob(format, row.value, style, 2);
        zip.file(safeBarcodeFileName(row.label || row.value, row.index), blob);
        setBatchDone(index + 1);
      }
      const output = await zip.generateAsync({ type: "blob" });
      saveAs(output, `条形码批量生成-${meta.jsFormat}.zip`);
      toast.success(`已打包 ${plan.rows.length} 张条码`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "批量生成失败");
    } finally {
      setBatching(false);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <Barcode className="size-5 sm:size-6" />
            条形码生成
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            Code128 / EAN-13 / EAN-8 / UPC / Code39 / ITF 一维码，自动计算校验位，纯浏览器本地生成不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          <Label className="text-xs">码制</Label>
          <div className="mt-2 flex flex-wrap gap-2">
            {BARCODE_FORMAT_LIST.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={format === option}
                onClick={() => switchFormat(option)}
                title={BARCODE_FORMATS[option].hint}
                className={cn(
                  "min-h-9 rounded-md border px-3 text-xs transition-colors",
                  format === option ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                )}
              >
                {BARCODE_FORMATS[option].label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-4 text-muted-foreground">{meta.hint}</p>
        </Card>

        <Tabs defaultValue="single" className="w-full">
          <TabsList className="grid h-auto w-full max-w-md grid-cols-2">
            <TabsTrigger value="single" className="min-h-9 cursor-pointer">
              单个生成
            </TabsTrigger>
            <TabsTrigger value="batch" className="min-h-9 cursor-pointer">
              CSV 批量
            </TabsTrigger>
          </TabsList>

          <TabsContent value="single" className="mt-3 sm:mt-4">
            <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,360px)_1fr] lg:gap-4">
              <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
                <Card className="min-w-0 p-3 sm:p-4">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="barcode-text" className="text-xs">
                      条码内容
                    </Label>
                    <Button variant="ghost" size="sm" onClick={() => setText(meta.sample)}>
                      填入示例
                    </Button>
                  </div>
                  <Input
                    id="barcode-text"
                    value={text}
                    spellCheck={false}
                    autoComplete="off"
                    inputMode={meta.digitsOnly ? "numeric" : "text"}
                    aria-invalid={!validation.ok}
                    onChange={(event) => setText(event.target.value)}
                    placeholder={meta.sample}
                    className="mt-2 min-w-0 font-mono text-sm"
                  />
                  {!validation.ok ? (
                    <div className="mt-2 flex gap-2 rounded-md bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      <p className="min-w-0 break-words">{validation.message}</p>
                    </div>
                  ) : (
                    <div className="mt-2 space-y-1 text-[11px] leading-4 text-muted-foreground">
                      <p className="break-all font-mono">实际编码：{validation.value}</p>
                      {validation.note && (
                        <p className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="size-3.5 shrink-0" />
                          {validation.note}
                        </p>
                      )}
                    </div>
                  )}
                </Card>

                <Card className="min-w-0 space-y-3 p-3 sm:p-4">
                  <p className="text-sm font-medium">外观</p>
                  <StyleSlider
                    label="条宽"
                    unit="px"
                    min={1}
                    max={5}
                    step={0.5}
                    value={style.barWidth}
                    onChange={(barWidth) => setStyle((prev) => ({ ...prev, barWidth }))}
                  />
                  <StyleSlider
                    label="高度"
                    unit="px"
                    min={30}
                    max={220}
                    step={5}
                    value={style.height}
                    onChange={(height) => setStyle((prev) => ({ ...prev, height }))}
                  />
                  <StyleSlider
                    label="边距"
                    unit="px"
                    min={0}
                    max={40}
                    step={2}
                    value={style.margin}
                    onChange={(margin) => setStyle((prev) => ({ ...prev, margin }))}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="show-text" className="text-xs font-normal text-muted-foreground">
                      显示可读文字
                    </Label>
                    <Switch
                      id="show-text"
                      checked={style.showText}
                      onCheckedChange={(showText) => setStyle((prev) => ({ ...prev, showText }))}
                    />
                  </div>
                  {style.showText && (
                    <StyleSlider
                      label="字号"
                      unit="px"
                      min={10}
                      max={40}
                      step={1}
                      value={style.fontSize}
                      onChange={(fontSize) => setStyle((prev) => ({ ...prev, fontSize }))}
                    />
                  )}
                  <div className="flex flex-wrap gap-4">
                    <ColorField
                      label="条色"
                      value={style.lineColor}
                      onChange={(lineColor) => setStyle((prev) => ({ ...prev, lineColor }))}
                    />
                    <ColorField
                      label="底色"
                      value={style.background}
                      onChange={(background) => setStyle((prev) => ({ ...prev, background }))}
                    />
                  </div>
                </Card>
              </div>

              <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
                <p className="text-sm font-medium">预览</p>
                <div
                  className="flex min-h-[10rem] w-full min-w-0 items-center justify-center overflow-hidden rounded-md border p-2"
                  style={{ background: style.background }}
                >
                  {validation.ok ? (
                    <svg ref={svgRef} role="img" aria-label={`条形码 ${validation.value}`} className="max-w-full" />
                  ) : (
                    <p className="px-4 text-center text-xs text-muted-foreground">修正内容后这里会显示条码预览</p>
                  )}
                </div>
                {renderError && (
                  <div className="flex gap-2 rounded-md bg-destructive/10 p-2 text-[11px] leading-4 text-destructive">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <p>{renderError}</p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!validation.ok || exporting} onClick={() => void downloadPng(2)}>
                    <Download className="size-4" />
                    PNG 2x
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!validation.ok || exporting}
                    onClick={() => void downloadPng(4)}
                  >
                    <Download className="size-4" />
                    PNG 4x（打印）
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!validation.ok || exporting}
                    onClick={() => void downloadSvg()}
                  >
                    <Download className="size-4" />
                    SVG 矢量
                  </Button>
                </div>
                <p className="text-[11px] leading-4 text-muted-foreground">
                  打印或贴标建议用 SVG / 4x PNG；条宽小于 2px 时在低分辨率打印机上容易糊成一片扫不出来。
                </p>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="batch" className="mt-3 sm:mt-4">
            <Card className="p-3 sm:p-4">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  className="hidden"
                  onChange={(event) => {
                    void pickCsv(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
                <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="size-4" />
                  上传 CSV
                </Button>
                {csvRows.length > 0 && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <FileSpreadsheet className="size-3.5" />共 {csvRows.length} 行
                  </span>
                )}
              </div>

              {csvRows.length > 0 && (
                <div className="mt-3 space-y-3 border-t pt-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="flex items-center gap-2">
                      <Label htmlFor="has-header" className="text-xs font-normal text-muted-foreground">
                        首行是表头
                      </Label>
                      <Switch id="has-header" checked={hasHeader} onCheckedChange={setHasHeader} />
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Label className="text-xs text-muted-foreground">条码内容列</Label>
                      <div className="flex flex-wrap gap-1.5">
                        {headers.map((header) => (
                          <button
                            key={header.key}
                            type="button"
                            aria-pressed={column === header.index}
                            onClick={() => setColumn(header.index)}
                            className={cn(
                              "min-h-8 max-w-[10rem] truncate rounded-md border px-2 text-[11px] transition-colors",
                              column === header.index
                                ? "border-primary bg-primary/10 text-primary"
                                : "hover:bg-muted/60",
                            )}
                          >
                            {header.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] leading-4 text-muted-foreground">
                    可生成 {plan.rows.length} 行
                    {plan.errors.length > 0 && ` · ${plan.errors.length} 行不符合 ${meta.label} 规则（见下方）`}
                    ；文件名取第一列，重复内容会各自成图不会去重。
                  </p>

                  {plan.errors.length > 0 && (
                    <div className="max-h-32 overflow-y-auto rounded-md bg-amber-50 p-2 text-[11px] leading-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                      {plan.errors.slice(0, 20).map((item) => (
                        <p key={`${item.index}-${item.source}`} className="break-all">
                          第 {item.index} 行「{item.source}」：{item.message}
                        </p>
                      ))}
                      {plan.errors.length > 20 && <p>…其余 {plan.errors.length - 20} 行同类问题已省略</p>}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" disabled={batching || plan.rows.length === 0} onClick={() => void runBatch()}>
                      {batching ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />}
                      生成 ZIP
                    </Button>
                    {batching && (
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {batchDone} / {plan.rows.length}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {csvRows.length === 0 && (
                <p className="mt-3 text-[11px] leading-4 text-muted-foreground">
                  CSV 每行一个条码内容，可多列；上传后选择作为条码内容的列。批量使用与上方一致的外观设置，输出 2x PNG。
                </p>
              )}
            </Card>
          </TabsContent>
        </Tabs>

        <Card className="p-3 text-xs leading-5 text-muted-foreground sm:p-4">
          <div className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            <p>条码在当前浏览器内绘制，内容与 CSV 都不会上传服务器。</p>
          </div>
          <div className="mt-2 flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p>
              EAN-13 / EAN-8 / UPC-A / ITF-14 会自动按 GS1 mod-10
              计算校验位：只输数据位即自动补齐，输入了校验位则会核对，
              不一致时拒绝生成，避免做出扫不出来的码。需要存网址、长文本或中文请改用二维码工具。
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}

function StyleSlider({
  label,
  unit,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-normal text-muted-foreground">{label}</Label>
        <span className="text-[11px] tabular-nums text-muted-foreground">
          {value}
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

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Label className="text-xs font-normal text-muted-foreground">{label}</Label>
      <input
        type="color"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        className="h-8 w-12 cursor-pointer rounded border bg-transparent p-0.5"
      />
    </div>
  );
}
