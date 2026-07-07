"use client";

import {
  useMemo,
  useRef,
  useState,
  useCallback,
  useEffect,
  type RefObject,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronUp,
  ChevronDown,
  ChevronsDownUp,
  Check,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  computeDiff,
  applyBlock,
  type DiffRow,
  type ChangeBlock,
  type MergeDirection,
} from "./diff-engine";
import {
  highlightToLines,
  mergeSyntaxWithDiff,
  type SyntaxSegment,
} from "./syntax";

interface DiffViewerProps {
  leftText: string;
  rightText: string;
  onChange: (side: "left" | "right", value: string) => void;
  language?: string;
  ignoreWhitespace?: boolean;
  ignoreCase?: boolean;
  wrap?: boolean;
  collapseUnchanged?: boolean;
  showLineNumbers?: boolean;
  showMinimap?: boolean;
  leftLabel?: string;
  rightLabel?: string;
  height?: string | number;
}

/** 折叠相同内容时，差异块上下保留的行数 */
const CONTEXT_MARGIN = 3;

type RenderItem =
  | { type: "row"; row: DiffRow; index: number }
  | { type: "collapsed"; regionId: number; count: number };

/** 根据折叠设置，把行列表转换为渲染项列表（长段相同内容折叠为一个展开条） */
function buildRenderList(
  rows: DiffRow[],
  collapse: boolean,
  expanded: Set<number>
): RenderItem[] {
  if (!collapse) {
    return rows.map((row, index) => ({ type: "row", row, index }));
  }

  const out: RenderItem[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== "equal") {
      out.push({ type: "row", row: rows[i], index: i });
      i++;
      continue;
    }

    let j = i;
    while (j < rows.length && rows[j].kind === "equal") j++;
    const runLength = j - i;
    const regionId = i;
    const topKeep = i === 0 ? 0 : CONTEXT_MARGIN;
    const botKeep = j === rows.length ? 0 : CONTEXT_MARGIN;

    if (!expanded.has(regionId) && runLength > topKeep + botKeep + 1) {
      for (let k = 0; k < topKeep; k++) {
        out.push({ type: "row", row: rows[i + k], index: i + k });
      }
      out.push({
        type: "collapsed",
        regionId,
        count: runLength - topKeep - botKeep,
      });
      for (let k = botKeep; k > 0; k--) {
        out.push({ type: "row", row: rows[j - k], index: j - k });
      }
    } else {
      for (let k = i; k < j; k++) {
        out.push({ type: "row", row: rows[k], index: k });
      }
    }
    i = j;
  }
  return out;
}

/** 渲染单侧行：语法高亮片段 +（变化行）行内差异高亮 */
function renderCode(
  cell: DiffRow["left"],
  syntaxLine: SyntaxSegment[] | undefined,
  wordClass: string
) {
  if (!cell) return " ";
  const syntax =
    syntaxLine && syntaxLine.length ? syntaxLine : [{ text: cell.text, cls: "" }];
  const segs = cell.segments
    ? mergeSyntaxWithDiff(syntax, cell.segments)
    : syntax.map((s) => ({ text: s.text, cls: s.cls, changed: false }));

  if (!segs.some((s) => s.text.length)) return " ";

  return segs.map((seg, i) =>
    seg.text === "" ? null : (
      <span key={i} className={cn(seg.cls || undefined, seg.changed && wordClass)}>
        {seg.text}
      </span>
    )
  );
}

