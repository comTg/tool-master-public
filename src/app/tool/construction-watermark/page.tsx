"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useWindowContext } from "@/components/workspace/WindowContext";
import {
  buildFileName,
  copyImageToClipboard,
  extractImagesFromDataTransfer,
  readImagesFromClipboard,
} from "@/lib/clipboard-image";
import {
  CARD_CORNERS,
  CORNER_TEXT_LIMITS,
  type CardStyle,
  type CornerText,
  DEFAULT_STYLE,
  DEFAULT_TEMPLATE,
  type InfoRow,
  MAX_LABEL_LENGTH,
  MAX_ROWS,
  MAX_TITLE_LENGTH,
  MAX_VALUE_LENGTH,
  type OutputFormat,
  type PhotoTime,
  type PhotoTimeSource,
  type PreviewSource,
  STYLE_RANGES,
  THEME_SWATCHES,
  TIME_FORMAT_LIST,
  type TimeFormat,
  type WatermarkTemplate,
  buildOutputName,
  createPreviewSource,
  createRow,
  createSampleBackdrop,
  drawWatermark,
  formatPhotoTime,
  readPhotoTime,
  renderWatermarkedPhoto,
} from "@/lib/construction-watermark";
import {
  type SavedTemplate,
  TEMPLATE_NAME_LENGTH,
  loadDraft,
  loadTemplates,
  saveDraft,
  saveTemplates,
  upsertTemplate,
} from "@/lib/construction-watermark-store";
import { cn } from "@/lib/utils";
import { saveAs } from "file-saver";
import JSZip from "jszip";
import {
  ArrowDown,
  ArrowUp,
  Camera,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  HardHat,
  ImagePlus,
  Loader2,
  PaintBucket,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

interface PhotoItem {
  id: string;
  file: File;
  /** 缩略图用的 object URL */
  url: string;
  time: PhotoTime;
}

const MAX_PHOTOS = 50;
/** 预览位图长边上限：高分屏上看得清小字，又不至于每改一个字都重画一张原图 */
const PREVIEW_MAX_SIDE = 1600;
/** 时间格式下拉里的示例时刻 */
const SAMPLE_TIME = new Date(2026, 8, 28, 16, 20, 47);
/** 预览上方说明当前照片的时间从哪来：粘贴的截图没有拍摄时间，要让人知道那是粘贴时刻 */
const TIME_SOURCE_HINT: Record<PhotoTimeSource, string> = {
  exif: "时间取自照片 EXIF",
  file: "照片无 EXIF，时间用文件修改时间",
  paste: "粘贴的图片不带拍摄时间，用粘贴时刻",
};

function photoKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp|gif|avif|heic|heif)$/i.test(file.name);
}

/** 截图、「复制图片」进剪贴板的只是位图：浏览器统一叫它 image.png，主动读剪贴板拿到的连名字都没有 */
function isClipboardBitmap(blob: Blob): boolean {
  return !(blob instanceof File) || /^(image\.\w+)?$/i.test(blob.name);
}

function decodeErrorMessage(file: File, error: unknown): string {
  if (/hei[cf]$/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
    return `${file.name} 是 HEIC 格式，浏览器读不了，请先用「HEIC 转换」工具转成 JPG`;
  }
  return error instanceof Error ? error.message : `${file.name} 解码失败`;
}

/** 同一批里重名的输出文件加序号，免得在 ZIP 里互相覆盖 */
function uniqueName(used: Set<string>, name: string): string {
  let candidate = name;
  for (let i = 2; used.has(candidate); i++) candidate = name.replace(/(\.[^.]+)$/, `-${i}$1`);
  used.add(candidate);
  return candidate;
}

