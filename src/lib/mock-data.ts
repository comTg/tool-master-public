// Mock 测试数据生成的纯逻辑：字段类型注册表 + 批量生成 + 多格式导出。
//
// 生成的都是随机虚构数据，不对应任何真实个人。之所以自己写而不用 faker：
//   一是体积，二是中文本地化质量——身份证校验位、真实号段、行政区划这些
//   才是国内做联调测试时真正需要的东西。
//
// 身份证校验位按 GB 11643（ISO 7064 MOD 11-2）计算，因此生成的号码能通过
// 绝大多数业务系统的格式校验，方便直接用于表单联调。

import { uuidV4 } from "@/lib/id-generator";
import {
  COMPANY_INDUSTRIES,
  COMPANY_SUFFIXES,
  DEPARTMENTS,
  EMAIL_DOMAINS,
  GIVEN_NAME_CHARS,
  MOBILE_PREFIXES,
  ORDER_STATUSES,
  REGIONS,
  STREET_NAMES,
  STREET_SUFFIXES,
  SURNAMES,
} from "@/lib/mock-data-dict";

export type FieldType =
  | "autoId"
  | "name"
  | "mobile"
  | "idCard"
  | "email"
  | "company"
  | "address"
  | "province"
  | "date"
  | "datetime"
  | "integer"
  | "decimal"
  | "enum"
  | "boolean"
  | "uuid";

export interface FieldTypeMeta {
  label: string;
  /** 需要用到哪些参数，UI 据此决定显示哪些输入框 */
  params: ("range" | "dateRange" | "enum" | "decimals")[];
  hint: string;
}

export const FIELD_TYPES: Record<FieldType, FieldTypeMeta> = {
  autoId: { label: "自增 ID", params: ["range"], hint: "从起始值开始逐行 +1" },
  name: { label: "中文姓名", params: [], hint: "百家姓 + 常用名字用字" },
  mobile: { label: "手机号", params: [], hint: "使用真实存在的号段前缀" },
  idCard: { label: "身份证号", params: ["dateRange"], hint: "含正确校验位，地区码取自内置词表" },
  email: { label: "邮箱", params: [], hint: "拼音风格用户名 + 常见域名" },
  company: { label: "公司名", params: [], hint: "地名 + 行业 + 公司后缀" },
  address: { label: "详细地址", params: [], hint: "省市区 + 路名 + 门牌号" },
  province: { label: "省 / 市", params: [], hint: "只取省市，不含街道" },
  date: { label: "日期", params: ["dateRange"], hint: "YYYY-MM-DD" },
  datetime: { label: "日期时间", params: ["dateRange"], hint: "YYYY-MM-DD HH:mm:ss" },
  integer: { label: "整数", params: ["range"], hint: "区间内均匀分布" },
  decimal: { label: "小数", params: ["range", "decimals"], hint: "区间内均匀分布，可指定小数位" },
  enum: { label: "枚举", params: ["enum"], hint: "从给定候选值里随机取" },
  boolean: { label: "布尔", params: [], hint: "true / false" },
  uuid: { label: "UUID", params: [], hint: "复用 UUID v4 生成器" },
};

export interface FieldSpec {
  id: string;
  name: string;
  type: FieldType;
  /** integer / decimal / autoId 的区间 */
  min?: number;
  max?: number;
  /** decimal 的小数位数 */
  decimals?: number;
  /** date / datetime / idCard 的日期区间（YYYY-MM-DD） */
  startDate?: string;
  endDate?: string;
  /** enum 的候选值 */
  options?: string[];
  /** 空值比例 0~1，用于造「字段可能为 null」的场景 */
  nullRate?: number;
}

export type MockValue = string | number | boolean | null;
export type MockRow = Record<string, MockValue>;

// ---------------------------------------------------------------- 随机基元

function randomInt(min: number, max: number): number {
  const low = Math.ceil(Math.min(min, max));
  const high = Math.floor(Math.max(min, max));
  return low + Math.floor(Math.random() * (high - low + 1));
}

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

function pad(value: number, size: number): string {
  return String(value).padStart(size, "0");
}

// ---------------------------------------------------------------- 各字段生成

