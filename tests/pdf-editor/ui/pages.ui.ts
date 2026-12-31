// 页面分类：网格上的选择与操作、空白页、合并、水印/背景/页眉页脚/贝茨、拼合、压缩。
import assert from "node:assert/strict";
import { type UI, image, pdfFile, suite } from "./driver";
import { simplePdf } from "./fixtures";

const run = suite("页面");
const bar = (ui: UI, name: string) => ui.page.locator(".pg-bar").getByRole("button", { name, exact: true });
const card = (ui: UI, i: number) => ui.page.locator(".pg-card[data-page]").nth(i);
const picked = (ui: UI) => ui.state((s) => s.doc!.pages.filter((p) => s.pageSel.includes(p.key)).map((p) => p.index));
const names = async (ui: UI) => {
  const n = await ui.state((s) => s.doc!.pages.length);
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push((await ui.texts(i)).join("|"));
  return out;
};
const preview = (ui: UI) => ui.page.locator(".dlg-paper svg").evaluate((el) => el.innerHTML);

/** 改一个参数，预览必须跟着变 */
async function changes(ui: UI, what: string, act: () => Promise<unknown>) {
  const before = await preview(ui);
  await act();
  await ui.page.waitForTimeout(30);
  assert.notEqual(await preview(ui), before, `${what} 应反映到预览`);
}
const field = (ui: UI, row: string) =>
  ui.page
    .locator(".dlg-row", { has: ui.page.locator(`> span:text-is("${row}")`) })
    .locator("input")
    .first();
async function setNumber(ui: UI, row: string, value: number) {
  const f = field(ui, row);
  await f.click();
  await f.fill(String(value));
  await f.press("Enter");
}

/** 页面范围四档 */
async function ranges(ui: UI, total: number, verb: RegExp) {
  const primary = ui.page.locator(".dlg-foot .primary");
  const pages = ui.page.locator(".dlg-pages");
  await pages.getByRole("button", { name: "当前页" }).click();
  assert.match((await primary.textContent())!, new RegExp(`${verb.source} ?1 页`));
  await pages.getByRole("button", { name: "自定义" }).click();
  assert.ok(await primary.isDisabled(), "没填页码时不能应用");
  await ui.dialog().getByLabel("页码范围").fill("9-12");
  assert.ok(await primary.isDisabled(), "超出页数");
  await ui.dialog().getByLabel("页码范围").fill("1，3-4");
  assert.match((await primary.textContent())!, new RegExp(`${verb.source} ?3 页`));
  await pages.getByRole("button", { name: "全部" }).click();
  assert.match((await primary.textContent())!, new RegExp(`${verb.source} ?${total} 页`));
}

run("网格选择：全选、取消、反选、奇偶、纵横、含批注、点选、框选、键盘", async (ui) => {
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag(
    [
      [100, 100],
      [200, 160],
    ],
    2,
  );
  await ui.tab("页面");
  assert.equal(await ui.page.locator(".pg-card[data-page]").count(), 5);
  for (const n of ["取消", "左旋", "右旋", "复制", "提取", "删除"])
    assert.ok(await bar(ui, n).isDisabled(), `${n} 没选页时不可用`);
  for (const [n, want] of [
    ["全选", [0, 1, 2, 3, 4]],
    ["取消", []],
    ["奇数页", [0, 2, 4]],
    ["反选", [1, 3]],
    ["偶数页", [1, 3]],
    ["纵向页", [0, 1, 2, 3]],
    ["横向页", [4]],
    ["含批注", [2]],
  ] as [string, number[]][]) {
    await bar(ui, n).click();
    await ui.idle();
    assert.deepEqual(await picked(ui), want, n);
  }
  await bar(ui, "全选").click();
  assert.ok(await bar(ui, "删除").isDisabled(), "不能删光");
  await card(ui, 1).click();
  assert.deepEqual(await picked(ui), [1]);
  await card(ui, 3).click({ modifiers: ["Shift"] });
  assert.deepEqual(await picked(ui), [1, 2, 3]);
  await card(ui, 2).click({ modifiers: ["Control"] });
  assert.deepEqual(await picked(ui), [1, 3]);
  const a = (await card(ui, 0).boundingBox())!,
    b = (await card(ui, 1).boundingBox())!;
  await ui.page.mouse.move(a.x - 6, a.y + 40);
  await ui.page.mouse.down();
  await ui.page.mouse.move(b.x + b.width / 2, b.y + 120, { steps: 8 });
  await ui.shot("grid-marquee");
  await ui.page.mouse.up();
  await ui.idle();
  assert.deepEqual(await picked(ui), [0, 1], "框选");
  await ui.key("Escape");
  assert.deepEqual(await picked(ui), []);
  await ui.key("Control+a");
  assert.equal((await picked(ui)).length, 5);
  await card(ui, 0).click();
  await ui.key("ArrowRight");
  assert.deepEqual(await picked(ui), [1]);
  await ui.key("Enter");
  assert.deepEqual(await ui.state((s) => [s.tab, s.current]), ["home", 1], "回车回到画布并停在该页");
  await ui.tab("页面");
  await card(ui, 3).dblclick();
  await ui.idle();
  assert.deepEqual(await ui.state((s) => [s.tab, s.current]), ["home", 3], "双击打开该页");
});

