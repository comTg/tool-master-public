import { concat } from "../pdfobj";
import {
  type Node,
  bits,
  bool,
  int,
  intOfNode,
  nil,
  octets,
  oid,
  oidOf,
  parse,
  seq,
  set,
  stringBytes,
  textOfNode,
  time,
  timeOf,
  tlv,
  utf8,
} from "./der";

const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  tstInfo: "1.2.840.113549.1.9.16.1.4",
  rsa: "1.2.840.113549.1.1.1",
  rsaPss: "1.2.840.113549.1.1.10",
  sha256Rsa: "1.2.840.113549.1.1.11",
  ecPublicKey: "1.2.840.10045.2.1",
  cn: "2.5.4.3",
  o: "2.5.4.10",
  email: "1.2.840.113549.1.9.1",
};

const HASH: Record<string, string> = {
  "1.3.14.3.2.26": "SHA-1",
  "2.16.840.1.101.3.4.2.1": "SHA-256",
  "2.16.840.1.101.3.4.2.2": "SHA-384",
  "2.16.840.1.101.3.4.2.3": "SHA-512",
};
/** 签名算法 OID 里自带摘要时以它为准 */
const SIG_HASH: Record<string, string> = {
  "1.2.840.113549.1.1.5": "SHA-1",
  "1.2.840.113549.1.1.11": "SHA-256",
  "1.2.840.113549.1.1.12": "SHA-384",
  "1.2.840.113549.1.1.13": "SHA-512",
  "1.2.840.10045.4.1": "SHA-1",
  "1.2.840.10045.4.3.2": "SHA-256",
  "1.2.840.10045.4.3.3": "SHA-384",
  "1.2.840.10045.4.3.4": "SHA-512",
};
const CURVES: Record<string, [string, number]> = {
  "1.2.840.10045.3.1.7": ["P-256", 32],
  "1.3.132.0.34": ["P-384", 48],
  "1.3.132.0.35": ["P-521", 66],
};

export function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("当前环境没有 WebCrypto，数字签章需要在 https 或 localhost 下使用");
  return s;
}

export const digest = async (hash: string, data: Uint8Array) =>
  new Uint8Array(await subtle().digest(hash, data as BufferSource));

// ---------------------------------------------------------------- 证书

export interface Cert {
  der: Uint8Array;
  /** issuer / subject / serial 保留原编码 */
  issuer: Uint8Array;
  subject: Uint8Array;
  serial: Uint8Array;
  spki: Uint8Array;
  name: string;
  org?: string;
  email?: string;
  notAfter?: Date;
  ski?: Uint8Array;
}

function nameAttrs(n: Node): Map<string, string> {
  const out = new Map<string, string>();
  for (const rdn of n.kids)
    for (const a of rdn.kids) if (a.kids.length === 2) out.set(oidOf(a.kids[0]), textOfNode(a.kids[1]));
  return out;
}

export function parseCert(der: Uint8Array): Cert {
  const tbs = parse(der).kids[0].kids;
  const base = tbs[0].tag === 0xa0 ? 1 : 0;
  const [serial, , issuer, validity, subject, spki] = tbs.slice(base);
  const who = nameAttrs(subject);
  let ski: Uint8Array | undefined;
  for (const e of tbs.find((n) => n.tag === 0xa3)?.kids[0]?.kids ?? []) {
    if (oidOf(e.kids[0]) === "2.5.29.14") ski = parse(e.kids.at(-1)!.body).body;
  }
  return {
    der,
    issuer: issuer.raw,
    subject: subject.raw,
    serial: serial.raw,
    spki: spki.raw,
    ski,
    name: who.get(OID.cn) ?? who.get(OID.o) ?? who.get(OID.email) ?? "（无名称）",
    org: who.get(OID.o),
    email: who.get(OID.email),
    notAfter: timeOf(validity.kids[1]),
  };
}

export const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
export const selfSigned = (c: Cert) => same(c.issuer, c.subject);

const rdn = (id: string, v: string) => set(seq(oid(id), utf8(v)));

