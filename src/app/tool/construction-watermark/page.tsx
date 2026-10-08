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
  CARD_POSITIONS,
  CORNER_TEXT_LIMITS,
  CORNER_TEXT_SCALE,
  type CardStyle,
  type CornerText,
  DEFAULT_STYLE,
  DEFAULT_TEMPLATE,
  type ElementAnchor,
  type InfoRow,
  MAX_LABEL_LENGTH,
  MAX_ROWS,
  MAX_TITLE_LENGTH,
  MAX_VALUE_LENGTH,
  type OutputFormat,
  type PhotoTime,
  type PhotoTimeSource,
  type Placement,
  type PreviewSource,
  type Rect,
  STYLE_RANGES,
  THEME_SWATCHES,
  TIME_FORMAT_LIST,
  type TimeFormat,
  type WatermarkElement,
  type WatermarkTemplate,
  buildOutputName,
  createPreviewSource,
  createRow,
  createSampleBackdrop,
  drawWatermarkScene,
  formatPhotoTime,
  layoutWatermark,
  readPhotoTime,
  renderWatermarkedPhoto,
  transformElement,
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

const ELEMENT_LABEL: Record<WatermarkElement, string> = { card: "信息卡", cornerText: "右下角文字" };

type FrameHandle = "nw" | "ne" | "sw" | "se";

/** 四角把手在元素里的相对位置；拖哪个角，对角就固定不动 */
const FRAME_HANDLES: { key: FrameHandle; u: number; v: number; cursor: string }[] = [
  { key: "nw", u: 0, v: 0, cursor: "cursor-nwse-resize" },
  { key: "ne", u: 1, v: 0, cursor: "cursor-nesw-resize" },
  { key: "sw", u: 0, v: 1, cursor: "cursor-nesw-resize" },
  { key: "se", u: 1, v: 1, cursor: "cursor-nwse-resize" },
];

/** 按下后挪动不到这么多屏幕像素算轻点：只选中、不改位置，免得点一下就把没拖过的右下角文字变成手动位置 */
const DRAG_THRESHOLD = 4;

/** 预览上一次拖动 / 缩放手势的起点。坐标都是预览底图的像素 */
interface FrameGesture {
  /** tap = 按在空白处：没挪动就抬起则取消选中；期间第二根手指落下，转成对选中元素的双指缩放 */
  mode: "tap" | "move" | "resize" | "pinch";
  element: WatermarkElement | null;
  handle: FrameHandle | null;
  startRect: Rect;
  startScale: number;
  startClient: { x: number; y: number };
  startPoint: { x: number; y: number };
  moved: boolean;
  /** 双指：起始间距，以及两指中点在元素里的相对位置 */
  pinch: { distance: number; u: number; v: number } | null;
  /** 手势开始时底图的尺寸：中途换了照片，起点就作废 */
  imageWidth: number;
  imageHeight: number;
}

function elementScale(template: WatermarkTemplate, element: WatermarkElement): number {
  return element === "card" ? template.style.scale : template.cornerText.scale;
}

/** 滚轮、加减键缩放：和滑杆一样只改大小、不改位置比例，元素按自己所在的位置就地缩放（贴角的仍然贴角） */
function rescaleElement(
  template: WatermarkTemplate,
  element: WatermarkElement,
  next: (scale: number) => number,
): WatermarkTemplate {
  const clamp = (value: number, range: { min: number; max: number }) => Math.min(range.max, Math.max(range.min, value));
  return element === "card"
    ? { ...template, style: { ...template.style, scale: clamp(next(template.style.scale), STYLE_RANGES.scale) } }
    : {
        ...template,
        cornerText: { ...template.cornerText, scale: clamp(next(template.cornerText.scale), CORNER_TEXT_SCALE) },
      };
}

