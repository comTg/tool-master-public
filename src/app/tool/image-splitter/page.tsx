"use client";

import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { saveAs } from "file-saver";
import { arrayMove } from "@dnd-kit/sortable";
import { Film, ImagePlus, SlidersHorizontal } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DetectionControls } from "@/components/tool/image-splitter/DetectionControls";
import { PreviewOverlay } from "@/components/tool/image-splitter/PreviewOverlay";
import { ResultGrid, type DetectedSlice } from "@/components/tool/image-splitter/ResultGrid";
import { GifAssembler, type GifPreview } from "@/components/tool/image-splitter/GifAssembler";
import {
  cropRegions,
  detectRegions,
  getImageData,
  loadGridImage,
  packageRegionsAsZip,
  resolveOutputMimeType,
  type DetectedRegion,
} from "@/lib/image-grid-splitter";
import { assembleGif, type GifAssembleOptions } from "@/lib/gif-assembler";

type UploadedGridImage = {
  file: File;
  image: HTMLImageElement;
  previewUrl: string;
  width: number;
  height: number;
};

type DetectedSliceState = DetectedSlice & { region: DetectedRegion };

export default function ImageSplitterPage() {
  const [uploadedImage, setUploadedImage] = useState<UploadedGridImage | null>(null);
  const [tolerance, setTolerance] = useState(24);
  const [minAreaPercent, setMinAreaPercent] = useState(0.5);
  const [padding, setPadding] = useState(0);
  const [detecting, setDetecting] = useState(false);
  const [packaging, setPackaging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slices, setSlices] = useState<DetectedSliceState[]>([]);
  const [gifOptions, setGifOptions] = useState<GifAssembleOptions>({
    delay: 150,
    fit: "cropToMin",
    backgroundColor: "#ffffff",
  });
  const [gifBlob, setGifBlob] = useState<Blob | null>(null);
  const [gifPreview, setGifPreview] = useState<GifPreview | null>(null);
  const [gifGenerating, setGifGenerating] = useState(false);
  const [detectionRunId, setDetectionRunId] = useState(0);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (detectionRunId > 0) {
      resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [detectionRunId]);

  const outputMimeType = useMemo(
    () => resolveOutputMimeType(uploadedImage?.file.type || "image/png"),
    [uploadedImage?.file.type],
  );

  useEffect(() => {
    return () => {
      if (uploadedImage?.previewUrl) {
        URL.revokeObjectURL(uploadedImage.previewUrl);
      }

      slices.forEach((slice) => URL.revokeObjectURL(slice.url));

      if (gifPreview?.url) {
        URL.revokeObjectURL(gifPreview.url);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resetSlices = () => {
    setSlices((previous) => {
      previous.forEach((slice) => URL.revokeObjectURL(slice.url));
      return [];
    });
  };

  const resetGifPreview = () => {
    setGifPreview((previous) => {
      if (previous?.url) {
        URL.revokeObjectURL(previous.url);
      }
      return null;
    });
    setGifBlob(null);
  };

  const handleUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    setError(null);
    resetSlices();

    if (uploadedImage?.previewUrl) {
      URL.revokeObjectURL(uploadedImage.previewUrl);
    }

    try {
      const loaded = await loadGridImage(file);
      const previewUrl = URL.createObjectURL(file);

      setUploadedImage({
        file,
        image: loaded.image,
        previewUrl,
        width: loaded.width,
        height: loaded.height,
      });
    } catch (loadError) {
      setError((loadError as Error).message || "图片加载失败，请重试");
      setUploadedImage(null);
    }

    event.target.value = "";
  };

  const handleDetect = async () => {
    if (!uploadedImage) {
      setError("请先上传一张图片");
      return;
    }

    setDetecting(true);
    setError(null);

    try {
      const imageData = getImageData(uploadedImage.image, uploadedImage.width, uploadedImage.height);
      const regions: DetectedRegion[] = detectRegions(imageData, {
        tolerance,
        minAreaRatio: minAreaPercent / 100,
        padding,
      });

      if (regions.length === 0) {
        resetSlices();
        resetGifPreview();
        setError("未检测到子图区域，请尝试调大背景容差或减小最小面积过滤");
        return;
      }

      const blobs = await cropRegions(uploadedImage.image, regions, outputMimeType);

      resetSlices();
      resetGifPreview();
      setSlices(
        regions.map((region, index) => ({
          url: URL.createObjectURL(blobs[index]),
          blob: blobs[index],
          width: region.width,
          height: region.height,
          region,
        })),
      );
      setDetectionRunId((id) => id + 1);
    } catch (detectError) {
      setError((detectError as Error).message || "检测失败，请重试");
    } finally {
      setDetecting(false);
    }
  };

  const handleRemoveSlice = (index: number) => {
    resetGifPreview();
    setSlices((previous) => {
      const target = previous[index];

      if (target) {
        URL.revokeObjectURL(target.url);
      }

      return previous.filter((_, sliceIndex) => sliceIndex !== index);
    });
  };

  const handleReorderSlice = (fromIndex: number, toIndex: number) => {
    resetGifPreview();
    setSlices((previous) => arrayMove(previous, fromIndex, toIndex));
  };

  const handleDownloadZip = async () => {
    if (!uploadedImage || slices.length === 0) {
      return;
    }

    setPackaging(true);
    setError(null);

    try {
      const baseName = uploadedImage.file.name.replace(/\.[^./\\]+$/, "") || "image";
      const zipBlob = await packageRegionsAsZip(
        slices.map((slice) => slice.blob),
        outputMimeType,
        baseName,
      );

      saveAs(zipBlob, `${baseName}-sliced.zip`);
    } catch (downloadError) {
      setError((downloadError as Error).message || "打包下载失败，请重试");
    } finally {
      setPackaging(false);
    }
  };

  const handleGenerateGif = async () => {
    if (slices.length === 0) {
      return;
    }

    setGifGenerating(true);
    setError(null);

    try {
      const assembled = await assembleGif(
        slices.map((slice) => slice.blob),
        gifOptions,
      );

      resetGifPreview();
      setGifBlob(assembled.blob);
      setGifPreview({
        url: URL.createObjectURL(assembled.blob),
        width: assembled.width,
        height: assembled.height,
        size: assembled.blob.size,
      });
    } catch (gifError) {
      setError((gifError as Error).message || "GIF 生成失败，请重试");
    } finally {
      setGifGenerating(false);
    }
  };

  const handleDownloadGif = () => {
    if (!gifBlob) {
      return;
    }

    const baseName = uploadedImage?.file.name.replace(/\.[^./\\]+$/, "") || "sliced-frames";
    saveAs(gifBlob, `${baseName}.gif`);
  };

  const clearAll = () => {
    if (uploadedImage?.previewUrl) {
      URL.revokeObjectURL(uploadedImage.previewUrl);
    }

    resetSlices();
    resetGifPreview();
    setUploadedImage(null);
    setError(null);
  };

  return (
    <div className="mx-auto p-6 py-8 px-4">
      <div className="mb-6 max-w-3xl">
        <h1 className="text-3xl font-bold mb-2">图片智能分割</h1>
        <p className="text-muted-foreground leading-7">
          纯前端在浏览器内自动检测多宫格图中的子图边界，无需上传到服务端。适合把 AI
          生成的四宫格、九宫格等拼合图拆分成多张独立图片，检测完成后可打包成 ZIP 一键下载。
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
              原图与检测预览
            </CardTitle>
            <CardDescription>上传后点击"开始检测"，识别到的区域会以编号框标出。</CardDescription>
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
                <PreviewOverlay
                  previewUrl={uploadedImage.previewUrl}
                  naturalWidth={uploadedImage.width}
                  naturalHeight={uploadedImage.height}
                  regions={slices.map((slice) => slice.region)}
                />
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-muted-foreground mb-1">文件名</div>
                    <div className="font-medium break-all">{uploadedImage.file.name}</div>
                  </div>
                  <div className="rounded-lg border bg-card p-3">
                    <div className="text-muted-foreground mb-1">原始分辨率</div>
                    <div className="font-medium">
                      {uploadedImage.width} × {uploadedImage.height}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-3 flex items-center">
                    <Button variant="outline" size="sm" onClick={clearAll}>
                      重新上传
                    </Button>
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
              检测参数
            </CardTitle>
            <CardDescription>纯自动检测依赖子图之间存在留白或透明间隙，效果不理想时可调整下方参数重试。</CardDescription>
          </CardHeader>
          <CardContent>
            <DetectionControls
              tolerance={tolerance}
              onToleranceChange={setTolerance}
              minAreaPercent={minAreaPercent}
              onMinAreaPercentChange={setMinAreaPercent}
              padding={padding}
              onPaddingChange={setPadding}
              onDetect={handleDetect}
              detecting={detecting}
              disabled={!uploadedImage}
            />
          </CardContent>
        </Card>
      </div>

      {slices.length > 0 && (
        <div ref={resultsRef} className="mt-6 scroll-mt-6">
          <Card>
            <CardHeader>
              <CardTitle>检测结果</CardTitle>
              <CardDescription>可以拖拽调整顺序、移除误检的项，确认无误后打包下载。</CardDescription>
            </CardHeader>
            <CardContent>
              <ResultGrid
                slices={slices}
                onRemove={handleRemoveSlice}
                onReorder={handleReorderSlice}
                onDownloadZip={handleDownloadZip}
                packaging={packaging}
              />
            </CardContent>
          </Card>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Film className="w-5 h-5" />
                拼成 GIF 动画
              </CardTitle>
              <CardDescription>
                按切片当前顺序逐帧拼接成 GIF，切片尺寸不一致时会自动按下方设置对齐到统一画布。
              </CardDescription>
            </CardHeader>
            <CardContent>
              <GifAssembler
                frameCount={slices.length}
                options={gifOptions}
                onOptionsChange={setGifOptions}
                onGenerate={handleGenerateGif}
                generating={gifGenerating}
                result={gifPreview}
                onDownload={handleDownloadGif}
              />
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
