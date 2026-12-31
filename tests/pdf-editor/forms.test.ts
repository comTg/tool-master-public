import assert from "node:assert/strict";
import test from "node:test";
import { PDFBool, PDFDocument, PDFName, degrees, rgb } from "@cantoo/pdf-lib";
import { listAnnots, removeAnnots } from "../../src/lib/pdf-editor/engine/annots";
import { DonorEmbeds, DonorLib } from "../../src/lib/pdf-editor/engine/donor";
import { addWidget, listWidgets, setWidget } from "../../src/lib/pdf-editor/engine/forms";
import { Store } from "../../src/lib/pdf-editor/engine/store";
import { diff, donorDeps, savePng, shot } from "./util";

/** 用 pdf-lib 的高层 API 造一份「别人生成的」表单作为输入 */
async function formPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 400]);
  const form = doc.getForm();
  const box = (y: number, h = 22, x = 110, w = 280) => ({
    x,
    y,
    width: w,
    height: h,
    borderWidth: 1,
    borderColor: rgb(0.4, 0.4, 0.5),
  });
  for (const [label, y] of [
    ["Name", 366],
    ["Center", 336],
    ["Comb", 306],
    ["Notes", 240],
    ["Agree", 170],
    ["Gender", 140],
    ["City", 108],
    ["List", 50],
  ] as const) {
    page.drawText(label, { x: 20, y, size: 12 });
  }
  form.createTextField("user.name").addToPage(page, box(360));
  const c = form.createTextField("center");
  c.setAlignment(1);
  c.addToPage(page, box(330));
  const comb = form.createTextField("comb");
  comb.setMaxLength(8);
  comb.enableCombing();
  comb.addToPage(page, box(300, 22, 110, 192));
  const notes = form.createTextField("notes");
  notes.enableMultiline();
  notes.addToPage(page, box(200, 90));
  // pdf-lib 会把算出来的字号写死进 DA，这里指定一个正常值
  notes.setFontSize(13);
  form.createCheckBox("agree").addToPage(page, box(164, 18, 110, 18));
  const radio = form.createRadioGroup("gender");
  radio.addOptionToPage("male", page, box(134, 18, 110, 18));
  radio.addOptionToPage("female", page, box(134, 18, 160, 18));
  const city = form.createDropdown("city");
  city.setOptions(["北京", "上海", "Shenzhen"]);
  city.addToPage(page, box(102, 22, 110, 160));
  const list = form.createOptionList("list");
  list.setOptions(["apple", "banana", "cherry", "date", "elderberry"]);
  list.addToPage(page, box(14, 72, 110, 160));
  // 第二页放同名字段的另一个控件
  const p2 = doc.addPage([300, 200]);
  form.getTextField("user.name").addToPage(p2, box(100, 30, 20, 260));
  return doc.save({ useObjectStreams: false });
}

async function setup(bytes: Uint8Array) {
  const store = await Store.open(bytes);
  const lib = new DonorLib(donorDeps);
  const embeds = new DonorEmbeds(store, () => {});
  return { store, lib, embeds };
}

const find = (store: Store, name: string, page = 0) => listWidgets(store, page).filter((w) => w.name === name);

test("中文表单填写、同名同步、撤销、导出后重开", async () => {
  const { store, lib, embeds } = await setup(await formPdf());
  assert.deepEqual(
    find(store, "user.name").map((w) => w.type),
    ["text"],
  );
  assert.deepEqual(
    find(store, "gender").map((w) => [w.type, w.on, w.value]),
    [
      ["radio", "0", "Off"],
      ["radio", "1", "Off"],
    ],
  );
  assert.equal(find(store, "city")[0].options?.length, 3);
  assert.equal(find(store, "notes")[0].multiline, true);

  const before = await shot(store, 0, 2),
    before2 = await shot(store, 1, 2);
  store.begin("填写");
  const fill = async (name: string, value: string, i = 0) =>
    setWidget(store, lib, embeds, 0, find(store, name)[i].id, value);
  assert.deepEqual(await fill("user.name", "张伟 Wei Zhang（测试）"), [0, 1]);
  await fill("center", "Hello, World");
  await fill("comb", "AB123456789");
  await fill(
    "notes",
    "第一行：这是一段比较长的中文说明文字，用来检查自动折行是否正确，标点不应出现在行首。\nSecond paragraph wraps English words too, without breaking them apart.",
  );
  await fill("agree", "Yes");
  await fill("gender", find(store, "gender")[1].on!, 1);
  await fill("city", "上海");
  await fill("list", "date");
  store.end();

  const after = await shot(store, 0, 2),
    after2 = await shot(store, 1, 2);
  savePng(after, "forms-filled.png");
  savePng(after2, "forms-filled-p2.png");
  assert.equal(find(store, "comb")[0].value, "AB123456");
  assert.equal(find(store, "user.name", 1)[0].value, "张伟 Wei Zhang（测试）");
  assert.equal(find(store, "agree")[0].value, find(store, "agree")[0].on);
  assert.deepEqual(
    find(store, "gender").map((w) => w.value),
    ["1", "1"],
  );
  assert.equal(find(store, "city")[0].value, "上海");

  store.undo();
  assert.equal(diff(before, await shot(store, 0, 2)), 0);
  assert.equal(diff(before2, await shot(store, 1, 2)), 0);
  store.redo();
  assert.equal(diff(after, await shot(store, 0, 2)), 0);

  const re = await Store.open(store.export());
  assert.equal(diff(after, await shot(re, 0, 2)), 0);
  assert.equal(find(re, "notes")[0].value.startsWith("第一行"), true);
  // 别的阅读器也能读出值
  const lf = (await PDFDocument.load(store.export())).getForm();
  assert.equal(lf.getTextField("user.name").getText(), "张伟 Wei Zhang（测试）");
  assert.equal(lf.getCheckBox("agree").isChecked(), true);

  // 再改回未选中
  store.begin("取消");
  await setWidget(store, lib, embeds, 0, find(store, "agree")[0].id, "Off");
  await setWidget(store, lib, embeds, 0, find(store, "gender")[0].id, find(store, "gender")[0].on!);
  await setWidget(store, lib, embeds, 0, find(store, "user.name")[0].id, "");
  store.end();
  savePng(await shot(store, 0, 2), "forms-unchecked.png");
  assert.equal(find(store, "agree")[0].value, "Off");
  assert.deepEqual(
    find(store, "gender").map((w) => w.value),
    ["0", "0"],
  );
});

