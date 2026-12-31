// 批注与绘图：每个工具都走完整流程——工具属性 → 画出来 → 选中改每一项属性 → 移动缩放 → 删除 → 撤销重做。
import assert from "node:assert/strict";
import type { AnnotInfo, RGB } from "../../../src/lib/pdf-editor/protocol";
import { type UI, image, near, suite } from "./driver";

const run = suite("批注");

type P = [number, number];
interface Spec {
  tab: string;
  label: string;
  type: AnnotInfo["type"];
  name?: string;
  make(ui: UI): Promise<void> /** 工具属性面板不出现 */;
  bare?: boolean;
}

/** 第 1 页正文下方的空白区，画什么都不碰到原有内容 */
const box: P[] = [
  [100, 650],
  [240, 700],
];
const line = (tab: string, label: string, type: AnnotInfo["type"]): Spec => ({
  tab,
  label,
  type,
  make: (ui) => ui.drag(box),
});
const markup = (tab: string, label: string, type: AnnotInfo["type"]): Spec => ({
  tab,
  label,
  type,
  make: (ui) =>
    ui.drag([
      [60, 384],
      [420, 402],
    ]),
});
const pathTool = (label: string, type: AnnotInfo["type"], end: "double" | "enter"): Spec => ({
  tab: "绘图",
  label,
  type,
  make: async (ui) => {
    await ui.click(100, 650);
    await ui.page.waitForTimeout(420);
    await ui.click(220, 655);
    await ui.page.waitForTimeout(420);
    if (end === "double") await ui.click(200, 710, 0, { double: true });
    else {
      await ui.click(200, 710);
      await ui.key("Enter");
    }
  },
});
const typed = (label: string, type: AnnotInfo["type"]): Spec => ({
  tab: "批注",
  label,
  type,
  make: async (ui) => {
    await ui.drag(box);
    await ui.type("就地输入 abc");
    await ui.key("Control+Enter");
  },
});

const SPECS: Spec[] = [
  markup("批注", "高亮", "highlight"),
  markup("批注", "下划线", "underline"),
  markup("批注", "波浪线", "squiggly"),
  markup("批注", "删除线", "strikeout"),
  { ...line("批注", "区域高亮", "highlight"), name: "高亮" },
  {
    tab: "批注",
    label: "手绘高亮",
    type: "ink",
    name: "手绘",
    make: (ui) =>
      ui.drag([
        [100, 660],
        [150, 690],
        [230, 655],
      ]),
  },
  {
    tab: "批注",
    label: "替换文本",
    type: "replace",
    make: async (ui) => {
      await ui.drag([
        [60, 384],
        [200, 384],
      ]);
      await ui.type("改成这样");
      await ui.key("Enter");
    },
  },
  {
    tab: "批注",
    label: "插入符",
    type: "caret",
    make: async (ui) => {
      await ui.click(200, 384);
      await ui.type("补一句");
      await ui.key("Enter");
    },
  },
  {
    tab: "批注",
    label: "便签",
    type: "note",
    make: async (ui) => {
      await ui.click(150, 670);
    },
  },
  typed("文本框", "freetext"),
  typed("引线标注", "callout"),
  line("绘图", "矩形", "square"),
  line("绘图", "椭圆", "circle"),
  line("绘图", "直线", "line"),
  line("绘图", "箭头", "arrow"),
  line("绘图", "云状框", "cloud"),
  pathTool("多边形", "polygon", "double"),
  pathTool("折线", "polyline", "double"),
  {
    tab: "绘图",
    label: "手绘笔",
    type: "ink",
    name: "手绘",
    make: (ui) =>
      ui.drag([
        [100, 660],
        [150, 690],
        [230, 655],
      ]),
  },
  line("绘图", "测距", "distance"),
  pathTool("周长", "perimeter", "enter"),
  pathTool("面积", "area", "enter"),
];

