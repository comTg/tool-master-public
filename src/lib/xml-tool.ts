// XML 工具的纯逻辑：格式化、压缩、XML ↔ JSON。
//
// 解析用浏览器原生 DOMParser（不引第三方解析器）。注意 DOMParser 解析失败时
// **不会抛异常**，而是返回一个包含 <parsererror> 的文档，因此必须显式检测并把
// 错误信息（含行列号）提取出来展示，否则用户只会看到一堆看不懂的输出。
//
// XML → JSON 采用约定：属性加 `@` 前缀、文本用 `#text`、同名兄弟元素合并成数组。
// 这套约定是可逆的，JSON → XML 走同一约定即可还原结构。
// 全程在浏览器本地完成，内容不上传。

export interface XmlFailure {
  message: string;
  line?: number;
  column?: number;
}

export type XmlParseOutcome = { ok: true; doc: XMLDocument } | ({ ok: false } & XmlFailure);

/** 解析 XML，把 parsererror 文档转成结构化错误。 */
export function parseXml(text: string): XmlParseOutcome {
  if (!text.trim()) return { ok: false, message: "请输入 XML 内容" };
  if (typeof DOMParser === "undefined") return { ok: false, message: "当前环境不支持 XML 解析" };

  const doc = new DOMParser().parseFromString(text, "application/xml");
  const error = doc.querySelector("parsererror");
  if (!error) return { ok: true, doc };

  const detail = error.textContent ?? "XML 解析失败";
  // Chrome：「error on line 3 at column 5: ...」；Firefox：「...行号：3，列：5」
  const position = detail.match(/line (\d+) at column (\d+)/i);
  const message = detail.replace(/^This page contains the following errors?:?\s*/i, "").trim();
  return {
    ok: false,
    message: message.split("\n")[0] || "XML 解析失败",
    line: position ? Number(position[1]) : undefined,
    column: position ? Number(position[2]) : undefined,
  };
}

