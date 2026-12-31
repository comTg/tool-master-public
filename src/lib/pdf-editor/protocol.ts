/**
 * 主线程 ⇄ 引擎 Worker 的契约。UI 只依赖这个文件，不直接碰引擎内部。
 *
 * 坐标：一律用「页面视图坐标」——pt 为单位，原点在显示出来的页面左上角，x 向右、y 向下，
 * 已经包含 CropBox 和 /Rotate。UI 只需要乘以缩放比就是 CSS 像素。
 * 文本下标：一律是 UTF-16 下标，和 textarea / String 一致。
 * 对象 id：只在同一份 PageContent（同一个 version）内有效，文档变化后必须重新取 content。
 * 批注与表单控件的 id 是稳定的字符串。
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** [a b c d e f]，p' = p × M */
export type Mat = [number, number, number, number, number, number];
/** 0–1 */
export type RGB = [number, number, number];
export type Point = [number, number];

export interface Bitmap {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

// ---------------------------------------------------------------- 文档

export interface PageInfo {
  index: number /** 稳定标识，拖动排序时用作 key */;
  key: string;
  w: number;
  h: number;
  rotate: number;
}
export interface DocState {
  version: number;
  pages: PageInfo[];
  history: { undo: string | null; redo: string | null; depth: number };
  /**
   * 源文件带加密时才有。locked：作者禁止修改且没有用权限密码打开，此时只读，
   * 一切修改与派生导出都会被拒绝，export 返回原文件；用 unlock 输入权限密码解除。
   */
  security?: { locked: boolean };
  /** 本次操作影响的页（需要重绘、重新取 content） */
  dirty: number[] | "all";
}
export interface FontInfo {
  id: string;
  label: string /** document 是文档内嵌字体，只有已有字形可用 */;
  kind: "library" | "document" | "local";
  cjk: boolean /** 同名的其他子集字体；StyleInfo.font 可能是其中之一，显示时按同一款处理 */;
  aliases?: string[];
}

// ---------------------------------------------------------------- 页面内容

export interface BlockInfo {
  id: number;
  /** 左上角与旋转角（弧度，顺时针为正） */
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  text: string;
  /** 竖排、镜像等只能移动和删除，不能改字 */
  editable: boolean;
}
export interface ObjectInfo {
  id: number;
  kind: "image" | "path";
  /** 单位正方形 → 视图。图片是真实放置矩阵，路径是外接矩形 */
  m: Mat;
  rect: Rect;
  opacity: number;
  fill?: RGB;
  stroke?: RGB;
  lineWidth?: number;
}
export type AnnotType =
  | "highlight"
  | "underline"
  | "strikeout"
  | "squiggly"
  | "ink"
  | "square"
  | "circle"
  | "line"
  | "arrow"
  | "polygon"
  | "polyline"
  | "cloud"
  /** 测量：两点距离、折线周长、多边形面积，标签由引擎按比例尺算好画出来 */
  | "distance"
  | "perimeter"
  | "area"
  /** 文本框、带引线的标注 */
  | "freetext"
  | "callout"
  /** 插入符；replace 是「删除线 + 插入符」一组，移动删除都一起动 */
  | "caret"
  | "replace"
  | "note"
  | "stamp"
  | "link"
  | "redact"
  | "other";

/** 图上 1pt 对应的实际长度，例如 1:100 的图、单位 m：100 × 0.0003528 */
export interface Scale {
  perPt: number;
  unit: string;
  digits: number;
}
export type LinkTarget = { uri: string } | { page: number };
export interface TextLook {
  size: number;
  color: RGB;
  align?: "left" | "center" | "right";
}
export interface AnnotInfo {
  id: string;
  type: AnnotType;
  rect: Rect;
  color?: RGB;
  /** 仅 square/circle */
  fill?: RGB;
  opacity: number;
  width?: number;
  contents?: string;
  /** highlight/underline/strikeout/squiggly/redact：每行一个矩形 */
  rects?: Rect[];
  /** ink：多笔；line/arrow/distance：[[起点, 终点]]；polygon/polyline/perimeter/area：[顶点]；callout：[[箭头尖, (拐点), 文本框侧]] */
  strokes?: Point[][];
  /** ink 是否为荧光笔（正片叠底） */
  highlighter?: boolean;
  /** 测量结果，如 "12.50 m" */
  measure?: string;
  scale?: Scale;
  /** freetext / callout */
  look?: TextLook;
  link?: LinkTarget;
  author?: string;
  /** ISO 时间 */
  modified?: string;
  /** 能否改外观重新生成；false 时只能移动和删除 */
  editable: boolean;
}
export interface WidgetInfo {
  id: string;
  name: string;
  /** choice 是下拉框，list 是列表框；date/barcode/photo 是带专门交互的文本域或按钮 */
  type: "text" | "checkbox" | "radio" | "choice" | "list" | "date" | "barcode" | "photo" | "button" | "signature";
  rect: Rect;
  /** checkbox/radio 为 "Off" 或选中状态名 */
  value: string;
  /** checkbox/radio：本控件的选中状态名 */
  on?: string;
  options?: { value: string; label: string }[];
  multiline: boolean;
  readOnly: boolean;
  required?: boolean;
  /** signature：是否已有数字签名 */
  signed?: boolean;
}
export interface PageContent {
  index: number;
  version: number;
  blocks: BlockInfo[];
  /** 按绘制顺序，后面的在上层 */
  objects: ObjectInfo[];
  annots: AnnotInfo[];
  widgets: WidgetInfo[];
}

// ---------------------------------------------------------------- 文本会话

export type Align = "left" | "center" | "right" | "justify";
export interface StyleInfo {
  font: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: RGB;
  letterSpacing: number;
}
export interface SessionLine {
  /** 文本区间 [start, end)，不含换行符 */
  start: number;
  end: number;
  /** 局部坐标：以 frame 左上角为原点、沿文字方向为 x */
  x: number;
  y: number;
  size: number;
  /** 每个下标处光标的局部 x，长度 = end - start + 1 */
  xs: number[];
}
export interface SessionModel {
  sid: number;
  page: number;
  /** null 表示新建的文本块 */
  block: number | null;
  frame: { x: number; y: number; angle: number };
  width: number;
  height: number;
  wrap: boolean;
  align: Align;
  /** 行距倍数 */
  lineHeight: number;
  text: string;
  lines: SessionLine[];
  runs: { start: number; end: number; style: StyleInfo }[];
  /** 所有字体都没有的字 */
  missing: string[];
  changed: boolean;
  /** 用最终写入的同一份内容流渲染的透明底预览 */
  preview: { rect: Rect; bitmap: Bitmap } | null;
}
/** block 为 -1：竖排、镜像或不可见文字（扫描件的 OCR 层），能定位和涂黑，但不能替换 */
export interface FindHit {
  page: number;
  block: number;
  start: number;
  end: number;
  rects: Rect[];
  before: string;
  match: string;
  after: string;
}

// ---------------------------------------------------------------- 操作表

export interface AnnotInit {
  type: Exclude<AnnotType, "other" | "link">;
  color?: RGB;
  fill?: RGB;
  opacity?: number;
  width?: number;
  contents?: string;
  /** 外接矩形：square/circle/note/stamp 必填，其余由 rects/strokes 推出 */
  rect?: Rect;
  rects?: Rect[];
  strokes?: Point[][];
  /** stamp：图片外观，或文字图章（如「已审核」） */
  image?: { bytes: Uint8Array; mime: string };
  stamp?: { text: string; date?: string };
  highlighter?: boolean;
  /** 测量类必填 */
  scale?: Scale;
  look?: TextLook;
  author?: string;
}
export type AnnotPatch = Partial<
  Pick<AnnotInit, "color" | "opacity" | "width" | "contents" | "look" | "scale" | "strokes">
> & {
  /** null 去掉填充 */
  fill?: RGB | null;
  /** 整体移动 / 缩放到新外接矩形 */
  rect?: Rect;
};

// ---------------------------------------------------------------- 页面装饰、附件、目录、安全

/** 页面坐标下的九宫格位置 */
export type Anchor9 = "tl" | "tc" | "tr" | "ml" | "mc" | "mr" | "bl" | "bc" | "br";
export interface Watermark {
  text?: string;
  image?: { bytes: Uint8Array; mime: string };
  size: number;
  color: RGB;
  opacity: number;
  /** 角度，逆时针为正 */
  angle: number;
  at: Anchor9;
  /** 平铺整页 */
  tile: boolean;
  /** 垫在内容下面 */
  under: boolean;
}
export interface Background {
  color?: RGB;
  image?: { bytes: Uint8Array; mime: string };
  opacity: number;
}
/** 文本里可用 {page} {pages} {date} {title} */
export interface HeaderFooter {
  header: [string, string, string];
  footer: [string, string, string];
  size: number;
  color: RGB;
  margin: number /** {page} 从几开始 */;
  start: number;
}
export interface Bates {
  prefix: string;
  suffix: string;
  digits: number;
  start: number;
  at: Anchor9;
  size: number;
  color: RGB;
  margin: number;
}
export type DecoKind = "watermark" | "background" | "headerFooter" | "bates";

export interface Attachment {
  id: string;
  name: string;
  size: number;
  description?: string;
  modified?: string;
}
export interface OutlineItem {
  title: string;
  page: number | null;
  y?: number;
  bold?: boolean;
  italic?: boolean;
  children: OutlineItem[];
}
export interface CompressReport {
  before: number;
  after: number;
  images: number /** 重新编码的图片数 */;
  recoded: number /** 合并的重复对象数 */;
  merged: number;
}
/** 清理前给用户看的清单；值为 0/空表示没有 */
export interface MetaReport {
  info: Record<string, string>;
  xmp: boolean;
  attachments: number;
  scripts: number;
  thumbnails: number;
  privateData: number;
  hiddenLayers: number;
  comments: number;
}
export interface Permissions {
  print: boolean;
  copy: boolean;
  modify: boolean;
  annotate: boolean;
  fillForms: boolean;
  assemble: boolean;
}
export interface SignatureInfo {
  field: string;
  page: number | null;
  signer?: string;
  reason?: string;
  time?: string /** 摘要与签名是否吻合 */;
  valid: boolean /** 签名之后文件又被追加过内容 */;
  coversWhole: boolean;
  selfSigned: boolean;
}
export interface Identity {
  id: string;
  name: string;
  org?: string;
  email?: string;
  expires: string;
  selfSigned: boolean;
}

export interface RedactReport {
  glyphs: number;
  images: number;
  paths: number;
  annots: number /** 只被部分盖住、无法裁切的矢量图形数 */;
  partialPaths: number;
}

/** [参数, 返回值] */
export interface Ops {
  // 文档
  open: [{ bytes: Uint8Array; password?: string }, DocState];
  /** 用权限密码解除只读；密码不对抛 PASSWORD_REQUIRED */
  unlock: [{ password: string }, DocState];
  blank: [Record<string, never>, DocState];
  export: [Record<string, never>, Uint8Array];
  undo: [Record<string, never>, DocState];
  redo: [Record<string, never>, DocState];
  fonts: [Record<string, never>, FontInfo[]];
  addLocalFont: [{ label: string; postscript?: string; bytes: Uint8Array }, FontInfo];

