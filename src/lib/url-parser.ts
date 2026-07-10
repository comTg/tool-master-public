// URL 解析与重组逻辑。基于浏览器标准 URL API，保留参数的输入顺序和重复参数。

export interface UrlParameter {
  id: string;
  key: string;
  value: string;
}

export interface ParsedUrl {
  protocol: string;
  hostname: string;
  port: string;
  pathname: string;
  hash: string;
  parameters: UrlParameter[];
}

export const EMPTY_PARSED_URL: ParsedUrl = {
  protocol: "https:",
  hostname: "",
  port: "",
  pathname: "/",
  hash: "",
  parameters: [],
};

function parameterId(index: number): string {
  return `param-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 解析绝对 URL。若用户省略协议，会默认按 https:// 解析；仅输入主机名也可直接使用。
 */
export function parseUrl(input: string): ParsedUrl {
  const trimmed = input.trim();
  if (!trimmed) return EMPTY_PARSED_URL;
  const normalized = /^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(normalized);

  return {
    protocol: url.protocol,
    hostname: url.hostname,
    port: url.port,
    pathname: url.pathname || "/",
    hash: url.hash.replace(/^#/, ""),
    parameters: Array.from(url.searchParams.entries()).map(([key, value], index) => ({
      id: parameterId(index),
      key,
      value,
    })),
  };
}

/** 将编辑后的 URL 各部分重新拼接，并对 Query 参数自动完成百分号编码。 */
export function buildUrl(parts: ParsedUrl): string {
  const protocol = parts.protocol.endsWith(":") ? parts.protocol : `${parts.protocol}:`;
  const hostname = parts.hostname.trim();
  if (!hostname) return "";
  const url = new URL(`${protocol}//${hostname}${parts.port ? `:${parts.port}` : ""}`);
  url.pathname = parts.pathname.trim() || "/";
  url.hash = parts.hash.trim();
  for (const parameter of parts.parameters) {
    if (parameter.key) url.searchParams.append(parameter.key, parameter.value);
  }
  return url.toString();
}

export function createUrlParameter(): UrlParameter {
  return { id: parameterId(0), key: "", value: "" };
}
