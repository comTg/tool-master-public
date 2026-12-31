import type { Args, Identity } from "../../protocol";
import { type Signer, parseCert, same, selfSigned, selfSignedCert, subtle } from "./cms";
import { parse } from "./der";

export interface Held {
  info: Identity;
  signer: Signer;
}

const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

function hold(id: string, signer: Signer): Held {
  const c = parseCert(signer.cert);
  return {
    signer,
    info: {
      id,
      name: c.name,
      org: c.org,
      email: c.email,
      expires: c.notAfter?.toISOString() ?? "",
      selfSigned: selfSigned(c),
    },
  };
}

export async function createIdentity(id: string, who: Args<"identityCreate">): Promise<Held> {
  const name = who.name.trim();
  if (!name) throw new Error("请填写姓名");
  // 私钥不可导出：之后只能在本 Worker 里用来签名
  const keys = await subtle().generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1) },
    false,
    ["sign", "verify"],
  );
  const from = new Date(Date.now() - 5 * 60_000);
  const to = new Date(from);
  to.setFullYear(to.getFullYear() + 3);
  const cert = await selfSignedCert(
    keys,
    { name, org: who.org?.trim() || undefined, email: who.email?.trim() || undefined },
    from,
    to,
  );
  return hold(id, { key: keys.privateKey, cert, chain: [] });
}

const binary = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export async function importIdentity(id: string, p12: Uint8Array, password: string): Promise<Held> {
  const mod = await import("node-forge");
  const forge = mod.default ?? mod;
  let store: import("node-forge").pkcs12.Pkcs12Pfx;
  try {
    store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(binary(p12)), false, password);
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/password|MAC/i.test(msg)) throw new Error("证书密码不正确");
    if (/public key|OID is not RSA/i.test(msg)) throw new Error("只支持 RSA 证书");
    throw new Error(`无法读取这个证书文件：${msg}`);
  }
  const { pki, asn1 } = forge;
  const { oids } = pki;
  const bags = (type: string) => store.getBags({ bagType: type })[type] ?? [];
  const keyBag = [...bags(oids.pkcs8ShroudedKeyBag), ...bags(oids.keyBag)].find((b) => b.key);
  if (!keyBag?.key) throw new Error("证书文件里没有可用的私钥（只支持 RSA 证书）");
  const pkcs8 = bytes(asn1.toDer(pki.wrapRsaPrivateKey(pki.privateKeyToAsn1(keyBag.key))).getBytes());
  const key = await subtle().importKey("pkcs8", pkcs8, RSA, false, ["sign"]);

  const certs = bags(oids.certBag).map((b) =>
    bytes(asn1.toDer(b.cert ? pki.certificateToAsn1(b.cert) : b.asn1).getBytes()),
  );
  // 与私钥配对的那张是签名证书，其余作为证书链带上
  const modulus = bytes(
    forge.util.hexToBytes((keyBag.key as import("node-forge").pki.rsa.PrivateKey).n.toString(16).padStart(2, "0")),
  );
  const owns = (der: Uint8Array) => {
    const n = parse(parse(parseCert(der).spki).kids[1].body.subarray(1)).kids[0].body;
    return same(n[0] === 0 ? n.subarray(1) : n, modulus[0] === 0 ? modulus.subarray(1) : modulus);
  };
  const cert = certs.find((c) => {
    try {
      return owns(c);
    } catch {
      return false;
    }
  });
  if (!cert) throw new Error("证书文件里没有与私钥配对的证书");
  return hold(id, { key, cert, chain: certs.filter((c) => c !== cert) });
}