const hexOf = (c?: RGB) =>
  c &&
  "#" +
    c
      .map((v) =>
        Math.round(v * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");
const isText = (t: string) => t === "freetext" || t === "callout";

/** 面板里的一组色块：点一个预设、再用自定义，每次都核对回调到位 */
async function swatches(ui: UI, label: string, read: () => Promise<string | undefined>) {
  const group = ui.inspector().getByRole("group", { name: label, exact: true });
  const old = await read();
  const preset = old === "#1a40d9" ? "#1a8c4d" : "#1a40d9";
  await group.getByRole("button", { name: `${label} ${preset}` }).click();
  await ui.idle();
  assert.equal(await read(), preset, `${label} 预设色`);
  await ui.color(group.getByLabel(`${label}：自定义`), "#3366cc");
  assert.equal(await read(), "#3366cc", `${label} 自定义色`);
  const none = group.getByRole("button", { name: `${label}：无` });
  if (await none.count()) {
    await none.click();
    await ui.idle();
    assert.equal(await read(), undefined, `${label} 设为无`);
    await group.getByRole("button", { name: `${label} ${preset}` }).click();
    await ui.idle();
    assert.equal(await read(), preset, `${label} 从无恢复`);
  }
}

/** 工具自己的属性面板：逐个改，返回改完后的样式 */
async function tuneTool(ui: UI, spec: Spec) {
  const panel = ui.inspector();
  const id = await ui.state((s) => s.tool);
  const style = () => ui.eval(({ e, a }) => e.s.styles[a], id);
  if (!(await panel.count())) return null;
  assert.equal(await panel.locator("h2").textContent(), spec.label);
  for (const [label, key] of [
    [isText(id) ? "文字" : "颜色", "color"],
    ["边框", "border"],
    ["填充", "fill"],
  ] as const) {
    if (await panel.getByRole("group", { name: label, exact: true }).count())
      await swatches(ui, label, async () => hexOf((await style())[key]));
  }
  const size = panel.getByLabel("字号");
  if (await size.count()) {
    await ui.number(size, 16);
    assert.equal((await style()).size, 16);
  }
  const width = panel.getByLabel("线宽");
  if (await width.count()) {
    await ui.number(width, 3);
    await width.press("ArrowUp");
    await ui.idle();
    assert.equal((await style()).width, 3.5);
  }
  const ratio = panel.getByLabel("比例 1 :");
  if (await ratio.count()) {
    await ui.number(ratio, 100);
    await panel.getByLabel("单位").selectOption("m");
    assert.deepEqual([(await style()).ratio, (await style()).unit], [100, "m"]);
  }
  const opacity = panel.getByLabel("不透明");
  if (await opacity.count()) {
    await ui.slide(opacity, "ArrowLeft", 4);
    near((await style()).opacity, id === "area" ? 0.6 : 0.8, 0.001, "不透明度");
  }
  return style();
}

/** 选中批注后的面板：每个控件都改一遍，核对写进了文档 */
async function tuneAnnot(ui: UI, id: string) {
  const panel = ui.inspector();
  const get = async () => (await ui.annots()).find((a) => a.id === id)!;
  const start = await get();
  for (const [label, read] of [
    [isText(start.type) ? "文字" : "颜色", (a: AnnotInfo) => (isText(a.type) ? a.look?.color : a.color)],
    ["边框", (a: AnnotInfo) => (a.width ? a.color : undefined)],
    ["填充", (a: AnnotInfo) => a.fill],
  ] as const) {
    if (await panel.getByRole("group", { name: label, exact: true }).count())
      await swatches(ui, label, async () => hexOf(read(await get())));
  }
  const size = panel.getByLabel("字号");
  if (await size.count()) {
    await ui.number(size, 10);
    assert.equal((await get()).look?.size, 10);
  }
  const width = panel.getByLabel("线宽");
  if (await width.count()) {
    await ui.number(width, 2);
    assert.equal((await get()).width, 2);
  }
  const ratio = panel.getByLabel("比例 1 :");
  if (await ratio.count()) {
    const before = (await get()).measure;
    await panel.getByLabel("单位").selectOption("cm");
    await ui.idle();
    assert.match((await get()).measure!, /cm/);
    await ui.number(panel.getByLabel("比例 1 :"), 50);
    assert.notEqual((await get()).measure, before);
    assert.equal(await panel.locator(".measure").textContent(), (await get()).measure);
  }
  const opacity = panel.getByLabel("不透明");
  if (await opacity.count()) {
    const before = (await get()).opacity;
    await ui.slide(opacity, "ArrowLeft", 2);
    near((await get()).opacity, before - 0.1, 0.011, "不透明度");
  }
  const contents = panel.getByLabel("批注内容");
  if (await contents.count()) {
    await contents.fill("备注一二三");
    await contents.press("Control+Enter");
    await ui.idle();
    assert.equal((await get()).contents, "备注一二三");
  }
  for (const [label, key, value] of [
    ["X", "x", 120],
    ["Y", "y", 640],
    ["宽", "w", 90],
    ["高", "h", 40],
  ] as const) {
    const field = panel.getByLabel(label, { exact: true });
    if (!(await field.count())) continue;
    await ui.number(field, value);
    near((await get()).rect[key], value, start.type === "callout" ? 2 : 0.5, `${start.type} 几何 ${label}`);
  }
}

for (const spec of SPECS) {
  run(`${spec.tab} · ${spec.label}`, async (ui) => {
    await ui.tab(spec.tab);
    await ui.pick(spec.label);
    assert.equal(await ui.tool(spec.label).getAttribute("aria-pressed"), "true");
    const style = await tuneTool(ui, spec);
    await ui.page.mouse.move(700, 500);
    const blank = await ui.pixels();
    await spec.make(ui);
    const [made, ...more] = await ui.annots();
    assert.ok(made, "应当生成一个批注");
    assert.equal(more.length, 0, "只应生成一个批注");
    assert.equal(made.type, spec.type);
    if (style) {
      if (isText(spec.type)) assert.equal(hexOf(made.look?.color), hexOf(style.color), "文字色");
      else assert.equal(hexOf(made.color), hexOf(style.color), "颜色跟随工具");
      if (style.fill) assert.equal(hexOf(made.fill), hexOf(style.fill), "填充跟随工具");
      if (
        made.width !== undefined &&
        (await ui.state((s) => s.tool)) !== "select" &&
        !["highlight", "replace", "caret"].includes(spec.type)
      )
        near(made.width, style.width, 0.01, "线宽跟随工具");
      if (spec.type !== "note") near(made.opacity, style.opacity, 0.011, "不透明度跟随工具");
    }
    if (["distance", "perimeter", "area"].includes(spec.type))
      assert.match(made.measure!, spec.type === "area" ? /^[\d.]+ m²$/ : /^[\d.]+ m$/);
    await ui.page.mouse.move(700, 500);
    assert.notEqual(await ui.pixels(), blank, "画面应当变化");

    // 批注列表里点它 → 选中
    await ui.page.locator(".sidebar").getByRole("button", { name: "批注列表" }).click();
    await ui.idle();
    await ui.page.locator(".comment-head").click();
    await ui.idle();
    assert.deepEqual(await ui.state((s) => s.sel?.annots), [made.id]);
    assert.equal(await ui.inspector().locator("h2").textContent(), spec.name ?? spec.label);
    await tuneAnnot(ui, made.id);

    // 缩放手柄：拖右下角
    const handles = ui.page.locator(".handle:not(.rotate)");
    if (await handles.count()) {
      const before = (await ui.annots())[0].rect;
      await ui.dragEl(handles.nth(4), 40, 30);
      const now = (await ui.annots())[0].rect;
      assert.ok(now.w > before.w + 10 && now.h > before.h + 8, `缩放后应变大：${JSON.stringify([before, now])}`);
      // 直接拖动本体
      const center: P = [now.x + now.w / 2, now.y + now.h / 2];
      const strokes = (await ui.annots())[0].strokes;
      // 直线抓中段：端点正好在手柄底下
      const grab: P = spec.type === "ink" ? strokes![0][Math.floor(strokes![0].length / 2)] : center;
      await ui.drag([grab, [grab[0] + 30, grab[1] - 20]]);
      const after = (await ui.annots())[0].rect;
      near(after.x - now.x, 30, 1, "拖动 x");
      near(after.y - now.y, -20, 1, "拖动 y");
    }
    const knob = ui.page.locator(".handle.rotate");
    if (await knob.count()) {
      const before = JSON.stringify((await ui.annots())[0].strokes);
      await ui.dragEl(knob, 60, 40);
      assert.notEqual(JSON.stringify((await ui.annots())[0].strokes), before, "旋转后笔画应变");
    }

    await ui.inspector().getByRole("button", { name: "删除" }).click();
    await ui.idle();
    assert.equal((await ui.annots()).length, 0);
    await ui.page.getByRole("button", { name: "撤销" }).click();
    await ui.idle();
    assert.equal((await ui.annots()).length, 1);
    await ui.page.getByRole("button", { name: "重做" }).click();
    await ui.idle();
    assert.equal((await ui.annots()).length, 0);
  });
}

run("常用分类里的同名工具", async (ui) => {
  for (const [label, type, points] of [
    [
      "高亮",
      "highlight",
      [
        [60, 384],
        [300, 384],
      ],
    ],
    [
      "下划线",
      "underline",
      [
        [60, 460],
        [300, 460],
      ],
    ],
    [
      "波浪线",
      "squiggly",
      [
        [60, 478],
        [300, 478],
      ],
    ],
    ["箭头", "arrow", box],
    [
      "矩形",
      "square",
      [
        [300, 650],
        [400, 700],
      ],
    ],
  ] as [string, string, P[]][]) {
    const n = (await ui.annots()).length;
    await ui.pick(label);
    await ui.drag(points);
    const list = await ui.annots();
    assert.equal(list.length, n + 1);
    assert.equal(list.at(-1)!.type, type);
  }
  await ui.pick("便签");
  await ui.click(450, 670);
  assert.equal((await ui.annots()).at(-1)!.type, "note");
  // 便签放下后立刻可以写内容
  const contents = ui.inspector().getByLabel("批注内容");
  await contents.fill("记一笔");
  await ui.click(500, 710);
  assert.equal((await ui.annots()).find((a) => a.type === "note")!.contents, "记一笔");
});

run("选批注：点选、框选、加选，不碰正文", async (ui) => {
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [100, 650],
    [180, 690],
  ]);
  await ui.drag([
    [220, 650],
    [300, 690],
  ]);
  for (const tab of ["批注", "绘图"]) {
    await ui.tab(tab);
    await ui.pick("选批注");
    await ui.click(140, 670);
    assert.equal(await ui.state((s) => s.sel?.annots.length), 1);
    await ui.click(260, 670, 0, { shift: true });
    assert.equal(await ui.state((s) => s.sel?.annots.length), 2);
    await ui.click(100, 390);
    assert.equal(await ui.state((s) => s.sel), null, "点正文不选中任何东西");
    await ui.drag([
      [60, 600],
      [340, 715],
    ]);
    assert.deepEqual(await ui.state((s) => [s.sel?.annots.length, s.sel?.blocks.length]), [2, 0]);
  }
  await ui.key("Delete");
  assert.equal((await ui.annots()).length, 0);
});