/** 自签名证书。keyUsage = digitalSignature | nonRepudiation */
export async function selfSignedCert(
  keys: CryptoKeyPair,
  who: { name: string; org?: string; email?: string },
  from: Date,
  to: Date,
): Promise<Uint8Array> {
  const spki = new Uint8Array(await subtle().exportKey("spki", keys.publicKey));
  const name = seq(
    rdn(OID.cn, who.name),
    ...(who.org ? [rdn(OID.o, who.org)] : []),
    ...(who.email ? [set(seq(oid(OID.email), tlv(0x16, new TextEncoder().encode(who.email))))] : []),
  );
  const alg = seq(oid(OID.sha256Rsa), nil());
  const serial = crypto.getRandomValues(new Uint8Array(16));
  serial[0] = (serial[0] & 0x7f) | 0x40;
  const ski = await digest("SHA-1", parse(spki).kids[1].body.subarray(1));
  const ext = (id: string, critical: boolean, value: Uint8Array) =>
    seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
  const tbs = seq(
    tlv(0xa0, int(2)),
    int(serial),
    alg,
    name,
    seq(time(from), time(to)),
    name,
    spki,
    tlv(
      0xa3,
      seq(
        ext("2.5.29.19", true, seq()),
        ext("2.5.29.15", true, bits(Uint8Array.of(0xc0), 6)),
        ext("2.5.29.14", false, octets(ski)),
      ),
    ),
  );
  const sig = new Uint8Array(await subtle().sign("RSASSA-PKCS1-v1_5", keys.privateKey, tbs as BufferSource));
  return seq(tbs, alg, bits(sig));
}

// ---------------------------------------------------------------- 生成

export interface Signer {
  key: CryptoKey;
  cert: Uint8Array;
  chain: Uint8Array[];
}

/** detached SignedData，SHA-256 + RSA。content 是 ByteRange 覆盖的字节 */
export async function signDetached(signer: Signer, content: Uint8Array, at: Date): Promise<Uint8Array> {
  const cert = parseCert(signer.cert);
  const sha256 = seq(oid("2.16.840.1.101.3.4.2.1"), nil());
  const attr = (id: string, v: Uint8Array) => seq(oid(id), set(v));
  const attrs = set(
    attr(OID.contentType, oid(OID.data)),
    attr(OID.signingTime, time(at)),
    attr(OID.messageDigest, octets(await digest("SHA-256", content))),
    // ESSCertIDv2 的摘要算法默认 SHA-256，DER 里省略
    attr(OID.signingCertificateV2, seq(seq(seq(octets(await digest("SHA-256", signer.cert)))))),
  );
  const sig = new Uint8Array(await subtle().sign("RSASSA-PKCS1-v1_5", signer.key, attrs as BufferSource));
  const tagged = attrs.slice();
  tagged[0] = 0xa0;
  const info = seq(int(1), seq(cert.issuer, cert.serial), sha256, tagged, seq(oid(OID.rsa), nil()), octets(sig));
  return seq(
    oid(OID.signedData),
    tlv(0xa0, seq(int(1), set(sha256), seq(oid(OID.data)), tlv(0xa0, signer.cert, ...signer.chain), set(info))),
  );
}

// ---------------------------------------------------------------- 校验

export interface Verified {
  valid: boolean;
  cert?: Cert;
  time?: Date;
}