run("网格操作：旋转、复制、提取、删除、拖动排序、缩略图大小、占位卡", async (ui) => {
  await ui.open(await simplePdf(4), "four.pdf");
  await ui.tab("页面");
  await card(ui, 1).click();
  await bar(ui, "右旋").click();
  await ui.idle();
  assert.deepEqual(await ui.state((s) => [s.doc!.pages[1].w, s.doc!.pages[1].h]), [300, 400]);
  await bar(ui, "左旋").click();
  await ui.idle();
  assert.deepEqual(await ui.state((s) => [s.doc!.pages[1].w, s.doc!.pages[1].h]), [400, 300]);
  await bar(ui, "复制").click();
  await ui.idle();
  assert.deepEqual(await names(ui), ["Page 1", "Page 2", "Page 2", "Page 3", "Page 4"]);
  await card(ui, 0).click();
  await card(ui, 3).click({ modifiers: ["Control"] });
  const d = await ui.download(() => bar(ui, "提取").click());
  assert.equal(d.name, "four-p1_4.pdf");
  assert.deepEqual(
    (await ui.reopen(d.bytes)).pages.map((p) => p.blocks.map((b) => b.text).join()),
    ["Page 1", "Page 3"],
  );
  await card(ui, 2).click();
  await bar(ui, "删除").click();
  await ui.idle();
  assert.deepEqual(await names(ui), ["Page 1", "Page 2", "Page 3", "Page 4"]);
  await card(ui, 3).click();
  await ui.key("Delete");
  assert.equal((await names(ui)).length, 3);
  await ui.key("Control+z");
  assert.equal((await names(ui)).length, 4);

  const from = (await card(ui, 3).boundingBox())!,
    to = (await card(ui, 0).boundingBox())!;
  await ui.page.mouse.move(from.x + 60, from.y + 60);
  await ui.page.mouse.down();
  await ui.page.mouse.move(to.x + 20, to.y + 60, { steps: 10 });
  await ui.shot("grid-drag");
  await ui.page.mouse.up();
  await ui.idle();
  assert.deepEqual(await names(ui), ["Page 4", "Page 1", "Page 2", "Page 3"]);

  const w = (await ui.page.locator(".pg-paper").first().boundingBox())!.width;
  await ui.slide(ui.page.getByLabel("缩略图大小"), "End");
  assert.ok((await ui.page.locator(".pg-paper").first().boundingBox())!.width > w + 60);
  await ui.slide(ui.page.getByLabel("缩略图大小"), "Home");
  await ui.page.locator(".pg-add").getByRole("button", { name: "空白页" }).click();
  await ui.idle();
  assert.equal((await names(ui)).length, 5);
  await ui.page.locator(".pg-add").getByRole("button", { name: "合并文件" }).click();
  assert.equal(await ui.dialog().getAttribute("aria-label"), "合并文档");
  await ui.button("关闭").click();
});

