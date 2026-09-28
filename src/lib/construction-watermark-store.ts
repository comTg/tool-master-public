// 工程记录水印的本地存储：正在编辑的草稿 + 用户命名保存的模板，只写本机 localStorage，不上传。
// 与框架无关；SSR / 隐私模式 / 存储被禁用时读取一律降级为空，写入返回 false 交给调用方提示。
// 读出来的模板都过一遍 normalizeTemplate：旧版本或手改坏的数据不会让页面崩溃，只会回落到默认值。

import { type WatermarkTemplate, normalizeTemplate } from "./construction-watermark";

/** 键名带版本号，结构变更时递增即可自然丢弃旧数据 */
export const DRAFT_KEY = "construction-watermark:draft:v1";
export const TEMPLATES_KEY = "construction-watermark:templates:v1";
/** 模板条数上限。一条模板不到 2KB，上限只为挡住脏数据无限膨胀 */
export const TEMPLATE_LIMIT = 30;
export const TEMPLATE_NAME_LENGTH = 20;

export interface SavedTemplate {
  id: string;
  name: string;
  /** 最近一次保存的时间戳（ms），列表按它倒序 */
  savedAt: number;
  template: WatermarkTemplate;
}

function readJson(key: string): unknown {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // 配额已满或存储被禁用
    return false;
  }
}

export function loadDraft(): WatermarkTemplate | null {
  return normalizeTemplate(readJson(DRAFT_KEY));
}

export function saveDraft(template: WatermarkTemplate): boolean {
  return writeJson(DRAFT_KEY, template);
}

function sortTemplates(list: SavedTemplate[]): SavedTemplate[] {
  return [...list].sort((a, b) => b.savedAt - a.savedAt).slice(0, TEMPLATE_LIMIT);
}

export function loadTemplates(): SavedTemplate[] {
  const data = readJson(TEMPLATES_KEY);
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const list: SavedTemplate[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const template = normalizeTemplate(entry.template);
    const name = typeof entry.name === "string" ? entry.name.trim().slice(0, TEMPLATE_NAME_LENGTH) : "";
    const id = typeof entry.id === "string" ? entry.id : "";
    // 同名只留一条：保存时按名字覆盖，列表里不该出现重名
    if (!template || !name || !id || seen.has(name)) continue;
    seen.add(name);
    list.push({ id, name, savedAt: typeof entry.savedAt === "number" ? entry.savedAt : 0, template });
  }
  return sortTemplates(list);
}

export function saveTemplates(list: SavedTemplate[]): boolean {
  return writeJson(TEMPLATES_KEY, list);
}

/**
 * 按名字保存：同名覆盖（保留原 id），否则新增。返回新列表，不写存储。
 * 超出上限时挤掉最久没保存过的那条。
 */
export function upsertTemplate(
  list: SavedTemplate[],
  name: string,
  template: WatermarkTemplate,
  now: number = Date.now(),
): { list: SavedTemplate[]; replaced: boolean } {
  const existing = list.find((item) => item.name === name);
  const entry: SavedTemplate = {
    id: existing?.id ?? `t${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name,
    savedAt: now,
    template,
  };
  const rest = list.filter((item) => item.name !== name);
  return { list: sortTemplates([entry, ...rest]), replaced: Boolean(existing) };
}