run("校对修订：插入、替换、删除三种", async (ui) => {
  await ui.tab("批注");
  await ui.pick("校对修订");
  await ui.click(200, 384);
  await ui.type("插");
  await ui.key("Enter");
  await ui.drag([
    [60, 402],
    [200, 402],
  ]);
  await ui.type("换");
  await ui.key("Enter");
  await ui.drag([
    [60, 420],
    [200, 420],
  ]);
  await ui.key("Delete");
  assert.deepEqual(
    (await ui.annots()).map((a) => a.type),
    ["caret", "replace", "strikeout"],
  );
  await ui.click(200, 384);
  await ui.type("不要");
  await ui.key("Escape");
  assert.equal((await ui.annots()).length, 3, "Esc 取消输入");
});

run("橡皮擦：擦断手绘，大小可调", async (ui) => {
  await ui.tab("绘图");
  await ui.pick("手绘笔");
  await ui.drag([
    [100, 670],
    [170, 670],
    [260, 670],
  ]);
  await ui.pick("橡皮擦");
  assert.equal(await ui.inspector().locator("h2").textContent(), "橡皮擦");
  await ui.slide(ui.inspector().getByLabel("大小"), "ArrowRight", 4);
  assert.equal(await ui.state((s) => s.styles.eraser.radius), 12);
  await ui.drag([
    [180, 640],
    [180, 700],
  ]);
  const [ink] = await ui.annots();
  assert.equal(ink.strokes!.length, 2, "中间擦断成两笔");
  const gap = ink.strokes![1][0][0] - ink.strokes![0].at(-1)![0];
  assert.ok(gap > 18 && gap < 32, `缺口约为直径 24，实际 ${gap}`);
  await ui.drag([
    [90, 670],
    [270, 670],
  ]);
  assert.equal((await ui.annots()).length, 0, "整条擦掉");
});

