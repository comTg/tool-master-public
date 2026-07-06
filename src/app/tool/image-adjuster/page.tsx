"use client";

import { ChangeEvent, useEffect, useMemo, useState } from "react";
import { Download, ImagePlus, ScissorsLineDashed, SlidersHorizontal, Sparkles } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { formatFileSize, replaceFileExtension } from "@/lib/utils";
import {
  BrowserImageTransformOptions,
  BrowserImagePreviewResult,
  BrowserImageTransformResult,
  FileSizeUnit,
  OutputFormat,
  renderImagePreview,
  transformImage,
} from "@/lib/browser-image-transformer";

type UploadedImage = {
  file: File;
  previewUrl: string;
  width?: number;
  height?: number;
};

function getMimeExtension(mimeType: string) {
  switch (mimeType) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "png";
  }
}

async function getImageDimensions(file: File) {
  const objectUrl = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("无法读取图片尺寸"));
      element.src = objectUrl;
    });

    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export default function ImageAdjusterPage() {
  const [uploadedImage, setUploadedImage] = useState<UploadedImage | null>(null);
  const [result, setResult] = useState<(BrowserImageTransformResult & { previewUrl: string }) | null>(null);
  const [livePreview, setLivePreview] = useState<(BrowserImagePreviewResult & { previewUrl: string }) | null>(null);
  const [processing, setProcessing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [resizeEnabled, setResizeEnabled] = useState(false);
  const [targetWidth, setTargetWidth] = useState("");
  const [targetHeight, setTargetHeight] = useState("");
  const [keepAspectRatio, setKeepAspectRatio] = useState(true);

  const [limitSizeEnabled, setLimitSizeEnabled] = useState(false);
  const [targetFileSize, setTargetFileSize] = useState("500");
  const [fileSizeUnit, setFileSizeUnit] = useState<FileSizeUnit>("KB");

  const [roundedCornersEnabled, setRoundedCornersEnabled] = useState(false);
  const [cornerRadius, setCornerRadius] = useState(24);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("auto");

  useEffect(() => {
    return () => {
      if (uploadedImage?.previewUrl) {
        URL.revokeObjectURL(uploadedImage.previewUrl);
      }

      if (result?.previewUrl) {
        URL.revokeObjectURL(result.previewUrl);
      }

      if (livePreview?.previewUrl) {
        URL.revokeObjectURL(livePreview.previewUrl);
      }
    };
  }, [livePreview?.previewUrl, result?.previewUrl, uploadedImage?.previewUrl]);

  const options = useMemo<BrowserImageTransformOptions>(() => {
    const parsedWidth = Number(targetWidth);
    const parsedHeight = Number(targetHeight);
    const parsedTargetFileSize = Number(targetFileSize);

    return {
      resize: {
        enabled: resizeEnabled,
        width: Number.isFinite(parsedWidth) && parsedWidth > 0 ? Math.round(parsedWidth) : undefined,
        height: Number.isFinite(parsedHeight) && parsedHeight > 0 ? Math.round(parsedHeight) : undefined,
        keepAspectRatio,
      },
      limitFileSize: {
        enabled: limitSizeEnabled,
        value:
          Number.isFinite(parsedTargetFileSize) && parsedTargetFileSize > 0
            ? parsedTargetFileSize
            : undefined,
        unit: fileSizeUnit,
      },
      roundedCorners: {
        enabled: roundedCornersEnabled,
        radius: roundedCornersEnabled ? cornerRadius : 0,
      },
      output: {
        format: outputFormat,
      },
    };
  }, [
    cornerRadius,
    fileSizeUnit,
    keepAspectRatio,
    limitSizeEnabled,
    outputFormat,
    resizeEnabled,
    roundedCornersEnabled,
    targetFileSize,
    targetHeight,
    targetWidth,
  ]);

  useEffect(() => {
    if (!uploadedImage) {
      setLivePreview(null);
      return;
    }

    if (resizeEnabled && !options.resize.width && !options.resize.height) {
      setLivePreview(null);
      return;
    }

    let cancelled = false;

    const timer = window.setTimeout(async () => {
      setPreviewing(true);

      try {
        const preview = await renderImagePreview(uploadedImage.file, options);

        if (cancelled) {
          return;
        }

        const previewUrl = URL.createObjectURL(preview.blob);

        setLivePreview((previous) => {
          if (previous?.previewUrl) {
            URL.revokeObjectURL(previous.previewUrl);
          }

          return {
            ...preview,
            previewUrl,
          };
        });
      } catch {
        if (!cancelled) {
          setLivePreview(null);
        }
      } finally {
        if (!cancelled) {
          setPreviewing(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [options, resizeEnabled, uploadedImage]);

  const handleUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    setError(null);

    if (uploadedImage?.previewUrl) {
      URL.revokeObjectURL(uploadedImage.previewUrl);
    }

    if (result?.previewUrl) {
      URL.revokeObjectURL(result.previewUrl);
      setResult(null);
    }

    if (livePreview?.previewUrl) {
      URL.revokeObjectURL(livePreview.previewUrl);
      setLivePreview(null);
    }

    const previewUrl = URL.createObjectURL(file);

    try {
      const dimensions = await getImageDimensions(file);
      setUploadedImage({
        file,
        previewUrl,
        width: dimensions.width,
        height: dimensions.height,
      });
    } catch {
      setUploadedImage({
        file,
        previewUrl,
      });
    }

    event.target.value = "";
  };

  const handleProcess = async () => {
    if (!uploadedImage) {
      setError("请先上传一张图片");
      return;
    }

    if (resizeEnabled && !options.resize.width && !options.resize.height) {
      setError("开启分辨率调整后，请至少填写宽度或高度");
      return;
    }

    if (limitSizeEnabled && !options.limitFileSize.value) {
      setError("开启目标大小后，请填写有效的目标值");
      return;
    }

    setProcessing(true);
    setError(null);

    try {
      if (result?.previewUrl) {
        URL.revokeObjectURL(result.previewUrl);
      }

      const transformed = await transformImage(uploadedImage.file, options);
      const previewUrl = URL.createObjectURL(transformed.blob);

      setResult({
        ...transformed,
        previewUrl,
      });
    } catch (transformError) {
      setError((transformError as Error).message || "图片处理失败，请重试");
    } finally {
      setProcessing(false);
    }
  };

  const handleDownload = () => {
    if (!uploadedImage || !result) {
      return;
    }

    const link = document.createElement("a");
    link.href = result.previewUrl;
    link.download = replaceFileExtension(
      uploadedImage.file.name,
      getMimeExtension(result.mimeType),
    );
    link.click();
  };

  const clearAll = () => {
    if (uploadedImage?.previewUrl) {
      URL.revokeObjectURL(uploadedImage.previewUrl);
    }

    if (result?.previewUrl) {
      URL.revokeObjectURL(result.previewUrl);
    }

    if (livePreview?.previewUrl) {
      URL.revokeObjectURL(livePreview.previewUrl);
    }

    setUploadedImage(null);
    setResult(null);
    setLivePreview(null);
    setError(null);
  };

  return (
    <div className="mx-auto p-6 py-8 px-4">
      <div className="mb-6 max-w-3xl">
        <h1 className="text-3xl font-bold mb-2">图片调整与压缩</h1>
        <p className="text-muted-foreground leading-7">
          纯前端在浏览器内完成图片处理，不上传到服务端。分辨率调整、目标大小压缩、圆角处理都可以单独使用，也可以组合使用。
        </p>
      </div>

      {error && (
        <div className="mb-6 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[1.1fr_0.9fr] gap-6">
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ImagePlus className="w-5 h-5" />
              原图
            </CardTitle>
            <CardDescription>上传后会在这里预览原图和原始信息。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!uploadedImage ? (
              <label className="flex min-h-[360px] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted px-6 text-center transition hover:border-foreground/30 hover:bg-muted">
                <input type="file" accept="image/*" className="hidden" onChange={handleUpload} />
                <ImagePlus className="mb-4 h-10 w-10 text-muted-foreground" />
                <div className="text-lg font-medium">点击上传图片</div>
                <p className="mt-2 text-sm text-muted-foreground">支持常见浏览器可直接打开的图片格式</p>
              </label>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-foreground">原图预览</div>
                    <div className="overflow-hidden rounded-xl border bg-muted">
                      <img
                        src={uploadedImage.previewUrl}
                        alt="原图预览"
                        className="max-h-[420px] w-full object-contain"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-sm font-medium text-foreground">实时效果预览</div>
                      {previewing && <div className="text-xs text-muted-foreground">预览更新中...</div>}
                    </div>
                    <div
                      className="overflow-hidden rounded-xl border"
                      style={{
                        backgroundColor: "#f5f5f5",
                        backgroundImage:
                          "linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%)",
                        backgroundSize: "20px 20px",
                        backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
                      }}
                    >
                      {livePreview ? (
                        <img
                          src={livePreview.previewUrl}
                          alt="实时效果预览"
                          className="max-h-[420px] w-full object-contain"
                        />
                      ) : (
                        <div className="flex min-h-[280px] items-center justify-center px-6 text-center text-sm text-muted-foreground">
                          {resizeEnabled && !options.resize.width && !options.resize.height
                            ? "请输入宽度或高度后显示效果预览"
                            : "上传图片后会在这里实时显示当前设置的实际效果"}
                        </div>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      圆角预览为实际裁切效果，不是简单的界面样式圆角。
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-muted-foreground mb-1">文件名</div>
                    <div className="font-medium break-all">{uploadedImage.file.name}</div>
                  </div>
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-muted-foreground mb-1">原始大小</div>
                    <div className="font-medium">{formatFileSize(uploadedImage.file.size)}</div>
                  </div>
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-muted-foreground mb-1">原始分辨率</div>
                    <div className="font-medium">
                      {uploadedImage.width && uploadedImage.height
                        ? `${uploadedImage.width} × ${uploadedImage.height}`
                        : "读取中"}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SlidersHorizontal className="w-5 h-5" />
              处理选项
            </CardTitle>
            <CardDescription>三个能力互相独立，可按需要分别开启。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="rounded-xl border p-4 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">调整分辨率</div>
                  <p className="text-sm text-muted-foreground">支持只填宽或只填高，两者都填时可按比例适配。</p>
                </div>
                <Switch checked={resizeEnabled} onCheckedChange={setResizeEnabled} />
              </div>

              {resizeEnabled && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="target-width">宽度</Label>
                    <Input
                      id="target-width"
                      type="number"
                      min={1}
                      placeholder="例如 1200"
                      value={targetWidth}
                      onChange={(event) => setTargetWidth(event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="target-height">高度</Label>
                    <Input
                      id="target-height"
                      type="number"
                      min={1}
                      placeholder="例如 800"
                      value={targetHeight}
                      onChange={(event) => setTargetHeight(event.target.value)}
                    />
                  </div>
                  <div className="md:col-span-2 flex items-center justify-between rounded-lg bg-muted px-3 py-2">
                    <div>
                      <div className="text-sm font-medium">保持比例</div>
                      <div className="text-xs text-muted-foreground">开启后同时填写宽高会按比例缩放到目标框内</div>
                    </div>
                    <Switch checked={keepAspectRatio} onCheckedChange={setKeepAspectRatio} />
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl border p-4 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">压缩到指定大小内</div>
                  <p className="text-sm text-muted-foreground">未固定分辨率时，会在必要时自动进一步缩小图片以尽量命中目标大小。</p>
                </div>
                <Switch checked={limitSizeEnabled} onCheckedChange={setLimitSizeEnabled} />
              </div>

              {limitSizeEnabled && (
                <div className="grid grid-cols-1 md:grid-cols-[1fr_140px] gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="target-file-size">目标大小</Label>
                    <Input
                      id="target-file-size"
                      type="number"
                      min={1}
                      step="0.1"
                      value={targetFileSize}
                      onChange={(event) => setTargetFileSize(event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="file-size-unit">单位</Label>
                    <select
                      id="file-size-unit"
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      value={fileSizeUnit}
                      onChange={(event) => setFileSizeUnit(event.target.value as FileSizeUnit)}
                    >
                      <option value="KB">KB</option>
                      <option value="MB">MB</option>
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl border p-4 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">输出格式</div>
                  <p className="text-sm text-muted-foreground">可指定输出为 JPG、PNG 或 WebP；选自动时会根据设置和图片特征自行决定。</p>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="output-format">格式</Label>
                <select
                  id="output-format"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  value={outputFormat}
                  onChange={(event) => setOutputFormat(event.target.value as OutputFormat)}
                >
                  <option value="auto">自动</option>
                  <option value="image/jpeg">JPG</option>
                  <option value="image/png">PNG</option>
                  <option value="image/webp">WebP</option>
                </select>
              </div>
            </div>

            <div className="rounded-xl border p-4 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">圆角处理</div>
                  <p className="text-sm text-muted-foreground">圆角会直接渲染到输出图像中，方便做头像、卡片封面等素材。</p>
                </div>
                <Switch checked={roundedCornersEnabled} onCheckedChange={setRoundedCornersEnabled} />
              </div>

              {roundedCornersEnabled && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-sm">
                    <Label htmlFor="corner-radius">圆角半径</Label>
                    <span className="font-medium">{cornerRadius}px</span>
                  </div>
                  <Slider
                    id="corner-radius"
                    min={0}
                    max={200}
                    step={1}
                    value={[cornerRadius]}
                    onValueChange={(values) => setCornerRadius(values[0] || 0)}
                  />
                  <Input
                    type="number"
                    min={0}
                    max={2000}
                    value={cornerRadius}
                    onChange={(event) => setCornerRadius(Math.max(0, Number(event.target.value) || 0))}
                  />
                </div>
              )}
            </div>

            <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
              开启“自动”格式时，工具会优先选择最接近目标大小且尽量清晰的结果；如果你希望固定输出格式，可以直接在上面指定。
            </div>

            <div className="flex flex-wrap gap-3">
              <Button onClick={handleProcess} disabled={!uploadedImage || processing}>
                <Sparkles className="w-4 h-4" />
                {processing ? "处理中..." : "开始处理"}
              </Button>
              <Button variant="outline" onClick={clearAll} disabled={!uploadedImage && !result}>
                重置
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {result && uploadedImage && (
        <div className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ScissorsLineDashed className="w-5 h-5" />
                输出结果
              </CardTitle>
              <CardDescription>处理完成后可直接预览并下载。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <div className="overflow-hidden rounded-xl border bg-muted">
                  <img
                    src={result.previewUrl}
                    alt="处理后的图片预览"
                    className="max-h-[420px] w-full object-contain"
                  />
                </div>

                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                    <div className="rounded-lg border bg-card p-3">
                      <div className="text-muted-foreground mb-1">输出大小</div>
                      <div className="font-medium">{formatFileSize(result.blob.size)}</div>
                    </div>
                    <div className="rounded-lg border bg-card p-3">
                      <div className="text-muted-foreground mb-1">输出分辨率</div>
                      <div className="font-medium">{result.width} × {result.height}</div>
                    </div>
                    <div className="rounded-lg border bg-card p-3">
                      <div className="text-muted-foreground mb-1">输出格式</div>
                      <div className="font-medium uppercase">{getMimeExtension(result.mimeType)}</div>
                    </div>
                    <div className="rounded-lg border bg-card p-3">
                      <div className="text-muted-foreground mb-1">压缩变化</div>
                      <div className="font-medium">
                        {uploadedImage.file.size >= result.blob.size
                          ? `减少 ${formatFileSize(uploadedImage.file.size - result.blob.size)}`
                          : `增加 ${formatFileSize(result.blob.size - uploadedImage.file.size)}`}
                      </div>
                    </div>
                  </div>

                  {result.targetBytes && (
                    <div
                      className={`rounded-lg px-4 py-3 text-sm ${
                        result.targetMet
                          ? "border border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 text-green-700 dark:text-green-400"
                          : "border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400"
                      }`}
                    >
                      {result.targetMet
                        ? `已压缩到目标大小内，当前结果 ${formatFileSize(result.blob.size)}，目标不超过 ${formatFileSize(result.targetBytes)}。`
                        : `已经尽量压缩，但当前结果仍为 ${formatFileSize(result.blob.size)}，未完全达到 ${formatFileSize(result.targetBytes)} 的目标。可以进一步减小分辨率或放宽圆角与格式要求。`}
                    </div>
                  )}

                  {result.autoDownscaled && (
                    <div className="rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 px-4 py-3 text-sm text-blue-700 dark:text-blue-400">
                      为了尽量命中目标大小，工具自动进一步缩小了输出分辨率。
                    </div>
                  )}

                  <Button onClick={handleDownload}>
                    <Download className="w-4 h-4" />
                    下载结果
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
