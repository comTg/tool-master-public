"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { type CsvQrRow, getCsvQrRows, parseCsv, safeQrFileName } from "@/lib/qr-code";
import JSZip from "jszip";
import { Download, FileSpreadsheet, LoaderCircle, Upload } from "lucide-react";
import type QRCodeStyling from "qr-code-styling";
import type { DotType, ErrorCorrectionLevel, Options } from "qr-code-styling";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type QrStyle = "dots" | "rounded" | "square";

interface QrSettings {
  size: number;
  foreground: string;
  background: string;
  errorCorrectionLevel: ErrorCorrectionLevel;
  dotStyle: QrStyle;
  logo: string;
}

const MAX_BATCH_ITEMS = 200;

function makeQrOptions(data: string, settings: QrSettings): Options {
  const dotType: Record<QrStyle, DotType> = {
    dots: "dots",
    rounded: "rounded",
    square: "square",
  };
  return {
    type: "canvas",
    width: settings.size,
    height: settings.size,
    data,
    margin: Math.max(8, Math.round(settings.size * 0.045)),
    qrOptions: { errorCorrectionLevel: settings.errorCorrectionLevel },
    dotsOptions: { type: dotType[settings.dotStyle], color: settings.foreground },
    cornersSquareOptions: {
      type: settings.dotStyle === "dots" ? "extra-rounded" : settings.dotStyle,
      color: settings.foreground,
    },
    cornersDotOptions: { type: settings.dotStyle === "dots" ? "dot" : settings.dotStyle, color: settings.foreground },
    backgroundOptions: { color: settings.background },
    ...(settings.logo
      ? {
          image: settings.logo,
          imageOptions: {
            hideBackgroundDots: true,
            imageSize: 0.22,
            margin: 5,
          },
        }
      : {}),
  };
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("文件读取失败"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsText(file);
  });
}

function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("图片读取失败"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}

