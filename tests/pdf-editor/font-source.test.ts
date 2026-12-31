import assert from "node:assert/strict";
import test from "node:test";
import type { Family } from "../../src/lib/pdf-editor/engine/donor";
import { Engine } from "../../src/lib/pdf-editor/engine/kernel";
import { diff, donorDeps, fontFile, pdfiumWasm } from "./util";

/** 桌面版会整份换掉供体字体：这里用现成的文件冒充系统字体，验证引擎只认传进来的清单 */
const families: Family[] = [
  { id: "sans-sc", label: "系统黑体", cjk: true, files: ["NotoSerifSC-400.ttf"], twins: /^(NotoSerifSC|SystemHei)/ },
  { id: "serif-sc", label: "系统宋体", cjk: true, serif: true, files: ["NotoSerifSC-400.ttf"] },
  { id: "arimo", label: "系统西文", cjk: false, files: ["Tinos-Regular.ttf", "Tinos-Bold.ttf"] },
];

async function engine(custom: boolean) {
  const read: string[] = [];
  const font = async (n: string) => {
    read.push(n);
    return fontFile(n);
  };
  const e = await Engine.create({
    ...donorDeps,
    font,
    wasm: pdfiumWasm(),
    fontSync: (n) => {
      read.push(n);
      return fontFile(n);
    },
    ...(custom && { families, fallback: { sans: "NotoSerifSC-400.ttf", serif: "NotoSerifSC-400.ttf" } }),
  });
  return { e, read };
}

async function write(e: Engine, text: string, style: object) {
  const m = await e.run("textCreate", { page: 0, x: 40, y: 60, scale: 1, style });
  await e.run("textEdit", { sid: m.sid, start: 0, end: 0, insert: text, scale: 1 });
  await e.run("textCommit", { sid: m.sid });
}
const names = (bytes: Uint8Array) => [
  ...new Set(
    [
      ...Buffer.from(bytes)
        .toString("latin1")
        .matchAll(/\/BaseFont\s*\/[A-Z]{6}\+([\w-]+)/g),
    ].map((m) => m[1]),
  ),
];

test("换掉字体清单后，字体菜单、补字、没有粗体文件时的加粗都按新清单来", async () => {
  const { e, read } = await engine(true);
  await e.run("blank", {});
  assert.deepEqual(
    (await e.run("fonts", {})).map((f) => f.label),
    ["系统黑体", "系统宋体", "系统西文"],
  );
  await write(e, "潮汐 Tide", { size: 20 });
  const plain = await e.run("render", { page: 0, scale: 2 });
  await e.run("undo", {});
  await write(e, "潮汐 Tide", { size: 20, bold: true });
  assert.ok(diff(plain, await e.run("render", { page: 0, scale: 2 })) > 0.0005, "没有粗体文件也要看得出加粗");
  assert.deepEqual([...new Set(read)], ["NotoSerifSC-400.ttf"]);
  assert.deepEqual(names(await e.run("export", {})), ["NotoSerifSC-Regular"]);
});

test("加粗时只换成清单里声明的同款字体，不会把思源换成别的黑体", async () => {
  const { e: web } = await engine(false);
  await web.run("blank", {});
  await write(web, "潮汐观测", { size: 20, font: "donor:sans-sc" });
  const bytes = await web.run("export", {});
  for (const [custom, expected] of [
    [false, ["NotoSansSC-Bold"]],
    // 清单里没有思源的同款：保留原字形、描边加粗，不引入别的字体
    [true, []],
  ] as const) {
    const { e } = await engine(custom);
    await e.run("open", { bytes });
    const block = (await e.run("content", { page: 0 })).blocks[0];
    const m = await e.run("textOpen", { page: 0, block: block.id, scale: 1 });
    await e.run("textStyle", { sid: m.sid, start: 0, end: 4, patch: { bold: true }, scale: 1 });
    await e.run("textCommit", { sid: m.sid });
    const added = names(await e.run("export", {})).filter((n) => n !== "NotoSansSC-Regular");
    assert.deepEqual(added, expected);
  }
});
