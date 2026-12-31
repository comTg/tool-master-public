// 外壳：文件菜单、撤销、底栏、侧栏、缩略图、查找替换、快捷键、各种提示框。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SAMPLE, type UI, image, near, pdfFile, png, suite } from "./driver";
import { simplePdf } from "./fixtures";

const run = suite("外壳");

const menu = async (ui: UI, item: string) => {
  await ui.page.locator(".file-name").click();
  return ui.page.getByRole("menuitem", { name: item });
};
const press = async (ui: UI, scope: string, name: string) => {
  await ui.page.locator(scope).getByRole("button", { name, exact: true }).click();
  await ui.idle();
};

run(
  "没有文档时：两个按钮都能进入编辑",
  async (ui) => {
    for (const name of ["导出"]) assert.ok(await ui.page.locator(".topbar").getByRole("button", { name }).isDisabled());
    assert.ok(await ui.tool("编辑").isDisabled());
    await ui.choose(
      () => ui.page.locator(".empty").getByRole("button", { name: "打开 PDF" }).click(),
      pdfFile(await simplePdf(2), "two.pdf") as never,
    );
    assert.deepEqual(await ui.state((s) => [s.fileName, s.doc?.pages.length]), ["two.pdf", 2]);
  },
  { empty: true },
);

run(
  "没有文档时：新建空白",
  async (ui) => {
    await ui.page.locator(".empty").getByRole("button", { name: "新建空白" }).click();
    await ui.page.waitForFunction(() => !!window.pdfEditor!.s.doc);
    assert.deepEqual(await ui.state((s) => [s.fileName, s.doc?.pages.length]), ["未命名.pdf", 1]);
    assert.equal(await ui.page.locator(".empty").count(), 0);
  },
  { empty: true },
);

run("文件菜单：打开、新建、导出；有修改时先确认", async (ui) => {
  let d = await ui.download(async () => (await menu(ui, "导出")).click());
  assert.equal(d.name, "sample.pdf");
  assert.equal((await ui.reopen(d.bytes)).doc.pages.length, 5);
  await ui.choose(async () => (await menu(ui, "打开")).click(), pdfFile(await simplePdf(3), "three.pdf") as never);
  assert.equal(await ui.state((s) => s.doc?.pages.length), 3);

  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [100, 100],
    [200, 180],
  ]);
  await (await menu(ui, "新建空白")).click();
  await ui.button("取消").click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.doc?.pages.length), 3, "取消后留在原文档");
  await (await menu(ui, "新建空白")).click();
  await ui.button("放弃修改并新建").click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.fileName), "未命名.pdf");

  await ui.pick("矩形");
  await ui.drag([
    [100, 100],
    [200, 180],
  ]);
  await ui.choose(
    async () => {
      await ui.key("Control+o");
    },
    pdfFile(await simplePdf(3), "three.pdf") as never,
  );
  await ui.button("放弃修改并打开").click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.fileName), "three.pdf");
  d = await ui.download(() => ui.page.locator(".topbar").getByRole("button", { name: "导出" }).click());
  assert.equal(d.name, "three.pdf");
  d = await ui.download(() => ui.page.keyboard.press("Control+s"));
  assert.equal(d.name, "three.pdf");

  // 菜单能用 Esc 和点外面关掉
  await ui.page.locator(".file-name").click();
  await ui.page.keyboard.press("Escape");
  assert.equal(await ui.page.locator(".menu").count(), 0);
  await ui.page.locator(".file-name").click();
  await ui.page.mouse.click(700, 500);
  assert.equal(await ui.page.locator(".menu").count(), 0);
});

