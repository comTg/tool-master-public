import assert from "node:assert/strict";
import test from "node:test";
import { Engine } from "../../src/lib/pdf-editor/engine/kernel";
import { donorDeps, fontFile, pdfiumWasm, rawPdf } from "./util";

const engine = () => Engine.create({ ...donorDeps, wasm: pdfiumWasm(), fontSync: fontFile });
const ALL = { print: true, copy: true, modify: true, annotate: true, fillForms: true, assemble: true };

async function sealed(modify: boolean, open?: string) {
  const k = await engine();
  await k.run("open", { bytes: await rawPdf("BT /F1 24 Tf 40 200 Td (Restricted text) Tj ET") });
  return k.run("exportEncrypted", { open, owner: "owner-pw", permissions: { ...ALL, modify } });
}

test("禁止修改的文件：没有权限密码时只读，改不动也导不出解锁版", async () => {
  const bytes = await sealed(false);
  const k = await engine();
  const st = await k.run("open", { bytes: bytes.slice() });
  assert.deepEqual(st.security, { locked: true });
  const c = await k.run("content", { page: 0 });
  const no = /权限密码/;
  await assert.rejects(k.run("textOpen", { page: 0, block: c.blocks[0].id, scale: 1 }), no);
  await assert.rejects(k.run("remove", { page: 0, blocks: [c.blocks[0].id] }), no);
  await assert.rejects(k.run("pageRotate", { pages: [0], by: 90 }), no);
  await assert.rejects(k.run("pageExtract", { pages: [0] }), no);
  await assert.rejects(k.run("exportEncrypted", { owner: "x", permissions: ALL }), no);
  assert.deepEqual(await k.run("export", {}), bytes);
  await assert.rejects(k.run("unlock", { password: "wrong" }), /PASSWORD_REQUIRED/);
  // 解锁失败不影响当前文档
  assert.equal((await k.run("content", { page: 0 })).blocks.length, 1);
  const un = await k.run("unlock", { password: "owner-pw" });
  assert.deepEqual(un.security, { locked: false });
  await k.run("remove", { page: 0, blocks: [(await k.run("content", { page: 0 })).blocks[0].id] });
});

test("只有打开密码、允许修改的文件：可以编辑，并标明源文件是加密的", async () => {
  const bytes = await sealed(true, "open-pw");
  const k = await engine();
  await assert.rejects(k.run("open", { bytes: bytes.slice() }), /PASSWORD_REQUIRED/);
  const st = await k.run("open", { bytes: bytes.slice(), password: "open-pw" });
  assert.deepEqual(st.security, { locked: false });
  await k.run("pageRotate", { pages: [0], by: 90 });
  assert.equal((await k.run("blank", {})).security, undefined);
});
