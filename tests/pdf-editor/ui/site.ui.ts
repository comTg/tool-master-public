// 放进站点之后才有的行为：整窗拖入、暗色主题、窄屏、站点外壳不受影响、站内跳转前的确认、裸壳模式。
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { EDITOR_URL, TOAST, type UI, pdfFile, suite } from "./driver";
import { simplePdf } from "./fixtures";

const run = suite("站点");

/** 对照页：和编辑器一样是带「返回工具首页」的工具页，顶栏结构相同 */
const OTHER = "/tool/mortgage-calculator";

/** 站内路由跳转（不整页刷新），编辑器的样式表会留在页面上 */
async function push(page: Page, path: string) {
  await page.waitForFunction(() => !!(window as unknown as { next?: { router?: unknown } }).next?.router);
  await page.evaluate(
    (p) => (window as unknown as { next: { router: { push(p: string): void } } }).next.router.push(p),
    path,
  );
  await page.waitForURL((u) => u.pathname === path, { timeout: 90_000 });
}

/** 向某个元素派发从外部拖文件进来的事件 */
async function dragFile(
  ui: UI,
  selector: string,
  types: string[],
  file: { name: string; type: string; bytes: Uint8Array },
) {
  await ui.page.evaluate(
    async ([selector, types, name, type, b64]) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
      const el = document.querySelector(selector)!;
      const r = el.getBoundingClientRect();
      const at = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
      for (const t of types) {
        el.dispatchEvent(
          new DragEvent(t, { dataTransfer: data, bubbles: true, cancelable: true, ...at, relatedTarget: null }),
        );
      }
      await new Promise((r) => setTimeout(r, 50));
    },
    [selector, types, file.name, file.type, Buffer.from(file.bytes).toString("base64")] as const,
  );
}

const overlay = (ui: UI) => ui.page.locator("body > div.pointer-events-none.fixed");

run("拖入文件：整个窗口都接收（含侧边栏），遮罩随进出显示", async (ui) => {
  const file = { name: "drop.pdf", type: "application/pdf", bytes: await simplePdf(2) };
  const outside = "[data-sidebar=sidebar]";
  assert.equal(await overlay(ui).count(), 0);
  await dragFile(ui, outside, ["dragenter", "dragover"], file);
  await overlay(ui).waitFor();
  const box = (await overlay(ui).boundingBox())!;
  const view = ui.page.viewportSize()!;
  assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, view.width, view.height], "遮罩铺满整个窗口");
  assert.match(await overlay(ui).innerText(), /松开/);
  await ui.shot("drop-overlay");
  // 拖出窗口
  await dragFile(ui, outside, ["dragleave"], file);
  await overlay(ui).waitFor({ state: "detached" });
  assert.equal(await ui.state((s) => s.fileName), "sample.pdf");
  // 在侧边栏松手同样打开，浏览器不跳走
  await dragFile(ui, outside, ["dragenter", "dragover", "drop"], file);
  await ui.page.waitForFunction(() => window.pdfEditor!.s.fileName === "drop.pdf");
  assert.equal(await overlay(ui).count(), 0);
  assert.equal(await ui.state((s) => s.doc?.pages.length), 2);
  assert.equal(new URL(ui.page.url()).pathname, new URL(EDITOR_URL).pathname);
});

/** 元素实际显示出来的底色亮度（0 黑 1 白）：沿祖先找第一个不透明的背景 */
async function luminance(ui: UI, selector: string, prop: "background" | "color") {
  return ui.page
    .locator(selector)
    .first()
    .evaluate((el, prop) => {
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const rgba = (c: string) => {
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = c;
        canvas.fillRect(0, 0, 1, 1);
        return canvas.getImageData(0, 0, 1, 1).data;
      };
      let node: Element | null = el;
      let px = rgba(getComputedStyle(el).color);
      if (prop === "background") {
        for (; node; node = node.parentElement) {
          px = rgba(getComputedStyle(node).backgroundColor);
          if (px[3] > 200) break;
        }
      }
      return (0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]) / 255;
    }, prop);
}