run("逐点绘制：Esc 与退格撤点、换工具自动收尾、按住 Alt 画云状多边形", async (ui) => {
  await ui.tab("绘图");
  await ui.pick("折线");
  for (const p of [
    [100, 650],
    [160, 690],
    [220, 650],
    [280, 690],
  ] as P[]) {
    await ui.click(...p);
    await ui.page.waitForTimeout(420);
  }
  await ui.key("Escape");
  await ui.key("Backspace");
  assert.equal(await ui.state((s) => s.path?.points.length), 2);
  await ui.pick("矩形");
  assert.equal((await ui.annots())[0].strokes![0].length, 2);
  await ui.pick("云状框");
  for (const p of [
    [320, 650],
    [380, 700],
    [430, 650],
  ] as P[]) {
    await ui.click(...p, 0, { alt: true });
    await ui.page.waitForTimeout(420);
  }
  await ui.key("Enter");
  assert.equal((await ui.annots())[1].type, "cloud");
  assert.equal((await ui.annots())[1].strokes![0].length, 3);
});

run("图章：九个预设、日期、自定义文字与颜色、图片图章", async (ui) => {
  await ui.tab("绘图");
  await ui.pick("图章");
  const count = await ui.page.locator(".dlg-seal").count();
  assert.equal(count, 9);
  await ui.button("关闭").click();
  await ui.idle();
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    await ui.pick("图章");
    names.push((await ui.page.locator(".dlg-seal b").nth(i).textContent())!);
    await ui.page.locator(".dlg-seal").nth(i).click();
    await ui.idle();
    assert.equal(await ui.tool("图章").getAttribute("data-active"), "true");
    await ui.click(130 + (i % 3) * 140, 648 + Math.floor(i / 3) * 34);
  }
  const list = await ui.annots();
  assert.equal(list.length, 9);
  assert.ok(list.every((a) => a.type === "stamp"));
  assert.equal(new Set(names).size, 9);
  await ui.shot("stamps");
  assert.equal(await ui.inspector().count(), 0, "图章工具没有可调属性时不该留空面板");

  await ui.pick("图章");
  await ui.dialog().getByLabel("带日期").click();
  await ui.dialog().getByLabel("图章日期").fill("2026-03-04");
  await ui.dialog().getByLabel("自定义图章文字").fill("加急");
  await ui.dialog().getByRole("button", { name: "图章颜色 #148045" }).click();
  await ui.color(ui.dialog().getByLabel("图章颜色：自定义"), "#8800aa");
  await ui.button("使用").click();
  await ui.idle();
  assert.deepEqual(
    await ui.state(
      (s) =>
        s.stamp && "text" in s.stamp && [s.stamp.text, s.stamp.date, s.stamp.color.map((v) => Math.round(v * 255))],
    ),
    ["加急", "2026-03-04", [0x88, 0, 0xaa]],
  );
  await ui.click(300, 90);
  assert.equal((await ui.annots()).length, 10);

  await ui.tab("常用");
  await ui.pick("图章");
  await ui.choose(() => ui.button("图片图章").click(), image() as never);
  await ui.page.waitForFunction(() => window.pdfEditor!.s.tool === "stamp");
  await ui.click(450, 90);
  assert.equal((await ui.annots()).length, 11);
  await ui.shot("stamps-custom");
});

