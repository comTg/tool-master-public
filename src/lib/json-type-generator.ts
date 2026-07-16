export interface JsonTypeGeneratorOptions {
  rootName: string;
  exportDeclarations: boolean;
}

interface GeneratorState {
  definitions: string[];
  usedNames: Set<string>;
  exportPrefix: string;
}

function toPascalCase(value: string): string {
  const words = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").match(/[A-Za-z0-9]+/g) ?? [];
  const name = words.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join("");
  return /^[A-Za-z_$]/.test(name) ? name : "Root";
}

function propertyName(value: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(value) ? value : JSON.stringify(value);
}

function uniqueName(state: GeneratorState, suggestedName: string): string {
  const base = toPascalCase(suggestedName);
  let name = base;
  let suffix = 2;
  while (state.usedNames.has(name)) {
    name = `${base}${suffix}`;
    suffix += 1;
  }
  state.usedNames.add(name);
  return name;
}

function primitiveType(value: unknown): string | null {
  if (value === null) return "null";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return null;
}

function union(types: string[]): string {
  const uniqueTypes = [...new Set(types)];
  return uniqueTypes.length === 1 ? uniqueTypes[0] : uniqueTypes.join(" | ");
}

function inferType(values: unknown[], suggestedName: string, state: GeneratorState): string {
  const concrete = values.filter((value) => value !== null);
  const hasNull = concrete.length !== values.length;
  if (concrete.length === 0) return "null";

  const types: string[] = [];
  const objects = concrete.filter((value) => typeof value === "object" && !Array.isArray(value)) as Record<
    string,
    unknown
  >[];
  const arrays = concrete.filter(Array.isArray) as unknown[][];
  const primitiveValues = concrete.filter((value) => typeof value !== "object");
  if (objects.length > 0) types.push(createDefinition(objects, suggestedName, state));
  if (arrays.length > 0) {
    const entries = arrays.flat();
    types.push(entries.length === 0 ? "unknown[]" : `${inferType(entries, `${suggestedName}Item`, state)}[]`);
  }
  for (const value of primitiveValues) {
    const type = primitiveType(value);
    if (type) types.push(type);
  }
  if (hasNull) types.push("null");
  return union(types);
}

function createDefinition(samples: Record<string, unknown>[], suggestedName: string, state: GeneratorState): string {
  const name = uniqueName(state, suggestedName);
  const fields = new Map<string, unknown[]>();
  for (const sample of samples) {
    for (const [key, value] of Object.entries(sample)) {
      const values = fields.get(key) ?? [];
      values.push(value);
      fields.set(key, values);
    }
  }
  const body = [...fields.entries()]
    .map(([key, values]) => {
      const optional = values.length < samples.length ? "?" : "";
      return `  ${propertyName(key)}${optional}: ${inferType(values, `${name}${toPascalCase(key)}`, state)};`;
    })
    .join("\n");
  state.definitions.push(`${state.exportPrefix}interface ${name} {\n${body}\n}`);
  return name;
}

/**
 * 由 JSON 推导 TypeScript 声明。对象数组会合并同名字段，未出现在每条记录中的字段标记为可选；
 * JSON 不携带时间、枚举等语义，因此字符串统一保守地输出为 string。
 */
export function generateTypescriptFromJson(source: string, options: JsonTypeGeneratorOptions): string {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error("JSON 格式无效，请检查逗号、引号和括号");
  }
  const rootName = toPascalCase(options.rootName.trim() || "Root");
  const state: GeneratorState = {
    definitions: [],
    usedNames: new Set([rootName]),
    exportPrefix: options.exportDeclarations ? "export " : "",
  };
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const fields = Object.entries(value as Record<string, unknown>)
      .map(
        ([key, fieldValue]) =>
          `  ${propertyName(key)}: ${inferType([fieldValue], `${rootName}${toPascalCase(key)}`, state)};`,
      )
      .join("\n");
    return [`${state.exportPrefix}interface ${rootName} {\n${fields}\n}`, ...state.definitions].join("\n\n");
  }
  const type = inferType([value], rootName, state);
  return [`${state.exportPrefix}type ${rootName} = ${type};`, ...state.definitions].join("\n\n");
}