/** 拖到角上时比例会被夹成精确的 0 / 1，直接比较就能认出是哪个角 */
function samePlacement(a: Placement, b: Placement): boolean {
  return a.x === b.x && a.y === b.y;
}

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
  // 预览上选中的水印元素：显示四角把手；触屏上整块预览改由手势接管（双指缩放），不再滚动页面
  const [selected, setSelected] = useState<WatermarkElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<PhotoItem[]>([]);
  /** 按在预览上的指针（屏幕坐标），双指缩放要两根一起看 */
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<FrameGesture | null>(null);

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

  // 示例底图和量字用的画布只能在浏览器里建
  const backdrop = useMemo(() => (hydrated ? createSampleBackdrop() : null), [hydrated]);
  const measureCtx = useMemo(() => (hydrated ? document.createElement("canvas").getContext("2d") : null), [hydrated]);
  const base = preview?.source.canvas ?? backdrop;
  // 排版在渲染时算好：画布按它画、拖动框按它摆，两者永远对得上
  const scene = useMemo(
    () => (base && measureCtx ? layoutWatermark(measureCtx, base.width, base.height, template, timeText) : null),
    [base, measureCtx, template, timeText],
  );
  // 选中的元素被关掉（如右下角文字停用、信息卡内容清空）后自然不再算选中
  const activeElement = selected && scene?.[selected] ? selected : null;

  // 预览：参数一变就在缩小的位图上重画一遍，画法与导出完全相同
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !base || !scene) return;
    canvas.width = base.width;
    canvas.height = base.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(base, 0, 0);
    drawWatermarkScene(ctx, scene, template.style);
  }, [base, scene, template.style]);

  // ---- 预览上直接拖动、缩放水印。改的是模板参数，对所有照片生效 ----

  /** 屏幕坐标 → 预览底图像素（画布被 CSS 缩放显示，按它的可视矩形换算） */
  const toImagePoint = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!base || !rect?.width || !rect.height) return null;
    return {
      x: ((clientX - rect.left) * base.width) / rect.width,
      y: ((clientY - rect.top) * base.height) / rect.height,
    };
  };

  const elementRect = (element: WatermarkElement): Rect | null =>
    (element === "card" ? scene?.card?.rect : scene?.cornerText?.rect) ?? null;

  const transform = (element: WatermarkElement, scale: number, anchor: ElementAnchor) => {
    if (!base || !scene || !measureCtx) return;
    setTemplate((prev) => transformElement(measureCtx, base.width, base.height, prev, scene, element, scale, anchor));
  };

  const deselect = () => {
    setSelected(null);
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && stageRef.current?.contains(focused)) focused.blur();
  };

  const onStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = toImagePoint(event.clientX, event.clientY);
    if (!base || !point) return;
    const pointers = pointersRef.current;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);

    if (pointers.size === 2) {
      // 第二根手指：对正在拖的、或已选中的元素做双指缩放，两指不必都按在元素上
      const element = gestureRef.current?.element ?? activeElement;
      const rect = element && elementRect(element);
      const [a, b] = [...pointers.values()].map((item) => toImagePoint(item.x, item.y));
      if (!element || !rect || !a || !b) {
        gestureRef.current = null;
        return;
      }
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      gestureRef.current = {
        mode: "pinch",
        element,
        handle: null,
        startRect: rect,
        startScale: elementScale(template, element),
        startClient: { x: event.clientX, y: event.clientY },
        startPoint: center,
        moved: true,
        pinch: {
          distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
          u: (center.x - rect.x) / rect.width,
          v: (center.y - rect.y) / rect.height,
        },
        imageWidth: base.width,
        imageHeight: base.height,
      };
      setSelected(element);
      return;
    }
    if (pointers.size > 2) return;

    const target = event.target as HTMLElement;
    const frame = target.closest<HTMLElement>("[data-element]");
    const element = (frame?.dataset.element as WatermarkElement | undefined) ?? null;
    const rect = element && elementRect(element);
    const handle = (target.closest<HTMLElement>("[data-handle]")?.dataset.handle as FrameHandle | undefined) ?? null;
    if (frame && element && rect) {
      // 鼠标按下的默认行为会改焦点、拖出文字选区；拦掉后手动把焦点给拖动框，方向键微调要用
      event.preventDefault();
      frame.focus({ preventScroll: true });
      setSelected(element);
    }
    gestureRef.current = {
      mode: !rect ? "tap" : handle ? "resize" : "move",
      element: rect ? element : null,
      handle,
      startRect: rect ?? { x: 0, y: 0, width: 0, height: 0 },
      startScale: element ? elementScale(template, element) : 1,
      startClient: { x: event.clientX, y: event.clientY },
      startPoint: point,
      moved: false,
      pinch: null,
      imageWidth: base.width,
      imageHeight: base.height,
    };
  };

  const onStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const gesture = gestureRef.current;
    if (!gesture || !base) return;
    if (gesture.imageWidth !== base.width || gesture.imageHeight !== base.height) {
      gestureRef.current = null;
      return;
    }
    if (!gesture.moved) {
      const distance = Math.hypot(event.clientX - gesture.startClient.x, event.clientY - gesture.startClient.y);
      if (distance < DRAG_THRESHOLD) return;
      gesture.moved = true;
    }
    const { element, startRect } = gesture;
    if (!element || gesture.mode === "tap") return;

    if (gesture.mode === "pinch") {
      const [a, b] = [...pointers.values()].map((item) => toImagePoint(item.x, item.y));
      if (!a || !b || !gesture.pinch) return;
      const { distance, u, v } = gesture.pinch;
      const scale = gesture.startScale * ((Math.hypot(a.x - b.x, a.y - b.y) || 1) / distance);
      transform(element, scale, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, u, v });
      return;
    }
    const point = toImagePoint(event.clientX, event.clientY);
    if (!point) return;
    if (gesture.mode === "move") {
      transform(element, gesture.startScale, {
        x: startRect.x + point.x - gesture.startPoint.x,
        y: startRect.y + point.y - gesture.startPoint.y,
        u: 0,
        v: 0,
      });
      return;
    }
    // 拖把手：对角固定；新尺寸取指针在「固定角 → 把手角」对角线上的投影，相对按下时的投影算倍数，起手不跳
    const handle = FRAME_HANDLES.find((item) => item.key === gesture.handle);
    if (!handle) return;
    const fixed = { u: 1 - handle.u, v: 1 - handle.v };
    const fx = startRect.x + fixed.u * startRect.width;
    const fy = startRect.y + fixed.v * startRect.height;
    const dx = (handle.u - fixed.u) * startRect.width;
    const dy = (handle.v - fixed.v) * startRect.height;
    const reach = (p: { x: number; y: number }) => (p.x - fx) * dx + (p.y - fy) * dy;
    // 元素极小、又按在把手热区外沿时，按下点的投影可能接近 0，给个下限免得一动就放大几十倍
    const startReach = Math.max(reach(gesture.startPoint), (dx * dx + dy * dy) / 4);
    transform(element, gesture.startScale * (reach(point) / startReach), { x: fx, y: fy, ...fixed });
  };

  const onStagePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    if (!pointers.delete(event.pointerId)) return;
    const gesture = gestureRef.current;
    if (pointers.size > 0) {
      // 双指松开一根就结束缩放；剩下那根抬起前不再改动，免得松手时顺带平移一下
      if (gesture?.mode === "pinch") gestureRef.current = null;
      return;
    }
    gestureRef.current = null;
    if (gesture?.mode === "tap" && !gesture.moved && event.type === "pointerup") deselect();
  };

  const onFrameKeyDown = (element: WatermarkElement, event: React.KeyboardEvent<HTMLButtonElement>) => {
    const rect = elementRect(element);
    if (!base || !rect) return;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const arrow = arrows[event.key];
    if (arrow) {
      event.preventDefault();
      // 一步是短边的 0.5%，按住 Shift 走十倍
      const step = Math.min(base.width, base.height) * (event.shiftKey ? 0.05 : 0.005);
      transform(element, elementScale(template, element), {
        x: rect.x + arrow[0] * step,
        y: rect.y + arrow[1] * step,
        u: 0,
        v: 0,
      });
    } else if (["+", "=", "-", "_"].includes(event.key)) {
      event.preventDefault();
      const delta = event.key === "-" || event.key === "_" ? -0.05 : 0.05;
      setTemplate((prev) => rescaleElement(prev, element, (scale) => scale + delta));
    } else if (event.key === "Escape") {
      event.preventDefault();
      deselect();
    }
  };

  // Ctrl / ⌘ + 滚轮缩放，触控板双指捏合在浏览器里也是这个事件；普通滚轮照常滚动页面。
  // React 的 onWheel 是 passive 的，拦不住浏览器缩放整页，只能原生 non-passive 监听
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const frame = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-element]");
      const element = (frame?.dataset.element as WatermarkElement | undefined) ?? activeElement;
      if (!element) return;
      event.preventDefault();
      // 鼠标滚轮一格的 deltaY 比触控板捏合大得多，夹一下免得一格跳太多
      const delta = Math.max(-25, Math.min(25, event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY));
      setSelected(element);
      setTemplate((prev) => rescaleElement(prev, element, (scale) => scale * Math.exp(-delta * 0.01)));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [activeElement]);

  // 点到预览以外就取消选中。iOS 上点空白处不会让拖动框失焦，不能只靠 blur
  useEffect(() => {
    if (!activeElement) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!stageRef.current?.contains(event.target as Node)) setSelected(null);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [activeElement]);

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
            给现场照片加施工记录信息卡及右下角文字，可在预览上拖动、缩放，内容可存成模板，拍摄时间自动读取
            EXIF，纯浏览器本地处理不上传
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
                {/* 拖动框叠在画布上，位置按底图像素折成百分比：画布怎么缩放显示都对得上 */}
                <div
                  ref={stageRef}
                  onPointerDown={onStagePointerDown}
                  onPointerMove={onStagePointerMove}
                  onPointerUp={onStagePointerEnd}
                  onPointerCancel={onStagePointerEnd}
                  className={cn("relative max-w-full", activeElement && "touch-none")}
                >
                  <canvas
                    ref={canvasRef}
                    aria-label="水印效果预览"
                    className="block h-auto max-h-[70vh] w-auto max-w-full"
                  />
                  {base &&
                    scene &&
                    (["card", "cornerText"] as const).map((element) => {
                      const rect = element === "card" ? scene.card?.rect : scene.cornerText?.rect;
                      if (!rect) return null;
                      return (
                        <ElementFrame
                          key={element}
                          element={element}
                          rect={rect}
                          imageWidth={base.width}
                          imageHeight={base.height}
                          selected={activeElement === element}
                          onFocus={() => setSelected(element)}
                          onBlur={(event) => {
                            if (!stageRef.current?.contains(event.relatedTarget as Node | null)) setSelected(null);
                          }}
                          onKeyDown={(event) => onFrameKeyDown(element, event)}
                        />
                      );
                    })}
                </div>
                {dragging && (
                  <div className="absolute inset-0 flex items-center justify-center bg-primary/10 text-sm font-medium text-primary">
                    松开即可添加照片
                  </div>
                )}
              </div>
              <p className="text-[11px] leading-4 text-muted-foreground">
                在预览上拖动信息卡或右下角文字可改位置，拖四角、双指捏合或 Ctrl / ⌘ + 滚轮可缩放
                <span className="hidden md:inline">，选中后方向键微调</span>；位置和大小对所有照片生效。
              </p>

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
                仿照示例分为三行：大标题、普通文字加浅色底短语、小字附注。留空的部分不显示。默认贴右下角、与信息卡重叠时自动挪到卡片上方，也可以在预览上拖到别处。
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
                {...CORNER_TEXT_SCALE}
                value={template.cornerText.scale}
                display={`${Math.round(template.cornerText.scale * 100)}%`}
                onChange={(scale) => patchCornerText({ scale })}
              />
              {template.cornerText.position && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">已在预览上拖到别处，不再自动避让信息卡</span>
                  <Button variant="outline" size="sm" onClick={() => patchCornerText({ position: null })}>
                    <RotateCcw className="size-4" />
                    放回右下角
                  </Button>
                </div>
              )}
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
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">位置</span>
                  {!CARD_POSITIONS.some((item) => samePlacement(item.position, style.position)) && (
                    <span className="text-[11px] text-muted-foreground">已在预览上拖动调整</span>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-4 gap-2">
                  {CARD_POSITIONS.map((item) => {
                    const active = samePlacement(item.position, style.position);
                    return (
                      <button
                        key={item.label}
                        type="button"
                        aria-pressed={active}
                        onClick={() => patchStyle({ position: item.position })}
                        className={cn(
                          "min-h-9 rounded-md border px-2 text-xs transition-colors",
                          active ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/60",
                        )}
                      >
                        {item.label}
                      </button>
                    );
                  })}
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
                大小按照片短边等比换算、位置按比例记录：横图、竖图、不同分辨率的照片上，卡片占画面的比例和相对位置都一样。
              </p>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 预览上盖在水印元素上的拖动框。手势统一由外层预览接管（这里只标 data-element / data-handle），
 * 自己只负责外观、焦点和键盘：选中后显示四角把手。
 */
function ElementFrame({
  element,
  rect,
  imageWidth,
  imageHeight,
  selected,
  onFocus,
  onBlur,
  onKeyDown,
}: {
  element: WatermarkElement;
  rect: Rect;
  imageWidth: number;
  imageHeight: number;
  selected: boolean;
  onFocus: () => void;
  onBlur: (event: React.FocusEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const percent = (value: number, total: number) => `${(value / total) * 100}%`;
  return (
    <button
      type="button"
      data-element={element}
      aria-label={`${ELEMENT_LABEL[element]}：拖动改位置，拖四角缩放；选中后方向键微调，加减号缩放`}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      className={cn(
        "absolute cursor-move touch-none select-none rounded-[3px] outline-none",
        // 照片明暗不定：白线外再描一圈半透明黑，深浅底上都看得清
        selected
          ? "shadow-[0_0_0_1.5px_#fff,0_0_0_3px_rgba(0,0,0,0.4)]"
          : "hover:shadow-[0_0_0_1px_rgba(255,255,255,0.9),0_0_0_2px_rgba(0,0,0,0.3)]",
      )}
      style={{
        left: percent(rect.x, imageWidth),
        top: percent(rect.y, imageHeight),
        width: percent(rect.width, imageWidth),
        height: percent(rect.height, imageHeight),
      }}
    >
      {selected &&
        FRAME_HANDLES.map((handle) => (
          // 看得见的方块只有 10px，热区放大到 28px，触屏 40px
          <span
            key={handle.key}
            data-handle={handle.key}
            className={cn(
              "absolute flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center [@media(pointer:coarse)]:size-10",
              handle.cursor,
            )}
            style={{ left: `${handle.u * 100}%`, top: `${handle.v * 100}%` }}
          >
            <span className="size-2.5 rounded-[2px] border border-black/50 bg-white shadow-sm" />
          </span>
        ))}
    </button>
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