test("NeedAppearances / XFA 被清掉，其它字段的外观一起补齐", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 120]);
  const form = doc.getForm();
  form.createTextField("a").addToPage(page, { x: 20, y: 70, width: 260, height: 24 });
  form.createTextField("b").addToPage(page, { x: 20, y: 30, width: 260, height: 24 });
  // 只写值不生成外观
  form.acroForm.dict.set(PDFName.of("NeedAppearances"), PDFBool.True);
  form.getTextField("b").setText("已有的值");
  const { store, lib, embeds } = await setup(
    await doc.save({ useObjectStreams: false, updateFieldAppearances: false }),
  );
  store.begin("填");
  await setWidget(store, lib, embeds, 0, find(store, "a")[0].id, "new value");
  store.end();
  savePng(await shot(store, 0, 2), "forms-need-appearances.png");
  const acro = store.ctx.lookup(store.root.get(PDFName.of("AcroForm"))) as any;
  assert.equal(acro.has(PDFName.of("NeedAppearances")), false);
});

for (const rotate of [0, 90, 270]) {
  test(`新建控件（Rotate ${rotate}）`, async () => {
    const doc = await PDFDocument.create();
    doc.addPage(rotate % 180 ? [300, 400] : [400, 300]).setRotation(degrees(rotate));
    const { store, lib, embeds } = await setup(await doc.save({ useObjectStreams: false }));
    const before = await shot(store, 0, 2);
    store.begin("新建");
    const text = await addWidget(store, 0, { type: "text", rect: { x: 20, y: 20, w: 220, h: 26 }, name: "姓名" });
    const multi = await addWidget(store, 0, { type: "text", rect: { x: 20, y: 60, w: 220, h: 80 }, multiline: true });
    const check = await addWidget(store, 0, { type: "checkbox", rect: { x: 20, y: 160, w: 20, h: 20 } });
    const combo = await addWidget(store, 0, {
      type: "choice",
      rect: { x: 20, y: 200, w: 160, h: 24 },
      options: ["红色", "蓝色"],
    });
    const dup = await addWidget(store, 0, { type: "text", rect: { x: 260, y: 20, w: 100, h: 26 }, name: "姓名" });
    store.end();
    assert.deepEqual(
      listWidgets(store, 0).map((w) => w.name),
      ["姓名", "文本1", "复选框1", "下拉框1", "姓名2"],
    );
    assert.ok(
      Math.abs(listWidgets(store, 0)[0].rect.x - 20) < 0.01 && Math.abs(listWidgets(store, 0)[0].rect.w - 220) < 0.01,
    );
    assert.equal(listAnnots(store, 0).length, 0);

    store.begin("填");
    await setWidget(store, lib, embeds, 0, text, "李娜 Li Na");
    await setWidget(store, lib, embeds, 0, multi, "地址：上海市浦东新区世纪大道一百号，邮编 200120。");
    await setWidget(store, lib, embeds, 0, check, "Yes");
    await setWidget(store, lib, embeds, 0, combo, "蓝色");
    store.end();
    const after = await shot(store, 0, 2);
    savePng(after, `forms-added-${rotate}.png`);
    const re = await Store.open(store.export());
    assert.equal(diff(after, await shot(re, 0, 2)), 0);
    assert.equal(listWidgets(re, 0).length, 5);
    assert.equal((await PDFDocument.load(store.export())).getForm().getTextField("姓名").getText(), "李娜 Li Na");

    store.undo();
    store.undo();
    assert.equal(diff(before, await shot(store, 0, 2)), 0);
    store.redo();
    store.redo();
    assert.equal(diff(after, await shot(store, 0, 2)), 0);

    store.begin("删控件");
    assert.equal(removeAnnots(store, 0, [text, dup]), 2);
    store.end();
    assert.equal(listWidgets(store, 0).length, 3);
    assert.deepEqual(
      (await PDFDocument.load(store.export()))
        .getForm()
        .getFields()
        .map((x) => x.getName()),
      ["文本1", "复选框1", "下拉框1"],
    );
  });
}