async function verifyRaw(cert: Cert, sigAlg: Node, hash: string, sig: Uint8Array, data: Uint8Array): Promise<boolean> {
  const id = oidOf(sigAlg.kids[0]);
  const spkiAlg = parse(cert.spki).kids[0];
  let algorithm: RsaHashedImportParams | EcKeyImportParams;
  let params: AlgorithmIdentifier | RsaPssParams | EcdsaParams;
  if (oidOf(spkiAlg.kids[0]) === OID.ecPublicKey) {
    const curve = CURVES[oidOf(spkiAlg.kids[1])];
    if (!curve) return false;
    algorithm = { name: "ECDSA", namedCurve: curve[0] };
    params = { name: "ECDSA", hash };
    // DER 的 (r, s) → WebCrypto 要的定长拼接
    const size = curve[1];
    const fixed = (n: Node) => {
      const v = n.body.subarray(Math.max(0, n.body.length - size));
      const out = new Uint8Array(size);
      out.set(v, size - v.length);
      return out;
    };
    const [r, s] = parse(sig).kids;
    sig = concat([fixed(r), fixed(s)]);
  } else if (id === OID.rsaPss) {
    const fields = sigAlg.kids[1]?.kids ?? [];
    const pick = (tag: number) => fields.find((n) => n.tag === tag)?.kids[0];
    const h = pick(0xa0);
    const pssHash = h ? (HASH[oidOf(h.kids[0])] ?? hash) : "SHA-1";
    const salt = pick(0xa2);
    algorithm = { name: "RSA-PSS", hash: pssHash };
    params = { name: "RSA-PSS", saltLength: salt ? intOfNode(salt) : 20 };
  } else {
    algorithm = { name: "RSASSA-PKCS1-v1_5", hash };
    params = "RSASSA-PKCS1-v1_5";
  }
  const key = await subtle().importKey("spki", cert.spki as BufferSource, algorithm, false, ["verify"]);
  return subtle().verify(params, key, sig as BufferSource, data as BufferSource);
}

/**
 * 校验 PDF 里的 CMS。只验证完整性与签名本身，不验证证书链、吊销和时间戳。
 * content 是 ByteRange 覆盖的字节。
 */
export async function verifyCms(der: Uint8Array, content: Uint8Array): Promise<Verified> {
  const out: Verified = { valid: false };
  try {
    const sd = parse(der).kids[1].kids[0].kids;
    const encap = sd[2].kids;
    const certs = (sd.find((n) => n.tag === 0xa0)?.kids ?? [])
      .filter((n) => n.tag === 0x30)
      .map((n) => parseCert(n.raw));
    const info = sd.at(-1)!.kids[0].kids;
    const [, sid, digestAlg] = info;
    let i = 3;
    const signed = info[i].tag === 0xa0 ? info[i++] : undefined;
    const sigAlg = info[i++];
    const sig = stringBytes(info[i]);
    const cert =
      certs.find((c) =>
        sid.tag === 0x30
          ? same(c.issuer, sid.kids[0].raw) && same(c.serial, sid.kids[1].raw)
          : !!c.ski && same(c.ski, stringBytes(sid)),
      ) ?? certs[0];
    if (!cert) return out;
    out.cert = cert;
    const attrs = new Map((signed?.kids ?? []).map((a) => [oidOf(a.kids[0]), a.kids[1].kids[0]]));
    const t = attrs.get(OID.signingTime);
    out.time = t && timeOf(t);

    const hash = HASH[oidOf(digestAlg.kids[0])];
    if (!hash) return out;
    const inner = encap[1] ? stringBytes(encap[1].kids[0]) : undefined;
    if (inner) {
      if (oidOf(encap[0]) === OID.tstInfo) {
        // 文档时间戳：摘要写在 TSTInfo.messageImprint 里
        const tst = parse(inner).kids;
        const imprint = tst[2].kids;
        const h = HASH[oidOf(imprint[0].kids[0])];
        if (!h || !same(stringBytes(imprint[1]), await digest(h, content))) return out;
        out.time = timeOf(tst[4]);
      } else if (!same(inner, await digest("SHA-1", content))) return out; // adbe.pkcs7.sha1
      content = inner;
    }
    let data = content;
    if (signed) {
      const md = attrs.get(OID.messageDigest);
      if (!md || !same(stringBytes(md), await digest(hash, content))) return out;
      data = signed.raw.slice();
      data[0] = 0x31;
    }
    out.valid = await verifyRaw(cert, sigAlg, SIG_HASH[oidOf(sigAlg.kids[0])] ?? hash, sig, data);
  } catch {
    // 结构异常按无效处理
  }
  return out;
}