  // 渲染与内容
  /** clip 缺省为整页；hide 用于拖动和编辑时把原对象从底图里去掉 */
  /**
   * version：发起请求时界面所见的文档版本。引擎已经往前走了就不执行、只回 stale，
   * 否则页码和对象 id 可能指着别的东西。不给则不检查。
   */
  render: [
    {
      page: number;
      scale: number;
      clip?: Rect;
      hide?: { blocks?: number[]; objects?: number[]; annots?: string[] };
      version?: number;
    },
    Bitmap & { stale?: true },
  ];
  content: [{ page: number; version?: number }, PageContent & { stale?: true }];
  /** 选中的对象单独渲染成透明底浮层 */
  lift: [
    { page: number; scale: number; blocks?: number[]; objects?: number[]; annots?: string[] },
    { rect: Rect; bitmap: Bitmap },
  ];
  /** 从 from 拖到 to 选中的文字（跨行按阅读顺序） */
  selectText: [{ page: number; from: Point; to: Point }, { text: string; rects: Rect[] }];
  /** regex 为真时 query 按 JS 正则解释（搜索涂黑的手机号、证件号等预设用得到） */
  find: [{ query: string; matchCase?: boolean; regex?: boolean }, FindHit[]];
  /** 全部页面的批注，供批注列表使用 */
  comments: [Record<string, never>, { page: number; annots: AnnotInfo[] }[]];
  outline: [Record<string, never>, OutlineItem[]];
  replace: [
    { hits: Pick<FindHit, "page" | "block" | "start" | "end">[]; text: string },
    DocState & { replaced: number },
  ];

