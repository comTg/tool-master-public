import { diffArrays, diffChars, diffWordsWithSpace } from "diff";

/**
 * 差异计算引擎
 *
 * 参考 IntelliJ IDEA 的版本对比视图：把左右两段文本按行对齐，
 * 产出可直接渲染的「行」列表与可整块合并的「差异块」列表。
 */

export type RowKind = "equal" | "insert" | "delete" | "replace";

/** 行内片段，用于词/字级别高亮 */
export interface InlineSegment {
  text: string;
  changed: boolean;
}

/** 单侧的一行内容 */
export interface SideCell {
  /** 1-based 行号 */
  lineNo: number;
  text: string;
  /** 仅在 replace 行出现，用于高亮行内变化 */
  segments?: InlineSegment[];
}

export interface DiffRow {
  kind: RowKind;
  /** null 表示该侧为占位空行 */
  left: SideCell | null;
  right: SideCell | null;
  /** 所属差异块 id，-1 表示未变化行 */
  blockId: number;
}

/** 一个可整块合并的差异块 */
export interface ChangeBlock {
  id: number;
  kind: "insert" | "delete" | "replace";
  /** 在左侧行数组中的起始下标（0-based）与行数 */
  leftStart: number;
  leftCount: number;
  /** 在右侧行数组中的起始下标（0-based）与行数 */
  rightStart: number;
  rightCount: number;
  /** 在 rows 数组中的行下标区间（闭区间） */
  firstRow: number;
  lastRow: number;
}

export interface DiffStats {
  additions: number;
  deletions: number;
  blocks: number;
}

export interface DiffData {
  rows: DiffRow[];
  blocks: ChangeBlock[];
  stats: DiffStats;
  /** 两段文本是否完全一致 */
  identical: boolean;
}

export interface DiffOptions {
  /** 忽略行首尾及行内多余空白后再比较（不改变显示内容） */
  ignoreWhitespace?: boolean;
  /** 忽略大小写 */
  ignoreCase?: boolean;
}

/** 与 join('\n') 严格互逆，保证合并操作后能原样重建文本 */
function splitLines(text: string): string[] {
  return text.split("\n");
}

function normalizeForCompare(line: string, opts: DiffOptions): string {
  let s = line;
  if (opts.ignoreWhitespace) s = s.replace(/\s+/g, " ").trim();
  if (opts.ignoreCase) s = s.toLowerCase();
  return s;
}

/** 判断字符是否属于中日韩文字区间（含全角标点） */
function isCjkCharCode(code: number): boolean {
  return (
    (code >= 0x3000 && code <= 0x303f) || // CJK 标点
    (code >= 0x3040 && code <= 0x30ff) || // 平/片假名
    (code >= 0x3400 && code <= 0x4dbf) || // 扩展 A
    (code >= 0x4e00 && code <= 0x9fff) || // 基本汉字
    (code >= 0xff00 && code <= 0xffef) //   全角字符
  );
}

function hasCjk(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (isCjkCharCode(text.charCodeAt(i))) return true;
  }
  return false;
}

/**
 * 计算两行之间的行内差异。
 * 中日韩文本按字符切分，其它文本按词切分，兼顾中英文可读性。
 */
function inlineDiff(a: string, b: string): [InlineSegment[], InlineSegment[]] {
  const useChars = hasCjk(a) || hasCjk(b);
  const parts = useChars ? diffChars(a, b) : diffWordsWithSpace(a, b);

  const left: InlineSegment[] = [];
  const right: InlineSegment[] = [];

  for (const part of parts) {
    if (part.added) {
      right.push({ text: part.value, changed: true });
    } else if (part.removed) {
      left.push({ text: part.value, changed: true });
    } else {
      left.push({ text: part.value, changed: false });
      right.push({ text: part.value, changed: false });
    }
  }
  return [left, right];
}

/**
 * 计算对齐后的差异模型。
 */
