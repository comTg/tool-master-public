// 界面状态的类型与默认值。
import type {
  AnnotType,
  Bitmap,
  DocState,
  FindHit,
  FontInfo,
  Mat,
  PageContent,
  Point,
  RGB,
  Rect,
  Scale,
  SessionModel,
  StyleInfo,
} from "@/lib/pdf-editor/protocol";
import type { FeatureDialog } from "./dialogs/kinds";
import type { Selection } from "./items";
import type { Affinity } from "./textGeom";
import type { Tab, Tool } from "./tools";

export type { Tab, Tool };

export interface ToolStyle {
  color: RGB;
  fill?: RGB;
  border?: RGB;
  width: number;
  opacity: number;
  /** 文本框字号 */
  size?: number;
  /** 测量比例尺 1 : ratio，以及标注单位 */
  ratio?: number;
  unit?: MeasureUnit;
  /** 橡皮擦半径 pt */
  radius?: number;
  barcode?: "code128" | "qr";
}

export type MeasureUnit = "mm" | "cm" | "m" | "in";
const MM_PER_UNIT: Record<MeasureUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };

export function scaleOf(style: ToolStyle): Scale {
  const unit = style.unit ?? "mm";
  return { perPt: ((25.4 / 72) * (style.ratio ?? 1)) / MM_PER_UNIT[unit], unit, digits: unit === "mm" ? 1 : 2 };
}

const red: RGB = [0.86, 0.18, 0.16];
const amber: RGB = [0.85, 0.47, 0.03];
const black: RGB = [0.08, 0.09, 0.11];
const stroke: ToolStyle = { color: red, width: 1.5, opacity: 1 };
const measure: ToolStyle = { color: amber, width: 1, opacity: 1, ratio: 1, unit: "mm" };

/** 文本框类：color 是文字色，border 缺省表示无边框 */
export const isTextBox = (type: string) => type === "freetext" || type === "callout";

export const DEFAULT_STYLES: Record<string, ToolStyle> = {
  highlight: { color: [1, 0.85, 0.2], width: 1, opacity: 1 },
  "highlight-area": { color: [1, 0.85, 0.2], width: 1, opacity: 1 },
  "highlight-free": { color: [1, 0.85, 0.2], width: 12, opacity: 1 },
  underline: { color: [0.1, 0.55, 0.3], width: 1, opacity: 1 },
  strikeout: { color: red, width: 1, opacity: 1 },
  squiggly: { color: red, width: 1, opacity: 1 },
  replace: { color: red, width: 1, opacity: 1 },
  caret: { color: [0.11, 0.35, 0.85], width: 1, opacity: 1 },
  proof: { color: red, width: 1, opacity: 1 },
  ink: { color: [0.1, 0.25, 0.85], width: 2, opacity: 1 },
  square: stroke,
  circle: stroke,
  line: stroke,
  arrow: stroke,
  polygon: stroke,
  polyline: stroke,
  cloud: stroke,
  note: { color: [1, 0.78, 0.15], width: 1, opacity: 1 },
  freetext: { color: red, border: red, width: 1, opacity: 1, size: 12 },
  callout: { color: red, border: red, width: 1, opacity: 1, size: 12 },
  distance: measure,
  perimeter: measure,
  area: { ...measure, fill: [1, 0.85, 0.55], opacity: 0.8 },
  eraser: { color: black, width: 1, opacity: 1, radius: 8 },
  "field-barcode": { color: black, width: 1, opacity: 1, barcode: "code128" },
};

export interface Session {
  key: string;
  block: number | null;
  model: SessionModel;
  /** textarea 的值；编辑请求在路上时领先于 model.text */
  text: string;
  anchor: number;
  focus: number;
  affinity: Affinity;
  composeStart: number | null;
  pending: Partial<StyleInfo> | null;
  /** 移动文本框时的本地偏移（视图 pt） */
  offset: Point;
  opened: number;
}

export interface Drawn {
  rev: number;
  hide: string;
}

/** 新底图画出来之前继续显示的临时画面，避免闪烁 */
export interface Ghost {
  id: number;
  key: string;
  fromRev: number;
  untilRev: number;
  hideSig: string;
  float?: { rect: Rect; bitmap: Bitmap; m?: Mat };
  draft?: Draft;
}

/** 正在绘制、还没从引擎画回来的批注 */
export interface Draft {
  type: AnnotType;
  style: ToolStyle;
  rect?: Rect;
  rects?: Rect[];
  strokes?: Point[][];
  label?: string;
}