run("空白页按钮插在所选页之后", async (ui) => {
  await ui.open(await simplePdf(3), "three.pdf");
  await ui.tab("页面");
  await card(ui, 0).click();
  await ui.pick("空白页");
  assert.deepEqual(await names(ui), ["Page 1", "", "Page 2", "Page 3"]);
  assert.deepEqual(await picked(ui), [1]);
});

run("合并文档：多选、排序、移除、插入位置、非 PDF 提示", async (ui) => {
  await ui.open(await simplePdf(2, false, "Base"), "base.pdf");
  await ui.tab("页面");
  await ui.pick("合并文档");
  assert.ok(await ui.button("合并").isDisabled());
  const files = await Promise.all(["A", "B", "C"].map(async (n) => pdfFile(await simplePdf(1, false, n), `${n}.pdf`)));
  await ui.choose(() => ui.button("选择或拖入 PDF").click(), files as never);
  const list = () => ui.page.locator(".dlg-files strong").allTextContents();
  assert.deepEqual(await list(), ["A.pdf", "B.pdf", "C.pdf"]);
  await ui.choose(() => ui.button("添加文件").click(), {
    name: "x.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  assert.equal(await ui.page.locator(".dlg-error").textContent(), "只能合并 PDF");
  const grips = ui.page.locator(".dlg-grip");
  await grips.nth(0).focus();
  await grips.nth(0).press("ArrowDown");
  assert.deepEqual(await list(), ["B.pdf", "A.pdf", "C.pdf"]);
  const g = (await grips.nth(2).boundingBox())!,
    first = (await grips.nth(0).boundingBox())!;
  await ui.page.mouse.move(g.x + 5, g.y + 5);
  await ui.page.mouse.down();
  await ui.page.mouse.move(first.x + 5, first.y + 5, { steps: 8 });
  await ui.page.mouse.up();
  assert.deepEqual(await list(), ["C.pdf", "B.pdf", "A.pdf"]);
  await ui.button("移除 B.pdf").click();
  assert.deepEqual(await list(), ["C.pdf", "A.pdf"]);
  await ui.dialog().getByLabel("插入位置").selectOption({ label: "第 1 页之后" });
  await ui.button("合并 2 个文件").click();
  await ui.idle();
  await ui.page.waitForFunction(() => !window.pdfEditor!.s.dialog);
  assert.deepEqual(await names(ui), ["Base 1", "C 1", "A 1", "Base 2"]);
  assert.equal(await ui.toast(), "已合并 2 页");
  await ui.pick("合并文档");
  await ui.button("取消").click();
});

run("水印：文字与图片，每个参数都反映到预览；移除", async (ui) => {
  await ui.tab("页面");
  const page = () => ui.page.locator(".pg-paper").first();
  const clean = await ui.pixels(page());
  await ui.pick("水印");
  await ui.page.waitForSelector(".dlg-paper svg text");
  await changes(ui, "文字", () => ui.dialog().getByLabel("水印文字").fill("草稿\nDRAFT"));
  await changes(ui, "字号", () => setNumber(ui, "字号", 60));
  await changes(ui, "颜色", () => ui.dialog().getByRole("button", { name: "水印颜色 #db2e29" }).click());
  await changes(ui, "自定义色", () => ui.color(ui.dialog().getByLabel("水印颜色：自定义"), "#7700aa"));
  await changes(ui, "不透明", () => ui.slide(ui.dialog().getByLabel("不透明度"), "ArrowRight", 4));
  await changes(ui, "角度", () => ui.slide(ui.dialog().getByLabel("角度"), "ArrowLeft", 3));
  for (const a of ["左上", "上中", "右上", "左中", "右中", "左下", "下中", "右下", "居中"])
    await changes(ui, a, () => ui.button(a).click());
  await changes(ui, "平铺", () => ui.dialog().getByLabel("平铺").click());
  assert.ok(await ui.button("左上").isDisabled(), "平铺时位置不可选");
  await ui.shot("watermark-tile");
  await changes(ui, "取消平铺", () => ui.dialog().getByLabel("平铺").click());
  await ui.dialog().getByLabel("置于内容下方").click();
  assert.equal(
    await ui.page.locator(".dlg-paper svg").evaluate((el) => (el as SVGElement).style.mixBlendMode),
    "multiply",
  );
  await ranges(ui, 5, /应用到/);
  await ui.button("下一页").click();
  assert.match((await ui.page.locator(".dlg-pager span").textContent())!, /^2 \/ 5/);
  await ui.button("上一页").click();
  assert.match((await ui.page.locator(".dlg-pager span").textContent())!, /^1 \/ 5/);
  await ui.button("应用到 5 页").click();
  await ui.idle();
  await ui.page.waitForFunction(() => !window.pdfEditor!.s.dialog);
  await ui.page.waitForTimeout(400);
  assert.notEqual(await ui.pixels(page()), clean, "页面上应出现水印");
  await ui.shot("watermark");
  await ui.pick("水印");
  await ui.button("移除现有水印（5 页）").click();
  await ui.idle();
  await ui.page.waitForTimeout(400);
  assert.equal(await ui.pixels(page()), clean, "移除后与原来一致");

  await ui.pick("水印");
  await ui.dialog().getByRole("button", { name: "图片", exact: true }).click();
  assert.ok(await ui.page.locator(".dlg-foot .primary").isDisabled(), "没选图片时不能应用");
  await ui.choose(() => ui.button("选择图片").click(), image() as never);
  await ui.page.waitForSelector(".dlg-paper svg image");
  await changes(ui, "图片宽度", () => setNumber(ui, "宽度", 320));
  await ui.button("应用到 5 页").click();
  await ui.idle();
  await ui.page.waitForTimeout(400);
  assert.notEqual(await ui.pixels(page()), clean);
  await ui.pick("水印");
  await ui.dialog().getByRole("button", { name: "文字", exact: true }).click();
  await ui.button("取消").click();
  await ui.pick("水印");
  await ui.button("关闭").click();
  await ui.idle();
  assert.equal(await ui.dialog().count(), 0);
});

run("页面背景：颜色与图片", async (ui) => {
  await ui.tab("页面");
  const page = () => ui.page.locator(".pg-paper").first();
  const clean = await ui.pixels(page());
  await ui.pick("页面背景");
  await ui.page.waitForSelector(".dlg-paper svg rect");
  await changes(ui, "颜色", () => ui.dialog().getByRole("button", { name: "背景颜色 #fff7de" }).click());
  await changes(ui, "自定义", () => ui.color(ui.dialog().getByLabel("背景颜色：自定义"), "#ddffee"));
  await changes(ui, "不透明", () => ui.slide(ui.dialog().getByLabel("不透明度"), "ArrowLeft", 3));
  await ranges(ui, 5, /应用到/);
  await ui.button("下一页").click();
  await ui.button("上一页").click();
  await ui.button("应用到 5 页").click();
  await ui.idle();
  await ui.page.waitForTimeout(400);
  assert.notEqual(await ui.pixels(page()), clean);
  await ui.shot("background");
  await ui.pick("页面背景");
  await ui.dialog().getByRole("button", { name: "图片", exact: true }).click();
  await ui.choose(() => ui.button("选择图片").click(), image() as never);
  await ui.button("应用到 5 页").click();
  await ui.idle();
  await ui.pick("页面背景");
  await ui.dialog().getByRole("button", { name: "颜色", exact: true }).click();
  await ui.button("移除现有页面背景（5 页）").click();
  await ui.idle();
  await ui.page.waitForTimeout(400);
  assert.equal(await ui.pixels(page()), clean);
  await ui.pick("页面背景");
  await ui.button("取消").click();
  await ui.pick("页面背景");
  await ui.button("关闭").click();
});

run("页眉页脚：六格、四个变量、字号颜色边距起始页码", async (ui) => {
  await ui.tab("页面");
  await ui.pick("页眉页脚");
  await ui.page.waitForSelector(".dlg-paper svg text");
  for (const cell of ["页眉左", "页眉中", "页眉右", "页脚左", "页脚右"])
    await changes(ui, cell, () => ui.dialog().getByLabel(cell).fill(cell));
  await ui.dialog().getByLabel("页脚中").fill("");
  for (const [name, token] of [
    ["页码", "{page}"],
    ["总页数", "{pages}"],
    ["日期", "{date}"],
    ["标题", "{title}"],
  ]) {
    await ui.button(name).click();
    await ui.page.waitForTimeout(40);
    assert.ok((await ui.dialog().getByLabel("页脚中").inputValue()).endsWith(token), name);
  }
  assert.equal(await ui.dialog().getByLabel("页脚中").inputValue(), "{page}{pages}{date}{title}");
  assert.match(await preview(ui), /雾屿潮汐观测站 2026 年度运行报告/);
  await changes(ui, "字号", () => setNumber(ui, "字号", 14));
  await changes(ui, "颜色", () => ui.dialog().getByRole("button", { name: "文字颜色 #1a40d9" }).click());
  await changes(ui, "自定义色", () => ui.color(ui.dialog().getByLabel("文字颜色：自定义"), "#227755"));
  await changes(ui, "边距", () => setNumber(ui, "边距", 30));
  await changes(ui, "起始页码", () => setNumber(ui, "起始页码", 7));
  await ranges(ui, 5, /应用到/);
  await ui.button("下一页").click();
  await ui.button("上一页").click();
  await ui.shot("header-footer-dialog");
  await ui.button("应用到 5 页").click();
  await ui.idle();
  const hits = await ui.eval(({ e }) => e.kernel.call("find", { query: "页眉左", matchCase: false }));
  assert.equal(hits.length, 5);
  await ui.tab("常用");
  await ui.page.waitForTimeout(500);
  await ui.shot("header-footer");
  await ui.tab("页面");
  await ui.pick("页眉页脚");
  await ui.button("移除现有页眉页脚（5 页）").click();
  await ui.idle();
  assert.equal((await ui.eval(({ e }) => e.kernel.call("find", { query: "页眉左", matchCase: false }))).length, 0);
  await ui.pick("页眉页脚");
  await ui.button("取消").click();
  await ui.pick("页眉页脚");
  await ui.button("关闭").click();
});

run("贝茨页码：前后缀、位数、起始号、六个位置、样式", async (ui) => {
  await ui.tab("页面");
  await ui.pick("贝茨页码");
  await ui.page.waitForSelector(".dlg-paper svg text");
  await changes(ui, "前缀", () => ui.dialog().getByLabel("前缀").fill("MTO-"));
  await changes(ui, "后缀", () => ui.dialog().getByLabel("后缀").fill("-R"));
  await changes(ui, "位数", () => setNumber(ui, "位数", 4));
  await changes(ui, "起始号", () => setNumber(ui, "起始号", 98));
  assert.match(await preview(ui), /MTO-0098-R/);
  for (const a of ["左上", "上中", "右上", "左下", "下中", "右下"]) await changes(ui, a, () => ui.button(a).click());
  await changes(ui, "字号", () => setNumber(ui, "字号", 12));
  await changes(ui, "颜色", () => ui.dialog().getByRole("button", { name: "文字颜色 #db2e29" }).click());
  await changes(ui, "自定义色", () => ui.color(ui.dialog().getByLabel("文字颜色：自定义"), "#227755"));
  await changes(ui, "边距", () => setNumber(ui, "边距", 16));
  await ranges(ui, 5, /应用到/);
  await ui.button("下一页").click();
  assert.match(await preview(ui), /MTO-0099-R/);
  await ui.button("上一页").click();
  await ui.button("应用到 5 页").click();
  await ui.idle();
  const found = await ui.eval(({ e }) => e.kernel.call("find", { query: "MTO-0102-R", matchCase: false }));
  assert.deepEqual(
    found.map((h) => h.page),
    [4],
  );
  await ui.pick("贝茨页码");
  await ui.button("移除现有贝茨页码（5 页）").click();
  await ui.idle();
  await ui.pick("贝茨页码");
  await ui.button("取消").click();
  await ui.pick("贝茨页码");
  await ui.button("关闭").click();
});

run("所选页带进对话框", async (ui) => {
  await ui.tab("页面");
  await card(ui, 1).click();
  await card(ui, 3).click({ modifiers: ["Control"] });
  await ui.pick("水印");
  await ui.dialog().getByRole("button", { name: "所选 2" }).click();
  await ui.button("应用到 2 页").click();
  await ui.idle();
  assert.deepEqual((await ui.eval(({ e }) => e.kernel.call("decoInfo", {}))).watermark, [1, 3]);
});

run("拼合图层：批注、表单、图层可分别选", async (ui) => {
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [100, 650],
    [240, 700],
  ]);
  const before = await ui.render();
  await ui.tab("页面");
  await ui.pick("拼合图层");
  for (const n of ["批注", "表单", "图层"]) await ui.dialog().getByLabel(n).click();
  assert.ok(await ui.page.locator(".dlg-foot .primary").isDisabled(), "一样都不选就不能拼合");
  await ui.dialog().getByLabel("批注").click();
  await ranges(ui, 5, /拼合/);
  await ui.button("拼合 5 页").click();
  await ui.idle();
  assert.equal(await ui.toast(), "已拼合");
  assert.equal((await ui.annots()).length, 0);
  assert.equal((await ui.content(3)).widgets.length, 13, "表单没勾选就保留");
  assert.equal(await ui.render(), before, "拼合后看起来不变");
  const form = await ui.render(3);
  await ui.pick("拼合图层");
  await ui.button("拼合 5 页").click();
  await ui.idle();
  assert.equal((await ui.content(3)).widgets.length, 0);
  assert.equal(await ui.render(3), form, "表单拼合后看起来不变");
  await ui.pick("拼合图层");
  await ui.button("取消").click();
  await ui.pick("拼合图层");
  await ui.button("关闭").click();
});