run("分类标签与每个分类的工具：全部可用、切换后高亮正确", async (ui) => {
  const expected: Record<string, string> = {
    常用: "选择 抓手 编辑 添加文字 插入图片 高亮 下划线 波浪线 便签 箭头 矩形 图章 手写签名 截图",
    编辑: "选择 抓手 编辑 添加文字 插入图片 添加链接 编辑链接 裁剪页面 截图 附件",
    批注: "选择 抓手 选批注 高亮 区域高亮 手绘高亮 下划线 波浪线 删除线 替换文本 插入符 校对修订 便签 文本框 引线标注",
    绘图: "选择 抓手 选批注 矩形 椭圆 直线 箭头 多边形 折线 云状框 手绘笔 橡皮擦 图章 测距 周长 面积",
    页面: "空白页 合并文档 裁剪 水印 页面背景 页眉页脚 贝茨页码 拼合图层 压缩优化",
    表单: "选择 抓手 预览 文本域 日期域 条码域 复选框 单选框 下拉框 列表框 照片框 签名域",
    保护: "选择 抓手 手写签名 数字签章 待签占位 标记密文 搜索涂黑 清理元数据 加密锁",
  };
  for (const [tab, tools] of Object.entries(expected)) {
    await ui.tab(tab);
    assert.equal((await ui.page.locator(".toolbar .tool span").allTextContents()).join(" "), tools);
    assert.equal(await ui.page.locator(".toolbar .tool:disabled").count(), 0);
    for (const button of await ui.page.locator(".toolbar .tool[aria-pressed]").all()) {
      await button.click();
      await ui.idle();
      assert.equal(await button.getAttribute("aria-pressed"), "true");
      assert.equal(await ui.page.locator(".toolbar .tool[aria-pressed=true]").count(), 1);
      // 点了工具要么没有面板，要么面板里有内容
      const panel = ui.inspector();
      if (await panel.count())
        assert.ok((await panel.innerText()).trim(), `${tab} ${await button.innerText()} 留了空面板`);
    }
  }
});

run("工具条在窄窗口里不丢按钮", async (ui) => {
  const apart = async (sel: string) => {
    const boxes = await ui.page.locator(sel).evaluateAll((l) =>
      l
        .filter((e) => e.getClientRects().length)
        .map((e) => {
          const r = e.getBoundingClientRect();
          return { n: e.getAttribute("aria-label") ?? e.textContent, x: r.x, y: r.y, r: r.right, b: r.bottom };
        }),
    );
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1))
        assert.ok(
          Math.min(a.r, b.r) - Math.max(a.x, b.x) < 1 || Math.min(a.b, b.b) - Math.max(a.y, b.y) < 1,
          `${a.n} 与 ${b.n} 重叠`,
        );
  };
  for (const width of [1280, 1024, 900, 768, 640, 480, 390]) {
    await ui.page.setViewportSize({ width, height: 800 });
    for (const tab of ["批注", "绘图", "表单"]) {
      await ui.tab(tab);
      const last = ui.page.locator(".toolbar .tool").last();
      await last.scrollIntoViewIfNeeded();
      const b = (await last.boundingBox())!;
      assert.ok(
        b.x >= 0 && b.x + b.width <= width + 1,
        `${width}px 下「${tab}」最后一个按钮够不着：${JSON.stringify(b)}`,
      );
      await last.click();
      await ui.idle();
      // 窄到属性面板变成底部抽屉时，把手能开能合
      const handle = ui.inspector().getByRole("button", { name: "属性" });
      if (await handle.isVisible()) {
        const was = await handle.getAttribute("aria-expanded");
        for (const open of [was !== "true", was === "true"]) {
          await handle.click();
          assert.equal(await handle.getAttribute("aria-expanded"), String(open), `${width}px 下「${tab}」的属性抽屉`);
          assert.equal(await ui.inspector().locator("h2").isVisible(), open, "收起后内容不占地方");
        }
      }
    }
    await apart(".topbar :is(button, [role=tab])");
    await apart(".bottombar :is(button, input, select)");
    assert.ok((await ui.page.getByLabel("页码", { exact: true }).boundingBox())!.width > 30, "页码框不能被挤没");
    const out = (await ui.page.locator(".export").boundingBox())!;
    assert.ok(out.x + out.width <= width + 1, `${width}px 下导出按钮超出窗口`);
  }
  await ui.shot("narrow");
});

