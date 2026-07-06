"use client";

import { useMemo, useRef, useState, useCallback, useEffect } from "react";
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

interface DiffViewerProps {
  leftText: string;
  rightText: string;
  onChange: (side: "left" | "right", value: string) => void;
  ignoreWhitespace?: boolean;
  ignoreCase?: boolean;
  wrap?: boolean;
  collapseUnchanged?: boolean;
  showLineNumbers?: boolean;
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

function renderSegments(
  cell: NonNullable<DiffRow["left"]>,
  wordClass: string
) {
  if (!cell.segments) return cell.text || " ";
  if (cell.text === "") return " ";
  return cell.segments.map((seg, idx) =>
    seg.changed ? (
      <span key={idx} className={wordClass}>
        {seg.text}
      </span>
    ) : (
      <span key={idx}>{seg.text}</span>
    )
  );
}

export default function DiffViewer({
  leftText,
  rightText,
  onChange,
  ignoreWhitespace = false,
  ignoreCase = false,
  wrap = true,
  collapseUnchanged = false,
  showLineNumbers = true,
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

      {/* 差异内容区（单一滚动容器，天然同步滚动） */}
      <div
        ref={scrollRef}
        className="diff-scroll overflow-auto"
        style={{ height: heightStyle }}
      >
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
              <div key={index} className="contents" data-row-group>
                {/* 左侧单元格 */}
                <div
                  className={cn("diff-cell diff-cell-left", leftKindClass)}
                  data-row={index}
                >
                  {showLineNumbers && (
                    <span className="diff-ln">{row.left?.lineNo ?? ""}</span>
                  )}
                  <span className="diff-code">
                    {row.left
                      ? renderSegments(row.left, "diff-word-del")
                      : " "}
                  </span>
                </div>

                {/* 中间槽：差异块合并箭头 */}
                <div
                  className={cn(
                    "diff-gutter",
                    block && "diff-gutter-active",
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
                    {row.right
                      ? renderSegments(row.right, "diff-word-ins")
                      : " "}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