export default function ConstructionWatermarkPage() {
  const [template, setTemplate] = useState<WatermarkTemplate>(DEFAULT_TEMPLATE);
  // localStorage 只能在挂载后读；读完之前不写，免得默认示例盖掉用户上次的草稿
  const [hydrated, setHydrated] = useState(false);
  const [savedTemplates, setSavedTemplates] = useState<SavedTemplate[]>([]);
  const [templateName, setTemplateName] = useState("");
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  // 预览位图带上所属照片 id：切换照片时新图解码完成前继续画旧图，但尺寸信息不能张冠李戴
  const [preview, setPreview] = useState<{ id: string; source: PreviewSource } | null>(null);
  // 没选照片时「自动时间」显示打开页面的时刻；放到挂载后再取，服务端与客户端首帧才一致
  const [now, setNow] = useState<Date | null>(null);
  const [format, setFormat] = useState<OutputFormat>("image/jpeg");
  const [quality, setQuality] = useState(0.92);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [canCapture, setCanCapture] = useState(false);
  const [canReadClipboard, setCanReadClipboard] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [focusRowId, setFocusRowId] = useState<string | null>(null);
  // 工作台里同一 React 树可能挂着多个工具，只有本窗口激活时才接整页的粘贴
  const { isActive } = useWindowContext();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const backdropRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<PhotoItem[]>([]);

  const { style } = template;
  const hasAutoTime = template.rows.some((row) => row.autoTime);

  useEffect(() => {
    const draft = loadDraft();
    if (draft) setTemplate(draft);
    setSavedTemplates(loadTemplates());
    setNow(new Date());
    // 触屏设备才给「拍照」按钮：桌面浏览器忽略 capture，按钮会变成重复的「选择照片」
    setCanCapture(window.matchMedia?.("(pointer: coarse)").matches ?? false);
    // 能主动读剪贴板才给「粘贴图片」按钮（手机上没有 ⌘V 可按）；不支持时照样能直接按 Ctrl+V
    setCanReadClipboard(typeof navigator.clipboard?.read === "function");
    setHydrated(true);
  }, []);

  // 每次改动立即写草稿：一份模板不到 2KB，写入开销可以忽略，关掉页面也不会丢最后几个字
  useEffect(() => {
    if (hydrated) saveDraft(template);
  }, [template, hydrated]);

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  // 只在卸载时兜底回收缩略图 URL；不能依赖 photos，否则每次增删都会让还在显示的缩略图失效
  useEffect(
    () => () => {
      for (const item of photosRef.current) URL.revokeObjectURL(item.url);
    },
    [],
  );

  const activePhoto = useMemo(() => photos.find((item) => item.id === activeId) ?? null, [photos, activeId]);

  useEffect(() => {
    if (!activePhoto) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    createPreviewSource(activePhoto.file, PREVIEW_MAX_SIDE)
      .then((source) => {
        if (!cancelled) setPreview({ id: activePhoto.id, source });
      })
      .catch((error) => {
        if (cancelled) return;
        setPreview(null);
        toast.error(decodeErrorMessage(activePhoto.file, error));
      });
    return () => {
      cancelled = true;
    };
  }, [activePhoto]);

  const timeFor = (date: Date | null | undefined) => (date ? formatPhotoTime(date, style.timeFormat) : "");
  const timeText = timeFor(activePhoto?.time.date ?? now);

  // 预览：参数一变就在缩小的位图上重画一遍，画法与导出完全相同
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !hydrated) return;
    if (!backdropRef.current) backdropRef.current = createSampleBackdrop();
    const base = preview?.source.canvas ?? backdropRef.current;
    canvas.width = base.width;
    canvas.height = base.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(base, 0, 0);
    drawWatermark(ctx, base.width, base.height, template, timeText);
  }, [template, preview, timeText, hydrated]);

  // 只读 ref 和 setter，引用保持稳定，整页的粘贴监听不必每次渲染都重挂。返回实际新增的张数
  const addFiles = useCallback(async (candidates: File[], pastedAt?: Date) => {
    const images = candidates.filter(isImageFile);
    if (images.length < candidates.length) toast.warning("已忽略非图片文件");
    const known = new Set(photosRef.current.map((item) => item.id));
    const fresh = images.filter((file) => !known.has(photoKey(file)));
    const room = Math.max(0, MAX_PHOTOS - photosRef.current.length);
    if (fresh.length > room) toast.warning(`一次最多处理 ${MAX_PHOTOS} 张照片`);
    const accepted = fresh.slice(0, room);
    if (!accepted.length) return 0;
    const items = await Promise.all(
      accepted.map(async (file) => ({
        id: photoKey(file),
        file,
        url: URL.createObjectURL(file),
        time: await readPhotoTime(file, pastedAt),
      })),
    );
    setPhotos((prev) => [...prev, ...items.filter((item) => !prev.some((existing) => existing.id === item.id))]);
    setActiveId(items[0].id);
    return items.length;
  }, []);

  const addPasted = useCallback(
    async (blobs: Blob[]) => {
      let added: number;
      if (blobs.some(isClipboardBitmap)) {
        // 位图没有文件信息：起个带粘贴时刻的名字，免得导出一串 image-水印-N.jpg；读不到 EXIF 时间就用粘贴时刻
        const at = new Date();
        const files = blobs.map(
          (blob, index) =>
            new File([blob], buildFileName(blob.type, at, index), { type: blob.type, lastModified: at.getTime() }),
        );
        added = await addFiles(files, at);
      } else {
        // 从资源管理器 / 访达复制的图片文件带着原名和 EXIF，跟拖进来的文件一样处理
        added = await addFiles(blobs.filter((blob): blob is File => blob instanceof File));
      }
      // 粘贴没有按钮可看，新图又可能在视野外（窄屏预览在页面顶部），给个明确反馈
      if (added) toast.success(`已粘贴 ${added} 张图片`);
    },
    [addFiles],
  );

  // Ctrl+V / ⌘V 直接粘贴截图或复制的图片，不用先存成文件
  useEffect(() => {
    if (!isActive) return;
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data) return;
      const target = event.target as HTMLElement | null;
      const editing = Boolean(target?.closest?.("input, textarea, [contenteditable='true']"));
      // 输入框里照常粘文字；剪贴板里没有文字时输入框本来就接不住，才当作添加照片——
      // 截完图切回浏览器，焦点常常还停在刚才填的输入框里
      if (editing && data.getData("text/plain").trim()) return;
      const { blobs, remoteUrls } = extractImagesFromDataTransfer(data);
      if (blobs.length) {
        event.preventDefault();
        void addPasted(blobs);
      } else if (remoteUrls.length) {
        toast.info("剪贴板里只有图片链接，请在原页面右键「复制图片」后再粘贴");
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [isActive, addPasted]);

  const pasteFromClipboard = async () => {
    setPasting(true);
    try {
      const { blobs, remoteUrls } = await readImagesFromClipboard();
      if (blobs.length) await addPasted(blobs);
      else if (remoteUrls.length) toast.info("剪贴板里只有图片链接，请在原页面右键「复制图片」后再试");
      else toast.info("剪贴板里没有图片");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "读取剪贴板失败");
    } finally {
      setPasting(false);
    }
  };

  const removePhoto = (id: string) => {
    const index = photos.findIndex((item) => item.id === id);
    if (index < 0) return;
    URL.revokeObjectURL(photos[index].url);
    const next = photos.filter((item) => item.id !== id);
    setPhotos(next);
    if (activeId === id) setActiveId(next[Math.min(index, next.length - 1)]?.id ?? null);
  };

  const clearPhotos = () => {
    for (const item of photos) URL.revokeObjectURL(item.url);
    setPhotos([]);
    setActiveId(null);
  };

  const patchStyle = (patch: Partial<CardStyle>) =>
    setTemplate((prev) => ({ ...prev, style: { ...prev.style, ...patch } }));

  const patchCornerText = (patch: Partial<CornerText>) =>
    setTemplate((prev) => ({ ...prev, cornerText: { ...prev.cornerText, ...patch } }));

  const patchRow = (id: string, patch: Partial<InfoRow>) =>
    setTemplate((prev) => ({ ...prev, rows: prev.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) }));

  const moveRow = (id: string, delta: number) =>
    setTemplate((prev) => {
      const from = prev.rows.findIndex((row) => row.id === id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= prev.rows.length) return prev;
      const rows = [...prev.rows];
      [rows[from], rows[to]] = [rows[to], rows[from]];
      return { ...prev, rows };
    });

  const removeRow = (id: string) =>
    setTemplate((prev) => ({ ...prev, rows: prev.rows.filter((row) => row.id !== id) }));

  const addRow = () => {
    if (template.rows.length >= MAX_ROWS) return;
    const row = createRow();
    setTemplate((prev) => {
      // 新行插在末尾的高亮行（底栏）之前，底栏始终留在最下面
      let at = prev.rows.length;
      while (at > 0 && prev.rows[at - 1].highlight) at -= 1;
      if (at === 0) at = prev.rows.length;
      const rows = [...prev.rows];
      rows.splice(at, 0, row);
      return { ...prev, rows };
    });
    setFocusRowId(row.id);
  };

  // 关掉自动时间时把当前显示的时间填进去，改一两个数字比整串重打方便
  const toggleAutoTime = (row: InfoRow) =>
    patchRow(row.id, row.autoTime ? { autoTime: false, value: row.value || timeText } : { autoTime: true });

  const saveCurrentAsTemplate = () => {
    const name = Array.from(templateName.trim() || template.title.trim() || `模板 ${savedTemplates.length + 1}`)
      .slice(0, TEMPLATE_NAME_LENGTH)
      .join("");
    const { list, replaced } = upsertTemplate(savedTemplates, name, template);
    if (!saveTemplates(list)) {
      toast.error("保存失败：浏览器禁用了本地存储或空间已满");
      return;
    }
    setSavedTemplates(list);
    setTemplateName(name);
    toast.success(replaced ? `已更新模板「${name}」` : `已保存模板「${name}」`);
  };

  const applyTemplate = (item: SavedTemplate) => {
    setTemplate(item.template);
    // 名字回填到输入框：改完直接点保存就是更新这一份
    setTemplateName(item.name);
    toast.success(`已套用模板「${item.name}」`);
  };

  const deleteTemplate = (item: SavedTemplate) => {
    const list = savedTemplates.filter((entry) => entry.id !== item.id);
    if (!saveTemplates(list)) {
      toast.error("删除失败：浏览器禁用了本地存储");
      return;
    }
    setSavedTemplates(list);
    toast(`已删除模板「${item.name}」`, {
      action: {
        label: "撤销",
        onClick: () => {
          // 以存储里的最新列表为准放回去，期间新存的模板不会被撤销冲掉
          const restored = upsertTemplate(loadTemplates(), item.name, item.template, item.savedAt).list;
          if (saveTemplates(restored)) setSavedTemplates(restored);
        },
      },
    });
  };

  const resetTemplate = () => {
    const previous = template;
    setTemplate(DEFAULT_TEMPLATE);
    toast("已恢复默认示例", { action: { label: "撤销", onClick: () => setTemplate(previous) } });
  };

  const downloadPhotos = async (items: PhotoItem[]) => {
    if (!items.length) return;
    const options = { format, quality };
    setBusy(true);
    setProgress({ done: 0, total: items.length });
    try {
      if (items.length === 1) {
        const [item] = items;
        const result = await renderWatermarkedPhoto(item.file, template, timeFor(item.time.date), options);
        saveAs(result.blob, buildOutputName(item.file.name, format));
        toast.success(
          result.downscaled
            ? `已导出。原图超出浏览器画布上限，已等比缩到 ${result.width}×${result.height}`
            : `已导出 ${result.width}×${result.height}`,
        );
        return;
      }
      const zip = new JSZip();
      const used = new Set<string>();
      let succeeded = 0;
      let failed = 0;
      let downscaled = 0;
      for (const [index, item] of items.entries()) {
        try {
          const result = await renderWatermarkedPhoto(item.file, template, timeFor(item.time.date), options);
          zip.file(uniqueName(used, buildOutputName(item.file.name, format)), result.blob);
          succeeded += 1;
          if (result.downscaled) downscaled += 1;
        } catch {
          failed += 1;
        }
        setProgress({ done: index + 1, total: items.length });
      }
      if (!succeeded) {
        toast.error("没有照片处理成功，请检查图片格式");
        return;
      }
      saveAs(await zip.generateAsync({ type: "blob" }), "工程记录水印.zip");
      toast.success(
        `已打包 ${succeeded} 张${failed ? `，${failed} 张失败` : ""}${downscaled ? `，${downscaled} 张超大图已等比缩小` : ""}`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const copyActive = async () => {
    if (!activePhoto) return;
    setBusy(true);
    try {
      // 直接把 Promise 交给剪贴板助手，Safari 才不会因为 await 打断用户手势而拒写
      await copyImageToClipboard(
        renderWatermarkedPhoto(activePhoto.file, template, timeFor(activePhoto.time.date), {
          format: "image/png",
          quality: 1,
        }).then((result) => result.blob),
      );
      toast.success("已复制带水印的照片，可直接粘贴");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "复制失败，请改用下载");
    } finally {
      setBusy(false);
    }
  };

  const previewInfo = activePhoto
    ? `${preview?.id === activePhoto.id ? `${preview.source.width}×${preview.source.height} · ` : ""}${
        TIME_SOURCE_HINT[activePhoto.time.source]
      }`
    : "示例底图";

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-2 sm:gap-4 sm:p-4 md:p-6">
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-bold sm:text-2xl">
            <HardHat className="size-5 sm:size-6" />
            工程记录水印
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            给现场照片加施工记录信息卡及右下角文字，内容可存成模板，拍摄时间自动读取 EXIF，纯浏览器本地处理不上传
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,500px)_1fr] lg:gap-4">
          {/* 预览在窄屏排最前，边改边看；宽屏回到右栏并吸顶 */}
          <div className="order-1 min-w-0 lg:order-2">
            <Card className="gap-3 p-3 sm:p-4 lg:sticky lg:top-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">预览</p>
                <p className="min-w-0 truncate text-[11px] text-muted-foreground">{previewInfo}</p>
              </div>

              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  void addFiles(Array.from(event.dataTransfer.files));
                }}
                className={cn(
                  "relative flex w-full min-w-0 items-center justify-center overflow-hidden rounded-md border bg-muted/30",
                  dragging && "border-primary ring-2 ring-primary/30",
                )}
              >
                <canvas
                  ref={canvasRef}
                  aria-label="水印效果预览"
                  className="block h-auto max-h-[70vh] w-auto max-w-full"
                />
                {dragging && (
                  <div className="absolute inset-0 flex items-center justify-center bg-primary/10 text-sm font-medium text-primary">
                    松开即可添加照片
                  </div>
                )}
              </div>

              {photos.length > 0 ? (
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1">
                    {photos.map((item) => (
                      <div key={item.id} className="relative shrink-0">
                        <button
                          type="button"
                          aria-pressed={item.id === activeId}
                          title={item.file.name}
                          onClick={() => setActiveId(item.id)}
                          className={cn(
                            "block size-16 overflow-hidden rounded-md border-2 bg-muted/30",
                            item.id === activeId ? "border-primary" : "border-transparent hover:border-border",
                          )}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={item.url}
                            alt={item.file.name}
                            loading="lazy"
                            decoding="async"
                            className="size-full object-cover"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => removePhoto(item.id)}
                          disabled={busy}
                          aria-label={`移除 ${item.file.name}`}
                          className="absolute right-0.5 top-0.5 flex size-5 items-center justify-center rounded-full bg-background/90 text-muted-foreground shadow-sm hover:text-destructive disabled:opacity-50"
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <Button variant="ghost" size="sm" onClick={clearPhotos} disabled={busy} className="shrink-0">
                    <Trash2 className="size-4" />
                    清空
                  </Button>
                </div>
              ) : (
                <p className="text-[11px] leading-4 text-muted-foreground">
                  现在是示例底图。选择或拖入照片（可多选，最多 {MAX_PHOTOS} 张），也可以按 Ctrl+V / ⌘V
                  粘贴截图和复制的图片；每张照片会填上它自己的拍摄时间。
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={photos.length ? "outline" : "default"}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busy}
                >
                  <ImagePlus className="size-4" />
                  {photos.length ? "添加照片" : "选择照片"}
                </Button>
                {canCapture && (
                  <Button size="sm" variant="outline" onClick={() => cameraInputRef.current?.click()} disabled={busy}>
                    <Camera className="size-4" />
                    拍照
                  </Button>
                )}
                {canReadClipboard && (
                  <Button
                    size="sm"
                    variant="outline"
                    title="读取剪贴板里的截图或复制的图片，也可以直接按 Ctrl+V / ⌘V"
                    onClick={() => void pasteFromClipboard()}
                    disabled={busy || pasting}
                  >
                    {pasting ? <Loader2 className="size-4 animate-spin" /> : <ClipboardPaste className="size-4" />}
                    粘贴图片
                  </Button>
                )}
                {photos.length > 0 && (
                  <>
                    <Button
                      size="sm"
                      onClick={() => activePhoto && void downloadPhotos([activePhoto])}
                      disabled={busy || !activePhoto}
                    >
                      {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                      {photos.length > 1 ? "下载当前" : "下载"}
                    </Button>
                    {photos.length > 1 && (
                      <Button size="sm" variant="outline" onClick={() => void downloadPhotos(photos)} disabled={busy}>
                        <Download className="size-4" />
                        {progress && progress.total > 1
                          ? `正在处理 ${progress.done} / ${progress.total}`
                          : `全部 ${photos.length} 张打包 ZIP`}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void copyActive()}
                      disabled={busy || !activePhoto}
                    >
                      <Copy className="size-4" />
                      复制图片
                    </Button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-1">
                  <span className="mr-1 text-xs text-muted-foreground">导出格式</span>
                  {(["image/jpeg", "image/png"] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={format === item}
                      onClick={() => setFormat(item)}
                      className={cn(
                        "min-h-8 rounded-md border px-2.5 text-[11px] transition-colors",
                        format === item ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      {item === "image/jpeg" ? "JPG" : "PNG"}
                    </button>
                  ))}
                </div>
                {format === "image/jpeg" && (
                  <div className="flex min-w-[10rem] flex-1 items-center gap-2">
                    <span className="shrink-0 text-xs text-muted-foreground">质量</span>
                    <Slider
                      aria-label="JPG 质量"
                      min={0.6}
                      max={1}
                      step={0.01}
                      value={[quality]}
                      onValueChange={(next) => setQuality(next[0] ?? 0.92)}
                      className="flex-1"
                    />
                    <span className="w-9 text-right text-[11px] tabular-nums text-muted-foreground">
                      {Math.round(quality * 100)}%
                    </span>
                  </div>
                )}
              </div>

              <p className="text-[11px] leading-4 text-muted-foreground">
                水印内容全部由你填写，只是叠加在照片上的普通文字，不具备任何防伪或验真效力；导出会重新编码，原图 EXIF
                不保留。
              </p>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                  void addFiles(Array.from(event.target.files || []));
                  event.target.value = "";
                }}
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(event) => {
                  void addFiles(Array.from(event.target.files || []));
                  event.target.value = "";
                }}
              />
            </Card>
          </div>

          <div className="order-2 flex min-w-0 flex-col gap-3 sm:gap-4 lg:order-1">
            <Card className="gap-3 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">我的模板</p>
                <button
                  type="button"
                  onClick={resetTemplate}
                  className="flex min-h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/60"
                >
                  <RotateCcw className="size-3.5" />
                  恢复默认
                </button>
              </div>
              {savedTemplates.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {savedTemplates.map((item) => (
                    <div key={item.id} className="flex min-w-0 max-w-full items-stretch rounded-md border text-xs">
                      <button
                        type="button"
                        title={`套用「${item.name}」`}
                        onClick={() => applyTemplate(item)}
                        className="min-h-9 min-w-0 truncate rounded-l-md px-3 transition-colors hover:bg-muted/60"
                      >
                        {item.name}
                      </button>
                      <button
                        type="button"
                        aria-label={`删除模板 ${item.name}`}
                        onClick={() => deleteTemplate(item)}
                        className="flex w-8 shrink-0 items-center justify-center rounded-r-md border-l text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] leading-4 text-muted-foreground">
                  还没有保存的模板。把下面的内容填好，起个名字存起来，换工点时一键套用。
                </p>
              )}
              <div className="flex gap-2">
                <Input
                  value={templateName}
                  maxLength={TEMPLATE_NAME_LENGTH}
                  placeholder="模板名称，如：三标段绿化养护"
                  aria-label="模板名称"
                  onChange={(event) => setTemplateName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) saveCurrentAsTemplate();
                  }}
                  className="min-w-0 flex-1 text-sm"
                />
                <Button size="sm" className="h-9 shrink-0" onClick={saveCurrentAsTemplate}>
                  <Save className="size-4" />
                  保存模板
                </Button>
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">
                正在编辑的内容会自动保存在本机浏览器（localStorage），刷新或下次打开自动恢复；同名保存即覆盖更新，不会上传。
              </p>
            </Card>

            <Card className="gap-3 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">标题栏</p>
                <div className="flex items-center gap-2">
                  <Label htmlFor="cw-dot" className="text-xs font-normal text-muted-foreground">
                    左侧圆点
                  </Label>
                  <Switch id="cw-dot" checked={style.showDot} onCheckedChange={(showDot) => patchStyle({ showDot })} />
                </div>
              </div>
              <Input
                value={template.title}
                maxLength={MAX_TITLE_LENGTH}
                placeholder="单位名称，留空则不显示标题栏"
                aria-label="标题"
                onChange={(event) => setTemplate((prev) => ({ ...prev, title: event.target.value }))}
                className="min-w-0 text-sm"
              />
            </Card>

            <Card className="gap-3 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">信息行</p>
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {template.rows.length} / {MAX_ROWS}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {template.rows.map((row, index) => (
                  <RowEditor
                    key={row.id}
                    row={row}
                    index={index}
                    count={template.rows.length}
                    timeText={timeText}
                    themeColor={style.themeColor}
                    focus={row.id === focusRowId}
                    onChange={(patch) => patchRow(row.id, patch)}
                    onToggleTime={() => toggleAutoTime(row)}
                    onMove={(delta) => moveRow(row.id, delta)}
                    onRemove={() => removeRow(row.id)}
                  />
                ))}
              </div>
              <Button variant="outline" size="sm" onClick={addRow} disabled={template.rows.length >= MAX_ROWS}>
                <Plus className="size-4" />
                添加一行
              </Button>
              <p className="text-[11px] leading-4 text-muted-foreground">
                标签按最长的一个两端对齐，内容太长自动折行。
                <Clock className="mx-0.5 inline size-3 align-[-2px]" />
                自动填照片拍摄时间，
                <PaintBucket className="mx-0.5 inline size-3 align-[-2px]" />
                改成主题色底白字（如样张最后一行「施工单位」）。标签和内容都空的行不显示。
              </p>
            </Card>

            <Card className="gap-3 p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">右下角文字</p>
                <div className="flex items-center gap-2">
                  <Label htmlFor="cw-corner-text" className="text-xs font-normal text-muted-foreground">
                    添加到照片
                  </Label>
                  <Switch
                    id="cw-corner-text"
                    checked={template.cornerText.enabled}
                    onCheckedChange={(enabled) => patchCornerText({ enabled })}
                  />
                </div>
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">
                仿照示例分为三行：大标题、普通文字加浅色底短语、小字附注。留空的部分不显示。
              </p>
              <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <Label htmlFor="cw-corner-title" className="text-xs font-normal text-muted-foreground">
                    第一行 · 大标题
                  </Label>
                  <Input
                    id="cw-corner-title"
                    value={template.cornerText.title}
                    maxLength={CORNER_TEXT_LIMITS.title}
                    onChange={(event) => patchCornerText({ title: event.target.value })}
                    className="mt-1 min-w-0 text-sm"
                  />
                </div>
                <div className="min-w-0">
                  <Label htmlFor="cw-corner-subtitle" className="text-xs font-normal text-muted-foreground">
                    第二行 · 普通文字
                  </Label>
                  <Input
                    id="cw-corner-subtitle"
                    value={template.cornerText.subtitle}
                    maxLength={CORNER_TEXT_LIMITS.subtitle}
                    onChange={(event) => patchCornerText({ subtitle: event.target.value })}
                    className="mt-1 min-w-0 text-sm"
                  />
                </div>
                <div className="min-w-0">
                  <Label htmlFor="cw-corner-badge" className="text-xs font-normal text-muted-foreground">
                    第二行 · 浅色底短语
                  </Label>
                  <Input
                    id="cw-corner-badge"
                    value={template.cornerText.badge}
                    maxLength={CORNER_TEXT_LIMITS.badge}
                    onChange={(event) => patchCornerText({ badge: event.target.value })}
                    className="mt-1 min-w-0 text-sm"
                  />
                </div>
                <div className="min-w-0">
                  <Label htmlFor="cw-corner-note" className="text-xs font-normal text-muted-foreground">
                    第三行 · 小字附注
                  </Label>
                  <Input
                    id="cw-corner-note"
                    value={template.cornerText.note}
                    maxLength={CORNER_TEXT_LIMITS.note}
                    onChange={(event) => patchCornerText({ note: event.target.value })}
                    className="mt-1 min-w-0 text-sm"
                  />
                </div>
              </div>
              <NumField
                label="右下角文字大小"
                min={0.5}
                max={2}
                step={0.05}
                value={template.cornerText.scale}
                display={`${Math.round(template.cornerText.scale * 100)}%`}
                onChange={(scale) => patchCornerText({ scale })}
              />
            </Card>

            <Card className="gap-3 p-3 sm:p-4">
              <p className="text-sm font-medium">样式与位置</p>
              <div className="min-w-0">
                <span className="text-xs text-muted-foreground">主题色（标题栏 / 高亮行）</span>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {THEME_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.color}
                      type="button"
                      title={swatch.label}
                      aria-label={`主题色：${swatch.label}`}
                      aria-pressed={style.themeColor === swatch.color}
                      onClick={() => patchStyle({ themeColor: swatch.color })}
                      className={cn(
                        "size-8 rounded-full border-2 transition-transform",
                        style.themeColor === swatch.color
                          ? "scale-110 border-foreground"
                          : "border-transparent hover:scale-105",
                      )}
                      style={{ backgroundColor: swatch.color }}
                    />
                  ))}
                  <input
                    type="color"
                    value={style.themeColor}
                    aria-label="自定义主题色"
                    onChange={(event) => patchStyle({ themeColor: event.target.value.toLowerCase() })}
                    className="h-8 w-12 cursor-pointer rounded border bg-transparent p-0.5"
                  />
                </div>
              </div>
              <div className="min-w-0">
                <span className="text-xs text-muted-foreground">位置</span>
                <div className="mt-2 grid grid-cols-4 gap-2">
                  {CARD_CORNERS.map((corner) => (
                    <button
                      key={corner.key}
                      type="button"
                      aria-pressed={style.corner === corner.key}
                      onClick={() => patchStyle({ corner: corner.key })}
                      className={cn(
                        "min-h-9 rounded-md border px-2 text-xs transition-colors",
                        style.corner === corner.key ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                      )}
                    >
                      {corner.label}
                    </button>
                  ))}
                </div>
              </div>
              <NumField
                label="大小"
                {...STYLE_RANGES.scale}
                value={style.scale}
                display={`${Math.round(style.scale * 100)}%`}
                onChange={(scale) => patchStyle({ scale })}
              />
              <NumField
                label="卡片宽度"
                {...STYLE_RANGES.widthEm}
                value={style.widthEm}
                display={`${Math.round((style.widthEm / DEFAULT_STYLE.widthEm) * 100)}%`}
                onChange={(widthEm) => patchStyle({ widthEm })}
              />
              <NumField
                label="距边缘"
                {...STYLE_RANGES.marginEm}
                value={style.marginEm}
                display={`${style.marginEm.toFixed(2)} 字`}
                onChange={(marginEm) => patchStyle({ marginEm })}
              />
              <NumField
                label="底色不透明度"
                {...STYLE_RANGES.bgOpacity}
                value={style.bgOpacity}
                display={`${Math.round(style.bgOpacity * 100)}%`}
                onChange={(bgOpacity) => patchStyle({ bgOpacity })}
              />
              {hasAutoTime && (
                <div className="min-w-0">
                  <Label htmlFor="cw-time-format" className="text-xs font-normal text-muted-foreground">
                    自动时间格式
                  </Label>
                  <select
                    id="cw-time-format"
                    value={style.timeFormat}
                    onChange={(event) => patchStyle({ timeFormat: event.target.value as TimeFormat })}
                    className="mt-2 flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                  >
                    {TIME_FORMAT_LIST.map((item) => (
                      <option key={item} value={item}>
                        {formatPhotoTime(SAMPLE_TIME, item)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <p className="text-[11px] leading-4 text-muted-foreground">
                大小按照片短边等比换算：横图、竖图、不同分辨率的照片上，卡片占画面的比例都一样。
              </p>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

function RowEditor({
  row,
  index,
  count,
  timeText,
  themeColor,
  focus,
  onChange,
  onToggleTime,
  onMove,
  onRemove,
}: {
  row: InfoRow;
  index: number;
  count: number;
  timeText: string;
  themeColor: string;
  focus: boolean;
  onChange: (patch: Partial<InfoRow>) => void;
  onToggleTime: () => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  const labelRef = useRef<HTMLInputElement>(null);

  // 刚添加的行自动聚焦标签框，省一次点击
  useEffect(() => {
    if (focus) labelRef.current?.focus();
  }, [focus]);

  // 窄屏：标签 + 按钮一行、内容独占第二行（内容通常最长）；sm 起三者排成一行
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-md border p-1.5"
      // 高亮行左侧画一条主题色竖条，对应卡片上的色底行
      style={row.highlight ? { boxShadow: `inset 3px 0 0 ${themeColor}` } : undefined}
    >
      <Input
        ref={labelRef}
        value={row.label}
        maxLength={MAX_LABEL_LENGTH}
        placeholder="标签"
        aria-label={`第 ${index + 1} 行标签`}
        onChange={(event) => onChange({ label: event.target.value })}
        className="w-24 shrink-0 text-sm"
      />
      <Input
        value={row.autoTime ? timeText : row.value}
        readOnly={row.autoTime}
        maxLength={MAX_VALUE_LENGTH}
        placeholder={row.autoTime ? "自动：照片拍摄时间" : /天气/.test(row.label) ? "如：晴 26℃" : "内容"}
        title={row.autoTime ? "自动取照片拍摄时间；点时钟按钮改为手动填写" : undefined}
        aria-label={`第 ${index + 1} 行内容`}
        onChange={(event) => onChange({ value: event.target.value })}
        className={cn(
          "order-3 min-w-0 basis-full text-sm sm:order-2 sm:min-w-[9rem] sm:flex-1 sm:basis-40",
          row.autoTime && "bg-muted/40 text-muted-foreground",
        )}
      />
      <div className="order-2 ml-auto flex shrink-0 items-center sm:order-3">
        <IconButton
          label={row.autoTime ? "改为手动填写" : "自动填照片拍摄时间"}
          pressed={row.autoTime}
          onClick={onToggleTime}
        >
          <Clock className="size-4" />
        </IconButton>
        <IconButton
          label="主题色底白字"
          pressed={row.highlight}
          onClick={() => onChange({ highlight: !row.highlight })}
        >
          <PaintBucket className="size-4" />
        </IconButton>
        <IconButton label="上移" disabled={index === 0} onClick={() => onMove(-1)}>
          <ArrowUp className="size-4" />
        </IconButton>
        <IconButton label="下移" disabled={index === count - 1} onClick={() => onMove(1)}>
          <ArrowDown className="size-4" />
        </IconButton>
        <IconButton label="删除这一行" danger onClick={onRemove}>
          <Trash2 className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}

function IconButton({
  label,
  pressed,
  disabled,
  danger,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex size-9 items-center justify-center rounded-md text-muted-foreground lg:size-8 transition-colors hover:bg-muted/60 disabled:pointer-events-none disabled:opacity-30",
        pressed && "bg-primary/10 text-primary hover:bg-primary/15",
        danger && "hover:text-destructive",
      )}
    >
      {children}
    </button>
  );
}

function NumField({
  label,
  min,
  max,
  step,
  value,
  display,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  display: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="text-[11px] tabular-nums text-muted-foreground">{display}</span>
      </div>
      <Slider
        className="mt-2"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={(next) => onChange(next[0])}
      />
    </div>
  );
}