run("底栏：翻页、页码、三种版面、夜间、缩放、放大镜", async (ui) => {
  const bar = ".bottombar",
    current = () => ui.state((s) => s.current);
  assert.ok(await ui.page.locator(bar).getByRole("button", { name: "首页" }).isDisabled());
  await press(ui, bar, "下一页");
  assert.equal(await current(), 1);
  await press(ui, bar, "末页");
  assert.equal(await current(), 4);
  await press(ui, bar, "上一页");
  assert.equal(await current(), 3);
  await press(ui, bar, "首页");
  assert.equal(await current(), 0);
  const input = ui.page.getByLabel("页码", { exact: true });
  await input.click();
  await input.fill("3");
  await input.press("Enter");
  await ui.idle();
  assert.equal(await current(), 2);
  await input.click();
  await input.fill("99");
  await input.press("Enter");
  await ui.idle();
  assert.equal(await current(), 4, "超出页数时停在末页");
  await input.click();
  await input.fill("2");
  await input.press("Escape");
  assert.equal(await input.inputValue(), "5", "Esc 放弃输入");

  await press(ui, bar, "单页");
  assert.equal(await ui.page.locator(".page").count(), 1);
  await press(ui, bar, "上一页");
  assert.equal(await ui.page.locator(".page").getAttribute("data-page"), "3");
  await ui.page.mouse.move(700, 500);
  for (let i = 0; i < 12 && (await current()) === 3; i++) {
    await ui.page.mouse.wheel(0, 400);
    await ui.page.waitForTimeout(120);
  }
  assert.equal(await current(), 4, "滚到底翻到下一页");
  await press(ui, bar, "双页");
  assert.equal(await ui.page.locator(".page").count(), 5);
  const [a, b] = [
    (await ui.page.locator(".page").nth(0).boundingBox())!,
    (await ui.page.locator(".page").nth(1).boundingBox())!,
  ];
  assert.ok(Math.abs(a.y - b.y) < 2 && b.x > a.x + a.width, "两页并排");
  await press(ui, bar, "首页");
  await press(ui, bar, "下一页");
  assert.equal(await current(), 2, "双页模式一次翻两页");
  await press(ui, bar, "连续滚动");
  assert.equal(await ui.state((s) => s.view), "continuous");

  // 换版面不能丢掉正在看的那页
  for (const start of [2, 4])
    for (const views of [
      ["单页", "双页"],
      ["双页", "单页"],
      ["双页", "连续滚动"],
      ["单页", "连续滚动"],
    ]) {
      await ui.eval(({ e, a }) => e.goToPage(a), start);
      await ui.idle();
      for (const v of views) {
        await press(ui, bar, v);
        await ui.page.waitForTimeout(80);
        assert.equal(await current(), start, `${views.join("→")} 应停在第 ${start + 1} 页`);
      }
      await press(ui, bar, "连续滚动");
    }
  await ui.page.getByLabel("缩放", { exact: true }).selectOption("25");
  await press(ui, bar, "首页");
  await ui.page.waitForTimeout(80);
  for (let i = 1; i < 5; i++) {
    await press(ui, bar, "下一页");
    await ui.page.waitForTimeout(60);
    assert.equal(await current(), i, "一屏放下多页时也逐页翻");
  }
  await ui.page.getByLabel("缩放", { exact: true }).selectOption("fit");
  await press(ui, bar, "首页");

  const day = await ui.pixels(ui.page.locator(".page").first());
  await press(ui, bar, "夜间模式");
  assert.notEqual(await ui.pixels(ui.page.locator(".page").first()), day);
  await ui.shot("night");
  await press(ui, bar, "夜间模式");

  const zoom = async () => Math.round((await ui.state((s) => s.zoom)) * 75);
  const select = ui.page.getByLabel("缩放", { exact: true });
  const fitted = await zoom();
  await select.selectOption("100");
  assert.equal(await zoom(), 100);
  await press(ui, bar, "放大");
  assert.equal(await zoom(), 125);
  await press(ui, bar, "缩小");
  await press(ui, bar, "缩小");
  assert.equal(await zoom(), 75);
  await select.selectOption("fit");
  await ui.idle();
  assert.equal(await ui.state((s) => s.fit), true);
  await select.selectOption("200");
  await ui.idle();
  await press(ui, bar, "适合宽度");
  assert.equal(await zoom(), fitted);
  await ui.key("Control+=");
  near(await zoom(), fitted * 1.2, 1, "Ctrl+=");
  await ui.key("Control+-");
  await ui.key("Control+0");
  assert.equal(await zoom(), fitted);
  await ui.page.mouse.move(800, 400);
  await ui.page.keyboard.down("Control");
  await ui.page.mouse.wheel(0, -60);
  await ui.page.keyboard.up("Control");
  await ui.idle();
  assert.ok((await zoom()) > fitted + 4, "Ctrl+滚轮放大");

  await press(ui, bar, "放大镜");
  await ui.page.mouse.move(700, 420);
  await ui.page.mouse.move(720, 430);
  await ui.page.waitForTimeout(150);
  assert.ok(await ui.page.locator(".loupe").isVisible());
  await ui.shot("loupe");
  await press(ui, bar, "放大镜");
  assert.equal(await ui.page.locator(".loupe").count(), 0);
});