async function assertTheme(ui: UI, dark: boolean) {
  for (const area of [
    ".pdf-editor .topbar",
    ".pdf-editor .toolbar",
    ".pdf-editor .sidebar",
    ".pdf-editor .viewer",
    ".pdf-editor .bottombar",
  ]) {
    const bg = await luminance(ui, area, "background");
    assert.ok(dark ? bg < 0.35 : bg > 0.65, `${dark ? "暗" : "亮"}色下 ${area} 的底色亮度 ${bg.toFixed(2)}`);
  }
  const text = await luminance(ui, ".pdf-editor .toolbar .tool span", "color");
  assert.ok(dark ? text > 0.6 : text < 0.4, `${dark ? "暗" : "亮"}色下工具条文字亮度 ${text.toFixed(2)}`);
  const scheme = await ui.page.locator(".pdf-editor .toolbar").evaluate((el) => getComputedStyle(el).colorScheme);
  assert.match(scheme, dark ? /dark/ : /^(?!.*dark)/, "原生控件的配色跟着主题走");
}

run(
  "暗色主题跟随站点的 html.dark，切换即时生效",
  async (ui) => {
    // 站点左上角 Logo 按主题取色，服务端渲染的是浅色，记住了深色时开发模式会报水合不一致；与编辑器无关
    ui.allow(/hydrated[\s\S]*<Logo /);
    assert.ok(await ui.page.evaluate(() => document.documentElement.classList.contains("dark")));
    await assertTheme(ui, true);
    await ui.pick("手写签名");
    const dialog = await luminance(ui, ".pdf-editor dialog", "background");
    assert.ok(dialog < 0.35, `暗色下对话框底色亮度 ${dialog.toFixed(2)}`);
    await ui.shot("dark-dialog");
    await ui.page.keyboard.press("Escape");
    await ui.shot("dark");
    await ui.page.getByRole("button", { name: "切换到浅色模式" }).click();
    await ui.page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
    await ui.page.waitForTimeout(400);
    await assertTheme(ui, false);
    await ui.shot("light");
  },
  {
    // 系统是浅色、站点选了深色：只认 prefers-color-scheme 的话这里过不了
    context: { colorScheme: "light" },
    init: (page) => page.addInitScript(() => localStorage.setItem("tool-master-theme", "dark")),
  },
);

/** 元素中心点上确实是它自己（没被别的东西盖住），并且整个在视口里 */
async function tappable(ui: UI, selector: string, what: string) {
  const el = ui.page.locator(selector).first();
  await el.scrollIntoViewIfNeeded();
  const r = await el.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return {
      x: r.x,
      y: r.y,
      w: r.width,
      h: r.height,
      right: r.right,
      bottom: r.bottom,
      own: !!hit && (el === hit || el.contains(hit)),
      vw: innerWidth,
      vh: innerHeight,
    };
  });
  assert.ok(
    r.x >= -0.5 && r.right <= r.vw + 0.5 && r.y >= -0.5 && r.bottom <= r.vh + 0.5,
    `${what} 超出视口：${JSON.stringify(r)}`,
  );
  assert.ok(r.own, `${what} 被别的元素盖住：${JSON.stringify(r)}`);
  assert.ok(r.w >= 35.5 && r.h >= 35.5, `${what} 触屏点击目标不足 36px：${r.w.toFixed(0)}×${r.h.toFixed(0)}`);
}

