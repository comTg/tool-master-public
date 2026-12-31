// 编辑分类：文字、图形、图片、链接、裁剪、截图、附件。
import assert from "node:assert/strict";
import { TOAST, type UI, image, near, png, suite } from "./driver";

const run = suite("编辑");
const panel = (ui: UI, name: string) => ui.inspector().getByRole("button", { name, exact: true });
const hexOf = (c?: number[] | null) =>
  c
    ? "#" +
      c
        .map((v) =>
          Math.round(v * 255)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
    : undefined;
const style = (ui: UI) => ui.state((s) => s.session!.model.runs[0].style);

/** 点正文第一段并全选 */
async function openPara(ui: UI) {
  await ui.pick("编辑");
  await ui.click(200, 384);
  assert.ok(await ui.state((s) => s.session?.text.startsWith("本年度")));
  await ui.key("Control+a");
}

run("文字面板：字体、字号、四种字形、颜色、字距", async (ui) => {
  await openPara(ui);
  const font = ui.inspector().getByLabel("字体");
  const options = await font
    .locator("option")
    .evaluateAll((l) => (l as HTMLOptionElement[]).map((o) => [o.value, o.label]));
  const serif = options.find(([, l]) => /思源宋|Serif|宋/.test(l))!;
  await font.selectOption(serif[0]);
  await ui.idle();
  assert.equal((await style(ui)).font, serif[0]);
  await ui.key("Control+a");
  await ui.number(ui.inspector().getByLabel("字号"), 13);
  assert.equal((await style(ui)).size, 13);
  assert.equal(await ui.page.evaluate(() => document.activeElement?.className), "te-input", "改完字号焦点回到正文");
  for (const [name, key, hot] of [
    ["粗体", "bold", "Control+b"],
    ["斜体", "italic", "Control+i"],
    ["下划线", "underline", "Control+u"],
    ["删除线", "strike", null],
  ] as const) {
    const was = (await style(ui))[key];
    await panel(ui, name).click();
    await ui.idle();
    assert.equal((await style(ui))[key], !was, name);
    assert.equal(await panel(ui, name).getAttribute("aria-pressed"), String(!was));
    if (hot) {
      await ui.key(hot);
      assert.equal((await style(ui))[key], was, hot);
      await ui.key(hot);
      assert.equal((await style(ui))[key], !was);
    }
  }
  await panel(ui, "颜色 #db2e29").click();
  await ui.idle();
  assert.equal(hexOf((await style(ui)).color), "#db2e29");
  await ui.color(ui.inspector().getByLabel("颜色：自定义"), "#3366cc");
  assert.equal(hexOf((await style(ui)).color), "#3366cc");
  await ui.number(ui.inspector().getByLabel("字距"), 1);
  assert.equal((await style(ui)).letterSpacing, 1);
  await ui.shot("text-panel");
  await ui.key("Escape");
  assert.equal(await ui.state((s) => s.session), null);
  // 写进文件后重新打开，样式仍在
  const d = await ui.download(() => ui.page.keyboard.press("Control+s"));
  const again = await ui.reopen(d.bytes);
  assert.ok(again.pages[0].blocks.some((b) => b.text.startsWith("本年度")));
});

run("段落面板：四种对齐、行距、宽度、拖边框与宽度手柄、删除文本块", async (ui) => {
  await openPara(ui);
  for (const [name, align] of [
    ["居中", "center"],
    ["右对齐", "right"],
    ["两端对齐", "justify"],
    ["左对齐", "left"],
  ] as const) {
    await panel(ui, name).click();
    await ui.idle();
    assert.equal(await ui.state((s) => s.session!.model.align), align);
  }
  const model = () =>
    ui.state((s) => ({
      w: s.session!.model.width,
      h: s.session!.model.height,
      lh: s.session!.model.lineHeight,
      x: s.session!.model.frame.x,
      y: s.session!.model.frame.y,
      n: s.session!.model.lines.length,
    }));
  let m = await model();
  await ui.number(ui.inspector().getByLabel("行距"), 2);
  assert.equal((await model()).lh, 2);
  assert.ok((await model()).h > m.h);
  await ui.number(ui.inspector().getByLabel("宽度"), 300);
  near((await model()).w, 300, 0.1, "宽度");
  assert.ok((await model()).n > m.n, "变窄后行数增加");
  // 屏幕像素换算成页面 pt；适合宽度下的缩放比随画布宽度变
  const zoom = await ui.state((s) => s.zoom);
  m = await model();
  await ui.dragEl(ui.page.locator(".te-border.top"), 30, 40);
  near((await model()).x, m.x + 30 / zoom, 1, "拖边框 x");
  near((await model()).y, m.y + 40 / zoom, 1, "拖边框 y");
  m = await model();
  await ui.dragEl(ui.page.locator(".te-width.right"), 60, 0);
  near((await model()).w, m.w + 60 / zoom, 1, "右手柄");
  m = await model();
  await ui.dragEl(ui.page.locator(".te-width.left"), 40, 0);
  near((await model()).w, m.w - 40 / zoom, 1, "左手柄");
  near((await model()).x, m.x + 40 / zoom, 1, "左手柄移动左缘");
  await ui.shot("para-panel");
  await panel(ui, "删除文本块").click();
  await ui.idle();
  assert.ok(!(await ui.texts()).some((t) => t.startsWith("本年度")));
  await ui.key("Control+z");
  assert.ok((await ui.texts()).some((t) => t.startsWith("本年度")));
});

run("改字：输入、换行、撤销重做、点别处提交、只影响这一段", async (ui) => {
  const before = await ui.texts();
  await ui.pick("编辑");
  await ui.click(120, 105);
  await ui.key("Home");
  await ui.key("Control+a");
  await ui.type("改过的标题");
  assert.equal(await ui.state((s) => s.session!.text), "改过的标题");
  await ui.page.getByRole("button", { name: "撤销" }).click();
  await ui.idle();
  assert.notEqual(await ui.state((s) => s.session!.text), "改过的标题");
  await ui.page.getByRole("button", { name: "重做" }).click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.session!.text), "改过的标题");
  await ui.key("End");
  await ui.key("Enter");
  await ui.type("第二行");
  await ui.click(300, 680);
  assert.equal(await ui.state((s) => s.session), null, "点空白处提交");
  const after = (await ui.texts()).join("\n");
  assert.match(after, /改过的标题\n第二行/);
  for (const t of before.filter((t) => !t.startsWith("2026 年度运行报告")))
    assert.ok(after.includes(t), `其他段落不应变：${t.slice(0, 20)}`);
  await ui.click(300, 384);
  await ui.click(300, 460);
  assert.ok(await ui.state((s) => s.session!.text.startsWith("The observatory")), "编辑中直接点另一段就切过去");
  await ui.pick("选择");
  assert.equal(await ui.state((s) => s.session), null, "换工具时提交");
});

