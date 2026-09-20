// WebCrypto 密钥对工具：只负责生成、PEM 编解码、RSA-OAEP 加解密和 ECDSA 签名验签。

export type KeyAlgorithm = "RSA-OAEP" | "ECDSA"

function pemEncode(bytes: ArrayBuffer, label: "PUBLIC KEY" | "PRIVATE KEY"): string {
  const raw = btoa(String.fromCharCode(...new Uint8Array(bytes)))
  const lines = raw.match(/.{1,64}/g)?.join("\n") ?? ""
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`
}

function pemDecode(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----BEGIN (?:PUBLIC|PRIVATE) KEY-----/g, "")
    .replace(/-----END (?:PUBLIC|PRIVATE) KEY-----/g, "")
    .replace(/\s/g, "")
  if (!base64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error("PEM 格式无效")
  try {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes.buffer
  } catch {
    throw new Error("PEM Base64 内容无效")
  }
}

function publicAlgorithm(type: KeyAlgorithm): RsaHashedImportParams | EcKeyImportParams {
  return type === "RSA-OAEP"
    ? { name: "RSA-OAEP", hash: "SHA-256" }
    : { name: "ECDSA", namedCurve: "P-256" }
}

/** 生成可导出 PEM 的 RSA-OAEP 2048 或 ECDSA P-256 密钥对。 */
export function generateKeyPair(type: KeyAlgorithm): Promise<CryptoKeyPair> {
  if (type === "RSA-OAEP") {
    return crypto.subtle.generateKey(
      { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["encrypt", "decrypt"],
    ) as Promise<CryptoKeyPair>
  }
  return crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  ) as Promise<CryptoKeyPair>
}

export async function exportPublicKeyPem(key: CryptoKey): Promise<string> {
  return pemEncode(await crypto.subtle.exportKey("spki", key), "PUBLIC KEY")
}

export async function exportPrivateKeyPem(key: CryptoKey): Promise<string> {
  return pemEncode(await crypto.subtle.exportKey("pkcs8", key), "PRIVATE KEY")
}

export async function importPublicKeyPem(pem: string, type: KeyAlgorithm): Promise<CryptoKey> {
  return crypto.subtle.importKey("spki", pemDecode(pem), publicAlgorithm(type), true, type === "RSA-OAEP" ? ["encrypt"] : ["verify"])
}

export async function importPrivateKeyPem(pem: string, type: KeyAlgorithm): Promise<CryptoKey> {
  return crypto.subtle.importKey("pkcs8", pemDecode(pem), publicAlgorithm(type), true, type === "RSA-OAEP" ? ["decrypt"] : ["sign"])
}

export async function encryptWithPublicKey(publicKey: CryptoKey, text: string): Promise<ArrayBuffer> {
  return crypto.subtle.encrypt({ name: "RSA-OAEP" }, publicKey, new TextEncoder().encode(text))
}

export async function decryptWithPrivateKey(privateKey: CryptoKey, bytes: ArrayBuffer): Promise<string> {
  const plain = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, privateKey, bytes)
  return new TextDecoder().decode(plain)
}

export async function signWithPrivateKey(privateKey: CryptoKey, text: string): Promise<ArrayBuffer> {
  return crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(text))
}

export async function verifyWithPublicKey(
  publicKey: CryptoKey,
  text: string,
  signature: ArrayBuffer,
): Promise<boolean> {
  return crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    signature,
    new TextEncoder().encode(text),
  )
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
}

export function base64ToArrayBuffer(value: string): ArrayBuffer {
  const binary = atob(value.replace(/\s/g, ""))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}
