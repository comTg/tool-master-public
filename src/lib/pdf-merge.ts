import { PDFDocument } from "pdf-lib";

export interface PdfMeta {
  /** 页数 */
  pageCount: number;
  /**
   * 是否为加密 PDF。
   * 注意：pdf-lib 无法解密内容流，加密文件即使能读出结构也无法安全合并，
   * 因此该标记用于在界面上阻止合并，而非仅作提示。
   */
  encrypted: boolean;
}

/**
 * 读取 PDF 的基本信息（页数、是否加密）。
 *
 * 一律使用 ignoreEncryption 加载：这样仅设置权限限制/空用户口令的加密文件也能读出
 * 结构与页数，再通过可靠的 `doc.isEncrypted` 标记是否加密。
 * （不能依赖 `error instanceof EncryptedPDFError` —— pdf-lib 被编译为 ES5，
 * 其继承自 Error 的自定义错误类原型链被破坏，instanceof 会返回 false。）
 *
 * 只有真正损坏、或带打开口令导致结构都无法解析的文件才会抛出错误。
 */
export async function readPdfMeta(bytes: ArrayBuffer): Promise<PdfMeta> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return { pageCount: doc.getPageCount(), encrypted: doc.isEncrypted };
}

export interface MergeInput {
  /** 文件名，仅用于合并失败时回报 */
  name: string;
  /** 文件字节内容 */
  bytes: ArrayBuffer;
}

export interface MergeResult {
  /** 合并后的 PDF 字节内容 */
  bytes: Uint8Array;
  /** 合并后的总页数 */
  pageCount: number;
  /** 合并失败（跳过）的文件名列表 */
  failed: string[];
}

/**
 * 按传入顺序将多个 PDF 合并为一个。全部在内存中完成，不上传服务端。
 *
 * 加密文件会被跳过：pdf-lib 不解密内容流，把加密文件的（仍处于加密态的）流原样
 * 拷进新文档且不带 Encrypt 字典，会产出内容损坏的 PDF，因此宁可跳过也不污染结果。
 * 单个文件解析或拷贝失败同样跳过，并记录在 result.failed 中，不影响其余文件。
 */
export async function mergePdfs(inputs: MergeInput[]): Promise<MergeResult> {
  const merged = await PDFDocument.create();
  const failed: string[] = [];

  for (const input of inputs) {
    try {
      const source = await PDFDocument.load(input.bytes, { ignoreEncryption: true });
      if (source.isEncrypted) {
        // 加密文件无法安全合并（pdf-lib 无解密能力），跳过以避免产出损坏页面。
        failed.push(input.name);
        continue;
      }
      const pages = await merged.copyPages(source, source.getPageIndices());
      pages.forEach((page) => merged.addPage(page));
    } catch {
      failed.push(input.name);
    }
  }

  if (merged.getPageCount() === 0) {
    throw new Error("没有可合并的页面，请检查所选 PDF 是否有效或已加密");
  }

  const bytes = await merged.save();
  return { bytes, pageCount: merged.getPageCount(), failed };
}
