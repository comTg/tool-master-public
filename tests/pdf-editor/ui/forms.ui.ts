// 表单分类：九种域的放置、属性、填写。
import assert from "node:assert/strict";
import { type UI, image, near, suite } from "./driver";

const run = suite("表单");
const KINDS = [
  ["文本域", "text"],
  ["日期域", "date"],
  ["条码域", "barcode"],
  ["复选框", "checkbox"],
  ["单选框", "radio"],
  ["下拉框", "choice"],
  ["列表框", "list"],
  ["照片框", "photo"],
  ["签名域", "signature"],
] as const;
const widgets = async (ui: UI, page = 0) => (await ui.content(page)).widgets;
const spot = (i: number): [number, number] => [80 + (i % 3) * 160, 640 + Math.floor(i / 3) * 30];

run("九种域：单击按默认大小放，拖动按框放", async (ui) => {
  await ui.open(await blank(ui), "blank.pdf");
  await ui.tab("表单");
  for (const [i, [label, type]] of KINDS.entries()) {
    await ui.pick(label);
    const n = (await widgets(ui)).length;
    await ui.click(60 + (i % 3) * 180, 80 + Math.floor(i / 3) * 130);
    let list = await widgets(ui);
    assert.equal(list.length, n + 1, label);
    assert.equal(list.at(-1)!.type, type);
    if (type !== "radio") {
      assert.equal(await ui.state((s) => s.tool), "select", "放完回到选择");
      await ui.pick(label);
    }
    await ui.drag([
      [60 + (i % 3) * 180, 440 + Math.floor(i / 3) * 100],
      [130 + (i % 3) * 180, 490 + Math.floor(i / 3) * 100],
    ]);
    list = await widgets(ui);
    assert.equal(list.length, n + 2);
    near(list.at(-1)!.rect.w, 70, 1, `${label} 宽`);
    near(list.at(-1)!.rect.h, 50, 1, `${label} 高`);
  }
  await ui.pick("选择");
  await ui.page.waitForTimeout(200);
  await ui.shot("form-fields");
  const d = await ui.download(() => ui.page.keyboard.press("Control+s"));
  assert.deepEqual(
    (await ui.reopen(d.bytes)).pages[0].widgets.map((w) => w.type),
    (await widgets(ui)).map((w) => w.type),
  );
});
const blank = async (ui: UI) => {
  const { simplePdf } = await import("./fixtures");
  void ui;
  const { PDFDocument } = await import("@cantoo/pdf-lib");
  const d = await PDFDocument.load(await simplePdf(1));
  d.getPage(0).setSize(595, 842);
  return d.save();
};

run("域属性：名称、必填、只读、多行、选项，移动缩放删除", async (ui) => {
  await ui.tab("表单");
  for (const [i, [label, type]] of KINDS.entries()) {
    await ui.pick(label);
    await ui.drag([spot(i), [spot(i)[0] + 100, spot(i)[1] + 22]]);
    if ((await ui.state((s) => s.tool)) === "select") await ui.pick(label);
    // 用任意一个域工具点中它
    await ui.click(spot(i)[0] + 50, spot(i)[1] + 11);
    const p = ui.inspector();
    assert.equal(await p.locator("h2").textContent(), "表单域", label);
    const id = (await ui.state((s) => s.sel!.annots))[0];
    const get = async () => (await widgets(ui)).find((w) => w.id === id)!;
    const again = () => ui.click(spot(i)[0] + 50, spot(i)[1] + 11);
    const ensure = async () => {
      if (!(await ui.state((s) => s.sel))) await again();
    };
    await p.getByLabel("名称").fill(`域_${type}`);
    await p.getByLabel("名称").press("Enter");
    await ui.idle();
    assert.equal((await get()).name, `域_${type}`, `${label} 改名`);
    await ensure();
    await p.getByLabel("必填").click();
    await ui.idle();
    assert.equal((await get()).required, true, `${label} 必填`);
    await ensure();
    await p.getByLabel("只读").click();
    await ui.idle();
    assert.equal((await get()).readOnly, true, `${label} 只读`);
    await ensure();
    await p.getByLabel("只读").click();
    await ui.idle();
    assert.equal((await get()).readOnly, false);
    if (type === "text") {
      await ensure();
      const m = (await get()).multiline;
      await p.getByLabel("多行").click();
      await ui.idle();
      assert.equal((await get()).multiline, !m);
    }
    if (type === "choice" || type === "list") {
      await ensure();
      await p.getByLabel("选项").fill("苹果\n梨\n桃");
      await p.getByLabel("选项").press("Control+Enter");
      await ui.idle();
      assert.deepEqual(
        (await get()).options!.map((o) => o.label),
        ["苹果", "梨", "桃"],
        label,
      );
    }
    await ensure();
    for (const [f, key, value] of [
      ["X", "x", spot(i)[0] + 6],
      ["Y", "y", spot(i)[1] + 2],
      ["宽", "w", 90],
      ["高", "h", 20],
    ] as const) {
      await ui.number(p.getByLabel(f, { exact: true }), value);
      near((await get()).rect[key], value, 0.5, `${label} ${f}`);
    }
    await ui.dragEl(ui.page.locator(".handle").nth(4), 14, 6);
    assert.ok((await get()).rect.w > 95, `${label} 拖手柄`);
    const x = (await get()).rect.x;
    await ui.drag([
      [spot(i)[0] + 40, spot(i)[1] + 12],
      [spot(i)[0] + 60, spot(i)[1] + 12],
    ]);
    near((await get()).rect.x, x + 20, 1, `${label} 拖动`);
    await ui.inspector().getByRole("button", { name: "删除" }).click();
    await ui.idle();
    assert.equal(await get(), undefined, `${label} 删除`);
  }
});