async function noOverflow(ui: UI, what: string) {
  const over = await ui.page.evaluate(() => {
    const out: string[] = [];
    for (const el of [
      document.documentElement,
      document.body,
      ...document.querySelectorAll<HTMLElement>(
        ".pdf-editor, .pdf-editor .app, .pdf-editor .body, .pdf-editor .center",
      ),
    ]) {
      // 横向滚得动才算：overflow:hidden 的容器滚不动
      const x = getComputedStyle(el).overflowX;
      if (el.scrollWidth > el.clientWidth + 1 && x !== "hidden" && x !== "clip")
        out.push(`${el.tagName}.${el.className} ${el.scrollWidth}>${el.clientWidth}`);
    }
    if (document.documentElement.scrollWidth > innerWidth)
      out.push(`文档宽 ${document.documentElement.scrollWidth}>${innerWidth}`);
    return out;
  });
  assert.deepEqual(over, [], `${what}：不应出现横向滚动`);
}

run(
  "360px 触屏：无横向溢出，主要按钮点得到",
  async (ui) => {
    await noOverflow(ui, "打开文档后");
    assert.equal(await ui.page.locator(".pdf-editor .sidebar").count(), 0, "窄屏下侧栏默认收起");
    for (const [name, selector] of [
      ["文件菜单", ".pdf-editor .file-name"],
      ["撤销", ".pdf-editor .topbar [aria-label=撤销]"],
      ["重做", ".pdf-editor .topbar [aria-label=重做]"],
      ["查找", ".pdf-editor .topbar [aria-label=查找与替换]"],
      ["导出", ".pdf-editor .export"],
      ["分类标签", ".pdf-editor .tabstrip [role=tab]"],
      ["工具按钮", ".pdf-editor .toolbar .tool"],
      ["页码", ".pdf-editor .bottombar [aria-label=页码]"],
    ])
      await tappable(ui, selector, name);
    for (const tab of ["常用", "编辑", "批注", "绘图", "页面", "表单", "保护"]) {
      await ui.page.locator(".pdf-editor .tabstrip").getByRole("tab", { name: tab }).tap();
      await ui.idle();
      await noOverflow(ui, `「${tab}」分类`);
      await tappable(ui, ".pdf-editor .toolbar .tool >> nth=-1", `「${tab}」最后一个工具`);
    }
    // 拿着画图工具时属性抽屉先收起，点把手展开
    await ui.page.locator(".pdf-editor .tabstrip").getByRole("tab", { name: "绘图" }).tap();
    await ui.pick("矩形");
    const handle = ui.page.locator(".pdf-editor .inspector").getByRole("button", { name: "属性" });
    assert.equal(await handle.getAttribute("aria-expanded"), "false");
    await tappable(ui, ".pdf-editor .inspector .drawer-handle", "属性抽屉把手");
    await handle.tap();
    assert.equal(await handle.getAttribute("aria-expanded"), "true");
    assert.ok(await ui.page.locator(".pdf-editor .inspector input").first().isVisible());
    await noOverflow(ui, "属性抽屉展开");
    await ui.shot("360-drawer");
    await handle.tap();
    assert.equal(await handle.getAttribute("aria-expanded"), "false");
    // 侧栏展开后盖在画布上，不把页面挤宽
    await ui.page.locator(".pdf-editor .tabstrip").getByRole("tab", { name: "常用" }).tap();
    await ui.idle();
    const canvas = (await ui.page.locator(".pdf-editor .viewer").boundingBox())!;
    await ui.page.getByRole("button", { name: "展开侧栏" }).tap();
    await ui.page.locator(".pdf-editor .sidebar").waitFor();
    near((await ui.page.locator(".pdf-editor .viewer").boundingBox())!.width, canvas.width, "侧栏展开时画布宽度不变");
    await noOverflow(ui, "侧栏展开");
    await ui.shot("360-sidebar");
    await ui.page.getByRole("button", { name: "收起侧栏" }).tap();
    // 对话框不超出屏幕
    await ui.page.locator(".pdf-editor .tabstrip").getByRole("tab", { name: "页面" }).tap();
    await ui.pick("水印");
    const d = (await ui.dialog().boundingBox())!;
    assert.ok(
      d.x >= -0.5 && d.x + d.width <= 360.5 && d.y >= -0.5 && d.y + d.height <= 740.5,
      `水印对话框超出屏幕：${JSON.stringify(d)}`,
    );
    await noOverflow(ui, "水印对话框");
    await ui.shot("360-dialog");
    await ui.page.keyboard.press("Escape");
    await ui.shot("360");
  },
  { context: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true } },
);