run("添加文字：先调样式再落笔；拖出固定宽度", async (ui) => {
  for (const tab of ["常用", "编辑"]) {
    await ui.tab(tab);
    await ui.pick("添加文字");
    const p = ui.inspector();
    const fonts = await p
      .getByLabel("字体")
      .locator("option")
      .evaluateAll((l) => (l as HTMLOptionElement[]).map((o) => [o.value, o.label]));
    await p.getByLabel("字体").selectOption(fonts.find(([, l]) => /黑|Sans/.test(l))![0]);
    await ui.number(p.getByLabel("字号"), 18);
    for (const n of ["粗体", "斜体"])
      if ((await panel(ui, n).getAttribute("aria-pressed")) !== "true") await panel(ui, n).click();
    await panel(ui, "颜色 #1a40d9").click();
    await ui.color(p.getByLabel("颜色：自定义"), "#aa3300");
    const y = tab === "常用" ? 660 : 700;
    await ui.click(80, y);
    await ui.type("新加 Text");
    const st = await style(ui);
    assert.deepEqual([st.size, st.bold, st.italic, hexOf(st.color)], [18, true, true, "#aa3300"]);
    await ui.key("Escape");
    assert.equal((await ui.texts()).filter((t) => t === "新加 Text").length, tab === "常用" ? 1 : 2);
  }
  await ui.pick("添加文字");
  await ui.drag([
    [300, 650],
    [380, 700],
  ]);
  await ui.type("这段文字应该在固定宽度里自动换行");
  const m = await ui.state((s) => ({ w: s.session!.model.width, n: s.session!.model.lines.length }));
  near(m.w, 80, 0.5, "拖出的宽度");
  assert.ok(m.n >= 3);
  await ui.key("Escape");
  await ui.pick("添加文字");
  await ui.click(200, 100, 1);
  await ui.key("Escape");
  const n = await ui.state((s) => s.doc!.history.depth);
  assert.equal(n, 3, "没输入内容就不留下空文本");
});

