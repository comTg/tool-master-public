"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  INPAINT_FORMAT_LABELS,
  INPAINT_MODEL,
  type InpaintExportFormat,
  type InpaintStroke,
  type Point,
  clearInpaintModelCache,
  defaultBrushRadius,
  exportCanvas,
  fitSourceSize,
  imageToTensor,
  isInpaintModelCached,
  maxHistoryDepth,
  outputFileName,
  overlayToMaskTensor,
  supportsWebGpu,
  tensorToImageData,
} from "@/lib/inpaint";
import { Inpainter } from "@/lib/inpaint-engine";
import { cn, formatFileSize } from "@/lib/utils";
import { saveAs } from "file-saver";
import {
  Brush,
  Cpu,
  Download,
  Eraser,
  Eye,
  Hand,
  History,
  ImagePlus,
  Info,
  Loader2,
  Redo2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * 蒙层笔迹色。画的是**不透明**色，半透明观感靠 canvas 元素的 opacity——
 * rgba 笔色在线段接头与笔迹自交处会 alpha 叠加出深色斑块，元素级透明则浓度均匀，
 * 且蒙层像素的 alpha 干净（涂过 = 255），二值化无歧义。
 */
const BRUSH_COLOR = "#ef4444";

interface SourceImage {
  name: string;
  /** 处理尺寸（超过最长边上限会被缩放，导出也按这个尺寸） */
  width: number;
  height: number;
  /** 原始文件的 objectURL，「按住看原图」用浏览器原生渲染（EXIF 朝向与解码一致） */
  previewUrl: string;
  scaled: boolean;
}

/** 一次修复前的画面快照。附带产生该次修复的笔迹，回退后微调两笔即可重试。 */
interface HistoryEntry {
  blob: Blob;
  strokes: InpaintStroke[];
}

/** 画布视口变换：屏幕坐标 = 图片坐标 × scale + (tx, ty)。 */
interface ViewTransform {
  scale: number;
  tx: number;
  ty: number;
}

/** 显示缩放上限（相对原图像素的 8:1，足够精确涂抹细小水印）。 */
const MAX_ZOOM = 8;

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || /\.(avif|bmp|gif|jpe?g|png|webp)$/i.test(file.name);
}

/** 一条笔迹画到蒙层上：单点画实心圆（轻点也算合法修复），多点画圆头折线。 */
function drawStroke(context: CanvasRenderingContext2D, stroke: InpaintStroke): void {
  context.fillStyle = BRUSH_COLOR;
  context.strokeStyle = BRUSH_COLOR;
  if (stroke.points.length === 1) {
    const [point] = stroke.points;
    context.beginPath();
    context.arc(point.x, point.y, stroke.radius, 0, Math.PI * 2);
    context.fill();
    return;
  }
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = stroke.radius * 2;
  context.beginPath();
  context.moveTo(stroke.points[0].x, stroke.points[0].y);
  for (let i = 1; i < stroke.points.length; i += 1) {
    context.lineTo(stroke.points[i].x, stroke.points[i].y);
  }
  context.stroke();
}

export default function ImageWatermarkRemoverPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  /** 底图层：当前底图（原图或上次修复输出）的唯一事实源，推理输入、快照、导出都从它读 */
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  /** 蒙层：笔迹的投影（笔迹数据在 strokes state 里），接收全部指针事件 */
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  /** loadFile 与「canvas 尺寸属性提交后再画」的接力（React 提交 width/height 会清空 canvas） */
  const pendingBitmapRef = useRef<ImageBitmap | null>(null);
  const draftPointsRef = useRef<Point[]>([]);
  const pointerIdRef = useRef<number | null>(null);
  const drawingRef = useRef(false);
  const engineRef = useRef<Inpainter | null>(null);
  /** working 的同步镜像：paste / drop / 双击守卫读它（事件闭包里的 state 可能过期） */
  const workingRef = useRef(false);

  /** 固定高度的视口容器；缩放 / 平移通过 stage 的 CSS transform 实现，canvas 内部坐标系始终是图片像素 */
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<ViewTransform>({ scale: 1, tx: 0, ty: 0 });
  /** 「适应窗口」时的 scale，作为缩小下限的基准 */
  const fitScaleRef = useRef(1);
  /** 当前落在视口上的活动指针（触屏双指手势用） */
  const pointersRef = useRef(new Map<number, Point>());
  const pinchRef = useRef<{ distance: number; cx: number; cy: number; view: ViewTransform } | null>(null);
  const panRef = useRef<{ x: number; y: number; view: ViewTransform } | null>(null);

  const [source, setSource] = useState<SourceImage | null>(null);
  const [strokes, setStrokes] = useState<InpaintStroke[]>([]);
  const [redoStrokes, setRedoStrokes] = useState<InpaintStroke[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [brushRadius, setBrushRadius] = useState(24);
  const [format, setFormat] = useState<InpaintExportFormat>("png");
  const [quality, setQuality] = useState(0.92);
  /** 涂抹 / 移动模式。移动模式下拖拽平移画布；涂抹模式下中键拖拽、触屏双指也可平移缩放 */
  const [mode, setMode] = useState<"paint" | "pan">("paint");
  const [zoom, setZoom] = useState(100);

  const [preferWebGpu, setPreferWebGpu] = useState(true);
  // 服务端渲染时拿不到 navigator，必须等挂载后再探测，否则会 hydration 不匹配
  const [webGpuAvailable, setWebGpuAvailable] = useState(false);
  const [modelCached, setModelCached] = useState(false);
  const [backend, setBackend] = useState<string | null>(null);

  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [comparing, setComparing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);

  const setWorkingState = (value: boolean) => {
    workingRef.current = value;
    setWorking(value);
  };

  useEffect(() => {
    setWebGpuAvailable(supportsWebGpu());
    engineRef.current = new Inpainter();
    let alive = true;
    isInpaintModelCached().then((cached) => {
      if (alive) setModelCached(cached);
    });
    return () => {
      alive = false;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  // ------------------------------------------------------------ 选图

  const loadFile = useCallback(async (file: File) => {
    // 推理中换图会让修复结果写到已被换掉的画布上，必须挡住
    if (workingRef.current) {
      toast.info("正在修复中，请稍候再换图");
      return;
    }
    if (!isImageFile(file)) {
      toast.error("请选择图片文件");
      return;
    }
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const fit = fitSourceSize(bitmap.width, bitmap.height);
      pendingBitmapRef.current?.close();
      pendingBitmapRef.current = bitmap;
      setSource((previous) => {
        if (previous) URL.revokeObjectURL(previous.previewUrl);
        return {
          name: file.name || "clipboard.png",
          width: fit.width,
          height: fit.height,
          previewUrl: URL.createObjectURL(file),
          scaled: fit.scaled,
        };
      });
      setStrokes([]);
      setRedoStrokes([]);
      setHistory([]);
      setBrushRadius(defaultBrushRadius(fit.width, fit.height));
      setFormat(/jpe?g/i.test(file.type) ? "jpeg" : "png");
      if (fit.scaled) {
        toast.info(`图片较大，已缩到最长边 ${Math.max(fit.width, fit.height)}px 处理，导出将按此尺寸`);
      }
    } catch {
      toast.error("图片解码失败，请换一张试试");
    }
  }, []);

  // ------------------------------------------------------------ 视口（缩放 / 平移）

  /** 应用视口变换：clamp 后直接写 stage 的 style，不走 React 渲染（wheel / 拖拽是高频路径）。 */
  const applyView = useCallback(
    (next: ViewTransform) => {
      const viewport = viewportRef.current;
      const stage = stageRef.current;
      if (!viewport || !stage || !source) return;
      const scale = Math.min(MAX_ZOOM, Math.max(fitScaleRef.current * 0.5, next.scale));
      // 至少留 48px 图片在视口内，防止拖飞找不回来
      const margin = 48;
      const tx = Math.min(viewport.clientWidth - margin, Math.max(margin - source.width * scale, next.tx));
      const ty = Math.min(viewport.clientHeight - margin, Math.max(margin - source.height * scale, next.ty));
      viewRef.current = { scale, tx, ty };
      stage.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
      setZoom(Math.round(scale * 100));
    },
    [source],
  );

  /** 适应窗口：contain 缩放并居中（小图不放大超过 1:1）。 */
  const fitView = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || !source) return;
    const scale = Math.min(viewport.clientWidth / source.width, viewport.clientHeight / source.height, 1);
    fitScaleRef.current = scale;
    applyView({
      scale,
      tx: (viewport.clientWidth - source.width * scale) / 2,
      ty: (viewport.clientHeight - source.height * scale) / 2,
    });
  }, [source, applyView]);

  /**
   * React 提交完 canvas 的 width/height（此时画布已被清空）后，再把图画上去并适应窗口。
   * 用 useLayoutEffect 让首帧就处在正确的变换上，避免闪一下左上角的未缩放画面。
   */
  useLayoutEffect(() => {
    const bitmap = pendingBitmapRef.current;
    const canvas = baseCanvasRef.current;
    if (!canvas || !source) return;
    if (bitmap) {
      pendingBitmapRef.current = null;
      // 第一次取 context 就要带 willReadFrequently，这个选项在首次调用时定死
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context?.drawImage(bitmap, 0, 0, source.width, source.height);
      bitmap.close();
    }
    fitView();
  }, [source, fitView]);

  // 滚轮 / 触控板捏合缩放（围绕光标）。React 的 onWheel 在根上以 passive 注册、
  // preventDefault 无效，必须原生 non-passive 监听才能阻止页面滚动。
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !source) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const view = viewRef.current;
      // 触控板捏合（ctrlKey）的 deltaY 尺度比滚轮小得多，系数区分
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
      const scale = view.scale * factor;
      const ratio = Math.min(MAX_ZOOM, Math.max(fitScaleRef.current * 0.5, scale)) / view.scale;
      applyView({ scale, tx: mx - (mx - view.tx) * ratio, ty: my - (my - view.ty) * ratio });
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [source, applyView]);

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

  // 卸载时释放 objectURL。用 ref 存最新值，
  // 直接在空依赖的 effect 里闭包捕获 state 只会拿到首帧的 null，等于不清理。
  const cleanupRef = useRef<{ previewUrl: string | null }>({ previewUrl: null });
  cleanupRef.current = { previewUrl: source?.previewUrl ?? null };
  useEffect(
    () => () => {
      const { previewUrl } = cleanupRef.current;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [],
  );

  // ------------------------------------------------------------ 涂抹与手势

  /** 蒙层是笔迹数组的投影：任何笔迹变化都全量重放（双指手势取消草稿时也复用）。 */
  const redrawOverlay = useCallback((list: InpaintStroke[]) => {
    const overlay = overlayCanvasRef.current;
    const context = overlay?.getContext("2d");
    if (!overlay || !context) return;
    context.clearRect(0, 0, overlay.width, overlay.height);
    for (const stroke of list) drawStroke(context, stroke);
  }, []);

  useEffect(() => {
    redrawOverlay(strokes);
  }, [strokes, redrawOverlay]);

  /** 屏幕坐标 → 图片像素坐标。用蒙层 canvas 的可视矩形换算，天然兼容 CSS transform 缩放。 */
  const toImagePoint = (event: React.PointerEvent<HTMLDivElement>): Point => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return { x: -1, y: -1 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const toViewportPoint = (event: React.PointerEvent<HTMLDivElement>): Point => {
    const rect = viewportRef.current?.getBoundingClientRect();
    return rect ? { x: event.clientX - rect.left, y: event.clientY - rect.top } : { x: 0, y: 0 };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!source) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, toViewportPoint(event));

    // 第二根手指落下 → 双指捏合（缩放 + 平移），进行中的笔迹作废
    if (pointersRef.current.size === 2) {
      if (drawingRef.current) {
        drawingRef.current = false;
        pointerIdRef.current = null;
        draftPointsRef.current = [];
        redrawOverlay(strokes);
      }
      panRef.current = null;
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
        view: { ...viewRef.current },
      };
      return;
    }

    // 移动模式单指 / 涂抹模式按中键 → 拖拽平移（推理中也允许，只动视口不碰像素）
    if (mode === "pan" || event.button === 1) {
      event.preventDefault();
      panRef.current = { x: event.clientX, y: event.clientY, view: { ...viewRef.current } };
      return;
    }

    if (workingRef.current || event.button !== 0) return;
    pointerIdRef.current = event.pointerId;
    drawingRef.current = true;
    const point = toImagePoint(event);
    draftPointsRef.current = [point];
    // 落笔先给一个圆点，轻点（tap）也有即时反馈；后续拖动的圆头线段会与它自然衔接
    const context = overlayCanvasRef.current?.getContext("2d");
    if (context) {
      context.fillStyle = BRUSH_COLOR;
      context.beginPath();
      context.arc(point.x, point.y, brushRadius, 0, Math.PI * 2);
      context.fill();
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(event.pointerId)) {
      pointersRef.current.set(event.pointerId, toViewportPoint(event));
    }

    // 双指捏合：保持捏合质心对应的图片点跟随手指
    const pinch = pinchRef.current;
    if (pinch && pointersRef.current.size >= 2) {
      const [a, b] = [...pointersRef.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const scale = Math.min(
        MAX_ZOOM,
        Math.max(fitScaleRef.current * 0.5, pinch.view.scale * (distance / pinch.distance)),
      );
      const ratio = scale / pinch.view.scale;
      applyView({ scale, tx: cx - (pinch.cx - pinch.view.tx) * ratio, ty: cy - (pinch.cy - pinch.view.ty) * ratio });
      return;
    }

    const pan = panRef.current;
    if (pan) {
      applyView({
        scale: viewRef.current.scale,
        tx: pan.view.tx + (event.clientX - pan.x),
        ty: pan.view.ty + (event.clientY - pan.y),
      });
      return;
    }

    if (pointerIdRef.current !== event.pointerId || !drawingRef.current) return;
    const point = toImagePoint(event);
    const points = draftPointsRef.current;
    const previous = points[points.length - 1] ?? point;
    points.push(point);
    // 高频 move 只增量画一段，不触发 React 渲染、不触碰底图；
    // 圆头逐段描边与抬笔后整条折线一笔 stroke 视觉等价，所以提交时无需重画。
    const context = overlayCanvasRef.current?.getContext("2d");
    if (!context) return;
    context.strokeStyle = BRUSH_COLOR;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.lineWidth = brushRadius * 2;
    context.beginPath();
    context.moveTo(previous.x, previous.y);
    context.lineTo(point.x, point.y);
    context.stroke();
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (pinchRef.current && pointersRef.current.size < 2) pinchRef.current = null;
    if (panRef.current) {
      panRef.current = null;
      return;
    }
    if (pointerIdRef.current !== event.pointerId) return;
    pointerIdRef.current = null;
    drawingRef.current = false;
    const points = draftPointsRef.current;
    draftPointsRef.current = [];
    if (points.length === 0) return;
    const stroke: InpaintStroke = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      points,
      radius: brushRadius,
    };
    setStrokes((current) => [...current, stroke]);
    // 新操作会让「重做」失效，这是所有编辑器的通行约定
    setRedoStrokes([]);
  };

  const undoStroke = () => {
    if (strokes.length === 0) return;
    const last = strokes[strokes.length - 1];
    setStrokes((current) => current.slice(0, -1));
    setRedoStrokes((current) => [...current, last]);
  };

  const redoStroke = () => {
    const next = redoStrokes.at(-1);
    if (!next) return;
    setRedoStrokes((current) => current.slice(0, -1));
    setStrokes((current) => [...current, next]);
  };

  const clearStrokes = () => {
    if (strokes.length === 0) return;
    setStrokes([]);
    setRedoStrokes([]);
  };

  // ------------------------------------------------------------ 修复

  const repair = async () => {
    const engine = engineRef.current;
    const base = baseCanvasRef.current;
    const overlay = overlayCanvasRef.current;
    if (!engine || !base || !overlay || !source || workingRef.current || strokes.length === 0) return;
    setWorkingState(true);
    setProgress(0);
    try {
      setStatus(modelCached ? "正在准备模型…" : `正在下载模型（${INPAINT_MODEL.sizeLabel}，只需一次）…`);
      const active = await engine.prepare(preferWebGpu, (update) => {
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

      const baseContext = base.getContext("2d", { willReadFrequently: true });
      const overlayContext = overlay.getContext("2d");
      if (!baseContext || !overlayContext) throw new Error("当前浏览器不支持 Canvas 处理");
      const image = baseContext.getImageData(0, 0, source.width, source.height);
      const { mask, repaired } = overlayToMaskTensor(overlayContext.getImageData(0, 0, source.width, source.height));
      if (repaired === 0) {
        toast.error("笔迹不在图片范围内，请重新涂抹");
        return;
      }

      // 快照与推理并行：toBlob 捕获的是此刻（修复前）的画面，PNG 编码时间被推理吸收
      const snapshotPromise = exportCanvas(base, "png");

      setStatus(active === "webgpu" ? "正在修复（WebGPU）…" : "正在修复（WASM，稍慢）…");
      const result = await engine.inpaint(imageToTensor(image), mask, source.width, source.height);
      baseContext.putImageData(tensorToImageData(result.image, result.width, result.height, image), 0, 0);

      const blob = await snapshotPromise;
      const entry: HistoryEntry = { blob, strokes };
      setHistory((current) => [...current.slice(-(maxHistoryDepth() - 1)), entry]);
      setStrokes([]);
      setRedoStrokes([]);
      toast.success(`修复完成，用时 ${(result.elapsedMs / 1000).toFixed(1)} 秒`);
    } catch (error) {
      // 失败 / 超时不动笔迹，用户调整后可直接重试
      toast.error(error instanceof Error ? error.message : "修复失败，请重试");
    } finally {
      setWorkingState(false);
      setStatus("");
      setProgress(0);
    }
  };

  /** 回退最近一次修复：恢复快照与当时的笔迹。AI 输出弹栈即丢，回退不可重做。 */
  const rollback = async () => {
    const last = history.at(-1);
    const base = baseCanvasRef.current;
    if (!last || !base || workingRef.current) return;
    setWorkingState(true);
    setStatus("正在回退…");
    try {
      const bitmap = await createImageBitmap(last.blob);
      base.getContext("2d", { willReadFrequently: true })?.drawImage(bitmap, 0, 0);
      bitmap.close();
      setHistory((current) => current.slice(0, -1));
      setStrokes(last.strokes);
      setRedoStrokes([]);
    } catch {
      // 快照解码失败时不弹栈，保留重试机会
      toast.error("回退失败，请重试");
    } finally {
      setWorkingState(false);
      setStatus("");
    }
  };

  // ------------------------------------------------------------ 导出与重置

  const exportImage = async () => {
    const base = baseCanvasRef.current;
    if (!base || !source || exporting || history.length === 0) return;
    setExporting(true);
    try {
      const blob = await exportCanvas(base, format, quality);
      saveAs(blob, outputFileName(source.name, format));
      toast.success(`已导出 ${formatFileSize(blob.size)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExporting(false);
    }
  };

  const reset = () => {
    if (workingRef.current) return;
    pendingBitmapRef.current?.close();
    pendingBitmapRef.current = null;
    setSource((previous) => {
      if (previous) URL.revokeObjectURL(previous.previewUrl);
      return null;
    });
    setStrokes([]);
    setRedoStrokes([]);
    setHistory([]);
    setComparing(false);
  };

  const busy = working || exporting;

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl p-2 sm:p-4 md:p-6">
        <header className="mb-3 sm:mb-4">
          <h1 className="flex items-center gap-2 text-lg font-semibold sm:text-2xl">
            <Wand2 className="h-5 w-5 shrink-0" />
            图片去水印
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            涂抹图片上的水印、文字或杂物，本地 AI
            修复填充，可多次迭代，纯浏览器处理不上传。支持粘贴（Ctrl/Cmd+V）、拖拽与选择文件。
          </p>
        </header>

        <div className="grid min-w-0 grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          {/* ------------------------------------------------ 左栏：画布 */}
          <div className="min-w-0 space-y-3 sm:space-y-4">
            {!source ? (
              <Card
                className={cn(
                  "flex min-h-[240px] flex-col items-center justify-center gap-3 border-dashed p-6 text-center transition sm:min-h-[360px]",
                  dragging && "border-primary bg-primary/5",
                )}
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
              <Card className="min-w-0 p-3 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={source.name}>
                      {source.name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {source.width} × {source.height}
                      {source.scaled ? "（已缩放）" : ""} · 已修复 {history.length} 次
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex overflow-hidden rounded-md border">
                      <button
                        type="button"
                        aria-pressed={mode === "paint"}
                        onClick={() => setMode("paint")}
                        title="涂抹要修复的区域"
                        className={cn(
                          "flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition-colors",
                          mode === "paint" ? "bg-primary text-primary-foreground" : "hover:bg-muted/50",
                        )}
                      >
                        <Brush className="size-3.5" />
                        涂抹
                      </button>
                      <button
                        type="button"
                        aria-pressed={mode === "pan"}
                        onClick={() => setMode("pan")}
                        title="拖拽平移画布"
                        className={cn(
                          "flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition-colors",
                          mode === "pan" ? "bg-primary text-primary-foreground" : "hover:bg-muted/50",
                        )}
                      >
                        <Hand className="size-3.5" />
                        移动
                      </button>
                    </div>
                    <Button variant="outline" size="sm" onClick={fitView} title="点击适应窗口" className="tabular-nums">
                      {zoom}%
                    </Button>
                    <Button variant="outline" size="sm" onClick={undoStroke} disabled={busy || strokes.length === 0}>
                      <Undo2 className="size-4" />
                      撤销
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={redoStroke}
                      disabled={busy || redoStrokes.length === 0}
                    >
                      <Redo2 className="size-4" />
                      重做
                    </Button>
                    <Button variant="outline" size="sm" onClick={clearStrokes} disabled={busy || strokes.length === 0}>
                      <Eraser className="size-4" />
                      清除笔迹
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={rollback}
                      disabled={busy || history.length === 0}
                      title="回退后该次修复结果不可恢复"
                    >
                      <History className="size-4" />
                      回退修复{history.length > 0 ? `（${history.length}）` : ""}
                    </Button>
                  </div>
                </div>

                <div
                  ref={viewportRef}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  // 固定高度视口：竖图不再把按钮挤出屏幕；touch-action:none 把手指拖动留给涂抹 / 双指手势
                  className={cn(
                    "relative h-[55vh] min-h-70 w-full touch-none select-none overflow-hidden rounded-md border bg-muted/30",
                    mode === "pan" ? "cursor-grab" : working ? "cursor-wait" : "cursor-crosshair",
                  )}
                >
                  <div
                    ref={stageRef}
                    className="absolute left-0 top-0 origin-top-left"
                    style={{ width: source.width, height: source.height }}
                  >
                    <canvas
                      ref={baseCanvasRef}
                      width={source.width}
                      height={source.height}
                      className="absolute left-0 top-0"
                    />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={source.previewUrl}
                      alt="原图"
                      className={cn("absolute inset-0 h-full w-full", !comparing && "hidden")}
                    />
                    <canvas
                      ref={overlayCanvasRef}
                      width={source.width}
                      height={source.height}
                      className={cn("absolute left-0 top-0 opacity-40", comparing && "invisible")}
                    />
                  </div>
                </div>
                <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                  涂抹盖住水印，边缘略扩一圈效果更好；滚轮或双指缩放，中键拖拽或切到「移动」平移画布。
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button onClick={repair} disabled={busy || strokes.length === 0}>
                    {working ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="mr-2 h-4 w-4" />
                    )}
                    {working ? "修复中…" : "修复涂抹区域"}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy || history.length === 0}
                    onPointerDown={() => setComparing(true)}
                    onPointerUp={() => setComparing(false)}
                    onPointerLeave={() => setComparing(false)}
                  >
                    <Eye className="mr-2 h-4 w-4" />
                    按住看原图
                  </Button>
                  <Button variant="outline" onClick={() => inputRef.current?.click()} disabled={busy}>
                    <ImagePlus className="mr-2 h-4 w-4" />
                    换一张
                  </Button>
                  <Button variant="ghost" onClick={reset} disabled={busy}>
                    <RotateCcw className="mr-2 h-4 w-4" />
                    清空
                  </Button>
                </div>

                {working ? (
                  <div className="mt-3">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${progress || (status.includes("修复") ? 100 : 0)}%` }}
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

          {/* ------------------------------------------------ 右栏：参数 */}
          <div className="min-w-0 space-y-3 sm:space-y-4">
            <Card className="p-3 sm:p-4">
              <div className="mb-3 flex items-center gap-2">
                <Brush className="h-4 w-4" />
                <span className="text-sm font-medium">笔刷</span>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">笔刷半径</Label>
                  <span className="text-xs text-muted-foreground">{brushRadius} px</span>
                </div>
                <Slider
                  value={[brushRadius]}
                  min={4}
                  max={160}
                  step={2}
                  onValueChange={([value]) => setBrushRadius(value)}
                  disabled={working}
                />
                <p className="text-[11px] leading-4 text-muted-foreground">
                  半径按图片像素计；小水印用细笔精涂，大面积杂物用粗笔。
                </p>
              </div>
            </Card>

            <Card className="p-3 sm:p-4">
              <div className="mb-3 flex items-center gap-2">
                <Cpu className="h-4 w-4" />
                <span className="text-sm font-medium">推理引擎</span>
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <Label className="text-xs" htmlFor="webgpu-switch">
                      优先使用 WebGPU
                    </Label>
                    <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                      {webGpuAvailable
                        ? "关闭则用 WASM，兼容性最好但更慢"
                        : `当前浏览器不支持 WebGPU，将使用 WASM（${INPAINT_MODEL.wasmHint}）`}
                    </p>
                  </div>
                  <Switch
                    id="webgpu-switch"
                    checked={preferWebGpu && webGpuAvailable}
                    onCheckedChange={setPreferWebGpu}
                    disabled={!webGpuAvailable || working}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {backend
                    ? `当前后端：${backend === "webgpu" ? "WebGPU" : "WASM"}${
                        engineRef.current?.inWorker === false ? "（主线程，处理期间界面会卡顿）" : ""
                      }`
                    : modelCached
                      ? "模型已缓存，无需再次下载"
                      : `首次使用需下载 ${INPAINT_MODEL.sizeLabel}，之后离线可用`}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start text-muted-foreground"
                  disabled={working}
                  onClick={async () => {
                    await clearInpaintModelCache();
                    engineRef.current?.dispose();
                    engineRef.current = new Inpainter();
                    setModelCached(false);
                    setBackend(null);
                    toast.success("已清理本机缓存的模型权重");
                  }}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  清理已缓存的模型
                </Button>
              </div>
            </Card>

            <Card className="p-3 sm:p-4">
              <div className="mb-3 flex items-center gap-2">
                <Download className="h-4 w-4" />
                <span className="text-sm font-medium">导出</span>
              </div>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(INPAINT_FORMAT_LABELS) as InpaintExportFormat[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={format === key}
                      onClick={() => setFormat(key)}
                      className={cn(
                        "rounded-md border px-3 py-2 text-xs font-medium transition-colors",
                        format === key ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/50",
                      )}
                    >
                      {INPAINT_FORMAT_LABELS[key].label}
                    </button>
                  ))}
                </div>
                {format === "jpeg" ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">质量</Label>
                      <span className="text-xs text-muted-foreground">{Math.round(quality * 100)}%</span>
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
                <Button className="w-full" onClick={exportImage} disabled={busy || history.length === 0}>
                  {exporting ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="mr-2 h-4 w-4" />
                  )}
                  导出{INPAINT_FORMAT_LABELS[format].label}
                </Button>
                {strokes.length > 0 && history.length > 0 ? (
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    有未修复的笔迹，导出的是上次修复的结果。
                  </p>
                ) : null}
              </div>
            </Card>

            <Card className="p-3 sm:p-4">
              <div className="space-y-2 text-[11px] leading-4 text-muted-foreground">
                <p className="flex gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  图片只在当前浏览器内处理，不上传；仅首次使用会从本站下载约 27 MB 的修复模型并缓存（
                  {INPAINT_MODEL.license}）。
                </p>
                <p className="flex gap-2">
                  <Info className="h-3.5 w-3.5 shrink-0" />
                  小面积水印、文字、杂物效果最好，大面积或复杂纹理区域可能出现模糊；最多保留最近 {maxHistoryDepth()}{" "}
                  次修复可回退。请仅处理你拥有权利的图片，勿用于去除他人版权水印。
                </p>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