const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) <= 1, `${what}：${a} 对 ${b}`);

/** 页面上所有元素的计算样式（编辑器本身除外） */
async function styles(page: Page, root: string) {
  // 等过渡动画走完
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600);
  return page.evaluate((root) => {
    const props = [
      "display",
      "position",
      "box-sizing",
      "width",
      "height",
      "margin",
      "padding",
      "border",
      "border-radius",
      "outline",
      "background-color",
      "color",
      "font-family",
      "font-size",
      "font-weight",
      "line-height",
      "letter-spacing",
      "gap",
      "box-shadow",
      "cursor",
      "list-style",
      "text-align",
      "color-scheme",
      "scrollbar-width",
      "overflow",
    ];
    const out: Record<string, string> = {};
    const els = [...document.querySelectorAll(root)]
      .flatMap((r) => [r, ...r.querySelectorAll("*")])
      .filter(
        (el) =>
          !el.closest(
            ".pdf-editor, script, style, next-route-announcer, nextjs-portal, [data-sonner-toaster], #nprogress",
          ),
      );
    els.forEach((el, i) => {
      const css = getComputedStyle(el);
      out[`${i} ${el.tagName} ${el.getAttribute("aria-label") ?? ""}`] = props
        .map((p) => `${p}:${css.getPropertyValue(p)}`)
        .join(";");
    });
    for (const [name, el] of [
      ["html", document.documentElement],
      ["body", document.body],
    ] as const) {
      const css = getComputedStyle(el);
      out[name] = props
        .filter((p) => p !== "height" && p !== "width")
        .map((p) => `${p}:${css.getPropertyValue(p)}`)
        .join(";");
    }
    return out;
  }, root);
}

/** 只报不一样的属性 */
function sameStyles(a: Record<string, string>, b: Record<string, string>, what: string) {
  const diff: string[] = [];
  assert.deepEqual(Object.keys(b), Object.keys(a), `${what}：元素不一致`);
  for (const k of Object.keys(a)) {
    if (a[k] === b[k]) continue;
    const before = a[k].split(";"),
      after = b[k].split(";");
    diff.push(
      `${k}: ${before
        .map((v, i) => (v === after[i] ? "" : `${v} → ${after[i]}`))
        .filter(Boolean)
        .join(", ")}`,
    );
  }
  assert.deepEqual(diff.slice(0, 10), [], what);
}

run(
  "进出编辑器后站点外壳样式不变",
  async (ui) => {
    const page = ui.page;
    const shell =
      "[data-sidebar=sidebar], [data-sidebar=trigger], [aria-label=返回工具首页], [aria-label=打开命令面板], [aria-label^=切换到]";
    await page.goto(new URL(OTHER, EDITOR_URL).href, { timeout: 120_000 });
    await page.locator("main input").first().waitFor();
    const other = await styles(page, "main"),
      bar = await styles(page, shell);
    await push(page, new URL(EDITOR_URL).pathname);
    await page.waitForFunction(() => !!window.pdfEditor?.s.fonts.length);
    sameStyles(bar, await styles(page, shell), "进入编辑器后顶栏变了");
    await ui.fresh();
    await ui.pick("手写签名");
    sameStyles(bar, await styles(page, shell), "编辑器对话框打开时顶栏变了");
    await page.keyboard.press("Escape");
    await push(page, OTHER);
    await page.locator("main input").first().waitFor();
    sameStyles(other, await styles(page, "main"), "离开编辑器后别的页面样式变了");
    sameStyles(bar, await styles(page, shell), "离开编辑器后顶栏变了");
    // 快捷键和监听随编辑器一起卸掉
    const left = await page.evaluate(() => {
      const prevented = (e: Event) => {
        window.dispatchEvent(e);
        return e.defaultPrevented;
      };
      return [
        prevented(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })),
        prevented(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, bubbles: true, cancelable: true })),
        prevented(new Event("beforeunload", { cancelable: true })),
      ];
    });
    assert.deepEqual(left, [false, false, false], "离开后不应还拦着 Ctrl+S / Ctrl+O / 关闭页面");
  },
  { empty: true },
);