run("本机字体：列出、搜索、选用", async (ui) => {
  await ui.page.context().grantPermissions(["local-fonts", "clipboard-read", "clipboard-write"]);
  await openPara(ui);
  await ui.inspector().getByLabel("字体", { exact: true }).selectOption("local…");
  const search = ui.page.getByPlaceholder("搜索本机字体");
  await search.waitFor();
  await search.fill("consolas");
  const first = ui.page.locator(".font-list button").first();
  const name = await first.textContent();
  await first.click();
  await ui.page.waitForFunction(() => window.pdfEditor!.s.fonts.some((f) => f.kind === "local"));
  await ui.idle();
  assert.match(name!, /consolas/i);
  const id = await ui.state((s) => s.fonts.find((f) => f.kind === "local")!.id);
  assert.ok(
    await ui.state((s) => s.session!.model.runs.map((r) => r.style.font)).then((l) => l.includes(id)),
    "本机字体应用到选中文字",
  );
});

run("图形：填充、描边、线宽、不透明、层叠、几何、拖动、删除", async (ui) => {
  await ui.tab("编辑");
  const bar = () =>
    ui
      .content(1)
      .then((c) =>
        c.objects.find((o) => o.kind === "path" && Math.abs(o.rect.w - 17) < 0.6 && Math.abs(o.rect.h - 125.2) < 0.6),
      );
  await ui.click(393, 535, 1);
  assert.equal(await ui.inspector().locator("h2").textContent(), "图形");
  await panel(ui, "填充 #1a40d9").click();
  await ui.idle();
  assert.equal(hexOf((await bar())!.fill), "#1a40d9");
  await ui.color(ui.inspector().getByLabel("填充：自定义"), "#118844");
  assert.equal(hexOf((await bar())!.fill), "#118844");
  await ui.slide(ui.inspector().getByLabel("不透明"), "ArrowLeft", 5);
  near((await bar())!.opacity, 0.75, 0.01, "不透明");
  const index = async () => {
    const c = await ui.content(1),
      b = await bar();
    return [c.objects.findIndex((o) => o.id === b!.id), c.objects.length - 1];
  };
  await panel(ui, "移到顶层").click();
  await ui.idle();
  let [i, n] = await index();
  assert.equal(i, n, "应在最上层");
  await panel(ui, "移到底层").click();
  await ui.idle();
  [i] = await index();
  assert.equal(i, 0, "应在最下层");
  await panel(ui, "移到顶层").click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.sel?.objects.length), 1, "改完仍选中");
  for (const [label, key, value] of [
    ["X", "x", 300],
    ["Y", "y", 420],
  ] as const) {
    await ui.number(ui.inspector().getByLabel(label, { exact: true }), value);
    near((await bar())!.rect[key], value, 0.2, label);
  }
  await ui.number(ui.inspector().getByLabel("宽", { exact: true }), 40);
  await ui.number(ui.inspector().getByLabel("高", { exact: true }), 60);
  const now = async () => (await ui.content(1)).objects.at(-1)!.rect;
  near((await now()).w, 40, 0.2, "宽");
  near((await now()).h, 60, 0.2, "高");
  let r = await now();
  await ui.drag(
    [
      [r.x + 20, r.y + 30],
      [r.x + 60, r.y + 50],
    ],
    1,
  );
  near((await now()).x, r.x + 40, 0.5, "拖动");
  r = await now();
  await ui.dragEl(ui.page.locator(".handle:not(.rotate)").nth(4), 30, 30);
  assert.ok((await now()).w > r.w + 15);
  await ui.dragEl(ui.page.locator(".handle.rotate"), 60, 60);
  assert.ok((await now()).w > r.w + 20, "旋转后外接框变大");
  const total = (await ui.content(1)).objects.length;
  await panel(ui, "删除").click();
  await ui.idle();
  assert.equal((await ui.content(1)).objects.length, total - 1);

  // 带描边的线：描边色和线宽
  await ui.click(200, 481.5, 1);
  assert.equal(await ui.inspector().locator("h2").textContent(), "图形");
  await panel(ui, "描边 #db2e29").click();
  await ui.idle();
  const line = async () =>
    (await ui.content(1)).objects.find((o) => o.rect.w > 380 && Math.abs(o.rect.y + o.rect.h / 2 - 481.4) < 2)!;
  assert.equal(hexOf((await line()).stroke), "#db2e29");
  await ui.color(ui.inspector().getByLabel("描边：自定义"), "#7700ff");
  assert.equal(hexOf((await line()).stroke), "#7700ff");
  await ui.number(ui.inspector().getByLabel("线宽"), 4);
  near((await line()).lineWidth!, 4, 0.05, "线宽");
  // 数字框里改到一半直接点空白：仍要生效
  await ui.inspector().getByLabel("线宽").fill("6");
  await ui.click(540, 700, 1);
  near((await line()).lineWidth!, 6, 0.05, "失焦提交的线宽");
  assert.equal(await ui.state((s) => s.sel), null, "点空白后不应又选中");
});