  // 文本会话：scale 是预览位图的渲染比例（设备像素 / pt）
  textOpen: [{ page: number; block: number; scale: number }, SessionModel];
  textCreate: [
    { page: number; x: number; y: number; scale: number; width?: number; style?: Partial<StyleInfo> },
    SessionModel,
  ];
  textEdit: [
    {
      sid: number;
      start: number;
      end: number;
      insert: string;
      scale: number /** 缺省时继承光标左侧样式 */;
      style?: Partial<StyleInfo> /** 编号相同的连续编辑算同一步撤销（一次输入法组合用一个编号） */;
      group?: number;
    },
    SessionModel,
  ];
  textStyle: [{ sid: number; start: number; end: number; patch: Partial<StyleInfo>; scale: number }, SessionModel];
  textPara: [
    {
      sid: number;
      scale: number;
      align?: Align;
      lineHeight?: number;
      width?: number;
      wrap?: boolean;
      frame?: { x: number; y: number; angle?: number };
    },
    SessionModel,
  ];
  textUndo: [{ sid: number; scale: number }, SessionModel];
  textRedo: [{ sid: number; scale: number }, SessionModel];
  /** 无改动时不产生事务；返回的 dirty 为空数组 */
  textCommit: [{ sid: number }, DocState];
  textCancel: [{ sid: number }, null];