export default function DiffViewer({
  leftText,
  rightText,
  onChange,
  language = "plaintext",
  ignoreWhitespace = false,
  ignoreCase = false,
  wrap = true,
  collapseUnchanged = false,
  showLineNumbers = true,
  showMinimap = true,
  leftLabel = "原始文本",
  rightLabel = "目标文本",
  height = "68vh",
}: DiffViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [currentBlock, setCurrentBlock] = useState(0);

  const data = useMemo(
    () => computeDiff(leftText, rightText, { ignoreWhitespace, ignoreCase }),
    [leftText, rightText, ignoreWhitespace, ignoreCase]
  );

  const leftSyntax = useMemo(
    () => highlightToLines(leftText, language),
    [leftText, language]
  );
  const rightSyntax = useMemo(
    () => highlightToLines(rightText, language),
    [rightText, language]
  );

  // 文本或选项变化时重置折叠展开状态与导航游标
  useEffect(() => {
    setExpanded(new Set());
    setCurrentBlock(0);
  }, [leftText, rightText, ignoreWhitespace, ignoreCase]);

  const renderList = useMemo(
    () => buildRenderList(data.rows, collapseUnchanged, expanded),
    [data.rows, collapseUnchanged, expanded]
  );

  const blockById = useMemo(() => {
    const map = new Map<number, ChangeBlock>();
    for (const b of data.blocks) map.set(b.id, b);
    return map;
  }, [data.blocks]);

  // 每个差异块的合并按钮放在块的中间行
  const buttonRowByBlock = useMemo(() => {
    const map = new Map<number, number>();
    for (const b of data.blocks) {
      map.set(b.id, Math.floor((b.firstRow + b.lastRow) / 2));
    }
    return map;
  }, [data.blocks]);

  const handleMerge = useCallback(
    (block: ChangeBlock, direction: MergeDirection) => {
      const result = applyBlock(leftText, rightText, block, direction);
      if (direction === "toRight") onChange("right", result.right);
      else onChange("left", result.left);
    },
    [leftText, rightText, onChange]
  );

  const scrollToBlock = useCallback(
    (index: number) => {
      const block = data.blocks[index];
      if (!block || !scrollRef.current) return;
      const el = scrollRef.current.querySelector<HTMLElement>(
        `[data-row="${block.firstRow}"]`
      );
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    },
    [data.blocks]
  );

  const goToDiff = useCallback(
    (delta: number) => {
      if (data.blocks.length === 0) return;
      const total = data.blocks.length;
      const next = (currentBlock + delta + total) % total;
      setCurrentBlock(next);
      scrollToBlock(next);
    },
    [currentBlock, data.blocks.length, scrollToBlock]
  );

  const heightStyle = typeof height === "number" ? `${height}px` : height;

  return (
    <div className="diff-viewer relative w-full rounded-lg border border-border overflow-hidden bg-background">
      {/* 顶部栏：两侧标题 + 差异统计 + 导航 */}
      <div className="flex items-stretch border-b border-border bg-muted/40 text-sm select-none">
        <div className="flex-1 flex items-center gap-2 px-3 py-1.5 min-w-0 border-r border-border">
          <span className="font-medium truncate">{leftLabel}</span>
          {data.stats.deletions > 0 && (
            <span className="text-xs text-rose-600 dark:text-rose-400 shrink-0">
              −{data.stats.deletions}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 px-2 py-1.5 shrink-0">
          {data.identical ? (
            <span className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
              <Check className="h-3.5 w-3.5" />
              无差异
            </span>
          ) : (
            <>
              <span className="text-xs text-muted-foreground tabular-nums">
                {data.blocks.length > 0
                  ? `${currentBlock + 1}/${data.blocks.length}`
                  : "0"}
              </span>
              <button
                type="button"
                onClick={() => goToDiff(-1)}
                title="上一处差异"
                className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                disabled={data.blocks.length === 0}
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => goToDiff(1)}
                title="下一处差异"
                className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                disabled={data.blocks.length === 0}
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
        <div className="flex-1 flex items-center gap-2 px-3 py-1.5 min-w-0 border-l border-border justify-end">
          {data.stats.additions > 0 && (
            <span className="text-xs text-emerald-600 dark:text-emerald-400 shrink-0">
              +{data.stats.additions}
            </span>
          )}
          <span className="font-medium truncate">{rightLabel}</span>
        </div>
      </div>

      {/* 内容区 + 右侧差异小地图 */}
      <div className="diff-body flex" style={{ height: heightStyle }}>
        <div ref={scrollRef} className="diff-scroll relative flex-1 min-w-0 h-full overflow-auto">
          <div
            className={cn(
              "diff-grid",
              wrap && "diff-wrap",
              !showLineNumbers && "diff-no-ln"
            )}
          >
            {renderList.map((item) => {
              if (item.type === "collapsed") {
                return (
                  <button
                    key={`c-${item.regionId}`}
                    type="button"
                    className="diff-collapsed"
                    onClick={() =>
                      setExpanded((prev) => {
                        const next = new Set(prev);
                        next.add(item.regionId);
                        return next;
                      })
                    }
                  >
                    <ChevronsDownUp className="h-3.5 w-3.5" />
                    展开 {item.count} 行相同内容
                  </button>
                );
              }

              const { row, index } = item;
              const block = row.blockId >= 0 ? blockById.get(row.blockId) : null;
              const isButtonRow =
                block != null && buttonRowByBlock.get(block.id) === index;

              const leftKindClass =
                row.left == null
                  ? "diff-filler"
                  : row.kind === "delete" || row.kind === "replace"
                  ? "diff-del"
                  : "";
              const rightKindClass =
                row.right == null
                  ? "diff-filler"
                  : row.kind === "insert" || row.kind === "replace"
                  ? "diff-ins"
                  : "";

              return (
                <div key={index} className="contents">
                  {/* 左侧单元格 */}
                  <div
                    className={cn("diff-cell diff-cell-left", leftKindClass)}
                    data-row={index}
                  >
                    {showLineNumbers && (
                      <span className="diff-ln">{row.left?.lineNo ?? ""}</span>
                    )}
                    <span className="diff-code">
                      {renderCode(
                        row.left,
                        row.left ? leftSyntax[row.left.lineNo - 1] : undefined,
                        "diff-word-del"
                      )}
                    </span>
                  </div>

                  {/* 中间槽：差异块合并箭头 */}
                  <div
                    className={cn(
                      "diff-gutter",
                      block && `diff-gutter-${block.kind}`
                    )}
                  >
                    {isButtonRow && block && (
                      <div className="diff-arrows">
                        <button
                          type="button"
                          className="diff-arrow diff-arrow-left"
                          title="采纳右侧（替换左侧）"
                          aria-label="将右侧内容替换到左侧"
                          onClick={() => handleMerge(block, "toLeft")}
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          className="diff-arrow diff-arrow-right"
                          title="采纳左侧（替换右侧）"
                          aria-label="将左侧内容替换到右侧"
                          onClick={() => handleMerge(block, "toRight")}
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 右侧单元格 */}
                  <div className={cn("diff-cell diff-cell-right", rightKindClass)}>
                    {showLineNumbers && (
                      <span className="diff-ln">{row.right?.lineNo ?? ""}</span>
                    )}
                    <span className="diff-code">
                      {renderCode(
                        row.right,
                        row.right ? rightSyntax[row.right.lineNo - 1] : undefined,
                        "diff-word-ins"
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {showMinimap && data.rows.length > 0 && (
          <DiffMinimap
            scrollRef={scrollRef}
            blocks={data.blocks}
            redrawKey={`${leftText.length}|${rightText.length}|${renderList.length}|${wrap}|${collapseUnchanged}|${showLineNumbers}`}
          />
        )}
      </div>
    </div>
  );
}

interface MinimapProps {
  scrollRef: RefObject<HTMLDivElement | null>;
  blocks: ChangeBlock[];
  redrawKey: string;
}

/** 差异总览小地图：canvas 绘制各差异块位置 + 当前视口，支持点击/拖动跳转 */
function DiffMinimap({ scrollRef, blocks, redrawKey }: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const draw = useCallback(() => {
    const scroll = scrollRef.current;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!scroll || !canvas || !wrap) return;

    const W = wrap.clientWidth;
    const H = wrap.clientHeight;
    if (W === 0 || H === 0) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const S = scroll.scrollHeight;
    const C = scroll.clientHeight;
    if (S <= 0) return;
    const scale = H / S;
    const mid = W / 2;

    const styles = getComputedStyle(wrap);
    const delColor =
      styles.getPropertyValue("--mm-del").trim() || "rgba(229,83,75,.7)";
    const insColor =
      styles.getPropertyValue("--mm-ins").trim() || "rgba(46,160,67,.7)";
    const viewFill =
      styles.getPropertyValue("--mm-view").trim() || "rgba(120,120,120,.18)";
    const viewStroke =
      styles.getPropertyValue("--mm-view-border").trim() ||
      "rgba(120,120,120,.5)";

    for (const b of blocks) {
      const firstEl = scroll.querySelector<HTMLElement>(
        `[data-row="${b.firstRow}"]`
      );
      if (!firstEl) continue;
      const lastEl =
        scroll.querySelector<HTMLElement>(`[data-row="${b.lastRow}"]`) ||
        firstEl;
      const top = firstEl.offsetTop;
      const bottom = lastEl.offsetTop + lastEl.offsetHeight;
      const y = top * scale;
      const h = Math.max(2, (bottom - top) * scale);
      const hasLeft = b.kind === "delete" || b.kind === "replace";
      const hasRight = b.kind === "insert" || b.kind === "replace";
      if (hasLeft) {
        ctx.fillStyle = delColor;
        ctx.fillRect(0, y, mid, h);
      }
      if (hasRight) {
        ctx.fillStyle = insColor;
        ctx.fillRect(mid, y, W - mid, h);
      }
    }

    const vy = scroll.scrollTop * scale;
    const vh = Math.max(8, C * scale);
    ctx.fillStyle = viewFill;
    ctx.fillRect(0, vy, W, vh);
    ctx.strokeStyle = viewStroke;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, vy + 0.5, W - 1, Math.max(1, vh - 1));
  }, [scrollRef, blocks]);

  // 内容 / 布局变化时重绘。直接同步调用（不走 rAF），
  // 保证在后台/不可见标签页（此时 requestAnimationFrame 会被暂停）也能绘制。
  useEffect(() => {
    draw();
    // 兜底：等字体、布局稳定后再画一次
    const t = setTimeout(draw, 60);
    return () => clearTimeout(t);
  }, [draw, redrawKey]);

  // 滚动 / 尺寸 / 主题变化时重绘
  useEffect(() => {
    const scroll = scrollRef.current;
    const wrap = wrapRef.current;
    if (!scroll || !wrap) return;

    // 滚动高频，用 rAF 节流（仅在可见时更新视口指示，够用）
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    };
    // 尺寸/主题变化不频繁，直接绘制，后台标签页也生效
    const ro = new ResizeObserver(() => draw());
    const mo = new MutationObserver(() => draw());

    scroll.addEventListener("scroll", onScroll, { passive: true });
    ro.observe(scroll);
    ro.observe(wrap);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => {
      scroll.removeEventListener("scroll", onScroll);
      ro.disconnect();
      mo.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [scrollRef, draw]);

  const scrollToClientY = useCallback(
    (clientY: number) => {
      const scroll = scrollRef.current;
      const wrap = wrapRef.current;
      if (!scroll || !wrap) return;
      const rect = wrap.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      scroll.scrollTop = ratio * scroll.scrollHeight - scroll.clientHeight / 2;
    },
    [scrollRef]
  );

  const onMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    scrollToClientY(e.clientY);
    const onMove = (ev: MouseEvent) => {
      if (draggingRef.current) scrollToClientY(ev.clientY);
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      ref={wrapRef}
      className="diff-minimap-wrap"
      onMouseDown={onMouseDown}
      title="差异总览，点击或拖动跳转"
    >
      <canvas ref={canvasRef} className="diff-minimap-canvas" />
    </div>
  );
}