run("图片：插入、替换、另存、双击替换、旋转缩放、删除", async (ui) => {
  await ui.tab("编辑");
  const pics = async () => (await ui.content()).objects.filter((o) => o.kind === "image");
  await ui.click(300, 250);
  assert.equal(await ui.inspector().locator("h2").textContent(), "图片");
  const d = await ui.download(() => panel(ui, "另存图片").click());
  assert.equal(d.name, "image.png");
  assert.equal(d.bytes.subarray(1, 4).toString(), "PNG");
  const area = ui.page.locator(".page").first();
  let look = await ui.pixels(area);
  await ui.choose(() => panel(ui, "替换图片").click(), image() as never);
  await ui.idle();
  await ui.page.waitForTimeout(150);
  assert.notEqual(await ui.pixels(area), look);
  look = await ui.pixels(area);
  await ui.choose(async () => {
    const [x, y] = await ui.at(300, 250);
    await ui.page.mouse.dblclick(x, y);
  }, image(90) as never);
  await ui.idle();
  await ui.page.waitForTimeout(150);
  assert.notEqual(await ui.pixels(area), look, "双击替换");
  assert.equal((await pics()).length, 1);
  await ui.slide(ui.inspector().getByLabel("不透明"), "ArrowLeft", 4);
  near((await pics())[0].opacity, 0.8, 0.01, "图片不透明");
  await panel(ui, "移到顶层").click();
  await panel(ui, "移到底层").click();
  await ui.idle();
  assert.equal((await ui.content()).objects[0].kind, "image");
  await ui.number(ui.inspector().getByLabel("宽", { exact: true }), 200);
  await ui.number(ui.inspector().getByLabel("高", { exact: true }), 90);
  near((await pics())[0].rect.w, 200, 0.3, "宽");
  near((await pics())[0].rect.h, 90, 0.3, "高");
  await ui.dragEl(ui.page.locator(".handle.rotate"), 50, 50);
  assert.ok(Math.abs((await pics())[0].m[1]) > 5, "图片应当旋转");
  await ui.shot("image-rotated");
  await panel(ui, "删除").click();
  await ui.idle();
  assert.equal((await pics()).length, 0);
  for (const tab of ["常用", "编辑"]) {
    await ui.tab(tab);
    const n = (await pics()).length;
    await ui.choose(() => ui.tool("插入图片").click(), image() as never);
    await ui.idle();
    assert.equal((await pics()).length, n + 1);
  }
  await ui.choose(() => ui.tool("插入图片").click(), {
    name: "p.webp",
    mimeType: "image/webp",
    buffer: await webp(ui),
  } as never);
  await ui.idle();
  assert.equal((await pics()).length, 3, "webp 也能插入");
});
const webp = async (ui: UI) =>
  Buffer.from(
    await ui.page.evaluate(async () => {
      const c = new OffscreenCanvas(40, 30);
      c.getContext("2d")!.fillRect(0, 0, 40, 30);
      const b = new Uint8Array(await (await c.convertToBlob({ type: "image/webp" })).arrayBuffer());
      return btoa(String.fromCharCode(...b));
    }),
    "base64",
  );

