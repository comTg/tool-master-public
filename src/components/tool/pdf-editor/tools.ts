// 七个分类与各自的工具。
import type { IconName } from "./icons";

export type Tab = "home" | "edit" | "comment" | "draw" | "pages" | "forms" | "protect";

export type FieldTool =
  | "field-text"
  | "field-date"
  | "field-barcode"
  | "field-checkbox"
  | "field-radio"
  | "field-choice"
  | "field-list"
  | "field-photo"
  | "field-signature";
export type MarkupTool = "highlight" | "underline" | "strikeout" | "squiggly";
export type PathTool = "polygon" | "polyline" | "perimeter" | "area" | "cloud";

export type Tool =
  | "select"
  | "hand"
  | "edit"
  | "text"
  | "link"
  | "link-edit"
  | "crop"
  | "snapshot"
  | "pick"
  | MarkupTool
  | "highlight-area"
  | "highlight-free"
  | "replace"
  | "caret"
  | "proof"
  | "note"
  | "freetext"
  | "callout"
  | "square"
  | "circle"
  | "line"
  | "arrow"
  | PathTool
  | "ink"
  | "eraser"
  | "stamp"
  | "distance"
  | "preview"
  | FieldTool
  | "redact"
  | "sign";

/** 点了就执行、不停留的按钮 */
export type Action =
  | "image"
  | "signature"
  | "stamp"
  | "attachments"
  | "blank-page"
  | "merge"
  | "watermark"
  | "background"
  | "headerFooter"
  | "bates"
  | "flatten"
  | "compress"
  | "metadata"
  | "encrypt"
  | "redactSearch";

export interface ToolItem {
  label: string;
  icon: IconName;
  tool?: Tool;
  action?: Action;
  key?: string;
}

const t = (tool: Tool, label: string, icon: IconName, key?: string): ToolItem => ({ tool, label, icon, key });
const a = (action: Action, label: string, icon: IconName, key?: string): ToolItem => ({ action, label, icon, key });

const select = t("select", "选择", "select", "V");
const hand = t("hand", "抓手", "hand", "H");
const edit = t("edit", "编辑", "edit", "E");
const text = t("text", "添加文字", "text", "T");
const image = a("image", "插入图片", "image", "I");
const snapshot = t("snapshot", "截图", "snapshot");
const pick = t("pick", "选批注", "pick");
const note = t("note", "便签", "note", "N");
const highlight = t("highlight", "高亮", "highlight", "M");
const underline = t("underline", "下划线", "underline", "U");
const squiggly = t("squiggly", "波浪线", "squiggly");
const square = t("square", "矩形", "square", "R");
const arrow = t("arrow", "箭头", "arrow", "A");
const stamp = a("stamp", "图章", "stamp");
const signature = a("signature", "手写签名", "signature");