export function escapeXmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeXmlAttribute(text: string): string {
  return escapeXmlText(text).replace(/"/g, "&quot;");
}

export interface XmlFormatOptions {
  /** 缩进空格数；0 表示用 Tab */
  indent: number;
  /** 空元素输出成 <tag /> */
  selfCloseEmpty: boolean;
}

export const DEFAULT_XML_FORMAT_OPTIONS: XmlFormatOptions = { indent: 2, selfCloseEmpty: true };

function isWhitespaceOnly(node: Node): boolean {
  return node.nodeType === 3 && !(node.nodeValue ?? "").trim();
}

/** 提取源文本里的 XML 声明（DOM 树里没有这个节点，格式化后要手动补回）。 */
function extractDeclaration(text: string): string | null {
  const match = text.trimStart().match(/^<\?xml[^?]*\?>/i);
  return match ? match[0] : null;
}

function serializeNode(node: Node, depth: number, pad: string, options: XmlFormatOptions): string[] {
  const prefix = pad.repeat(depth);

  if (node.nodeType === 8) return [`${prefix}<!--${node.nodeValue ?? ""}-->`];
  if (node.nodeType === 4) return [`${prefix}<![CDATA[${node.nodeValue ?? ""}]]>`];
  if (node.nodeType === 7) {
    const instruction = node as ProcessingInstruction;
    return [`${prefix}<?${instruction.target} ${instruction.data}?>`];
  }
  if (node.nodeType === 3) {
    const value = (node.nodeValue ?? "").trim();
    return value ? [`${prefix}${escapeXmlText(value)}`] : [];
  }
  if (node.nodeType !== 1) return [];

  const element = node as Element;
  const attributes = [...element.attributes]
    .map((attribute) => `${attribute.name}="${escapeXmlAttribute(attribute.value)}"`)
    .join(" ");
  const openTag = `<${element.nodeName}${attributes ? ` ${attributes}` : ""}`;
  const children = [...element.childNodes].filter((child) => !isWhitespaceOnly(child));

  if (children.length === 0) {
    return options.selfCloseEmpty ? [`${prefix}${openTag} />`] : [`${prefix}${openTag}></${element.nodeName}>`];
  }
  // 只有一个文本子节点时保持单行，避免把 <name>张三</name> 拆成三行
  if (children.length === 1 && children[0].nodeType === 3) {
    const value = escapeXmlText((children[0].nodeValue ?? "").trim());
    return [`${prefix}${openTag}>${value}</${element.nodeName}>`];
  }

  const lines = [`${prefix}${openTag}>`];
  for (const child of children) lines.push(...serializeNode(child, depth + 1, pad, options));
  lines.push(`${prefix}</${element.nodeName}>`);
  return lines;
}

export type XmlOutcome = { ok: true; text: string } | ({ ok: false } & XmlFailure);

/** 格式化：重新缩进输出，注释、CDATA、处理指令与 XML 声明都会保留。 */
export function formatXml(text: string, options: XmlFormatOptions = DEFAULT_XML_FORMAT_OPTIONS): XmlOutcome {
  const parsed = parseXml(text);
  if (!parsed.ok) return parsed;

  const pad = options.indent <= 0 ? "\t" : " ".repeat(options.indent);
  const lines: string[] = [];
  const declaration = extractDeclaration(text);
  if (declaration) lines.push(declaration);
  for (const node of [...parsed.doc.childNodes].filter((child) => !isWhitespaceOnly(child))) {
    lines.push(...serializeNode(node, 0, pad, options));
  }
  return { ok: true, text: `${lines.join("\n")}\n` };
}

/** 压缩：去掉元素之间的空白文本节点，文本节点内部的空格保留（可能有意义）。 */
export function minifyXml(text: string): XmlOutcome {
  const parsed = parseXml(text);
  if (!parsed.ok) return parsed;

  const walk = (node: Node): string => {
    if (node.nodeType === 8) return `<!--${node.nodeValue ?? ""}-->`;
    if (node.nodeType === 4) return `<![CDATA[${node.nodeValue ?? ""}]]>`;
    if (node.nodeType === 7) {
      const instruction = node as ProcessingInstruction;
      return `<?${instruction.target} ${instruction.data}?>`;
    }
    if (node.nodeType === 3) {
      const value = node.nodeValue ?? "";
      return value.trim() ? escapeXmlText(value.trim()) : "";
    }
    if (node.nodeType !== 1) return "";

    const element = node as Element;
    const attributes = [...element.attributes]
      .map((attribute) => `${attribute.name}="${escapeXmlAttribute(attribute.value)}"`)
      .join(" ");
    const open = `<${element.nodeName}${attributes ? ` ${attributes}` : ""}`;
    const inner = [...element.childNodes].map(walk).join("");
    return inner ? `${open}>${inner}</${element.nodeName}>` : `${open}/>`;
  };

  const declaration = extractDeclaration(text) ?? "";
  const body = [...parsed.doc.childNodes].map(walk).join("");
  return { ok: true, text: `${declaration}${body}` };
}

// ---------------------------------------------------------------- XML ↔ JSON

export interface XmlJsonOptions {
  /** 属性名前缀 */
  attributePrefix: string;
  /** 混合内容里文本的键名 */
  textKey: string;
  /** 把 "true"/"false"/数字文本还原成对应的 JSON 类型 */
  coerceScalars: boolean;
}

export const DEFAULT_XML_JSON_OPTIONS: XmlJsonOptions = {
  attributePrefix: "@",
  textKey: "#text",
  coerceScalars: false,
};

function coerce(value: string, enabled: boolean): unknown {
  if (!enabled) return value;
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
  if (/^-?\d*\.\d+$/.test(value)) return Number(value);
  return value;
}

function elementToValue(element: Element, options: XmlJsonOptions): unknown {
  const attributes = [...element.attributes];
  const children = [...element.childNodes].filter(
    (child) => (child.nodeType === 1 || child.nodeType === 4 || child.nodeType === 3) && !isWhitespaceOnly(child),
  );
  const elementChildren = children.filter((child) => child.nodeType === 1) as Element[];
  const textParts = children
    .filter((child) => child.nodeType !== 1)
    .map((child) => (child.nodeValue ?? "").trim())
    .filter(Boolean);

  // 纯文本且无属性 → 直接用标量，避免出现一层 { "#text": "..." } 的包装
  if (elementChildren.length === 0 && attributes.length === 0) {
    return textParts.length > 0 ? coerce(textParts.join(" "), options.coerceScalars) : "";
  }

  const result: Record<string, unknown> = {};
  for (const attribute of attributes) {
    result[`${options.attributePrefix}${attribute.name}`] = coerce(attribute.value, options.coerceScalars);
  }
  if (textParts.length > 0) result[options.textKey] = coerce(textParts.join(" "), options.coerceScalars);

  for (const child of elementChildren) {
    const value = elementToValue(child, options);
    const key = child.nodeName;
    if (key in result) {
      const existing = result[key];
      // 同名兄弟元素合并成数组（第一次遇到重复时把已有值升格为数组）
      if (Array.isArray(existing)) existing.push(value);
      else result[key] = [existing, value];
    } else {
      result[key] = value;
    }
  }
  return result;
}

export type JsonOutcome = { ok: true; value: unknown } | ({ ok: false } & XmlFailure);

export function xmlToJsonValue(text: string, options: XmlJsonOptions = DEFAULT_XML_JSON_OPTIONS): JsonOutcome {
  const parsed = parseXml(text);
  if (!parsed.ok) return parsed;
  const root = parsed.doc.documentElement;
  if (!root) return { ok: false, message: "没有找到根元素" };
  return { ok: true, value: { [root.nodeName]: elementToValue(root, options) } };
}

export function xmlToJson(text: string, options: XmlJsonOptions, indent = 2): XmlOutcome {
  const result = xmlToJsonValue(text, options);
  if (!result.ok) return result;
  return { ok: true, text: `${JSON.stringify(result.value, null, indent)}\n` };
}

/** XML 元素名不能含空格、不能以数字开头，转换时统一净化并记录改动。 */
export function sanitizeTagName(name: string, changed: Set<string>): string {
  let safe = name.replace(/[^A-Za-z0-9_.:-]/g, "_");
  if (!safe || /^[^A-Za-z_]/.test(safe)) safe = `_${safe}`;
  if (safe !== name) changed.add(`${name} → ${safe}`);
  return safe;
}

export interface JsonToXmlOptions extends XmlJsonOptions {
  /** 顶层只有一个键时用该键作根元素，否则用这个名字包一层 */
  rootName: string;
  indent: number;
  declaration: boolean;
}

export const DEFAULT_JSON_TO_XML_OPTIONS: JsonToXmlOptions = {
  ...DEFAULT_XML_JSON_OPTIONS,
  rootName: "root",
  indent: 2,
  declaration: true,
};

function valueToLines(
  name: string,
  value: unknown,
  depth: number,
  pad: string,
  options: JsonToXmlOptions,
  changed: Set<string>,
): string[] {
  const tag = sanitizeTagName(name, changed);
  const prefix = pad.repeat(depth);

  if (Array.isArray(value)) {
    // 数组 → 同名元素重复出现，与 XML → JSON 的合并规则互为逆操作
    return value.flatMap((item) => valueToLines(name, item, depth, pad, options, changed));
  }
  if (value === null || value === undefined) return [`${prefix}<${tag} />`];
  if (typeof value !== "object") {
    return [`${prefix}<${tag}>${escapeXmlText(String(value))}</${tag}>`];
  }

  const entries = Object.entries(value as Record<string, unknown>);
  const attributes = entries
    .filter(([key]) => key.startsWith(options.attributePrefix) && key !== options.textKey)
    .map(
      ([key, item]) =>
        `${sanitizeTagName(key.slice(options.attributePrefix.length), changed)}="${escapeXmlAttribute(String(item ?? ""))}"`,
    )
    .join(" ");
  const textValue = entries.find(([key]) => key === options.textKey)?.[1];
  const childEntries = entries.filter(([key]) => !key.startsWith(options.attributePrefix) && key !== options.textKey);

  const openTag = `<${tag}${attributes ? ` ${attributes}` : ""}`;
  if (childEntries.length === 0) {
    if (textValue === undefined) return [`${prefix}${openTag} />`];
    return [`${prefix}${openTag}>${escapeXmlText(String(textValue))}</${tag}>`];
  }

  const lines = [`${prefix}${openTag}>`];
  if (textValue !== undefined) lines.push(`${pad.repeat(depth + 1)}${escapeXmlText(String(textValue))}`);
  for (const [key, item] of childEntries) lines.push(...valueToLines(key, item, depth + 1, pad, options, changed));
  lines.push(`${prefix}</${tag}>`);
  return lines;
}

export interface JsonToXmlResult {
  text: string;
  /** 被净化过的键名，用于提示用户 */
  renamed: string[];
}

export type JsonToXmlOutcome = ({ ok: true } & JsonToXmlResult) | ({ ok: false } & XmlFailure);

export function jsonToXml(json: string, options: JsonToXmlOptions = DEFAULT_JSON_TO_XML_OPTIONS): JsonToXmlOutcome {
  if (!json.trim()) return { ok: false, message: "请输入 JSON 内容" };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "JSON 解析失败" };
  }
  return { ok: true, ...buildXml(value, options) };
}