run("框选多个对象一起移动、删除", async (ui) => {
  await ui.tab("编辑");
  await ui.drag([
    [40, 555],
    [380, 640],
  ]);
  const n = await ui.state((s) => [s.sel!.blocks.length, s.sel!.objects.length]);
  assert.deepEqual(n, [4, 4]);
  assert.equal(await ui.inspector().locator("h2").textContent(), "8 项");
  await ui.number(ui.inspector().getByLabel("X", { exact: true }), 80);
  const c = await ui.content();
  near(c.blocks.find((b) => b.text.startsWith("湾内"))!.x, 80 + 70.9 - 58.5, 1, "整组右移");
  await ui.key("Escape");
  await ui.key("Delete");
  assert.equal((await ui.content()).blocks.length, c.blocks.length - 4);
  await ui.key("Control+z");
  assert.equal((await ui.content()).blocks.length, c.blocks.length);
});

run("链接：添加网址与页码、修改、删除、点击跳转", async (ui) => {
  const links = async () => (await ui.content()).annots.filter((a) => a.type === "link");
  await ui.tab("编辑");
  await ui.pick("添加链接");
  await ui.drag([
    [60, 95],
    [300, 120],
  ]);
  await ui.button("取消").click();
  await ui.idle();
  assert.equal((await links()).length, 0);
  await ui.drag([
    [60, 95],
    [300, 120],
  ]);
  assert.ok(await ui.button("添加链接").isDisabled());
  await ui.dialog().getByLabel("网址").fill("javascript:alert(1)");
  assert.ok(await ui.button("添加链接").isDisabled(), "不收脚本链接");
  await ui.dialog().getByLabel("网址").fill("example.com/a");
  await ui.button("添加链接").click();
  await ui.idle();
  assert.deepEqual((await links())[0].link, { uri: "https://example.com/a" });
  await ui.drag([
    [60, 560],
    [300, 580],
  ]);
  await ui.button("页面").click();
  await ui.dialog().getByLabel("目标页码").fill("9");
  assert.ok(await ui.button("添加链接").isDisabled(), "超出页数");
  await ui.dialog().getByLabel("目标页码").fill("4");
  await ui.key("Enter");
  assert.deepEqual((await links())[1].link, { page: 3 });

  await ui.pick("编辑链接");
  assert.equal(await ui.page.locator(".link-area").count(), 2);
  await ui.click(150, 108);
  assert.equal(await ui.inspector().locator("h2").textContent(), "链接");
  assert.equal(await ui.inspector().locator(".link-target").textContent(), "https://example.com/a");
  await panel(ui, "修改链接").click();
  assert.equal(await ui.dialog().getByLabel("网址").inputValue(), "https://example.com/a");
  await ui.dialog().getByLabel("网址").fill("someone@example.com");
  await ui.button("保存").click();
  await ui.idle();
  assert.deepEqual((await links())[0].link, { uri: "mailto:someone@example.com" });
  await ui.click(150, 108);
  await panel(ui, "修改链接").click();
  await ui.dialog().getByLabel("网址").fill("https://example.com/b");
  await ui.button("关闭").click();
  await ui.idle();
  await ui.click(150, 108);
  await panel(ui, "修改链接").click();
  await ui.dialog().getByLabel("网址").fill("https://example.com/b");
  await ui.button("保存").click();
  await ui.idle();

  await ui.page.context().route("https://example.com/**", (r) => r.fulfill({ body: "ok" }));
  await ui.pick("选择");
  await ui.click(150, 108);
  await ui.button("取消").click();
  await ui.click(150, 108);
  const [popup] = await Promise.all([ui.page.context().waitForEvent("page"), ui.button("打开").click()]);
  await popup.waitForLoadState();
  assert.equal(popup.url(), "https://example.com/b");
  await popup.close();
  await ui.click(150, 570);
  assert.equal(await ui.state((s) => s.current), 3, "页内链接跳到第 4 页");

  await ui.pick("编辑链接");
  await ui.click(150, 108);
  await panel(ui, "修改链接").click();
  await ui.button("删除链接").click();
  await ui.idle();
  await ui.click(150, 570);
  await panel(ui, "删除").click();
  await ui.idle();
  assert.equal((await links()).length, 0);
});

