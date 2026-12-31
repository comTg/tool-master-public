import { compress } from "../doc-compress";
import { background, bates, decoInfo, headerFooter, removeDeco, watermark } from "../doc-deco";
import { addAttachment, attachmentBytes, attachments, outline, removeAttachment } from "../doc-files";
import { cropPages } from "../pages";
import type { Handlers, OpHost } from "./host";

export function documentOps(
  e: OpHost,
): Handlers<
  | "pageCrop"
  | "watermark"
  | "background"
  | "headerFooter"
  | "bates"
  | "decoRemove"
  | "decoInfo"
  | "attachments"
  | "attachAdd"
  | "attachRemove"
  | "attachGet"
  | "outline"
  | "compress"
> {
  const run = async (label: string, fn: () => unknown) => (await e.commit(label, fn)).state;
  return {
    pageCrop: (a) => run("裁剪页面", () => cropPages(e.store, a.pages, a.rect)),
    watermark: (a) => run("添加水印", () => watermark(e, a)),
    background: (a) => run("页面背景", () => background(e, a)),
    headerFooter: (a) => run("页眉页脚", () => headerFooter(e, a)),
    bates: (a) => run("贝茨页码", () => bates(e, a)),
    decoRemove: (a) => run("移除装饰", () => removeDeco(e, a)),
    decoInfo: () => decoInfo(e.store),
    attachments: () => attachments(e.store),
    attachAdd: (a) => run("添加附件", () => addAttachment(e.store, a)),
    attachRemove: (a) => run("删除附件", () => removeAttachment(e.store, a.id)),
    attachGet: (a) => attachmentBytes(e.store, a.id),
    outline: () => outline(e.store),
    compress: (a) => compress(e, a),
  };
}
