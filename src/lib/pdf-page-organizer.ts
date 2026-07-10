import { PDFDocument, degrees } from "pdf-lib";

/** PDF 页面整理器的一条页面编辑记录。页码始终以 0 为起点，便于直接传给 pdf-lib。 */
export interface PdfPageEdit {
  id: string;
  sourceIndex: number;
  /** 相对于原页面再旋转的角度，只允许 0 / 90 / 180 / 270。 */
  rotation: number;
}

/**
 * 将当前页面列表导出为新的 PDF。
 *
 * 页面删除和排序由调用方通过调整 pages 数组表达；这里不修改源文档，
 * 而是按数组顺序复制页面，以保证用户原始文件保持不变。
 */
export async function organizePdfPages(bytes: ArrayBuffer, pages: PdfPageEdit[]): Promise<Uint8Array> {
  if (pages.length === 0) {
    throw new Error("请至少保留一页 PDF");
  }

  const source = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (source.isEncrypted) {
    throw new Error("该 PDF 已加密，无法整理。请先去除加密后重试。");
  }

  const sourceCount = source.getPageCount();
  const result = await PDFDocument.create();

  for (const edit of pages) {
    if (!Number.isInteger(edit.sourceIndex) || edit.sourceIndex < 0 || edit.sourceIndex >= sourceCount) {
      throw new Error("页面数据无效，请重新上传 PDF 后重试");
    }
    if (!Number.isInteger(edit.rotation) || edit.rotation % 90 !== 0) {
      throw new Error("页面旋转角度只能是 90 度的整数倍");
    }

    const [page] = await result.copyPages(source, [edit.sourceIndex]);
    const originalRotation = page.getRotation().angle;
    const rotation = (((originalRotation + edit.rotation) % 360) + 360) % 360;
    page.setRotation(degrees(rotation));
    result.addPage(page);
  }

  return result.save();
}