run("手写签名：两处入口、清除、取消、插入", async (ui) => {
  for (const tab of ["常用", "保护"]) {
    await ui.tab(tab);
    await ui.pick("手写签名");
    const pad = (await ui.page.locator("svg.pad").boundingBox())!;
    const write = async () => {
      await ui.page.mouse.move(pad.x + 80, pad.y + 60);
      await ui.page.mouse.down();
      await ui.page.mouse.move(pad.x + 200, pad.y + 130, { steps: 6 });
      await ui.page.mouse.move(pad.x + 320, pad.y + 50, { steps: 6 });
      await ui.page.mouse.up();
    };
    assert.ok(await ui.button("插入").isDisabled());
    await write();
    assert.equal(await ui.page.locator("svg.pad polyline").count(), 1);
    await ui.button("清除").click();
    assert.equal(await ui.page.locator("svg.pad polyline").count(), 0);
    await ui.button("取消").click();
    await ui.idle();
    await ui.pick("手写签名");
    await write();
    const n = (await ui.annots()).length;
    await ui.button("插入").click();
    await ui.idle();
    const list = await ui.annots();
    assert.equal(list.length, n + 1);
    assert.equal(list.at(-1)!.type, "ink");
    assert.deepEqual(await ui.state((s) => s.sel?.annots.length), 1, "插入后选中，方便挪位置");
  }
});

run("双击批注改内容、双击文本框就地改字", async (ui) => {
  await ui.tab("批注");
  await ui.pick("文本框");
  await ui.drag(box);
  await ui.type("原文");
  await ui.key("Escape");
  assert.equal((await ui.annots())[0].contents, "原文");
  await ui.pick("选择");
  await ui.click(170, 675, 0, { double: true });
  await ui.key("Control+a");
  await ui.type("改过");
  await ui.key("Control+Enter");
  assert.equal((await ui.annots())[0].contents, "改过");
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [300, 650],
    [400, 700],
  ]);
  await ui.pick("选择");
  await ui.click(350, 675, 0, { double: true });
  await ui.page.waitForTimeout(60);
  await ui.type("框的说明");
  await ui.key("Control+Enter");
  assert.equal((await ui.annots())[1].contents, "框的说明");
});
