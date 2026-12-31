import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { type PDFDict, PDFName, type PDFString } from "@cantoo/pdf-lib";
import { Store } from "../../src/lib/pdf-editor/engine/store";

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = [...Array(256).keys()];
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  let a = 0,
    b = 0;
  return Buffer.from(
    data.map((c) => {
      a = (a + 1) & 255;
      b = (b + s[a]) & 255;
      [s[a], s[b]] = [s[b], s[a]];
      return c ^ s[(s[a] + s[b]) & 255];
    }),
  );
}
const md5 = (...b: Buffer[]) => createHash("md5").update(Buffer.concat(b)).digest();

/** 手工拼一份 RC4-40、空打开密码、信息字典用字面字符串的 PDF（现成库多写成十六进制串，测不到这条路径） */
function encrypted(title: string, subject: string): Uint8Array {
  const pad = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
  const id = Buffer.from("0123456789abcdef"),
    P = -4,
    p = Buffer.alloc(4);
  p.writeInt32LE(P);
  const O = rc4(md5(pad).subarray(0, 5), pad),
    key = md5(pad, O, p, id).subarray(0, 5),
    U = rc4(key, pad);
  const seal = (n: number, b: Buffer) => rc4(md5(key, Buffer.from([n, 0, 0, 0, 0])).subarray(0, 10), b);
  const lit = (b: Buffer) =>
    Buffer.from(
      `(${b
        .toString("latin1")
        .replace(/[\\()]/g, "\\$&")
        .replace(/\r/g, "\\r")})`,
      "latin1",
    );
  const utf16 = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(title, "utf16le").swap16()]);
  const objs = [
    Buffer.from("<</Type/Catalog/Pages 2 0 R>>"),
    Buffer.from("<</Type/Pages/Count 1/Kids[3 0 R]>>"),
    Buffer.from("<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>"),
    Buffer.concat([
      Buffer.from("<</Title "),
      lit(seal(4, utf16)),
      Buffer.from("/Subject "),
      lit(seal(4, Buffer.from(subject))),
      Buffer.from(">>"),
    ]),
  ];
  const parts = [Buffer.from("%PDF-1.4\n")],
    at: number[] = [];
  let len = parts[0].length;
  objs.forEach((o, i) => {
    at.push(len);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]);
    parts.push(b);
    len += b.length;
  });
  const hex = id.toString("hex");
  parts.push(
    Buffer.from(
      `xref\n0 5\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 5/Root 1 0 R/Info 4 0 R/ID[<${hex}><${hex}>]/Encrypt<</Filter/Standard/V 1/R 2/P ${P}/O<${O.toString("hex")}>/U<${U.toString("hex")}>>>>>\nstartxref\n${len}\n%%EOF`,
    ),
  );
  return new Uint8Array(Buffer.concat(parts));
}

test("加密文件里的字面字符串：反斜杠、落单括号、回车都不丢，导出后结构完好", async () => {
  const title = "标题（一）\\ ( 未闭合 \r 尾",
    subject = "a) b\\ (c";
  const read = (s: Store) => {
    const d = s.ctx.lookup(s.ctx.trailerInfo.Info) as PDFDict;
    return ["Title", "Subject"].map((k) => (d.get(PDFName.of(k)) as PDFString).decodeText());
  };
  const s = await Store.open(encrypted(title, subject));
  assert.deepEqual(read(s), [title, subject]);
  const again = await Store.open(s.export());
  assert.deepEqual(read(again), [title, subject]);
  assert.equal(again.pageRefs.length, 1);
});
