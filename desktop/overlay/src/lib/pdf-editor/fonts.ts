// 桌面版的字体来源（覆盖 web 的同名文件）：安装包不带字体，改用 Windows 自带的，
// 由壳里的 system-font 协议提供（src-tauri/src/system_fonts.rs，文件清单两边要一致）。
//
// 中文优先用思源（Windows 11 近期版本自带，与网页版的补字效果一致），没有就用微软雅黑、宋体。
import {
  ARIAL_LIKE,
  COURIER_LIKE,
  type Family,
  SOURCE_HAN_SANS,
  SOURCE_HAN_SERIF,
  TIMES_LIKE,
} from "@/lib/pdf-editor/engine/donor";
import type { FallbackFonts } from "@/lib/pdf-editor/engine/pdfium";

export interface FontSource {
  families: Family[];
  fallback: FallbackFonts;
  url(name: string): string;
}

const BASE = "http://system-font.localhost/";

type Design = Omit<Family, "id">;

const SANS: Design[] = [
  { label: "思源黑体", cjk: true, files: ["NotoSansSC-VF.ttf"], variable: true, twins: SOURCE_HAN_SANS },
  { label: "微软雅黑", cjk: true, files: ["msyh.ttc", "msyhbd.ttc"], twins: /^(MicrosoftYaHei(?!.*Light)|微软雅黑)/i },
  { label: "等线", cjk: true, files: ["Deng.ttf", "Dengb.ttf"], twins: /^(DengXian(?!.*Light)|等线)/i },
  { label: "黑体", cjk: true, files: ["simhei.ttf"], twins: /^(SimHei|黑体)/i },
];
const SERIF: Design[] = [
  {
    label: "思源宋体",
    cjk: true,
    serif: true,
    files: ["NotoSerifSC-VF.ttf"],
    variable: true,
    twins: SOURCE_HAN_SERIF,
  },
  { label: "宋体", cjk: true, serif: true, files: ["simsun.ttc"], twins: /^(SimSun(?!-ExtB)|宋体)/i },
];
const LATIN: Family[] = [
  {
    id: "arimo",
    label: "Arial",
    cjk: false,
    files: ["arial.ttf", "arialbd.ttf", "ariali.ttf", "arialbi.ttf"],
    twins: ARIAL_LIKE,
  },
  {
    id: "tinos",
    label: "Times New Roman",
    cjk: false,
    serif: true,
    files: ["times.ttf", "timesbd.ttf", "timesi.ttf", "timesbi.ttf"],
    twins: TIMES_LIKE,
  },
  {
    id: "cousine",
    label: "Courier New",
    cjk: false,
    mono: true,
    files: ["cour.ttf", "courbd.ttf", "couri.ttf", "courbi.ttf"],
    twins: COURIER_LIKE,
  },
];

/** 读不到清单时按「每台 Windows 都有的那些」处理，真缺哪个到用时再报错 */
const COMMON = ["msyh.ttc", "msyhbd.ttc", "simsun.ttc", ...LATIN.flatMap((f) => f.files as string[])];

async function installed(): Promise<Set<string>> {
  try {
    const r = await fetch(BASE);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return new Set((await r.json()) as string[]);
  } catch (error) {
    console.warn("[pdf-editor] 读取系统字体清单失败", error);
    return new Set(COMMON);
  }
}

export async function loadFontSource(): Promise<FontSource> {
  const has = await installed();
  const present = <T extends Design>(list: T[]) =>
    list
      .filter((f) => has.has(f.files[0]))
      .map((f) => ({ ...f, files: f.files.map((n) => (n && has.has(n) ? n : undefined)) as Family["files"] }));
  const sans = present(SANS);
  const serif = present(SERIF);
  // 引擎按 sans-sc / serif-sc 两个 id 找中文补字；缺一种就用另一种顶上
  const primary: Family[] = [];
  const main = sans[0] ?? serif[0];
  if (main) primary.push({ ...main, id: "sans-sc" });
  if (serif[0]) primary.push({ ...serif[0], id: "serif-sc" });
  else if (main) primary.push({ ...main, id: "serif-sc" });
  const others = [...sans.slice(1), ...serif.slice(1)]
    .filter((f) => f.label === "微软雅黑" || f.label === "宋体")
    .map((f) => ({ ...f, id: f.files[0] }));

  // PDFium 只能用静态字体：可变字体会按最细的默认字重画
  const still = (list: Design[]) => list.find((f) => !f.variable)?.files[0];
  const sansFile = still(sans) ?? still(serif) ?? "msyh.ttc";
  return {
    families: [...primary, ...others, ...present(LATIN)],
    fallback: { sans: sansFile, serif: still(serif) ?? sansFile },
    url: (name) => BASE + name,
  };
}