export function randomName(): string {
  const surname = pick(SURNAMES);
  // 双字名更常见，这里 3:1 的比例
  const length = Math.random() < 0.75 ? 2 : 1;
  let given = "";
  for (let index = 0; index < length; index++) given += pick(GIVEN_NAME_CHARS);
  return surname + given;
}

export function randomMobile(): string {
  return `${pick(MOBILE_PREFIXES)}${pad(randomInt(0, 99_999_999), 8)}`;
}

/** 身份证校验位：ISO 7064 MOD 11-2，权重固定，余数映射到校验码表。 */
export function idCardChecksum(body17: string): string {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = "10X98765432";
  let sum = 0;
  for (let index = 0; index < 17; index++) sum += Number(body17[index]) * weights[index];
  return codes[sum % 11];
}

export function randomIdCard(startDate: string, endDate: string): string {
  const region = pick(REGIONS);
  const birth = randomDate(startDate, endDate);
  const body = `${region.code}${birth.replace(/-/g, "")}${pad(randomInt(1, 999), 3)}`;
  return body + idCardChecksum(body);
}

const EMAIL_NAME_PARTS = [
  "an",
  "bo",
  "chen",
  "dong",
  "fang",
  "gang",
  "hao",
  "jing",
  "kai",
  "lei",
  "ming",
  "nan",
  "peng",
  "qiang",
  "rui",
  "shan",
  "tao",
  "wei",
  "xin",
  "yang",
  "zhen",
];

export function randomEmail(): string {
  const name = `${pick(EMAIL_NAME_PARTS)}${pick(EMAIL_NAME_PARTS)}${Math.random() < 0.5 ? randomInt(1, 9999) : ""}`;
  return `${name}@${pick(EMAIL_DOMAINS)}`;
}

export function randomCompany(): string {
  const region = pick(REGIONS);
  const city = region.city.replace(/[市省]$/, "");
  return `${city}${pick(COMPANY_INDUSTRIES)}${pick(COMPANY_SUFFIXES)}`;
}

export function randomAddress(): string {
  const region = pick(REGIONS);
  const prefix = region.province === region.city ? region.city : `${region.province}${region.city}`;
  return `${prefix}${region.district}${pick(STREET_NAMES)}${pick(STREET_SUFFIXES)}${randomInt(1, 999)}号`;
}

export function randomProvinceCity(): string {
  const region = pick(REGIONS);
  return region.province === region.city ? region.city : `${region.province}${region.city}`;
}

function toTimestamp(text: string | undefined, fallback: number): number {
  if (!text) return fallback;
  const value = Date.parse(text);
  return Number.isFinite(value) ? value : fallback;
}

export function randomDate(startDate?: string, endDate?: string): string {
  const start = toTimestamp(startDate, Date.parse("1990-01-01"));
  const end = toTimestamp(endDate, Date.now());
  const at = new Date(randomInt(Math.min(start, end), Math.max(start, end)));
  return `${at.getFullYear()}-${pad(at.getMonth() + 1, 2)}-${pad(at.getDate(), 2)}`;
}

export function randomDateTime(startDate?: string, endDate?: string): string {
  return `${randomDate(startDate, endDate)} ${pad(randomInt(0, 23), 2)}:${pad(randomInt(0, 59), 2)}:${pad(randomInt(0, 59), 2)}`;
}

// ---------------------------------------------------------------- 批量生成

function generateValue(field: FieldSpec, rowIndex: number): MockValue {
  switch (field.type) {
    case "autoId":
      return (field.min ?? 1) + rowIndex;
    case "name":
      return randomName();
    case "mobile":
      return randomMobile();
    case "idCard":
      return randomIdCard(field.startDate ?? "1970-01-01", field.endDate ?? "2005-12-31");
    case "email":
      return randomEmail();
    case "company":
      return randomCompany();
    case "address":
      return randomAddress();
    case "province":
      return randomProvinceCity();
    case "date":
      return randomDate(field.startDate, field.endDate);
    case "datetime":
      return randomDateTime(field.startDate, field.endDate);
    case "integer":
      return randomInt(field.min ?? 0, field.max ?? 100);
    case "decimal": {
      const min = field.min ?? 0;
      const max = field.max ?? 100;
      const value = min + Math.random() * (max - min);
      return Number(value.toFixed(field.decimals ?? 2));
    }
    case "enum":
      return field.options && field.options.length > 0 ? pick(field.options) : "";
    case "boolean":
      return Math.random() < 0.5;
    case "uuid":
      return uuidV4();
    default:
      return "";
  }
}