run("裁剪：仅本页、全部页、恢复原尺寸、取消", async (ui) => {
  const sizes = () => ui.state((s) => s.doc!.pages.map((p) => Math.round(p.w)));
  const bar = ui.page.locator(".cropbar");
  for (const [tab, label] of [
    ["编辑", "裁剪页面"],
    ["页面", "裁剪"],
  ] as const) {
    await ui.tab(tab);
    await ui.pick(label);
    assert.ok(await bar.getByRole("button", { name: "裁剪", exact: true }).isDisabled());
    await ui.drag([
      [50, 60],
      [350, 260],
    ]);
    await bar.getByRole("button", { name: "仅本页" }).click();
    await bar.getByRole("button", { name: "裁剪", exact: true }).click();
    await ui.idle();
    assert.deepEqual(await sizes(), [300, 595, 595, 595, 842]);
    await bar.getByRole("button", { name: "恢复原尺寸" }).click();
    await ui.idle();
    assert.deepEqual(await sizes(), [595, 595, 595, 595, 842]);
    await ui.drag([
      [50, 60],
      [350, 260],
    ]);
    await bar.getByRole("button", { name: "全部页" }).click();
    await bar.getByRole("button", { name: "裁剪", exact: true }).click();
    await ui.idle();
    assert.deepEqual(await sizes(), [300, 300, 300, 300, 300]);
    await ui.page.waitForFunction(() => {
      const c = document.querySelector<HTMLCanvasElement>(".page .page-bitmap")!;
      return c.width > 0 && Math.abs(c.width / c.height - 1.5) < 0.02;
    });
    await ui.shot("cropped");
    await bar.getByRole("button", { name: "恢复原尺寸" }).click();
    await ui.idle();
    assert.deepEqual(await sizes(), [595, 595, 595, 595, 842], "全部恢复");
    await bar.getByRole("button", { name: "取消" }).click();
    await ui.idle();
    assert.equal(await bar.count(), 0);
  }
});

run("截图：复制到剪贴板、另存", async (ui) => {
  for (const tab of ["常用", "编辑"]) {
    await ui.tab(tab);
    await ui.pick("截图");
    await ui.drag([
      [57, 170],
      [357, 320],
    ]);
    assert.equal(await ui.toast(), "截图已复制");
    const size = await ui.page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const b = await createImageBitmap(await item.getType("image/png"));
      return [b.width, b.height];
    });
    near(size[0] / size[1], 2, 0.02, "截图宽高比");
    const d = await ui.download(() => ui.page.locator(`${TOAST} .toast-action`).click());
    assert.equal(d.name, "snapshot.png");
    assert.ok(d.bytes.length > 5000);
  }
});

run("附件：添加、另存、删除", async (ui) => {
  await ui.tab("编辑");
  await ui.pick("附件");
  await ui.choose(() => ui.page.locator(".files").getByRole("button", { name: "添加附件" }).click(), {
    name: "数据.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("a,b\n1,2"),
  });
  assert.equal(await ui.page.locator(".files li b").textContent(), "数据.csv");
  const d = await ui.download(() => ui.page.locator(".files").getByRole("button", { name: "另存 数据.csv" }).click());
  assert.equal(d.bytes.toString(), "a,b\n1,2");
  const out = await ui.download(() => ui.page.keyboard.press("Control+s"));
  assert.equal((await ui.reopen(out.bytes)).attachments[0].name, "数据.csv");
  await ui.page.locator(".files").getByRole("button", { name: "删除 数据.csv" }).click();
  await ui.idle();
  assert.equal(await ui.page.locator(".side-empty").textContent(), "没有附件");
  assert.ok(png().length);
});