run("侧栏：四个面板、收起展开、目录跳转", async (ui) => {
  await ui.open(await simplePdf(3, true), "outline.pdf");
  await press(ui, ".sidebar", "目录");
  assert.deepEqual(await ui.page.locator(".outline-title").allTextContents(), ["第一章", "第一节", "第二章"]);
  await ui.page.getByRole("button", { name: "收起", exact: true }).click();
  assert.equal(await ui.page.locator(".outline-title").count(), 2);
  await ui.page.getByRole("button", { name: "展开", exact: true }).first().click();
  await ui.page.locator(".outline-title").nth(2).click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.scrollTo?.page), 2);
  await press(ui, ".sidebar", "批注列表");
  assert.equal(await ui.page.locator(".side-empty").textContent(), "没有批注");
  await press(ui, ".sidebar", "附件");
  assert.equal(await ui.page.locator(".side-empty").textContent(), "没有附件");
  await press(ui, ".sidebar", "缩略图");
  assert.equal(await ui.page.locator(".thumb").count(), 3);
  await press(ui, ".sidebar", "收起侧栏");
  assert.equal(await ui.page.locator(".sidebar").count(), 0);
  await ui.page.getByRole("button", { name: "展开侧栏" }).click();
  assert.equal(await ui.page.locator(".thumb").count(), 3);
});

run("缩略图：跳转、多选、拖动排序、键盘、删除", async (ui) => {
  await ui.open(await simplePdf(4), "four.pdf");
  const thumb = (i: number) => ui.page.locator(".thumb").nth(i);
  const order = async () =>
    (await Promise.all([0, 1, 2, 3].slice(0, await ui.page.locator(".thumb").count()).map((i) => ui.texts(i))))
      .flat()
      .join(",");
  await thumb(2).click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.current), 2);
  assert.equal(await ui.state((s) => s.pageSel.length), 0, "单击只跳转不留选中");
  await thumb(0).click({ modifiers: ["Control"] });
  await thumb(2).click({ modifiers: ["Control"] });
  assert.equal(await ui.state((s) => s.pageSel.length), 2);
  await thumb(2).click({ modifiers: ["Control"] });
  assert.equal(await ui.state((s) => s.pageSel.length), 1);
  await thumb(0).click();
  await thumb(2).click({ modifiers: ["Shift"] });
  assert.equal(await ui.state((s) => s.pageSel.length), 3);
  await thumb(3).click();
  const to = (await thumb(0).boundingBox())!,
    from = (await thumb(3).boundingBox())!;
  await ui.page.mouse.move(from.x + 30, from.y + 30);
  await ui.page.mouse.down();
  await ui.page.mouse.move(to.x + 30, to.y + 6, { steps: 8 });
  await ui.page.mouse.up();
  await ui.idle();
  assert.equal(await order(), "Page 4,Page 1,Page 2,Page 3");
  await thumb(0).click();
  await ui.key("ArrowDown");
  assert.equal(await ui.state((s) => s.current), 1);
  await thumb(1).click({ modifiers: ["Control"] });
  await ui.key("Delete");
  assert.equal(await ui.page.locator(".thumb").count(), 3);
  assert.equal(await order(), "Page 4,Page 2,Page 3");
  await thumb(0).focus();
  await ui.key("Control+a");
  await ui.key("Delete");
  assert.equal(await ui.toast(), "至少要保留一页");
});

run("批注列表：定位、双击改内容、删除", async (ui) => {
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag(
    [
      [100, 100],
      [200, 160],
    ],
    1,
  );
  await ui.drag(
    [
      [100, 100],
      [200, 160],
    ],
    2,
  );
  await press(ui, ".sidebar", "批注列表");
  assert.deepEqual(await ui.page.locator(".comments h3").allTextContents(), ["第 2 页", "第 3 页"]);
  await ui.page.locator(".comment-head").first().click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.current), 1);
  await ui.page.locator(".comment-head").first().dblclick();
  const box = ui.page.locator(".comment textarea");
  await box.fill("取消掉");
  await box.press("Escape");
  assert.equal((await ui.annots(1))[0].contents, undefined);
  await ui.page.locator(".comment-head").first().dblclick();
  await box.fill("要复核");
  await box.press("Control+Enter");
  await ui.idle();
  assert.equal(await ui.page.locator(".comment p").textContent(), "要复核");
  await ui.page.locator(".comment p").dblclick();
  await box.fill("再改");
  await ui.page.mouse.click(700, 850);
  await ui.idle();
  assert.equal((await ui.annots(1))[0].contents, "再改");
  await press(ui, ".sidebar .comment >> nth=0", "删除矩形");
  assert.equal((await ui.annots(1)).length, 0);
  assert.equal(await ui.page.locator(".comment").count(), 1);
});