/** 与 jsonToXml 相同，但额外返回被净化的键名清单。 */
export function buildXml(value: unknown, options: JsonToXmlOptions): JsonToXmlResult {
  const pad = options.indent <= 0 ? "\t" : " ".repeat(options.indent);
  const changed = new Set<string>();
  const lines: string[] = [];
  if (options.declaration) lines.push('<?xml version="1.0" encoding="UTF-8"?>');

  if (Array.isArray(value)) {
    // 顶层数组不能直接展开，否则会产生多个根元素（非法 XML），统一包一层并用 <item> 承载
    lines.push(...valueToLines(options.rootName, { item: value }, 0, pad, options, changed));
  } else {
    const entries = value !== null && typeof value === "object" ? Object.entries(value as Record<string, unknown>) : [];
    // 顶层只有一个键时用它作根元素，这样 XML → JSON → XML 能原样还原
    if (entries.length === 1 && !entries[0][0].startsWith(options.attributePrefix)) {
      lines.push(...valueToLines(entries[0][0], entries[0][1], 0, pad, options, changed));
    } else {
      lines.push(...valueToLines(options.rootName, value, 0, pad, options, changed));
    }
  }
  return { text: `${lines.join("\n")}\n`, renamed: [...changed] };
}

export const XML_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<order id="1024" status="paid"><customer><name>张三</name><phone>13800000000</phone></customer><items><item sku="A-1" qty="2">键盘</item><item sku="B-7" qty="1">鼠标</item></items><!-- 备注 --><remark>请尽快发货</remark></order>`;

export const JSON_SAMPLE = `{
  "order": {
    "@id": "1024",
    "customer": { "name": "张三", "phone": "13800000000" },
    "items": {
      "item": [
        { "@sku": "A-1", "@qty": "2", "#text": "键盘" },
        { "@sku": "B-7", "@qty": "1", "#text": "鼠标" }
      ]
    }
  }
}`;