run("在选择和预览工具下填写每一种域", async (ui) => {
  await ui.tab("表单");
  for (const tool of ["选择", "预览"]) {
    await ui.fresh();
    await ui.tab("表单");
    await ui.pick(tool);
    await ui.eval(({ e }) => e.goToPage(3));
    await ui.idle();
    const w = async (name: string) => (await widgets(ui, 3)).find((x) => x.name === name)!;
    const layer = ui.page.locator(".page[data-page='3']");
    await layer.getByLabel("applicant").click();
    await ui.page.keyboard.type("张三 Zhang");
    await ui.key("Enter");
    assert.equal((await w("applicant")).value, "张三 Zhang");
    await layer.getByLabel("affiliation").click();
    await ui.page.keyboard.type("不要");
    await ui.key("Escape");
    assert.equal((await w("affiliation")).value, "", "Esc 放弃");
    await layer.getByLabel("purpose").click();
    await ui.key("Control+a");
    await ui.page.keyboard.type("第一行");
    await ui.key("Enter");
    await ui.page.keyboard.type("第二行");
    await ui.key("Control+Enter");
    assert.equal((await w("purpose")).value.replace(/\r/g, "\n"), "第一行\n第二行");
    await layer.getByLabel("dataset").selectOption("Wave spectra");
    await ui.idle();
    assert.equal((await w("dataset")).value, "Wave spectra");
    await layer.getByLabel("tour").click();
    await ui.idle();
    assert.equal((await w("tour")).value, "Yes");
    await layer.getByLabel("tour").click();
    await ui.idle();
    assert.equal((await w("tour")).value, "Off");
    await layer.getByRole("radio").nth(0).click();
    await ui.idle();
    const radios = (await widgets(ui, 3)).filter((x) => x.type === "radio");
    assert.deepEqual(
      radios.map((r) => r.value === r.on),
      [true, false, false],
    );
    await ui.shot(`form-filled-${tool}`);
  }
  const d = await ui.download(() => ui.page.keyboard.press("Control+s"));
  assert.equal((await ui.reopen(d.bytes)).pages[3].widgets.find((x) => x.name === "applicant")!.value, "张三 Zhang");
});

run("填写新放的日期、列表、条码、照片、签名", async (ui) => {
  await ui.tab("表单");
  await ui.pick("条码域");
  await ui.inspector().getByLabel("码制").selectOption("qr");
  await ui.drag([
    [60, 640],
    [130, 710],
  ]);
  await ui.pick("条码域");
  await ui.inspector().getByLabel("码制").selectOption("code128");
  await ui.drag([
    [150, 650],
    [300, 690],
  ]);
  await ui.pick("日期域");
  await ui.drag([
    [320, 645],
    [430, 665],
  ]);
  await ui.pick("列表框");
  await ui.drag([
    [320, 670],
    [430, 722],
  ]);
  await ui.pick("照片框");
  await ui.drag([
    [450, 640],
    [520, 720],
  ]);
  const layer = ui.page.locator(".page").first(),
    list = () => widgets(ui);
  const bare = await ui.render();
  for (const i of [0, 1]) {
    await layer.locator(".widget.text input").nth(i).click();
    await ui.page.keyboard.type(`CODE-${i}`);
    await ui.key("Enter");
    assert.equal((await list())[i].value, `CODE-${i}`);
  }
  assert.notEqual(await ui.render(), bare, "条码应当画出来");
  await layer.locator(".widget.date input").fill("2026-05-06");
  await ui.idle();
  assert.equal((await list())[2].value, "2026-05-06");
  await layer.locator(".widget.list select").selectOption("选项 2");
  await ui.idle();
  assert.equal((await list())[3].value, "选项 2");
  const before = await ui.render();
  await ui.choose(() => layer.locator(".widget.photo button").click(), image() as never);
  assert.notEqual(await ui.render(), before, "照片应当画出来");
  await ui.pick("签名域");
  await ui.drag([
    [60, 60],
    [220, 100],
  ]);
  await layer.locator(".widget.signature button").click();
  assert.equal(await ui.dialog().getAttribute("aria-label"), "数字签章");
  await ui.button("取消").click();
  await ui.page.mouse.move(700, 300);
  await ui.page.waitForTimeout(200);
  await ui.shot("form-new");
});