run("查找替换：计数、大小写、上下一个、点结果、替换一处与全部", async (ui) => {
  await press(ui, ".topbar", "查找与替换");
  const q = ui.page.getByLabel("查找", { exact: true }),
    count = () => ui.page.locator(".findbar .count").textContent();
  await q.fill("OBSERVATORY");
  await ui.page.waitForTimeout(260);
  await ui.idle();
  const all = Number((await count())!.split("/")[1]);
  assert.ok(all > 3);
  await press(ui, ".findbar", "区分大小写");
  await ui.page.waitForTimeout(260);
  await ui.idle();
  assert.equal(await count(), "0/0");
  await press(ui, ".findbar", "区分大小写");
  await q.fill("潮位");
  await ui.page.waitForTimeout(260);
  await ui.idle();
  const total = Number((await count())!.split("/")[1]);
  assert.ok(total >= 2);
  await press(ui, ".findbar", "下一个");
  assert.equal(await count(), `2/${total}`);
  await press(ui, ".findbar", "上一个");
  await press(ui, ".findbar", "上一个");
  assert.equal(await count(), `${total}/${total}`);
  await q.press("Enter");
  assert.equal(await count(), `1/${total}`);
  await q.press("Shift+Enter");
  assert.equal(await count(), `${total}/${total}`);
  await ui.page.locator(".hits button").first().click();
  await ui.idle();
  assert.equal(await count(), `1/${total}`);
  const to = ui.page.getByLabel("替换为");
  await to.fill("水位");
  await press(ui, ".findbar", "替换");
  await ui.page.waitForTimeout(100);
  await ui.idle();
  assert.equal((await count())!.split("/")[1], String(total - 1));
  await press(ui, ".findbar", "全部");
  await ui.page.waitForTimeout(100);
  await ui.idle();
  assert.equal(await count(), "0/0");
  assert.equal(await ui.toast(), `已替换 ${total - 1} 处`);
  await q.fill("水位");
  await ui.page.waitForTimeout(260);
  await ui.idle();
  assert.ok(Number((await count())!.split("/")[1]) >= total);
  await press(ui, ".findbar", "关闭");
  assert.equal(await ui.page.locator(".findbar").count(), 0);
  await ui.key("Control+f");
  assert.equal(await ui.page.locator(".findbar").count(), 1);
  await press(ui, ".topbar", "查找与替换");
  assert.equal(await ui.page.locator(".findbar").count(), 0);
});

run("单键快捷键、空格抓手、Esc、方向键微调、全选", async (ui) => {
  const keys: Record<string, string> = {
    v: "select",
    h: "hand",
    e: "edit",
    t: "text",
    n: "note",
    m: "highlight",
    u: "underline",
    s: "strikeout",
    r: "square",
    a: "arrow",
    o: "circle",
    l: "line",
    p: "ink",
    x: "redact",
  };
  for (const [k, tool] of Object.entries(keys)) {
    await ui.key(k);
    assert.equal(await ui.state((s) => s.tool), tool, `快捷键 ${k}`);
  }
  await ui.key("Escape");
  assert.equal(await ui.state((s) => s.tool), "select");
  await ui.choose(() => ui.page.keyboard.press("i"), image() as never);
  assert.equal(await ui.state((s) => s.sel?.objects.length), 1);
  await ui.key("Escape");
  const top = () => ui.page.locator(".viewer").evaluate((el) => el.scrollTop);
  const before = await top();
  await ui.page.mouse.move(700, 600);
  await ui.page.keyboard.down("Space");
  await ui.page.mouse.down();
  await ui.page.mouse.move(700, 400, { steps: 4 });
  await ui.page.mouse.up();
  await ui.page.keyboard.up("Space");
  near(await top(), before + 200, 2, "空格拖动画布");
  assert.equal(await ui.state((s) => s.spaceHand), false);
  await ui.pick("抓手");
  await ui.page.mouse.move(700, 400);
  await ui.page.mouse.down();
  await ui.page.mouse.move(700, 500, { steps: 4 });
  await ui.page.mouse.up();
  near(await top(), before + 100, 2, "抓手拖动画布");

  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [100, 650],
    [200, 700],
  ]);
  await ui.pick("选择");
  await ui.click(150, 675);
  const x = (await ui.annots())[0].rect.x;
  await ui.key("ArrowRight");
  await ui.key("Shift+ArrowRight");
  await ui.key("ArrowLeft");
  near((await ui.annots())[0].rect.x, x + 10, 0.2, "方向键");
  await ui.key("Control+z");
  await ui.key("Control+z");
  await ui.key("Control+z");
  near((await ui.annots())[0].rect.x, x, 0.01, "Ctrl+Z");
  await ui.key("Control+y");
  near((await ui.annots())[0].rect.x, x + 1, 0.2, "Ctrl+Y");
  await ui.key("Control+Shift+z");
  near((await ui.annots())[0].rect.x, x + 11, 0.2, "Ctrl+Shift+Z");
  await ui.key("Escape");
  await ui.key("Control+a");
  assert.deepEqual(await ui.state((s) => [s.sel?.annots.length, s.sel?.blocks.length]), [1, 0]);
  await ui.key("e");
  await ui.key("Control+a");
  assert.ok((await ui.state((s) => s.sel!.blocks.length)) > 10);
});