  // 对象（文本块、图片、路径）
  /** delta 在视图坐标里右乘：p' = p × delta。一次事务同时作用于块、对象和批注 */
  transform: [{ page: number; delta: Mat; blocks?: number[]; objects?: number[]; annots?: string[] }, DocState];
  remove: [{ page: number; blocks?: number[]; objects?: number[]; annots?: string[] }, DocState];
  objectStyle: [
    { page: number; objects: number[]; patch: { opacity?: number; fill?: RGB; stroke?: RGB; lineWidth?: number } },
    DocState,
  ];
  objectOrder: [{ page: number; objects: number[]; to: "front" | "back" }, DocState];
  addImage: [{ page: number; bytes: Uint8Array; mime: string; rect?: Rect }, DocState];
  replaceImage: [{ page: number; object: number; bytes: Uint8Array; mime: string }, DocState];
  extractImage: [{ page: number; object: number }, Bitmap];

  // 批注
  annotAdd: [{ page: number; init: AnnotInit }, DocState & { id: string }];
  annotUpdate: [{ page: number; id: string; patch: AnnotPatch }, DocState];
  /** 橡皮擦：沿 path 以 radius（pt）擦除 ink 笔迹，擦断则拆成多笔，擦空则删除 */
  annotErase: [{ page: number; path: Point[]; radius: number }, DocState];
  linkAdd: [{ page: number; rect: Rect; target: LinkTarget }, DocState & { id: string }];
  linkUpdate: [{ page: number; id: string; target: LinkTarget }, DocState];
  /** 拼合：把选中的类别并入页面内容；layers 把可选内容层按当前可见性固化。pages 缺省为全部 */
  flatten: [{ pages?: number[]; annots: boolean; forms: boolean; layers: boolean }, DocState];
  /** 执行所有 redact 标记：真正删除其下的文字、图像像素、批注 */
  redactApply: [Record<string, never>, DocState & { report: RedactReport }];

  // 表单
  widgetSet: [{ page: number; id: string; value: string }, DocState];
  widgetAdd: [
    {
      page: number;
      type: "text" | "checkbox" | "radio" | "choice" | "list" | "date" | "barcode" | "photo" | "signature";
      rect: Rect;
      /** radio：同名即同组 */
      name?: string;
      options?: string[];
      multiline?: boolean;
      barcode?: "code128" | "qr";
    },
    DocState & { id: string },
  ];
  /** 属性编辑：改名、选项、必填、只读、多行 */
  widgetUpdate: [
    {
      page: number;
      id: string;
      patch: { name?: string; options?: string[]; required?: boolean; readOnly?: boolean; multiline?: boolean };
    },
    DocState,
  ];
  /** 照片框填入图片 */
  widgetPhoto: [{ page: number; id: string; bytes: Uint8Array; mime: string }, DocState];