export interface Drag {
  key: string;
  sel: Selection;
  delta: Mat;
  float: { rect: Rect; bitmap: Bitmap } | null;
  committing: boolean;
}

/** 逐点点击中的多边形 / 折线 / 周长 / 面积 / 云状框 */
export interface PathDraft {
  key: string;
  tool: Tool;
  points: Point[];
  hover: Point | null;
}

/** 页面上的就地小输入框：替换文本、插入符、校对修订、文本框、引线标注 */
export interface Inline {
  key: string;
  kind: "replace" | "caret" | "proof" | "freetext" | "callout";
  /** 文本框的外框，或插入点/选区的锚框 */
  rect: Rect;
  rects?: Rect[];
  strokes?: Point[][];
  /** 修改已有批注 */
  id?: string;
  text: string;
  /** 打开时的内容，用来判断有没有改过 */
  original?: string;
  nonce: number;
}

/** 选择模式下拖选出的文字 */
export interface TextSelection {
  key: string;
  rects: Rect[];
  text: string;
}

export type StampSpec =
  | { text: string; date?: string; color: RGB }
  | { image: { bytes: Uint8Array; mime: string }; width: number; height: number };

export interface FindState {
  query: string;
  replacement: string;
  matchCase: boolean;
  hits: FindHit[] | null;
  index: number;
}

export interface Toast {
  id: number;
  text: string;
  kind: "info" | "warn" | "error";
  sticky?: boolean;
  action?: { label: string; run: () => void };
}

export type Dialog =
  | { type: "password"; bytes: Uint8Array; name: string; wrong: boolean; merge?: number }
  | { type: "signature" }
  | { type: "unlock"; wrong: boolean }
  /** 有未导出的修改时的确认 */
  | { type: "discard"; label: string; run: () => void }
  | { type: "openUrl"; url: string }
  | FeatureDialog;

export interface NewTextStyle {
  font: string;
  size: number;
  color: RGB;
  bold: boolean;
  italic: boolean;
}

export type SidePanel = "thumbs" | "outline" | "comments" | "files";
export type ViewMode = "continuous" | "single" | "spread";

export interface State {
  doc: DocState | null;
  fileName: string;
  /** 页 key → 底图版本 */
  revs: Record<string, number>;
  contents: Record<string, { version: number; data: PageContent }>;
  drawn: Record<string, Drawn>;
  redacts: Record<string, number>;
  fonts: FontInfo[];
  tab: Tab;
  tool: Tool;
  styles: Record<string, ToolStyle>;
  textStyle: NewTextStyle;
  sel: Selection | null;
  session: Session | null;
  drag: Drag | null;
  ghosts: Ghost[];
  path: PathDraft | null;
  inline: Inline | null;
  textSel: TextSelection | null;
  stamp: StampSpec | null;
  /** 裁剪框（视图 pt） */
  crop: { key: string; rect: Rect } | null;
  /** CSS 像素 / pt */
  zoom: number;
  fit: boolean;
  current: number;
  pageSel: string[];
  scrollTo: { page: number; rect?: Rect; nonce: number } | null;
  find: FindState | null;
  toast: Toast | null;
  dialog: Dialog | null;
  busy: boolean;
  sidebar: { open: boolean; panel: SidePanel };
  view: ViewMode;
  night: boolean;
  loupe: boolean;
  /** 按住空格临时抓手 */
  spaceHand: boolean;
  /** 编辑器宽度放不下并排布局（见 layout.ts） */
  narrow: boolean;
}

export const PX_PER_PT = 96 / 72;

export const initialState: State = {
  doc: null,
  fileName: "",
  revs: {},
  contents: {},
  drawn: {},
  redacts: {},
  fonts: [],
  tab: "home",
  tool: "select",
  styles: DEFAULT_STYLES,
  textStyle: { font: "", size: 14, color: black, bold: false, italic: false },
  sel: null,
  session: null,
  drag: null,
  ghosts: [],
  path: null,
  inline: null,
  textSel: null,
  stamp: null,
  crop: null,
  zoom: PX_PER_PT,
  fit: true,
  current: 0,
  pageSel: [],
  scrollTo: null,
  find: null,
  toast: null,
  dialog: null,
  busy: false,
  sidebar: { open: true, panel: "thumbs" },
  view: "continuous",
  night: false,
  loupe: false,
  spaceHand: false,
  narrow: false,
};
