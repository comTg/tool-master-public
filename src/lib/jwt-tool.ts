// JWT 解析与校验：与框架无关的纯逻辑，全部在浏览器本地完成，token 与密钥不出本机。
// 解码 header/payload、解析标准声明（exp/iat/nbf）、并支持 HMAC(HS256/384/512) 本地验签。

function base64UrlToBytes(input: string): Uint8Array {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/")
  const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, "=")
  const bin = atob(padded)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function base64UrlToString(input: string): string {
  return new TextDecoder().decode(base64UrlToBytes(input))
}

export interface DecodedJwt {
  ok: boolean
  error?: string
  header?: Record<string, unknown>
  payload?: Record<string, unknown>
  headerText?: string // 美化后的 JSON 字符串
  payloadText?: string
  signature?: string // base64url 原文
  signingInput?: string // `${header}.${payload}`，验签用
  alg?: string
}

/** 解码 JWT。不校验签名，仅解析结构与内容。 */
export function decodeJwt(token: string): DecodedJwt {
  const trimmed = token.trim()
  if (!trimmed) return { ok: false, error: "请输入 JWT" }

  const parts = trimmed.split(".")
  if (parts.length !== 3) {
    return { ok: false, error: `JWT 应由 3 段以 . 分隔，当前为 ${parts.length} 段` }
  }
  const [h, p, s] = parts

  let header: Record<string, unknown>
  let payload: Record<string, unknown>
  try {
    header = JSON.parse(base64UrlToString(h))
  } catch {
    return { ok: false, error: "Header 不是合法的 Base64Url JSON" }
  }
  try {
    payload = JSON.parse(base64UrlToString(p))
  } catch {
    return { ok: false, error: "Payload 不是合法的 Base64Url JSON" }
  }

  return {
    ok: true,
    header,
    payload,
    headerText: JSON.stringify(header, null, 2),
    payloadText: JSON.stringify(payload, null, 2),
    signature: s,
    signingInput: `${h}.${p}`,
    alg: typeof header.alg === "string" ? header.alg : undefined,
  }
}

export interface ClaimInfo {
  key: string
  label: string
  raw: unknown
  time?: string // 格式化后的本地时间
  status?: "ok" | "warn" | "error"
  note?: string
}

const TIME_CLAIMS: Record<string, string> = {
  exp: "过期时间",
  iat: "签发时间",
  nbf: "生效时间",
}

const REGISTERED: Record<string, string> = {
  iss: "签发者",
  sub: "主题",
  aud: "受众",
  jti: "JWT ID",
}

function fmtTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString("zh-CN", { hour12: false })
}

function fmtRelative(deltaSec: number): string {
  const abs = Math.abs(deltaSec)
  const unit =
    abs < 60
      ? [abs, "秒"]
      : abs < 3600
        ? [Math.floor(abs / 60), "分钟"]
        : abs < 86400
          ? [Math.floor(abs / 3600), "小时"]
          : [Math.floor(abs / 86400), "天"]
  return deltaSec >= 0 ? `${unit[0]} ${unit[1]}后` : `${unit[0]} ${unit[1]}前`
}

/** 解析标准声明，标注过期/未生效等状态。nowMs 便于测试注入。 */
export function analyzeClaims(payload: Record<string, unknown>, nowMs = Date.now()): ClaimInfo[] {
  const nowSec = Math.floor(nowMs / 1000)
  const infos: ClaimInfo[] = []

  for (const [key, label] of Object.entries(TIME_CLAIMS)) {
    if (typeof payload[key] === "number") {
      const sec = payload[key] as number
      const info: ClaimInfo = { key, label, raw: sec, time: fmtTime(sec) }
      if (key === "exp") {
        info.status = nowSec >= sec ? "error" : "ok"
        info.note = nowSec >= sec ? `已过期（${fmtRelative(sec - nowSec)}）` : `${fmtRelative(sec - nowSec)}过期`
      } else if (key === "nbf") {
        info.status = nowSec < sec ? "warn" : "ok"
        info.note = nowSec < sec ? `尚未生效（${fmtRelative(sec - nowSec)}生效）` : "已生效"
      } else {
        info.note = fmtRelative(sec - nowSec)
      }
      infos.push(info)
    }
  }

  for (const [key, label] of Object.entries(REGISTERED)) {
    if (payload[key] !== undefined) {
      infos.push({ key, label, raw: payload[key] })
    }
  }

  return infos
}

export interface VerifyResult {
  status: "valid" | "invalid" | "unsupported" | "error"
  message: string
}

const HMAC_HASH: Record<string, string> = {
  HS256: "SHA-256",
  HS384: "SHA-384",
  HS512: "SHA-512",
}

/** 本地校验 HMAC 签名（HS256/384/512）。其他算法需公钥，暂标记为不支持。 */
export async function verifySignature(decoded: DecodedJwt, secret: string): Promise<VerifyResult> {
  if (!decoded.ok || !decoded.alg || !decoded.signingInput || decoded.signature === undefined) {
    return { status: "error", message: "请先提供可解析的 JWT" }
  }
  const hash = HMAC_HASH[decoded.alg]
  if (!hash) {
    return {
      status: "unsupported",
      message: `${decoded.alg} 需使用公钥验签，本工具暂只支持 HMAC(HS256/384/512)`,
    }
  }
  if (!secret) {
    return { status: "error", message: "请输入用于验签的密钥（Secret）" }
  }

  try {
    const enc = new TextEncoder()
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash },
      false,
      ["verify"],
    )
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(decoded.signature),
      enc.encode(decoded.signingInput),
    )
    return valid
      ? { status: "valid", message: "签名有效：密钥匹配" }
      : { status: "invalid", message: "签名无效：密钥不匹配或 token 被篡改" }
  } catch (e) {
    return { status: "error", message: (e as Error).message }
  }
}
