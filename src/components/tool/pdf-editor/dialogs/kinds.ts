import type { Rect } from "@/lib/pdf-editor/protocol";

/** 由 DialogHost 渲染的对话框；打开方式统一是 editor.openDialog({...}) */
export type FeatureDialog =
  | { type: "watermark" | "background" | "headerFooter" | "bates"; pages?: number[] }
  | { type: "flatten" | "compress" | "metadata" | "encrypt" | "redactSearch" }
  /** 选好位置后设置链接目标；id 有值表示修改已有链接 */
  | { type: "link"; page: number; rect: Rect; id?: string }
  /** 签章：page+rect 新建签名域，field 为已有签名域 */
  | { type: "sign"; page?: number; rect?: Rect; field?: string }
  /** 选图章：选定后进入放置状态 */
  | { type: "stamp" }
  | { type: "merge" };