/** 生成 count 行数据。字段名重复时后者会覆盖前者，因此 UI 需要提前去重。 */
export function generateRows(fields: FieldSpec[], count: number): MockRow[] {
  const rows: MockRow[] = [];
  const total = Math.max(0, Math.min(count, 20_000));
  for (let index = 0; index < total; index++) {
    const row: MockRow = {};
    for (const field of fields) {
      const nullRate = field.nullRate ?? 0;
      row[field.name] = nullRate > 0 && Math.random() < nullRate ? null : generateValue(field, index);
    }
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------- 导出

export function toJson(rows: MockRow[], indent = 2): string {
  return `${JSON.stringify(rows, null, indent)}\n`;
}

function csvCell(value: MockValue): string {
  if (value === null) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: MockRow[], fields: FieldSpec[]): string {
  const header = fields.map((field) => csvCell(field.name)).join(",");
  const body = rows.map((row) => fields.map((field) => csvCell(row[field.name])).join(",")).join("\n");
  return `${header}\n${body}\n`;
}

/** SQL 字面量：字符串转义单引号，null 写 NULL，布尔写 1/0（MySQL 与 SQLite 都吃这套）。 */
function sqlLiteral(value: MockValue): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  return `'${value.replace(/'/g, "''")}'`;
}

export function toSqlInsert(rows: MockRow[], fields: FieldSpec[], tableName: string): string {
  if (rows.length === 0) return "";
  const table = tableName.trim() || "mock_table";
  const columns = fields.map((field) => `\`${field.name}\``).join(", ");
  const values = rows.map((row) => `  (${fields.map((field) => sqlLiteral(row[field.name])).join(", ")})`).join(",\n");
  return `INSERT INTO \`${table}\` (${columns}) VALUES\n${values};\n`;
}

/** 导出 Excel 需要动态引入 xlsx（体积较大），因此单独放一个异步函数。 */
export async function toXlsxBlob(rows: MockRow[], fields: FieldSpec[]): Promise<Blob> {
  const XLSX = await import("xlsx");
  const header = fields.map((field) => field.name);
  const body = rows.map((row) => fields.map((field) => row[field.name] ?? ""));
  const worksheet = XLSX.utils.aoa_to_sheet([header, ...body]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "mock");
  const output = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  return new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// ---------------------------------------------------------------- 预设

let fieldSeed = 0;

export function createField(type: FieldType, name: string): FieldSpec {
  fieldSeed += 1;
  const base: FieldSpec = { id: `field-${fieldSeed}`, name, type, nullRate: 0 };
  if (type === "autoId") return { ...base, min: 1 };
  if (type === "integer") return { ...base, min: 1, max: 100 };
  if (type === "decimal") return { ...base, min: 0, max: 1000, decimals: 2 };
  if (type === "date" || type === "datetime") return { ...base, startDate: "2024-01-01", endDate: "2025-12-31" };
  if (type === "idCard") return { ...base, startDate: "1970-01-01", endDate: "2005-12-31" };
  if (type === "enum") return { ...base, options: [...DEPARTMENTS] };
  return base;
}

/** 默认字段组合：一份「用户表」，打开就能直接生成。 */
export function createDefaultFields(): FieldSpec[] {
  return [
    createField("autoId", "id"),
    createField("name", "name"),
    createField("mobile", "phone"),
    createField("email", "email"),
    createField("enum", "department"),
    createField("date", "join_date"),
  ];
}

export const ENUM_PRESETS: { label: string; options: string[] }[] = [
  { label: "部门", options: [...DEPARTMENTS] },
  { label: "订单状态", options: [...ORDER_STATUSES] },
  { label: "是 / 否", options: ["是", "否"] },
];