/** 右侧几何框逐项改，核对对象真的到位 */
async function geometry(
  ui: UI,
  what: string,
  read: () => Promise<{ x: number; y: number; w: number; h: number }>,
  to = { X: 90, Y: 640, 宽: 120, 高: 40 },
) {
  for (const [label, key] of [
    ["X", "x"],
    ["Y", "y"],
    ["宽", "w"],
    ["高", "h"],
  ] as const) {
    await ui.number(ui.inspector().getByLabel(label, { exact: true }), to[label]);
    near((await read())[key], to[label], 0.5, `${what} ${label}`);
  }
}

run("几何输入框：图片、链接、密文标记、多选", async (ui) => {
  await ui.tab("编辑");
  await ui.click(300, 250);
  await geometry(ui, "图片", async () => (await ui.content()).objects.find((o) => o.kind === "image")!.rect, {
    X: 60,
    Y: 170,
    宽: 300,
    高: 120,
  });
  await ui.pick("添加链接");
  await ui.drag([
    [100, 650],
    [200, 700],
  ]);
  await ui.dialog().getByLabel("网址").fill("https://example.com");
  await ui.button("添加链接").click();
  await ui.idle();
  await ui.pick("编辑链接");
  await ui.click(150, 675);
  await geometry(ui, "链接", async () => (await ui.content()).annots.find((a) => a.type === "link")!.rect);
  await ui.tab("保护");
  await ui.pick("标记密文");
  await ui.drag([
    [300, 650],
    [400, 700],
  ]);
  await ui.pick("选择");
  await ui.click(350, 675);
  await geometry(ui, "密文标记", async () => (await ui.annots())[0].rect, { X: 310, Y: 645, 宽: 90, 高: 50 });
  await ui.key("Escape");
  await ui.key("Escape");

  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [60, 650],
    [110, 680],
  ]);
  await ui.drag([
    [130, 650],
    [180, 680],
  ]);
  await ui.pick("选批注");
  await ui.click(85, 665);
  await ui.click(155, 665, 0, { shift: true });
  assert.equal(await ui.inspector().locator("h2").textContent(), "2 项");
  const all = async () => {
    const l = (await ui.annots()).filter((a) => a.type === "square").map((a) => a.rect);
    const x = Math.min(...l.map((r) => r.x)),
      y = Math.min(...l.map((r) => r.y));
    return { x, y, w: Math.max(...l.map((r) => r.x + r.w)) - x, h: Math.max(...l.map((r) => r.y + r.h)) - y };
  };
  await geometry(ui, "多选", all, { X: 70, Y: 655, 宽: 180, 高: 50 });
  await panel(ui, "删除").click();
  await ui.idle();
  assert.equal((await ui.annots()).length, 1);
});

run("链接对话框：关闭、取消、网址改成页码", async (ui) => {
  await ui.tab("编辑");
  await ui.pick("添加链接");
  await ui.drag([
    [100, 650],
    [200, 700],
  ]);
  await ui.button("关闭").click();
  await ui.idle();
  await ui.drag([
    [100, 650],
    [200, 700],
  ]);
  await ui.button("页面").click();
  await ui.button("网址").click();
  await ui.dialog().getByLabel("网址").fill("https://example.com");
  await ui.button("添加链接").click();
  await ui.idle();
  await ui.pick("编辑链接");
  await ui.click(150, 675);
  await panel(ui, "修改链接").click();
  await ui.button("取消").click();
  await ui.idle();
  await ui.click(150, 675);
  await panel(ui, "修改链接").click();
  await ui.button("页面").click();
  await ui.dialog().getByLabel("目标页码").fill("2");
  await ui.button("保存").click();
  await ui.idle();
  const link = async () => (await ui.content()).annots.find((a) => a.type === "link")?.link;
  assert.deepEqual(await link(), { page: 1 });
  await ui.click(150, 675);
  await panel(ui, "修改链接").click();
  await ui.page.waitForTimeout(80);
  assert.equal(await ui.dialog().getByLabel("目标页码").inputValue(), "2");
  await ui.button("网址").click();
  await ui.dialog().getByLabel("网址").fill("https://example.com/c");
  await ui.button("保存").click();
  await ui.idle();
  assert.deepEqual(await link(), { uri: "https://example.com/c" });
});
