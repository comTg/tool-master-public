"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  BG_FORMAT_LABELS,
  BG_MODELS,
  type BgFill,
  type BgModelId,
  type BgOutputFormat,
  DEFAULT_EDGE_OPTIONS,
  DEFAULT_MODEL,
  type EdgeOptions,
  canvasToBlob,
  clearModelCache,
  composeCutout,
  fitSourceSize,
  isModelCached,
  maskToAlpha,
  outputFileName,
  supportsWebGpu,
  toInputTensor,
} from "@/lib/bg-removal";
import { BgRemover } from "@/lib/bg-removal-engine";
import { formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { Cpu, Download, Eraser, ImagePlus, Loader2, RotateCcw, Trash2, Wand2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

/** 透明区域的棋盘格底纹（预览用，不会进导出的图） */
const CHECKERBOARD = "repeating-conic-gradient(rgb(203 213 225 / 0.9) 0% 25%, transparent 0% 50%) 50% / 16px 16px";

const COLOR_PRESETS = ["#ffffff", "#000000", "#f1f5f9", "#2563eb", "#16a34a", "#dc2626"];

interface SourceImage {
  name: string;
  bitmap: ImageBitmap;
  width: number;
  height: number;
  previewUrl: string;
  /** 是否因为超过最长边上限被缩放过 */
  scaled: boolean;
}

interface Matte {
  mask: Float32Array;
  size: number;
  elapsedMs: number;
  /**
   * 产出这份 mask 的模型是否需要归一化。跟着结果一起存，
   * 否则用户抠完图后切换模型（但没重跑）会用错误的归一化方式重新合成。
   */
  normalize: boolean;
}

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || /\.(avif|bmp|gif|jpe?g|png|webp)$/i.test(file.name);
}

export default function ImageBgRemovalPage() {
  const [source, setSource] = useState<SourceImage | null>(null);
  const [matte, setMatte] = useState<Matte | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);

  const [modelId, setModelId] = useState<BgModelId>(DEFAULT_MODEL);
  const [preferWebGpu, setPreferWebGpu] = useState(true);
  const [modelCached, setModelCached] = useState(false);
  const [backend, setBackend] = useState<string | null>(null);
  // 服务端渲染时拿不到 navigator，必须等挂载后再探测，否则会 hydration 不匹配
  const [webGpuAvailable, setWebGpuAvailable] = useState(false);

  const [edge, setEdge] = useState<EdgeOptions>(DEFAULT_EDGE_OPTIONS);
  const [background, setBackground] = useState<BgFill>({ kind: "transparent" });
  const [bgImageName, setBgImageName] = useState<string | null>(null);
  const [format, setFormat] = useState<BgOutputFormat>("image/png");
  const [quality, setQuality] = useState(0.92);

  const [status, setStatus] = useState<string>("");
  const [progress, setProgress] = useState(0);
  const [working, setWorking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [compare, setCompare] = useState(50);

  const engineRef = useRef<BgRemover | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);

  const spec = BG_MODELS[modelId];

  useEffect(() => {
    setWebGpuAvailable(supportsWebGpu());
    engineRef.current = new BgRemover();
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    isModelCached(BG_MODELS[modelId]).then((cached) => {
      if (alive) setModelCached(cached);
    });
    return () => {
      alive = false;
    };
  }, [modelId]);

  // ------------------------------------------------------------ 选图

  const loadFile = useCallback(async (file: File) => {
    if (!isImageFile(file)) {
      toast.error("请选择图片文件");
      return;
    }
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const fit = fitSourceSize(bitmap.width, bitmap.height);
      setSource((previous) => {
        if (previous) {
          previous.bitmap.close();
          URL.revokeObjectURL(previous.previewUrl);
        }
        return {
          name: file.name || "clipboard.png",
          bitmap,
          width: fit.width,
          height: fit.height,
          previewUrl: URL.createObjectURL(file),
          scaled: fit.scaled,
        };
      });
      setMatte(null);
      setResultBlob(null);
      setResultUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return null;
      });
      if (fit.scaled) toast.info(`图片较大，已缩到最长边 ${Math.max(fit.width, fit.height)}px 以内处理`);
    } catch {
      toast.error("图片解码失败，请换一张试试");
    }
  }, []);

  // 粘贴：整页监听，用户不需要先聚焦某个输入框
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void loadFile(file);
          }
          return;
        }
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [loadFile]);

  // 卸载时释放 ImageBitmap 与 objectURL。用 ref 存最新值，
  // 直接在空依赖的 effect 里闭包捕获 state 只会拿到首帧的 null，等于不清理。
  const cleanupRef = useRef<{ source: SourceImage | null; resultUrl: string | null }>({
    source: null,
    resultUrl: null,
  });
  cleanupRef.current = { source, resultUrl };
  useEffect(
    () => () => {
      const { source: lastSource, resultUrl: lastUrl } = cleanupRef.current;
      if (lastSource) {
        lastSource.bitmap.close();
        URL.revokeObjectURL(lastSource.previewUrl);
      }
      if (lastUrl) URL.revokeObjectURL(lastUrl);
    },
    [],
  );

  // ------------------------------------------------------------ 推理

  const run = async () => {
    const engine = engineRef.current;
    if (!engine || !source || working) return;
    setWorking(true);
    setProgress(0);
    try {
      setStatus(modelCached ? "正在准备模型…" : `正在下载模型（${spec.sizeLabel}，只需一次）…`);
      const active = await engine.prepare(modelId, preferWebGpu, (update) => {
        if (update.stage === "download" && update.total) {
          const loaded = update.loaded ?? 0;
          setProgress(Math.round((loaded / update.total) * 100));
          setStatus(`正在下载模型 ${formatFileSize(loaded)} / ${formatFileSize(update.total)}`);
        } else {
          setProgress(100);
          setStatus("正在初始化推理引擎…");
        }
      });
      setBackend(active);
      setModelCached(true);

      setStatus(active === "webgpu" ? "正在推理（WebGPU）…" : "正在推理（WASM，稍慢）…");
      const tensor = toInputTensor(source.bitmap, spec);
      const result = await engine.matte(tensor, spec.inputSize);
      setMatte({ ...result, normalize: spec.normalizeMask });
      setCompare(50);
      toast.success(`抠图完成，用时 ${(result.elapsedMs / 1000).toFixed(1)} 秒`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "抠图失败，请重试");
    } finally {
      setWorking(false);
      setStatus("");
      setProgress(0);
    }
  };

  // ------------------------------------------------------------ 合成（改背景 / 边缘 / 格式都不需要重新推理）

  useEffect(() => {
    if (!source || !matte) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const alpha = maskToAlpha(matte.mask, matte.size, source.width, source.height, edge, matte.normalize);
        const canvas = composeCutout(source.bitmap, alpha, source.width, source.height, background);
        const blob = await canvasToBlob(canvas, format, quality);
        if (cancelled) return;
        setResultBlob(blob);
        setResultUrl((previous) => {
          if (previous) URL.revokeObjectURL(previous);
          return URL.createObjectURL(blob);
        });
      } catch (error) {
        if (!cancelled) toast.error(error instanceof Error ? error.message : "合成失败");
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source, matte, edge, background, format, quality]);

  const download = () => {
    if (!resultBlob || !source) return;
    saveAs(resultBlob, outputFileName(source.name, format));
  };

  const reset = () => {
    setSource((previous) => {
      if (previous) {
        previous.bitmap.close();
        URL.revokeObjectURL(previous.previewUrl);
      }
      return null;
    });
    setMatte(null);
    setResultBlob(null);
    setResultUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return null;
    });
    setEdge(DEFAULT_EDGE_OPTIONS);
    setBackground((previous) => {
      if (previous.kind === "image") previous.image.close();
      return { kind: "transparent" };
    });
    setBgImageName(null);
  };

  const pickBackgroundImage = async (file: File) => {
    try {
      const bitmap = await createImageBitmap(file);
      setBackground((previous) => {
        if (previous.kind === "image") previous.image.close();
        return { kind: "image", image: bitmap };
      });
      setBgImageName(file.name);
    } catch {
      toast.error("背景图解码失败");
    }
  };

  const sizeHint = useMemo(() => {
    if (modelCached) return "已缓存，无需再次下载";
    return `首次使用需下载 ${spec.sizeLabel}`;
  }, [modelCached, spec.sizeLabel]);

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl p-2 sm:p-4 md:p-6">
        <header className="mb-3 sm:mb-4">
          <h1 className="flex items-center gap-2 text-lg font-semibold sm:text-2xl">
            <Eraser className="h-5 w-5 shrink-0" />
            图片去背景
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            本地 AI 抠图，纯浏览器处理不上传。支持粘贴（Ctrl/Cmd+V）、拖拽与选择文件，导出透明 PNG / WebP。
          </p>
        </header>

        <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,340px)_1fr]">
          {/* ------------------------------------------------ 左栏：参数 */}
          <div className="flex flex-col gap-3 sm:gap-4 min-w-0">
            <Card className="p-3 sm:p-4">
              <Label className="text-sm font-medium">模型</Label>
              <div className="mt-2 flex flex-col gap-2">
                {Object.values(BG_MODELS).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setModelId(item.id)}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      modelId === item.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-sm font-medium">{item.label}</span>
                      <span className="text-xs text-muted-foreground">{item.sizeLabel}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{item.hint}</p>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {sizeHint} · {spec.wasmHint}
              </p>
              <div className="mt-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <Label htmlFor="webgpu" className="text-sm">
                    优先使用 WebGPU 加速
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {webGpuAvailable ? "本机支持，关闭则强制用 WASM" : "本机不支持，将使用 WASM"}
                  </p>
                </div>
                <Switch id="webgpu" checked={preferWebGpu} onCheckedChange={setPreferWebGpu} disabled={working} />
              </div>
              {backend ? (
                <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                  <Cpu className="h-3.5 w-3.5" />
                  当前后端：{backend === "webgpu" ? "WebGPU" : "WASM（单线程）"}
                  {matte ? ` · 上次推理 ${(matte.elapsedMs / 1000).toFixed(1)}s` : ""}
                </p>
              ) : null}
            </Card>

            {matte ? (
              <>
                <Card className="p-3 sm:p-4">
                  <Label className="text-sm font-medium">背景</Label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      size="default"
                      variant={background.kind === "transparent" ? "default" : "outline"}
                      onClick={() => setBackground({ kind: "transparent" })}
                    >
                      透明
                    </Button>
                    <Button
                      size="default"
                      variant={background.kind === "color" ? "default" : "outline"}
                      onClick={() =>
                        setBackground((previous) =>
                          previous.kind === "color" ? previous : { kind: "color", color: "#ffffff" },
                        )
                      }
                    >
                      纯色
                    </Button>
                    <Button
                      variant={background.kind === "image" ? "default" : "outline"}
                      onClick={() => bgInputRef.current?.click()}
                    >
                      图片
                    </Button>
                    <input
                      ref={bgInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void pickBackgroundImage(file);
                        event.target.value = "";
                      }}
                    />
                  </div>
                  {background.kind === "color" ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {COLOR_PRESETS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          aria-label={`背景色 ${color}`}
                          onClick={() => setBackground({ kind: "color", color })}
                          className="h-7 w-7 rounded border"
                          style={{ background: color }}
                        />
                      ))}
                      <input
                        type="color"
                        value={background.color}
                        onChange={(event) => setBackground({ kind: "color", color: event.target.value })}
                        className="h-7 w-10 cursor-pointer rounded border bg-transparent"
                      />
                    </div>
                  ) : null}
                  {background.kind === "image" && bgImageName ? (
                    <p className="mt-2 truncate text-xs text-muted-foreground">背景图：{bgImageName}</p>
                  ) : null}
                </Card>

                <Card className="p-3 sm:p-4">
                  <Label className="text-sm font-medium">边缘微调</Label>
                  <div className="mt-3 space-y-4">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                        <span>羽化</span>
                        <span>{edge.feather.toFixed(1)} px</span>
                      </div>
                      <Slider
                        value={[edge.feather]}
                        min={0}
                        max={6}
                        step={0.5}
                        onValueChange={([value]) => setEdge((previous) => ({ ...previous, feather: value }))}
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                        <span>收缩 / 扩张</span>
                        <span>
                          {edge.edgeShift > 0
                            ? `收缩 ${Math.round(edge.edgeShift * 100)}%`
                            : edge.edgeShift < 0
                              ? `扩张 ${Math.round(-edge.edgeShift * 100)}%`
                              : "不调整"}
                        </span>
                      </div>
                      <Slider
                        value={[edge.edgeShift]}
                        min={-0.4}
                        max={0.4}
                        step={0.02}
                        onValueChange={([value]) => setEdge((previous) => ({ ...previous, edgeShift: value }))}
                      />
                      <p className="mt-1 text-xs text-muted-foreground">
                        边缘残留一圈背景色时往「收缩」调，发丝被切掉时往「扩张」调。
                      </p>
                    </div>
                  </div>
                </Card>

                <Card className="p-3 sm:p-4">
                  <Label className="text-sm font-medium">导出</Label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(Object.keys(BG_FORMAT_LABELS) as BgOutputFormat[]).map((item) => (
                      <Button
                        key={item}
                        size="default"
                        variant={format === item ? "default" : "outline"}
                        onClick={() => setFormat(item)}
                      >
                        {BG_FORMAT_LABELS[item].label}
                      </Button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-xs text-muted-foreground">{BG_FORMAT_LABELS[format].hint}</p>
                  {format === "image/webp" ? (
                    <div className="mt-3">
                      <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                        <span>质量</span>
                        <span>{Math.round(quality * 100)}</span>
                      </div>
                      <Slider
                        value={[quality]}
                        min={0.5}
                        max={1}
                        step={0.01}
                        onValueChange={([value]) => setQuality(value)}
                      />
                    </div>
                  ) : null}
                  <Button className="mt-3 w-full" onClick={download} disabled={!resultBlob}>
                    <Download className="mr-2 h-4 w-4" />
                    下载{BG_FORMAT_LABELS[format].label}
                    {resultBlob ? `（${formatFileSize(resultBlob.size)}）` : ""}
                  </Button>
                </Card>
              </>
            ) : null}

            <Card className="p-3 sm:p-4">
              <Button
                variant="ghost"
                size="default"
                className="w-full justify-start text-muted-foreground"
                onClick={async () => {
                  await clearModelCache();
                  engineRef.current?.dispose();
                  engineRef.current = new BgRemover();
                  setModelCached(false);
                  setBackend(null);
                  toast.success("已清理本机缓存的模型权重");
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                清理已缓存的模型
              </Button>
            </Card>
          </div>

          {/* ------------------------------------------------ 右栏：图与结果 */}
          <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
            {!source ? (
              <Card
                className={`flex min-h-[240px] flex-col items-center justify-center gap-3 border-dashed p-6 text-center transition sm:min-h-[360px] ${
                  dragging ? "border-primary bg-primary/5" : ""
                }`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  const file = event.dataTransfer.files?.[0];
                  if (file) void loadFile(file);
                }}
              >
                <ImagePlus className="h-10 w-10 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">拖拽图片到这里，或按 Ctrl/Cmd+V 粘贴</p>
                  <p className="mt-1 text-xs text-muted-foreground">图片只在本机处理，不会上传任何服务器</p>
                </div>
                <Button onClick={() => inputRef.current?.click()}>
                  <ImagePlus className="mr-2 h-4 w-4" />
                  选择图片
                </Button>
              </Card>
            ) : (
              <Card className="p-2 sm:p-3">
                <div
                  className="relative w-full overflow-hidden rounded-md"
                  style={{ background: CHECKERBOARD, aspectRatio: `${source.width} / ${source.height}` }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={source.previewUrl} alt="原图" className="absolute inset-0 h-full w-full object-contain" />
                  {resultUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={resultUrl}
                      alt="去背景结果"
                      className="absolute inset-0 h-full w-full object-contain"
                      style={{ clipPath: `inset(0 0 0 ${compare}%)`, background: CHECKERBOARD }}
                    />
                  ) : null}
                  {resultUrl ? (
                    <div
                      className="pointer-events-none absolute inset-y-0 w-px bg-primary/80"
                      style={{ left: `${compare}%` }}
                    />
                  ) : null}
                </div>

                {resultUrl ? (
                  <div className="mt-2 px-1">
                    <Slider
                      value={[compare]}
                      min={0}
                      max={100}
                      step={1}
                      onValueChange={([value]) => setCompare(value)}
                    />
                    <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                      <span>原图</span>
                      <span>去背景后</span>
                    </div>
                  </div>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button onClick={run} disabled={working}>
                    {working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Wand2 className="mr-2 h-4 w-4" />}
                    {matte ? "重新去背景" : "开始去背景"}
                  </Button>
                  <Button variant="outline" onClick={() => inputRef.current?.click()} disabled={working}>
                    <ImagePlus className="mr-2 h-4 w-4" />
                    换一张
                  </Button>
                  <Button variant="ghost" onClick={reset} disabled={working}>
                    <RotateCcw className="mr-2 h-4 w-4" />
                    清空
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {source.width} × {source.height}
                    {source.scaled ? "（已缩放）" : ""}
                  </span>
                </div>

                {working ? (
                  <div className="mt-3">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${progress || (status.includes("推理") ? 100 : 0)}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-muted-foreground">{status}</p>
                  </div>
                ) : null}
              </Card>
            )}

            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void loadFile(file);
                event.target.value = "";
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