const edit = async (ui: UI) => {
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [100, 650],
    [200, 700],
  ]);
};
const path = (ui: UI) => new URL(ui.page.url()).pathname;

const LINKS: [string, (ui: UI) => Promise<void>, string][] = [
  ["侧边栏链接", (ui) => ui.page.locator('[data-sidebar=sidebar] a[href="/tool#text"]').click(), "/tool"],
  ["返回工具首页按钮", (ui) => ui.page.getByRole("button", { name: "返回工具首页" }).click(), "/tool"],
  ["左上角 Logo", (ui) => ui.page.locator("[data-sidebar=header] > div > *").first().click(), "/"],
];

for (const [name, go, target] of LINKS) {
  run(`有未导出的修改时点${name}会先确认`, async (ui) => {
    const here = new URL(EDITOR_URL).pathname;
    await edit(ui);
    await go(ui);
    await ui.dialog().waitFor();
    assert.match(await ui.dialog().innerText(), /有未导出的修改/);
    await ui.page.waitForTimeout(500);
    assert.equal(path(ui), here, "确认之前不跳转");
    await ui.button("取消").click();
    await ui.idle();
    assert.equal(path(ui), here);
    assert.equal((await ui.annots()).length, 1, "取消后修改还在");
    await go(ui);
    await ui.button("放弃修改并离开").click();
    await ui.page.waitForURL((u) => u.pathname === target, { timeout: 90_000 });
  });
}

for (const how of ["点击", "回车"]) {
  run(`有未导出的修改时从命令面板跳走（${how}）会先确认`, async (ui) => {
    const here = new URL(EDITOR_URL).pathname;
    await edit(ui);
    const go = async () => {
      await ui.page.getByRole("button", { name: "打开命令面板" }).click();
      // 没有关键字时只列收藏和最近使用
      await ui.page.keyboard.type("房贷");
      const item = ui.page.locator('[cmdk-item][data-value$=":/tool/mortgage-calculator"]');
      await item.waitFor();
      if (how === "点击") return item.click();
      await ui.page.keyboard.press("Enter");
    };
    await go();
    await ui.dialog().waitFor();
    assert.match(await ui.dialog().innerText(), /有未导出的修改/);
    await ui.page.waitForTimeout(500);
    assert.equal(path(ui), here, "确认之前不跳转");
    assert.equal(await ui.page.locator("[cmdk-item]").count(), 0, "命令面板收起，不盖住确认框");
    await ui.button("取消").click();
    await ui.idle();
    assert.equal((await ui.annots()).length, 1);
    await go();
    await ui.button("放弃修改并离开").click();
    await ui.page.waitForURL((u) => u.pathname === "/tool/mortgage-calculator", { timeout: 90_000 });
  });
}

run("没有修改时站内链接直接跳转", async (ui) => {
  await ui.page.getByRole("button", { name: "返回工具首页" }).click();
  await ui.page.waitForURL((u) => u.pathname === "/tool", { timeout: 90_000 });
  assert.equal(await ui.page.locator("dialog[open]").count(), 0);
});

run("导出后视为已保存，站内链接不再拦", async (ui) => {
  await edit(ui);
  await ui.download(() => ui.page.keyboard.press("Control+s"));
  await ui.page.locator('[data-sidebar=sidebar] a[href="/tool#text"]').click();
  await ui.page.waitForURL((u) => u.pathname === "/tool", { timeout: 90_000 });
});