run("压缩优化：四档、自定义、重新设置、下载", async (ui) => {
  await ui.tab("页面");
  await ui.pick("压缩优化");
  const seg = (n: string) => ui.dialog().getByRole("button", { name: n, exact: true });
  const values = () => ui.page.locator(".dlg-value").allTextContents();
  await seg("高清").click();
  assert.deepEqual(await values(), ["200 dpi", "85%"]);
  await seg("均衡").click();
  assert.deepEqual(await values(), ["150 dpi", "72%"]);
  await seg("最小").click();
  assert.deepEqual(await values(), ["96 dpi", "55%"]);
  await ui.button("压缩").click();
  await ui.page.waitForSelector(".dlg-sizes", { timeout: 60_000 });
  const small = await ui.page.locator(".dlg-sizes strong").textContent();
  await ui.button("重新设置").click();
  await seg("自定义").click();
  await setNumber(ui, "分辨率", 60);
  await ui.slide(ui.dialog().getByLabel("图片质量"), "Home");
  await ui.button("压缩").click();
  await ui.page.waitForSelector(".dlg-sizes", { timeout: 60_000 });
  assert.notEqual(await ui.page.locator(".dlg-sizes strong").textContent(), small);
  const d = await ui.download(() => ui.page.locator(".dlg-foot .primary").click());
  assert.equal(d.name, "sample-compressed.pdf");
  assert.ok(d.bytes.length < 250_000, `压缩后 ${d.bytes.length}`);
  assert.equal((await ui.reopen(d.bytes)).doc.pages.length, 5);
  await ui.pick("压缩优化");
  await ui.button("取消").click();
  await ui.pick("压缩优化");
  await ui.button("关闭").click();
});
