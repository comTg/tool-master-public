import {
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFPage,
  PageSizes,
  clip,
  degrees,
  endPath,
  pushGraphicsState,
  rectangle,
  scale,
} from "pdf-lib";
import { normalizeRotation, readPageGeometry, visualPageSize } from "./pdf-geometry";

export interface PdfPageEdit {
  id: string;
  /** 按导入顺序编号，同名文件也各自独立。文件和原页码都从 0 开始。 */
  sourceId: number;
  sourceIndex: number;
  rotation: number;
}

export function createPageEdits(sourceId: number, pageCount: number): PdfPageEdit[] {
  return Array.from({ length: pageCount }, (_, sourceIndex) => ({
    id: `${sourceId}-${sourceIndex}`,
    sourceId,
    sourceIndex,
    rotation: 0,
  }));
}

/** 目标位置是移除选中页后还剩多少页排在它们前面。非连续多选也按当前阅读顺序移动。 */
export function movePages(pages: PdfPageEdit[], selected: ReadonlySet<string>, start: number) {
  const moving = pages.filter((page) => selected.has(page.id));
  const rest = pages.filter((page) => !selected.has(page.id));
  if (!moving.length || !Number.isInteger(start) || start < 0 || start > rest.length) return pages;
  rest.splice(start, 0, ...moving);
  return rest.every((page, index) => page === pages[index]) ? pages : rest;
}

/** 拖拽指向原网格中的间隙，扣掉间隙前即将移走的页，避免向后拖时多移几页。 */
export function insertionIndex(pages: PdfPageEdit[], selected: ReadonlySet<string>, gap: number) {
  return pages.slice(0, gap).filter((page) => !selected.has(page.id)).length;
}

export type PaperSize = "original" | "first" | "A3" | "A4" | "A5" | "Letter";
export interface ExportOptions {
  size: PaperSize;
  landscape: boolean;
}

type Size = { width: number; height: number };

function targetSize(firstPage: PDFPage, { size, landscape }: ExportOptions): Size | null {
  if (size === "original") return null;
  if (size === "first") {
    const { box, rotation } = readPageGeometry(firstPage);
    const unit = firstPage.node.lookupMaybe(PDFName.of("UserUnit"), PDFNumber)?.asNumber() ?? 1;
    return visualPageSize({ ...box, width: box.width * unit, height: box.height * unit }, rotation);
  }
  const [width, height] = PageSizes[size];
  return landscape ? { width: height, height: width } : { width, height };
}

/** 保留原文字、矢量和旋转。按未旋转坐标系缩放，再通过纸张原点居中，批注也一同对齐。 */
function fitToPaper(page: PDFPage, paper: Size) {
  const { box, rotation } = readPageGeometry(page);
  const { width, height } = visualPageSize({ ...paper, x: 0, y: 0 }, rotation);
  const factor = Math.min(width / box.width, height / box.height);
  const x = box.x * factor - (width - box.width * factor) / 2;
  const y = box.y * factor - (height - box.height * factor) / 2;

  // 固定原裁切范围，防止扩展纸张时让原来隐藏的页边内容出现在留白里。
  const { context } = page.doc;
  const { Contents } = page.node.normalizedEntries();
  if (Contents) {
    const start = context.contentStream([
      pushGraphicsState(),
      scale(factor, factor),
      rectangle(box.x, box.y, box.width, box.height),
      clip(),
      endPath(),
    ]);
    // 同一 PDF 的不同页可能共用内容数组，只在本页的副本外包裹变换。
    page.node.set(PDFName.Contents, Contents.clone());
    page.node.wrapContentStreams(context.register(start), context.getPopGraphicsStateContentStream());
  }
  page.scaleAnnotations(factor, factor);
  for (const key of ["UserUnit", "TrimBox", "BleedBox", "ArtBox"]) page.node.delete(PDFName.of(key));
  page.setMediaBox(x, y, width, height);
  page.setCropBox(x, y, width, height);
}

/** 每个来源只加载一次，批量复制以复用字体和图片资源，再按最终顺序写出。 */
export async function organizePdfPages(
  files: readonly Blob[],
  pages: PdfPageEdit[],
  options: ExportOptions = { size: "original", landscape: false },
): Promise<Uint8Array> {
  if (!pages.length) throw new Error("请至少保留一页 PDF");
  const groups = new Map<number, number[]>();
  for (const [index, edit] of pages.entries()) {
    if (!Number.isInteger(edit.rotation) || edit.rotation % 90 !== 0) {
      throw new Error("页面旋转角度只能是 90 度的整数倍");
    }
    const indices = groups.get(edit.sourceId) ?? [];
    indices.push(index);
    groups.set(edit.sourceId, indices);
  }

  const result = await PDFDocument.create();
  const ordered: PDFPage[] = [];
  for (const [sourceId, indices] of groups) {
    const file = files[sourceId];
    if (!file) throw new Error("找不到页面对应的 PDF 文件");
    const source = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    if (source.isEncrypted) throw new Error("该 PDF 已加密，请先去除加密后重试");
    const originals = indices.map((index) => pages[index].sourceIndex);
    if (originals.some((i) => !Number.isInteger(i) || i < 0 || i >= source.getPageCount())) {
      throw new Error("页面数据无效，请重新选择 PDF 后重试");
    }
    const copies = await result.copyPages(source, originals);
    for (const [i, page] of copies.entries()) {
      const index = indices[i];
      page.setRotation(degrees(normalizeRotation(page.getRotation().angle + pages[index].rotation)));
      ordered[index] = page;
    }
  }
  const paper = targetSize(ordered[0], options);
  for (const page of ordered) {
    if (paper) fitToPaper(page, paper);
    result.addPage(page);
  }
  return result.save();
}