/** 先到对照页，再站内进编辑器：浏览器里有一个可以后退的同站页面 */
async function enterFromOther(ui: UI) {
  await ui.page.goto(new URL(OTHER, EDITOR_URL).href, { timeout: 120_000 });
  await ui.page.locator("main input").first().waitFor();
  await push(ui.page, new URL(EDITOR_URL).pathname);
  await ui.page.waitForFunction(() => !!window.pdfEditor?.s.fonts.length);
  await ui.fresh();
}
const back = async (ui: UI) => {
  await ui.page.evaluate(() => window.history.back());
  await ui.page.waitForTimeout(800);
};

run(
  "有未导出的修改时浏览器后退会先确认",
  async (ui) => {
    const here = new URL(EDITOR_URL).pathname;
    await enterFromOther(ui);
    await edit(ui);
    for (let i = 0; i < 2; i++) {
      await back(ui);
      await ui.dialog().waitFor();
      assert.match(await ui.dialog().innerText(), /有未导出的修改/);
      assert.equal(path(ui), here, "确认之前停在编辑器");
      await ui.button("取消").click();
      await ui.idle();
      assert.equal(path(ui), here);
      assert.equal((await ui.annots()).length, 1, "取消后修改还在");
    }
    await back(ui);
    await ui.button("放弃修改并离开").click();
    await ui.page.waitForURL((u) => u.pathname === OTHER, { timeout: 90_000 });
  },
  { empty: true },
);

for (const [name, settle] of [
  ["没改过", async () => {}],
  [
    "改完又导出",
    async (ui: UI) => {
      await edit(ui);
      await ui.download(() => ui.page.keyboard.press("Control+s"));
    },
  ],
  [
    "改完又撤销",
    async (ui: UI) => {
      await edit(ui);
      await ui.key("Control+z");
    },
  ],
] as [string, (ui: UI) => Promise<void>][]) {
  run(
    `${name}：后退一次就回到上一页，不询问`,
    async (ui) => {
      await enterFromOther(ui);
      await settle(ui);
      await ui.page.waitForTimeout(300);
      await back(ui);
      assert.equal(path(ui), OTHER);
      assert.equal(await ui.page.locator("dialog[open]").count(), 0);
    },
    { empty: true },
  );
}

run(
  "裸壳模式（工作台内嵌）：铺满窗口，能打开、编辑、导出",
  async (ui) => {
    assert.equal(await ui.page.locator("[data-sidebar=sidebar]").count(), 0);
    const box = (await ui.page.locator(".pdf-editor").boundingBox())!;
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 1440, 900]);
    await edit(ui);
    const d = await ui.download(() => ui.page.keyboard.press("Control+s"));
    assert.equal((await ui.reopen(d.bytes)).pages[0].annots.filter((a) => a.type === "square").length, 1);
    await ui.shot("bare");
  },
  { url: `${EDITOR_URL}?bare=1` },
);

run(
  "空状态说明本地处理；提示走站点的轻提示",
  async (ui) => {
    assert.match(await ui.page.locator(".pdf-editor .empty").innerText(), /纯浏览器本地处理.?不上传/);
    await ui.choose(
      () => ui.page.locator(".pdf-editor .empty").getByRole("button", { name: "打开 PDF" }).click(),
      pdfFile(await simplePdf(1), "one.pdf"),
    );
    await dragFile(ui, ".pdf-editor .viewer", ["dragenter", "dragover", "drop"], {
      name: "a.txt",
      type: "text/plain",
      bytes: Buffer.from("x"),
    });
    assert.equal(await ui.toast(), "只支持 PDF 和图片");
    assert.equal(await ui.page.locator(TOAST).count(), 1, "同一件事不重复提示");
  },
  { empty: true },
);