export function computeDiff(
  leftText: string,
  rightText: string,
  options: DiffOptions = {}
): DiffData {
  const leftLines = splitLines(leftText);
  const rightLines = splitLines(rightText);

  const needComparator = options.ignoreWhitespace || options.ignoreCase;
  const parts = diffArrays(
    leftLines,
    rightLines,
    needComparator
      ? {
          comparator: (x, y) =>
            normalizeForCompare(x, options) === normalizeForCompare(y, options),
        }
      : undefined
  );

  const rows: DiffRow[] = [];
  const blocks: ChangeBlock[] = [];
  let li = 0; // 左侧已消费行数（即下一行在 leftLines 中的下标）
  let ri = 0; // 右侧已消费行数
  let blockId = 0;
  let additions = 0;
  let deletions = 0;

  let i = 0;
  while (i < parts.length) {
    const part = parts[i];

    if (!part.added && !part.removed) {
      // 未变化区段
      for (let k = 0; k < part.value.length; k++) {
        rows.push({
          kind: "equal",
          left: { lineNo: li + 1, text: leftLines[li] },
          right: { lineNo: ri + 1, text: rightLines[ri] },
          blockId: -1,
        });
        li++;
        ri++;
      }
      i++;
      continue;
    }

    if (part.removed) {
      const next = parts[i + 1];
      if (next && next.added) {
        // 删除紧跟新增 => 视为「替换」块，逐行左右对齐
        const remLines = part.value;
        const addLines = next.value;
        const id = blockId++;
        const firstRow = rows.length;
        const leftStart = li;
        const rightStart = ri;
        const maxLen = Math.max(remLines.length, addLines.length);

        for (let k = 0; k < maxLen; k++) {
          const hasLeft = k < remLines.length;
          const hasRight = k < addLines.length;

          if (hasLeft && hasRight) {
            const [leftSegs, rightSegs] = inlineDiff(remLines[k], addLines[k]);
            rows.push({
              kind: "replace",
              left: { lineNo: li + 1, text: remLines[k], segments: leftSegs },
              right: { lineNo: ri + 1, text: addLines[k], segments: rightSegs },
              blockId: id,
            });
            li++;
            ri++;
          } else if (hasLeft) {
            rows.push({
              kind: "delete",
              left: { lineNo: li + 1, text: remLines[k] },
              right: null,
              blockId: id,
            });
            li++;
          } else {
            rows.push({
              kind: "insert",
              left: null,
              right: { lineNo: ri + 1, text: addLines[k] },
              blockId: id,
            });
            ri++;
          }
        }

        deletions += remLines.length;
        additions += addLines.length;
        blocks.push({
          id,
          kind: "replace",
          leftStart,
          leftCount: remLines.length,
          rightStart,
          rightCount: addLines.length,
          firstRow,
          lastRow: rows.length - 1,
        });
        i += 2;
        continue;
      }

      // 纯删除块
      const id = blockId++;
      const firstRow = rows.length;
      const leftStart = li;
      const rightStart = ri;
      for (let k = 0; k < part.value.length; k++) {
        rows.push({
          kind: "delete",
          left: { lineNo: li + 1, text: part.value[k] },
          right: null,
          blockId: id,
        });
        li++;
      }
      deletions += part.value.length;
      blocks.push({
        id,
        kind: "delete",
        leftStart,
        leftCount: part.value.length,
        rightStart,
        rightCount: 0,
        firstRow,
        lastRow: rows.length - 1,
      });
      i++;
      continue;
    }

    // 纯新增块（part.added）
    const id = blockId++;
    const firstRow = rows.length;
    const leftStart = li;
    const rightStart = ri;
    for (let k = 0; k < part.value.length; k++) {
      rows.push({
        kind: "insert",
        left: null,
        right: { lineNo: ri + 1, text: part.value[k] },
        blockId: id,
      });
      ri++;
    }
    additions += part.value.length;
    blocks.push({
      id,
      kind: "insert",
      leftStart,
      leftCount: 0,
      rightStart,
      rightCount: part.value.length,
      firstRow,
      lastRow: rows.length - 1,
    });
    i++;
  }

  return {
    rows,
    blocks,
    stats: { additions, deletions, blocks: blocks.length },
    identical: blocks.length === 0,
  };
}

export type MergeDirection = "toRight" | "toLeft";

/**
 * 把某个差异块的一侧内容整块应用到另一侧。
 *
 * - toRight：使右侧该块变得与左侧一致（采纳左侧）
 * - toLeft ：使左侧该块变得与右侧一致（采纳右侧）
 *
 * block 的下标必须来自与传入文本一致的 computeDiff 结果。
 */
export function applyBlock(
  leftText: string,
  rightText: string,
  block: ChangeBlock,
  direction: MergeDirection
): { left: string; right: string } {
  if (direction === "toRight") {
    const rightLines = splitLines(rightText);
    const replacement = splitLines(leftText).slice(
      block.leftStart,
      block.leftStart + block.leftCount
    );
    rightLines.splice(block.rightStart, block.rightCount, ...replacement);
    return { left: leftText, right: rightLines.join("\n") };
  }

  const leftLines = splitLines(leftText);
  const replacement = splitLines(rightText).slice(
    block.rightStart,
    block.rightStart + block.rightCount
  );
  leftLines.splice(block.leftStart, block.leftCount, ...replacement);
  return { left: leftLines.join("\n"), right: rightText };
}