export function QRGenerator() {
  const [text, setText] = useState("");
  const [settings, setSettings] = useState<QrSettings>({
    size: 280,
    foreground: "#111827",
    background: "#ffffff",
    errorCorrectionLevel: "H",
    dotStyle: "rounded",
    logo: "",
  });
  const [batchRows, setBatchRows] = useState<CsvQrRow[]>([]);
  const [batchHeaders, setBatchHeaders] = useState<string[]>([]);
  const [selectedColumn, setSelectedColumn] = useState(0);
  const [hasHeader, setHasHeader] = useState(true);
  const [rawCsvRows, setRawCsvRows] = useState<string[][]>([]);
  const [isBatching, setIsBatching] = useState(false);
  const [batchProgress, setBatchProgress] = useState(0);
  const previewRef = useRef<HTMLDivElement>(null);
  const qrCodeRef = useRef<QRCodeStyling | null>(null);

  const previewOptions = useMemo(() => makeQrOptions(text || "https://example.com", settings), [text, settings]);

  useEffect(() => {
    let cancelled = false;
    void import("qr-code-styling")
      .then(({ default: QRCodeStyling }) => {
        if (cancelled || !previewRef.current) return;
        if (!qrCodeRef.current) {
          qrCodeRef.current = new QRCodeStyling(previewOptions);
          previewRef.current.replaceChildren();
          qrCodeRef.current.append(previewRef.current);
        } else {
          qrCodeRef.current.update(previewOptions);
        }
      })
      .catch(() => toast.error("二维码渲染组件加载失败"));
    return () => {
      cancelled = true;
    };
  }, [previewOptions]);

  useEffect(() => {
    setBatchRows(getCsvQrRows(rawCsvRows, selectedColumn, hasHeader));
  }, [rawCsvRows, selectedColumn, hasHeader]);

  const updateSettings = <K extends keyof QrSettings>(key: K, value: QrSettings[K]) => {
    setSettings((current) => ({ ...current, [key]: value }));
  };

  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1024 * 1024) {
      toast.error("Logo 请控制在 1MB 以内");
      return;
    }
    try {
      updateSettings("logo", await readImageAsDataUrl(file));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Logo 读取失败");
    }
  };

  const downloadSingle = async () => {
    if (!text.trim()) {
      toast.error("请先输入二维码内容");
      return;
    }
    try {
      // 单张导出独立创建实例，避免输入刚更新时预览的异步渲染尚未完成。
      const { default: QRCodeStyling } = await import("qr-code-styling");
      const qr = new QRCodeStyling(makeQrOptions(text, settings));
      await qr.download({ name: "美化二维码", extension: "png" });
    } catch {
      toast.error("二维码导出失败");
    }
  };

  const uploadCsv = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("CSV 文件请控制在 2MB 以内");
      return;
    }
    try {
      const rows = parseCsv((await readFile(file)).replace(/^\uFEFF/, ""));
      if (rows.length === 0) {
        toast.error("CSV 中没有可读取的内容");
        return;
      }
      setRawCsvRows(rows);
      setBatchHeaders(rows[0].map((value, index) => value.trim() || `第 ${index + 1} 列`));
      setSelectedColumn(0);
      setHasHeader(true);
      toast.success(`已读取 ${Math.max(0, rows.length - 1)} 条数据`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "CSV 读取失败");
    }
  };

  const downloadBatch = async () => {
    const rows = batchRows.slice(0, MAX_BATCH_ITEMS);
    if (rows.length === 0) {
      toast.error("请先上传 CSV，并选择包含二维码内容的列");
      return;
    }
    setIsBatching(true);
    setBatchProgress(0);
    try {
      const [{ default: QRCodeStyling }, { saveAs }] = await Promise.all([
        import("qr-code-styling"),
        import("file-saver"),
      ]);
      const zip = new JSZip();
      for (const [index, row] of rows.entries()) {
        const qr = new QRCodeStyling(makeQrOptions(row.value, settings));
        const raw = await qr.getRawData("png");
        if (raw) zip.file(safeQrFileName(row.label || row.value, row.index), raw);
        setBatchProgress(index + 1);
      }
      const output = await zip.generateAsync({ type: "blob" });
      saveAs(output, "二维码批量生成.zip");
      toast.success(`已打包 ${rows.length} 张二维码`);
    } catch {
      toast.error("批量生成失败，请缩短内容或移除过大的 Logo");
    } finally {
      setIsBatching(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(260px,0.72fr)]">
        <Card className="min-w-0">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">美化二维码</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="qr-text">二维码内容</Label>
              <Textarea
                id="qr-text"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder="输入网址、文本或联系方式"
                className="min-h-20 resize-y"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="qr-foreground">前景色</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="qr-foreground"
                    type="color"
                    value={settings.foreground}
                    onChange={(event) => updateSettings("foreground", event.target.value)}
                    className="h-9 w-12 p-1"
                  />
                  <span className="font-mono text-xs">{settings.foreground.toUpperCase()}</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="qr-background">背景色</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="qr-background"
                    type="color"
                    value={settings.background}
                    onChange={(event) => updateSettings("background", event.target.value)}
                    className="h-9 w-12 p-1"
                  />
                  <span className="font-mono text-xs">{settings.background.toUpperCase()}</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="qr-level">容错等级</Label>
                <select
                  id="qr-level"
                  value={settings.errorCorrectionLevel}
                  onChange={(event) =>
                    updateSettings("errorCorrectionLevel", event.target.value as ErrorCorrectionLevel)
                  }
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                >
                  <option value="L">L · 约 7%</option>
                  <option value="M">M · 约 15%</option>
                  <option value="Q">Q · 约 25%</option>
                  <option value="H">H · 约 30%（推荐 Logo）</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="qr-style">圆点样式</Label>
                <select
                  id="qr-style"
                  value={settings.dotStyle}
                  onChange={(event) => updateSettings("dotStyle", event.target.value as QrStyle)}
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                >
                  <option value="rounded">圆角模块</option>
                  <option value="dots">圆点模块</option>
                  <option value="square">方形模块</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="qr-size">导出尺寸</Label>
                <span className="font-mono text-sm tabular-nums">{settings.size}px</span>
              </div>
              <Slider
                id="qr-size"
                min={180}
                max={960}
                step={20}
                value={[settings.size]}
                onValueChange={([value]) => updateSettings("size", value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="qr-logo">嵌入 Logo（可选）</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="qr-logo"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={(event) => void uploadLogo(event.target.files?.[0])}
                  className="max-w-full cursor-pointer"
                />
                {settings.logo && (
                  <Button type="button" size="sm" variant="outline" onClick={() => updateSettings("logo", "")}>
                    移除 Logo
                  </Button>
                )}
              </div>
              {settings.logo && settings.errorCorrectionLevel !== "H" && (
                <p className="text-xs text-amber-600">嵌入 Logo 建议使用 H 容错等级，以提升扫码容错。</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">实时预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-72 flex-col items-center justify-center gap-4">
            <div
              ref={previewRef}
              className="max-w-full overflow-hidden rounded-md border bg-white p-2"
              aria-label="二维码预览"
            />
            <Button onClick={downloadSingle} disabled={!text.trim()} className="w-full gap-2 sm:w-auto">
              <Download className="size-4" />
              下载 PNG
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <FileSpreadsheet className="size-4" />
            CSV 批量生成
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm leading-6 text-muted-foreground">
            上传 CSV 后选择一列作为二维码内容；最多一次生成 {MAX_BATCH_ITEMS} 张 PNG，并在浏览器本地打包
            ZIP，不上传文件。
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => void uploadCsv(event.target.files?.[0])}
              className="max-w-full cursor-pointer"
              aria-label="上传 CSV 文件"
            />
            {rawCsvRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedColumn}
                  onChange={(event) => setSelectedColumn(Number(event.target.value))}
                  className="h-9 max-w-44 rounded-md border bg-background px-2 text-sm"
                >
                  {batchHeaders.map((header, index) => (
                    <option key={header} value={index}>
                      {header}
                    </option>
                  ))}
                </select>
                <div className="flex min-h-9 items-center gap-2 text-sm">
                  <Switch checked={hasHeader} onCheckedChange={setHasHeader} />
                  首行为表头
                </div>
              </div>
            )}
          </div>
          {rawCsvRows.length > 0 && (
            <p className="text-xs text-muted-foreground">
              已识别 {batchRows.length} 条有效内容
              {batchRows.length > MAX_BATCH_ITEMS ? `，将仅导出前 ${MAX_BATCH_ITEMS} 条` : ""}。
            </p>
          )}
          <Button onClick={downloadBatch} disabled={isBatching || batchRows.length === 0} className="gap-2">
            {isBatching ? <LoaderCircle className="size-4 animate-spin" /> : <Upload className="size-4" />}
            {isBatching ? `正在生成 ${batchProgress}/${Math.min(batchRows.length, MAX_BATCH_ITEMS)}` : "生成并下载 ZIP"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
