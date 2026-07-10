// 单位换算表：每个普通单位映射到该分类的基准单位；温度因含有偏移量而使用专用公式。

export type UnitCategoryId = "length" | "area" | "weight" | "temperature" | "speed" | "storage" | "volume";

export interface UnitDefinition {
  id: string;
  label: string;
  /** 普通分类中，1 个单位对应的基准单位数量。 */
  factor?: number;
}

export interface UnitCategory {
  id: UnitCategoryId;
  label: string;
  baseLabel: string;
  units: UnitDefinition[];
}

export const UNIT_CATEGORIES: UnitCategory[] = [
  {
    id: "length",
    label: "长度",
    baseLabel: "米",
    units: [
      { id: "mm", label: "毫米 (mm)", factor: 0.001 },
      { id: "cm", label: "厘米 (cm)", factor: 0.01 },
      { id: "m", label: "米 (m)", factor: 1 },
      { id: "km", label: "千米 (km)", factor: 1000 },
      { id: "in", label: "英寸 (in)", factor: 0.0254 },
      { id: "ft", label: "英尺 (ft)", factor: 0.3048 },
      { id: "yd", label: "码 (yd)", factor: 0.9144 },
      { id: "mi", label: "英里 (mi)", factor: 1609.344 },
    ],
  },
  {
    id: "area",
    label: "面积",
    baseLabel: "平方米",
    units: [
      { id: "mm2", label: "平方毫米 (mm²)", factor: 0.000001 },
      { id: "cm2", label: "平方厘米 (cm²)", factor: 0.0001 },
      { id: "m2", label: "平方米 (m²)", factor: 1 },
      { id: "km2", label: "平方千米 (km²)", factor: 1000000 },
      { id: "ha", label: "公顷 (ha)", factor: 10000 },
      { id: "acre", label: "英亩 (acre)", factor: 4046.8564224 },
    ],
  },
  {
    id: "weight",
    label: "重量",
    baseLabel: "千克",
    units: [
      { id: "mg", label: "毫克 (mg)", factor: 0.000001 },
      { id: "g", label: "克 (g)", factor: 0.001 },
      { id: "kg", label: "千克 (kg)", factor: 1 },
      { id: "t", label: "吨 (t)", factor: 1000 },
      { id: "oz", label: "盎司 (oz)", factor: 0.028349523125 },
      { id: "lb", label: "磅 (lb)", factor: 0.45359237 },
    ],
  },
  {
    id: "temperature",
    label: "温度",
    baseLabel: "摄氏度",
    units: [
      { id: "c", label: "摄氏度 (°C)" },
      { id: "f", label: "华氏度 (°F)" },
      { id: "k", label: "开尔文 (K)" },
    ],
  },
  {
    id: "speed",
    label: "速度",
    baseLabel: "米/秒",
    units: [
      { id: "ms", label: "米/秒 (m/s)", factor: 1 },
      { id: "kmh", label: "千米/时 (km/h)", factor: 1 / 3.6 },
      { id: "mph", label: "英里/时 (mph)", factor: 0.44704 },
      { id: "knot", label: "节 (kn)", factor: 0.5144444444444445 },
      { id: "fts", label: "英尺/秒 (ft/s)", factor: 0.3048 },
    ],
  },
  {
    id: "storage",
    label: "存储容量",
    baseLabel: "字节",
    units: [
      { id: "b", label: "比特 (bit)", factor: 1 / 8 },
      { id: "byte", label: "字节 (B)", factor: 1 },
      { id: "kb", label: "千字节 (KB)", factor: 1000 },
      { id: "mb", label: "兆字节 (MB)", factor: 1000000 },
      { id: "gb", label: "吉字节 (GB)", factor: 1000000000 },
      { id: "tb", label: "太字节 (TB)", factor: 1000000000000 },
      { id: "kib", label: "KiB", factor: 1024 },
      { id: "mib", label: "MiB", factor: 1048576 },
      { id: "gib", label: "GiB", factor: 1073741824 },
      { id: "tib", label: "TiB", factor: 1099511627776 },
    ],
  },
  {
    id: "volume",
    label: "体积",
    baseLabel: "升",
    units: [
      { id: "ml", label: "毫升 (mL)", factor: 0.001 },
      { id: "l", label: "升 (L)", factor: 1 },
      { id: "m3", label: "立方米 (m³)", factor: 1000 },
      { id: "gal-us", label: "美制加仑 (gal)", factor: 3.785411784 },
      { id: "floz-us", label: "美制液体盎司 (fl oz)", factor: 0.0295735295625 },
    ],
  },
];

export function getCategory(id: UnitCategoryId): UnitCategory {
  return UNIT_CATEGORIES.find((category) => category.id === id) ?? UNIT_CATEGORIES[0];
}

/** 将分类内的数值从一个单位换算为另一个单位。非法单位或数值返回 null。 */
export function convertUnit(categoryId: UnitCategoryId, value: number, fromId: string, toId: string): number | null {
  if (!Number.isFinite(value)) return null;
  if (categoryId === "temperature") return convertTemperature(value, fromId, toId);
  const category = getCategory(categoryId);
  const from = category.units.find((unit) => unit.id === fromId);
  const to = category.units.find((unit) => unit.id === toId);
  if (!from?.factor || !to?.factor) return null;
  return (value * from.factor) / to.factor;
}

function convertTemperature(value: number, fromId: string, toId: string): number | null {
  const celsius =
    fromId === "c" ? value : fromId === "f" ? ((value - 32) * 5) / 9 : fromId === "k" ? value - 273.15 : null;
  if (celsius === null) return null;
  if (toId === "c") return celsius;
  if (toId === "f") return (celsius * 9) / 5 + 32;
  if (toId === "k") return celsius + 273.15;
  return null;
}

/** 适合结果展示的数值格式，最多保留 10 位小数并清除无意义尾零。 */
export function formatConvertedValue(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 10 }).format(value);
}