  // 页面
  pageRotate: [{ pages: number[]; by: 90 | -90 | 180 }, DocState];
  pageDelete: [{ pages: number[] }, DocState];
  pageInsert: [{ at: number; w?: number; h?: number }, DocState];
  pageDuplicate: [{ page: number }, DocState];
  /** 把 pages 移动到「移走之后」序列的 to 位置 */
  pageMove: [{ pages: number[]; to: number }, DocState];
  pageMerge: [{ bytes: Uint8Array; at: number; password?: string }, DocState];
  pageExtract: [{ pages: number[] }, Uint8Array];
  /** rect 为当前视图坐标；null 恢复到 MediaBox。只改显示范围，不删内容 */
  pageCrop: [{ pages: number[]; rect: Rect | null }, DocState];

  // 装饰：同一种装饰重复应用时替换旧的，不会叠加
  watermark: [{ pages: number[]; mark: Watermark }, DocState];
  background: [{ pages: number[]; bg: Background }, DocState];
  headerFooter: [{ pages: number[]; hf: HeaderFooter }, DocState];
  bates: [{ pages: number[]; bates: Bates }, DocState];
  decoRemove: [{ pages: number[]; kind: DecoKind }, DocState];
  /** 哪些页有哪种装饰（打开对话框时回填、决定要不要显示「移除」） */
  decoInfo: [Record<string, never>, Record<DecoKind, number[]>];

  // 附件
  attachments: [Record<string, never>, Attachment[]];
  attachAdd: [{ name: string; bytes: Uint8Array; mime?: string; description?: string }, DocState];
  attachRemove: [{ id: string }, DocState];
  attachGet: [{ id: string }, Uint8Array];

  // 优化与保护
  /** 图片高于 dpi 的降采样并按 quality 重编码；返回压缩后的文件，不改动当前文档 */
  compress: [{ dpi: number; quality: number }, { bytes: Uint8Array; report: CompressReport }];
  metaInspect: [Record<string, never>, MetaReport];
  metaClean: [{ info: boolean; attachments: boolean; scripts: boolean; comments: boolean }, DocState];
  /** AES-256 加密导出 */
  exportEncrypted: [{ open?: string; owner: string; permissions: Permissions }, Uint8Array];
  /** 本次会话里可用的签名身份（证书 + 私钥只留在 Worker 内存里） */
  identities: [Record<string, never>, Identity[]];
  identityCreate: [{ name: string; org?: string; email?: string }, Identity];
  identityImport: [{ p12: Uint8Array; password: string }, Identity];
  /** 签名后导出；签名是最后一步，返回的文件不能再改。field 为已有签名域，或用 page+rect 新建 */
  exportSigned: [
    {
      identity: string;
      field?: string;
      page?: number;
      rect?: Rect;
      reason?: string;
      location?: string /** 手写签名笔迹，坐标 0–1 */;
      strokes?: Point[][];
    },
    Uint8Array,
  ];
  signatures: [Record<string, never>, SignatureInfo[]];

  /** 研究用：某页合并后的内容流文本与引擎统计 */
  inspect: [{ page: number }, { content: string; stats: Record<string, number> }];
}
export type OpName = keyof Ops;
export type Args<K extends OpName> = Ops[K][0];
export type Result<K extends OpName> = Ops[K][1];

export interface Request {
  id: number;
  op: OpName;
  args: unknown;
}
export type Response =
  | { id: number; ok: true; result: unknown; ms: number }
  | { id: number; ok: false; error: string; ms: number };

/** open 失败时的约定错误串 */
export const PASSWORD_REQUIRED = "PASSWORD_REQUIRED";

/** 首次用到某款字体时的下载进度。total 为 0 表示不知道总大小（同步读取，或服务器没给长度） */
export interface AssetProgress {
  name: string;
  loaded: number;
  total: number;
  done: boolean;
}