export const TABS: { id: Tab; label: string; icon: IconName; tools: (ToolItem | "|")[] }[] = [
  {
    id: "home",
    label: "常用",
    icon: "tab-home",
    tools: [
      select,
      hand,
      "|",
      edit,
      text,
      image,
      "|",
      highlight,
      underline,
      squiggly,
      "|",
      note,
      "|",
      arrow,
      square,
      stamp,
      "|",
      signature,
      "|",
      snapshot,
    ],
  },
  {
    id: "edit",
    label: "编辑",
    icon: "tab-edit",
    tools: [
      select,
      hand,
      "|",
      edit,
      text,
      image,
      t("link", "添加链接", "link-add"),
      t("link-edit", "编辑链接", "link-edit"),
      "|",
      t("crop", "裁剪页面", "crop"),
      snapshot,
      a("attachments", "附件", "paperclip"),
    ],
  },
  {
    id: "comment",
    label: "批注",
    icon: "tab-comment",
    tools: [
      select,
      hand,
      "|",
      pick,
      "|",
      highlight,
      t("highlight-area", "区域高亮", "highlight-area"),
      t("highlight-free", "手绘高亮", "highlight-free"),
      underline,
      squiggly,
      t("strikeout", "删除线", "strikeout", "S"),
      t("replace", "替换文本", "replace"),
      t("caret", "插入符", "caret"),
      t("proof", "校对修订", "proof"),
      "|",
      note,
      t("freetext", "文本框", "freetext"),
      t("callout", "引线标注", "callout"),
    ],
  },
  {
    id: "draw",
    label: "绘图",
    icon: "tab-draw",
    tools: [
      select,
      hand,
      "|",
      pick,
      "|",
      square,
      t("circle", "椭圆", "circle", "O"),
      t("line", "直线", "line", "L"),
      arrow,
      t("polygon", "多边形", "polygon"),
      t("polyline", "折线", "polyline"),
      t("cloud", "云状框", "cloud"),
      "|",
      t("ink", "手绘笔", "ink", "P"),
      t("eraser", "橡皮擦", "eraser"),
      "|",
      stamp,
      "|",
      t("distance", "测距", "distance"),
      t("perimeter", "周长", "perimeter"),
      t("area", "面积", "area"),
    ],
  },
  {
    id: "pages",
    label: "页面",
    icon: "tab-pages",
    tools: [
      a("blank-page", "空白页", "blank-page"),
      a("merge", "合并文档", "merge"),
      "|",
      t("crop", "裁剪", "crop"),
      a("watermark", "水印", "watermark"),
      a("background", "页面背景", "background"),
      a("headerFooter", "页眉页脚", "header-footer"),
      a("bates", "贝茨页码", "bates"),
      "|",
      a("flatten", "拼合图层", "flatten"),
      a("compress", "压缩优化", "compress"),
    ],
  },
  {
    id: "forms",
    label: "表单",
    icon: "tab-forms",
    tools: [
      select,
      hand,
      t("preview", "预览", "preview"),
      "|",
      t("field-text", "文本域", "field-text"),
      t("field-date", "日期域", "field-date"),
      t("field-barcode", "条码域", "field-barcode"),
      t("field-checkbox", "复选框", "field-checkbox"),
      t("field-radio", "单选框", "field-radio"),
      t("field-choice", "下拉框", "field-choice"),
      t("field-list", "列表框", "field-list"),
      t("field-photo", "照片框", "field-photo"),
      t("field-signature", "签名域", "field-signature"),
    ],
  },
  {
    id: "protect",
    label: "保护",
    icon: "tab-protect",
    tools: [
      select,
      hand,
      "|",
      signature,
      t("sign", "数字签章", "certificate"),
      t("field-signature", "待签占位", "sign-slot"),
      "|",
      t("redact", "标记密文", "redact", "X"),
      a("redactSearch", "搜索涂黑", "redact-search"),
      "|",
      a("metadata", "清理元数据", "meta-clean"),
      a("encrypt", "加密锁", "lock"),
    ],
  },
];

export const defaultTool = (tab: Tab): Tool => (tab === "edit" ? "edit" : "select");

export const isFieldTool = (tool: Tool): tool is FieldTool => tool.startsWith("field-");
export const isMarkupTool = (tool: Tool): tool is MarkupTool =>
  tool === "highlight" || tool === "underline" || tool === "strikeout" || tool === "squiggly";
export const isPathTool = (tool: Tool): tool is Exclude<PathTool, "cloud"> =>
  tool === "polygon" || tool === "polyline" || tool === "perimeter" || tool === "area";

/** 单键快捷键 → 工具，以及它所在的分类 */
export const SHORTCUTS: Record<string, { tool: Tool; tab: Tab }> = {};
for (const tab of TABS) {
  for (const item of tab.tools) {
    if (item !== "|" && item.tool && item.key) SHORTCUTS[item.key.toLowerCase()] ??= { tool: item.tool, tab: tab.id };
  }
}