run("选择工具：拖选复制文字", async (ui) => {
  await ui.drag([
    [57, 384],
    [300, 384],
  ]);
  await ui.page.waitForFunction(() => !!window.pdfEditor!.s.textSel);
  const text = await ui.state((s) => s.textSel?.text);
  assert.match(text!, /^本年度，雾屿潮汐观测站/);
  await ui.key("Control+c");
  assert.equal(await ui.page.evaluate(() => navigator.clipboard.readText()), text);
  assert.equal(await ui.toast(), "已复制");
});

run("拖放文件：PDF 打开、图片落到指针处；粘贴图片", async (ui) => {
  const drop = (name: string, type: string, bytes: Uint8Array, x: number, y: number) =>
    ui.page.evaluate(
      async ([name, type, b64, x, y]) => {
        const data = new DataTransfer();
        data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
        const el = document.elementFromPoint(x, y)!;
        for (const t of ["dragenter", "dragover", "drop"])
          el.dispatchEvent(
            new DragEvent(t, { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }),
          );
        await new Promise((r) => setTimeout(r, 200));
      },
      [name, type, Buffer.from(bytes).toString("base64"), x, y] as const,
    );
  const [x, y] = await ui.at(300, 660);
  await drop("p.png", "image/png", png(), x, y);
  await ui.idle();
  const pic = (await ui.content()).objects.filter((o) => o.kind === "image").at(-1)!;
  near(pic.rect.x + pic.rect.w / 2, 300, 1, "图片中心 x");
  near(pic.rect.y + pic.rect.h / 2, 660, 1, "图片中心 y");
  await ui.page.evaluate(async (b64) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "c.png", { type: "image/png" }));
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 200));
  }, png().toString("base64"));
  await ui.idle();
  assert.equal(
    (await ui.content(await ui.state((s) => s.current))).objects.filter((o) => o.kind === "image").length >= 2,
    true,
  );
  await drop("a.txt", "text/plain", Buffer.from("x"), x, y);
  assert.equal(await ui.toast(), "只支持 PDF 和图片");
  await drop("d.pdf", "application/pdf", await simplePdf(2), x, y);
  await ui.button("放弃修改并打开").click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.fileName), "d.pdf");
});

run("关页面前提醒未导出的修改", async (ui) => {
  const asks = () =>
    ui.page.evaluate(() => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
  assert.equal(await asks(), false);
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [100, 650],
    [200, 700],
  ]);
  assert.equal(await asks(), true);
  await ui.download(() => ui.page.keyboard.press("Control+s"));
  assert.equal(await asks(), false, "导出后不再提醒");
});

run("坏文件给出提示，不影响当前文档", async (ui) => {
  ui.allow(/无法解析这个 PDF/);
  await ui.open(Buffer.from("not a pdf at all"), "bad.pdf");
  assert.ok((await ui.toast())!.length > 2);
  assert.equal(await ui.state((s) => s.fileName), "sample.pdf");
  assert.ok(readFileSync(SAMPLE).length);
});
