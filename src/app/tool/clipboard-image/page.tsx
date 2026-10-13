"use client";

import { FileDropOverlay } from "@/components/shared/FileDropOverlay";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { useFileDrop } from "@/hooks/use-file-drop";
import {
  type ClipboardExportFormat,
  buildDownloadUrlPayload,
  buildFileName,
  convertImage,
  copyImageToClipboard,
  extractImagesFromDataTransfer,
  measureImage,
  readImagesFromClipboard,
  replaceExtension,
} from "@/lib/clipboard-image";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import { ClipboardPaste, Copy, Download, FileUp, Hand, Loader2, Package, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

interface ClipItem {
  id: string;
  /** 粘贴进来的原始图片 */
  source: Blob;
  sourceUrl: string;
  sourceName: string;
  width: number;
  height: number;
  /** 按当前导出设置生成的结果（格式为 original 时与原图同一份） */
  exportBlob: Blob;
  exportUrl: string;
  exportName: string;
  /** 已应用的导出设置标识，与当前设置不一致时会重新转换 */
  exportKey: string;
}

const MAX_ITEMS = 20;

const FORMAT_OPTIONS: Array<[ClipboardExportFormat, string]> = [
  ["original", "原格式"],
  ["image/png", "PNG"],
  ["image/jpeg", "JPG"],
  ["image/webp", "WebP"],
];

function releaseItem(item: ClipItem) {
  URL.revokeObjectURL(item.sourceUrl);
  if (item.exportUrl !== item.sourceUrl) URL.revokeObjectURL(item.exportUrl);
}

let seq = 0;

export default function ClipboardImagePage() {
  const [items, setItems] = useState<ClipItem[]>([]);
  const [format, setFormat] = useState<ClipboardExportFormat>("original");
  const [quality, setQuality] = useState(0.92);
  const [reading, setReading] = useState(false);
  const [zipping, setZipping] = useState(false);
  const itemsRef = useRef<ClipItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const exportKey = format === "original" ? "original" : `${format}@${quality}`;

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  // 卸载时释放所有 blob URL，避免内存泄漏
  useEffect(() => () => itemsRef.current.forEach(releaseItem), []);

  const addBlobs = useCallback(async (blobs: Blob[]) => {
    const now = new Date();
    const accepted = blobs.slice(0, MAX_ITEMS);
    const created: ClipItem[] = [];
    for (const [index, blob] of accepted.entries()) {
      try {
        const { width, height } = await measureImage(blob);
        const url = URL.createObjectURL(blob);
        const name = buildFileName(blob.type, now, index);
        seq += 1;
        created.push({
          id: `clip-${seq}`,
          source: blob,
          sourceUrl: url,
          sourceName: name,
          width,
          height,
          exportBlob: blob,
          exportUrl: url,
          exportName: name,
          exportKey: "original",
        });
      } catch (error) {
        toast.error((error as Error).message || "图片解析失败");
      }
    }
    if (!created.length) return;
    setItems((previous) => {
      const overflow = previous.length + created.length - MAX_ITEMS;
      if (overflow > 0) {
        // 超出上限时丢掉最早的几张，保留最新粘贴的内容
        const dropped = previous.slice(0, overflow);
        dropped.forEach(releaseItem);
        toast.warning(`最多保留 ${MAX_ITEMS} 张，已移除较早的 ${dropped.length} 张`);
        return [...previous.slice(overflow), ...created];
      }
      return [...previous, ...created];
    });
    toast.success(`已添加 ${created.length} 张图片`);
  }, []);

  /** 拖进来的图片：本地文件直接添加；只拖了网页图片链接的给出提示 */
  const addDropped = (transfer: DataTransfer) => {
    const { blobs, remoteUrls } = extractImagesFromDataTransfer(transfer);
    if (blobs.length) void addBlobs(blobs);
    else if (remoteUrls.length) toast.info("拖进来的只是图片链接，请改为拖拽本地图片文件");
    else toast.error("没有识别到图片");
  };

  // 带文件的拖放整窗接收；页面里自己拖出去的图片（见 onItemDragStart）不会被当成新图加回来
  const { dragging, dropTarget } = useFileDrop((_files, transfer) => addDropped(transfer));

  // 全局粘贴：无需先点中某个元素，Ctrl+V / ⌘+V 直接接住剪贴板里的图片
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, [contenteditable='true']")) return;
      const { blobs, remoteUrls } = extractImagesFromDataTransfer(event.clipboardData);
      if (blobs.length) {
        event.preventDefault();
        void addBlobs(blobs);
      } else if (remoteUrls.length) {
        toast.info("剪贴板里只有图片链接，请在原页面右键「复制图片」后再粘贴");
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [addBlobs]);

  // 导出格式/质量变化时，为尚未转换的图片补上导出结果（拖拽与下载都用它）
  useEffect(() => {
    let cancelled = false;
    const pending = items.filter((item) => item.exportKey !== exportKey);
    if (!pending.length) return;
    (async () => {
      for (const item of pending) {
        try {
          const blob = await convertImage(item.source, format, quality);
          const isOriginal = blob === item.source;
          // 已被后续设置取消：转换结果还没建 URL，直接丢弃即可
          if (cancelled) return;
          const url = isOriginal ? item.sourceUrl : URL.createObjectURL(blob);
          const name = isOriginal ? item.sourceName : replaceExtension(item.sourceName, blob.type);
          setItems((previous) => {
            const index = previous.findIndex((entry) => entry.id === item.id);
            if (index === -1) {
              if (url !== item.sourceUrl) URL.revokeObjectURL(url);
              return previous;
            }
            const current = previous[index];
            if (current.exportUrl !== current.sourceUrl) URL.revokeObjectURL(current.exportUrl);
            const next = [...previous];
            next[index] = { ...current, exportBlob: blob, exportUrl: url, exportName: name, exportKey };
            return next;
          });
        } catch (error) {
          toast.error((error as Error).message || "格式转换失败");
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [items, exportKey, format, quality]);

  const removeItem = (id: string) => {
    setItems((previous) => {
      const removed = previous.find((item) => item.id === id);
      if (removed) releaseItem(removed);
      return previous.filter((item) => item.id !== id);
    });
  };

  const clearItems = () => {
    setItems((previous) => {
      previous.forEach(releaseItem);
      return [];
    });
  };

  const readClipboard = async () => {
    setReading(true);
    try {
      const { blobs, remoteUrls } = await readImagesFromClipboard();
      if (blobs.length) await addBlobs(blobs);
      else if (remoteUrls.length) toast.info("剪贴板里只有图片链接，请在原页面右键「复制图片」后再试");
      else toast.info("剪贴板里没有图片");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setReading(false);
    }
  };

  const copyBack = async (item: ClipItem) => {
    try {
      await copyImageToClipboard(item.exportBlob);
      toast.success("已复制到剪贴板（PNG）");
    } catch (error) {
      toast.error((error as Error).message || "复制失败");
    }
  };

  const downloadAll = async () => {
    if (items.length === 1) {
      saveAs(items[0].exportBlob, items[0].exportName);
      return;
    }
    setZipping(true);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      items.forEach((item, index) => zip.file(`${index + 1}-${item.exportName}`, item.exportBlob));
      const blob = await zip.generateAsync({ type: "blob" });
      saveAs(blob, `clipboard-images-${items.length}.zip`);
    } catch (error) {
      toast.error((error as Error).message || "打包下载失败");
    } finally {
      setZipping(false);
    }
  };

  // 拖出到其他软件：DownloadURL 让 Chromium 系直接落地成文件，uri-list 兼容部分应用
  const onItemDragStart = (event: React.DragEvent<HTMLImageElement>, item: ClipItem) => {
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData("text/uri-list", item.exportUrl);
    event.dataTransfer.setData(
      "DownloadURL",
      buildDownloadUrlPayload(item.exportBlob.type || "image/png", item.exportName, item.exportUrl),
    );
    event.dataTransfer.setDragImage(event.currentTarget, 24, 24);
  };

  const totalSize = items.reduce((sum, item) => sum + item.exportBlob.size, 0);
  const converting = items.some((item) => item.exportKey !== exportKey);

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="shrink-0 text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <ClipboardPaste className="size-5 sm:size-6" />
            剪贴板图片暂存
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            粘贴截图后在页面上显示，可下载或直接拖进不支持粘贴的软件，纯浏览器本地处理不上传
          </p>
        </div>

        <Card className="p-3 sm:p-4">
          {/* 粘贴由 document 级监听接管，带文件的拖放由整窗的 useFileDrop 接收；
              这里只接从网页拖来、没有文件的图片，给出提示，免得浏览器把整页导航到图片链接 */}
          <div
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes("Files")) event.preventDefault();
            }}
            onDrop={(event) => {
              if (event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              addDropped(event.dataTransfer);
            }}
            className={cn(
              "flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-5 text-center transition-colors sm:p-8",
              dragging ? "border-primary bg-primary/5" : "border-border",
            )}
          >
            <ClipboardPaste className="size-7 text-muted-foreground" />
            <p className="text-sm font-medium">
              按 <kbd className="rounded border bg-muted px-1.5 py-0.5 text-xs">Ctrl</kbd> +{" "}
              <kbd className="rounded border bg-muted px-1.5 py-0.5 text-xs">V</kbd> 粘贴剪贴板里的图片
            </p>
            <p className="text-xs text-muted-foreground">Mac 用 ⌘ + V；也可以把本地图片文件拖到这里</p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" onClick={() => void readClipboard()} disabled={reading}>
                {reading ? <Loader2 className="size-4 animate-spin" /> : <ClipboardPaste className="size-4" />}
                从剪贴板读取
              </Button>
              <Button size="sm" variant="outline" onClick={() => inputRef.current?.click()}>
                <FileUp className="size-4" />
                选择图片文件
              </Button>
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                void addBlobs(Array.from(event.target.files || []));
                event.target.value = "";
              }}
            />
          </div>
        </Card>

        {items.length > 0 && (
          <Card className="p-3 sm:p-4">
            <div className="flex flex-col gap-3 sm:gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  已暂存 {items.length} 张
                  <span className="ml-2 text-xs font-normal text-muted-foreground">共 {formatFileSize(totalSize)}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void downloadAll()} disabled={zipping || converting}>
                    {zipping ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : items.length > 1 ? (
                      <Package className="size-4" />
                    ) : (
                      <Download className="size-4" />
                    )}
                    {items.length > 1 ? "打包下载" : "下载"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={clearItems}>
                    <Trash2 className="size-4" />
                    清空
                  </Button>
                </div>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 space-y-1.5">
                  <Label className="text-xs">下载 / 拖出格式</Label>
                  <div className="flex flex-wrap rounded-lg border p-1">
                    {FORMAT_OPTIONS.map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setFormat(value)}
                        className={cn(
                          "min-h-9 rounded-md px-3 text-sm",
                          format === value && "bg-primary text-primary-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {format !== "original" && format !== "image/png" && (
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex justify-between">
                      <Label htmlFor="clip-quality" className="text-xs">
                        输出质量
                      </Label>
                      <span className="text-xs text-muted-foreground">{Math.round(quality * 100)}%</span>
                    </div>
                    <Slider
                      id="clip-quality"
                      min={0.4}
                      max={1}
                      step={0.01}
                      value={[quality]}
                      onValueChange={([value]) => setQuality(value || 0.4)}
                    />
                  </div>
                )}
              </div>
            </div>
          </Card>
        )}

        {items.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {items.map((item) => (
              <Card key={item.id} className="flex flex-col overflow-hidden">
                {/* 棋盘格底衬，便于看清透明区域；用半透明灰以兼容深色主题 */}
                <div className="flex h-40 items-center justify-center bg-muted/40 bg-[linear-gradient(45deg,rgba(148,163,184,0.28)_25%,transparent_25%,transparent_75%,rgba(148,163,184,0.28)_75%),linear-gradient(45deg,rgba(148,163,184,0.28)_25%,transparent_25%,transparent_75%,rgba(148,163,184,0.28)_75%)] bg-[length:16px_16px] bg-[position:0_0,8px_8px] p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.exportUrl}
                    alt={item.exportName}
                    draggable
                    onDragStart={(event) => onItemDragStart(event, item)}
                    className="max-h-full max-w-full cursor-grab object-contain active:cursor-grabbing"
                  />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-2 border-t p-2.5 sm:p-3">
                  <p className="truncate text-xs font-medium" title={item.exportName}>
                    {item.exportName}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {item.width} × {item.height} · {formatFileSize(item.exportBlob.size)}
                    {item.exportKey !== exportKey && <span className="ml-1">· 转换中…</span>}
                  </p>
                  <div className="mt-auto flex flex-wrap gap-1.5">
                    <Button size="sm" className="flex-1" onClick={() => saveAs(item.exportBlob, item.exportName)}>
                      <Download className="size-4" />
                      下载
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void copyBack(item)} aria-label="复制回剪贴板">
                      <Copy className="size-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => removeItem(item.id)}
                      aria-label={`删除 ${item.exportName}`}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}

        <p className="flex items-start justify-center gap-1.5 text-center text-xs text-muted-foreground">
          <Hand className="mt-0.5 size-3.5 shrink-0" />
          <span>
            拖出用法：按住图片直接拖到目标软件窗口或文件夹即可（Chrome / Edge 支持落地成文件）；部分软件只接受本地文件，
            可先点「下载」再拖文件。图片仅存在当前页面内存中，刷新即清空。
          </span>
        </p>
      </div>
      <FileDropOverlay show={dragging} target={dropTarget}>
        松开即可添加图片
      </FileDropOverlay>
    </div>
  );
}
