// 保护分类：涂黑、搜索涂黑、签章、清理元数据、加密，以及带密码文件的打开与解锁。
import assert from "node:assert/strict";
import forge from "node-forge";
import { TOAST, type UI, image, pdfFile, suite } from "./driver";
import { simplePdf } from "./fixtures";

const run = suite("保护");
const raw = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const applyButton = (ui: UI) => ui.page.locator(".apply-redact");

run("标记密文：沿文字拖、拖框、移动删除、应用后文件里没有原文", async (ui) => {
  await ui.tab("保护");
  await ui.pick("标记密文");
  await ui.drag([
    [57, 384],
    [330, 384],
  ]);
  await ui.drag([
    [300, 650],
    [420, 700],
  ]);
  await ui.drag([
    [80, 200],
    [200, 300],
  ]);
  assert.deepEqual(
    (await ui.annots()).map((a) => a.type),
    ["redact", "redact", "redact"],
  );
  assert.equal(await applyButton(ui).textContent(), "应用涂黑 3");
  await ui.pick("选择");
  await ui.click(360, 675);
  assert.equal(await ui.inspector().locator("h2").textContent(), "密文标记");
  await ui.inspector().getByRole("button", { name: "删除" }).click();
  await ui.idle();
  assert.equal(await applyButton(ui).textContent(), "应用涂黑 2");
  await applyButton(ui).click();
  await ui.idle();
  assert.match((await ui.toast())!, /^已删除 \d+ 个字符、1 处图像/);
  await ui.page.getByRole("button", { name: "关闭提示" }).click();
  assert.equal(await ui.page.locator(TOAST).count(), 0);
  assert.equal(await applyButton(ui).count(), 0);
  await ui.page.waitForTimeout(200);
  await ui.shot("redacted");
  const d = await ui.download(() => ui.page.keyboard.press("Control+s"));
  const text = (await ui.reopen(d.bytes)).pages[0].blocks.map((b) => b.text).join("\n");
  assert.ok(!text.includes("本年度，雾屿潮汐观测站"), "涂掉的字不能还在");
  assert.ok(text.includes("概述"), "没涂的要保留");
  await ui.key("Control+z");
  assert.ok(
    (await ui.texts()).some((t) => t.startsWith("本年度")),
    "没导出前可以撤销",
  );
});

run("搜索涂黑：关键词、四种预设、勾选，页眉水印里的字也不漏", async (ui) => {
  const { PDFDocument, StandardFonts } = await import("@cantoo/pdf-lib");
  const doc = await PDFDocument.create(),
    font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = [
    "Tel 13812345678",
    "ID 110101199003077512",
    "Mail someone@example.com",
    "Card 6222 0212 3456 7890",
    "Secret one Secret two",
  ];
  const page = doc.addPage([500, 400]);
  lines.forEach((l, i) => page.drawText(l, { x: 40, y: 330 - i * 40, size: 16, font }));
  await ui.open(await doc.save(), "secret.pdf");
  // 页眉里也写上要涂的词
  await ui.tab("页面");
  await ui.pick("页眉页脚");
  await ui.dialog().getByLabel("页眉左").fill("Secret header");
  await ui.button("应用到 1 页").click();
  await ui.idle();
  await ui.tab("保护");
  await ui.pick("搜索涂黑");
  const count = () => ui.page.locator(".dlg-results li").count();
  const settle = async () => {
    await ui.page.waitForTimeout(320);
    await ui.idle();
  };
  for (const [name, hit] of [
    ["手机号", "13812345678"],
    ["身份证号", "110101199003077512"],
    ["邮箱", "someone@example.com"],
    ["银行卡号", "6222 0212 3456 7890"],
  ]) {
    await ui.button(name).click();
    await settle();
    // 18 位的身份证号也符合卡号的形状：涂黑宁可多搜，由人来勾掉
    assert.deepEqual(
      await ui.page.locator(".dlg-results mark").allTextContents(),
      name === "银行卡号" ? ["110101199003077512", hit] : [hit],
      name,
    );
    assert.equal(await ui.button(name).getAttribute("aria-pressed"), "true");
  }
  await ui.dialog().getByLabel("要涂黑的内容").fill("没有这个词");
  await settle();
  assert.match((await ui.page.locator(".dlg-empty").textContent())!, /^没有找到/);
  await ui.dialog().getByLabel("要涂黑的内容").fill("secret");
  await settle();
  assert.equal(await count(), 3, "正文两处加页眉一处");
  await ui.page.locator(".dlg-results li input").first().click();
  await ui.button("标记 2 处").waitFor();
  await ui.dialog().getByLabel("全部 3 处").click();
  await ui.button("标记 3 处").waitFor();
  await ui.dialog().getByLabel("全部 3 处").click();
  assert.ok(await ui.button("标记 0 处").isDisabled());
  await ui.dialog().getByLabel("全部 3 处").click();
  await ui.shot("redact-search");
  await ui.button("标记 3 处").click();
  await ui.idle();
  assert.equal(await ui.toast(), "已标记 3 处");
  await applyButton(ui).click();
  await ui.idle();
  const d = await ui.download(() => ui.page.keyboard.press("Control+s"));
  const out = await ui.reopen(d.bytes);
  assert.ok(!/secret/i.test(out.pages[0].blocks.map((b) => b.text).join()));
  await ui.open(d.bytes, "out.pdf");
  assert.equal((await ui.eval(({ e }) => e.kernel.call("find", { query: "secret" }))).length, 0, "页眉里的也要删掉");
  await ui.tab("保护");
  await ui.pick("搜索涂黑");
  await ui.button("取消").click();
  await ui.pick("搜索涂黑");
  await ui.button("关闭").click();
});

function p12() {
  const keys = forge.pki.rsa.generateKeyPair(2048),
    cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01a2";
  cert.validity.notBefore = new Date(Date.now() - 86400e3);
  cert.validity.notAfter = new Date(Date.now() + 86400e3 * 30);
  const attrs = [{ name: "commonName", value: "Imported Person" }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return Buffer.from(
    forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "p@ss", { algorithm: "3des" })).getBytes(),
    "binary",
  );
}

run("数字签章：新建身份、导入证书、手写笔迹、理由、下载；待签占位", async (ui) => {
  await ui.tab("保护");
  await ui.pick("数字签章");
  await ui.drag([
    [320, 645],
    [520, 715],
  ]);
  const make = ui.button("生成自签名证书");
  await make.waitFor();
  assert.ok(await make.isDisabled());
  await ui.dialog().getByLabel("姓名").fill("测试人");
  await ui.dialog().getByLabel("单位").fill("测试单位");
  await ui.dialog().getByLabel("邮箱").fill("a@example.com");
  await make.click();
  await ui.dialog().getByRole("radio").waitFor({ timeout: 60_000 });
  await ui.idle();
  assert.equal(await ui.page.locator(".dlg-item strong").textContent(), "测试人");
  await ui.button("新建身份").click();
  assert.equal(await ui.button("新建身份").getAttribute("aria-pressed"), "true");
  ui.allow(/密码不正确/);
  await ui.choose(() => ui.button("导入 .p12").click(), {
    name: "me.p12",
    mimeType: "application/x-pkcs12",
    buffer: p12(),
  });
  await ui.dialog().getByLabel("证书密码").fill("bad");
  await ui.button("导入").click();
  await ui.idle();
  assert.match((await ui.page.locator(".dlg-error").textContent())!, /密码不正确/);
  await ui.dialog().getByLabel("证书密码").fill("p@ss");
  await ui.button("导入").click();
  await ui.idle();
  assert.equal(await ui.dialog().getByRole("radio").count(), 2);
  await ui.dialog().getByRole("radio").first().click();
  const pad = (await ui.page.locator("svg.pad").boundingBox())!;
  const write = async () => {
    await ui.page.mouse.move(pad.x + 60, pad.y + 40);
    await ui.page.mouse.down();
    await ui.page.mouse.move(pad.x + 200, pad.y + 90, { steps: 6 });
    await ui.page.mouse.move(pad.x + 300, pad.y + 30, { steps: 6 });
    await ui.page.mouse.up();
  };
  await write();
  await ui.button("清除").click();
  assert.equal(await ui.page.locator("svg.pad polyline").count(), 0);
  await write();
  await ui.dialog().getByLabel("签名理由").fill("审核通过");
  await ui.shot("sign-dialog");
  const d = await ui.download(() => ui.button("签名并下载").click());
  assert.equal(d.name, "sample-signed.pdf");
  assert.match(raw(d.bytes), /\/ByteRange/);
  assert.equal(await ui.toast(), "已下载签名后的文件");
  const signed = await ui.reopen(d.bytes);
  assert.equal(signed.pages[0].widgets.find((w) => w.type === "signature")?.signed, true);
  await ui.open(d.bytes, "signed.pdf");
  await ui.page.waitForTimeout(300);
  await ui.at(400, 680);
  await ui.page.waitForTimeout(300);
  await ui.shot("signed");

  await ui.fresh();
  await ui.tab("保护");
  await ui.pick("待签占位");
  await ui.drag([
    [320, 645],
    [520, 715],
  ]);
  await ui.page.locator(".widget.signature button").click();
  await ui.dialog().getByRole("radio").first().waitFor();
  const again = await ui.download(() => ui.button("签名并下载").click());
  assert.equal(
    (await ui.reopen(again.bytes)).pages[0].widgets.filter((w) => w.type === "signature").length,
    1,
    "签在占位里，不新建",
  );
  await ui.pick("数字签章");
  await ui.drag([
    [60, 645],
    [200, 715],
  ]);
  await ui.button("取消").click();
  await ui.drag([
    [60, 645],
    [200, 715],
  ]);
  await ui.button("关闭").click();
});

run("清理元数据：分项勾选、清理后文件里不再有", async (ui) => {
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [100, 650],
    [200, 700],
  ]);
  await ui.eval(({ e }) => e.act("attachAdd", { name: "x.txt", bytes: new Uint8Array([1, 2, 3]) }));
  await ui.idle();
  await ui.tab("保护");
  await ui.pick("清理元数据");
  await ui.page.waitForSelector(".dlg-meta");
  const labels = await ui.page.locator(".dlg-meta .dlg-check").allTextContents();
  assert.deepEqual(labels, ["文档信息与隐藏数据", "附件 1 个", "批注 1 条"]);
  for (const l of labels) await ui.dialog().getByLabel(l).click();
  assert.ok(await ui.button("清理 0 项").isDisabled());
  await ui.dialog().getByLabel(labels[0]).click();
  await ui.dialog().getByLabel(labels[1]).click();
  await ui.button("清理 2 项").click();
  await ui.idle();
  assert.match((await ui.toast())!, /^已清理/);
  assert.equal((await ui.annots()).length, 1, "没勾的保留");
  const d = await ui.download(() => ui.page.keyboard.press("Control+s"));
  assert.equal((await ui.reopen(d.bytes)).attachments.length, 0);
  assert.ok(!raw(d.bytes).includes("make-sample"));
  await ui.pick("清理元数据");
  await ui.page.waitForSelector(".dlg-meta");
  await ui.button("清理 1 项").click();
  await ui.idle();
  await ui.pick("清理元数据");
  await ui.page.waitForSelector(".dlg-empty");
  await ui.dialog().getByRole("button", { name: "关闭" }).last().click();
  await ui.idle();
  await ui.fresh();
  await ui.pick("清理元数据");
  await ui.button("取消").click();
  await ui.pick("清理元数据");
  await ui.button("关闭").first().click();
});

/** 用界面导出一份加密文件 */
async function encrypt(ui: UI, open: string, owner: string, off: string[]) {
  await ui.tab("保护");
  await ui.pick("加密锁");
  if (open) await ui.dialog().getByLabel("打开密码", { exact: true }).fill(open);
  if (owner) await ui.dialog().getByLabel("权限密码", { exact: true }).fill(owner);
  for (const l of off) await ui.dialog().getByLabel(l, { exact: true }).click();
  return ui.download(() => ui.button("导出加密 PDF").click());
}

run("加密锁：强度、显示密码、六项权限、导出，再用密码打开", async (ui) => {
  await ui.tab("保护");
  await ui.pick("加密锁");
  assert.ok(await ui.button("导出加密 PDF").isDisabled(), "什么都没设时不能导出");
  const open = ui.dialog().getByLabel("打开密码", { exact: true }),
    owner = ui.dialog().getByLabel("权限密码", { exact: true });
  for (const [p, level] of [
    ["123", "弱"],
    ["abcd1234", "一般"],
    ["abcdefgh12", "较强"],
    ["Abcdefgh12!x", "强"],
  ]) {
    await open.fill(p);
    assert.equal(await ui.page.locator(".dlg-strength span").textContent(), level);
  }
  await owner.fill("boss");
  for (const box of [open, owner]) {
    assert.equal(await box.getAttribute("type"), "password");
    await box.locator("xpath=..").getByRole("button").click();
    assert.equal(await box.getAttribute("type"), "text");
    await box.locator("xpath=..").getByRole("button").click();
    assert.equal(await box.getAttribute("type"), "password");
  }
  const permissions = ["打印", "复制内容", "修改内容", "批注", "填写表单", "组装页面"];
  for (const l of permissions) {
    await ui.dialog().getByLabel(l, { exact: true }).click();
    assert.equal(await ui.dialog().getByLabel(l, { exact: true }).isChecked(), false);
  }
  await ui.button("取消").click();
  await ui.pick("加密锁");
  await ui.button("关闭").click();

  const d = await encrypt(ui, "open-me", "boss", ["修改内容"]);
  assert.equal(d.name, "sample-encrypted.pdf");
  assert.match(raw(d.bytes), /\/Encrypt/);
  ui.allow(/PASSWORD_REQUIRED/);
  await ui.open(d.bytes, "locked.pdf");
  assert.equal(await ui.dialog().getAttribute("aria-label"), "输入密码");
  await ui.dialog().getByLabel("密码").fill("wrong");
  await ui.button("打开").click();
  await ui.idle();
  assert.equal(await ui.page.locator("dialog .warn").textContent(), "密码不正确");
  await ui.button("取消").click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.fileName), "sample.pdf");
  await ui.open(d.bytes, "locked.pdf");
  await ui.dialog().getByLabel("密码").fill("open-me");
  await ui.button("打开").click();
  await ui.idle();
  assert.deepEqual(await ui.state((s) => [s.fileName, s.doc!.security?.locked]), ["locked.pdf", true]);
  await ui.shot("locked");

  // 只读：改不动，但能看、能查
  assert.deepEqual(await ui.page.locator(".toolbar .tool:not(:disabled) span").allTextContents(), ["选择", "抓手"]);
  await ui.tab("编辑");
  assert.deepEqual(await ui.page.locator(".toolbar .tool:not(:disabled) span").allTextContents(), [
    "选择",
    "抓手",
    "截图",
    "附件",
  ]);
  await ui.key("e");
  assert.equal(await ui.state((s) => s.tool), "select");
  await ui.page.locator(".lockbar button").click();
  await ui.dialog().getByLabel("权限密码").fill("nope");
  await ui.button("解除限制").click();
  await ui.idle();
  assert.equal(await ui.page.locator("dialog .warn").textContent(), "密码不正确");
  await ui.button("取消").click();
  await ui.page.locator(".lockbar button").click();
  await ui.dialog().getByLabel("权限密码").fill("boss");
  await ui.button("解除限制").click();
  await ui.idle();
  assert.equal(await ui.page.locator(".lockbar").count(), 0);
  assert.equal(await ui.page.locator(".toolbar .tool:disabled").count(), 0);
  await ui.tab("绘图");
  await ui.pick("矩形");
  await ui.drag([
    [100, 650],
    [200, 700],
  ]);
  assert.equal((await ui.annots()).length, 1);
  // 导出成明文会提示，提示里能直接去加密
  await ui.download(() => ui.page.keyboard.press("Control+s"));
  assert.equal(await ui.toast(), "导出的文件不再加密");
  await ui.page.locator(`${TOAST} .toast-action`).click();
  assert.equal(await ui.dialog().getAttribute("aria-label"), "加密锁");
  await ui.button("取消").click();
});

run("合并带密码的文件：对话框里填、拖到占位卡上填", async (ui) => {
  await ui.open(await simplePdf(1, false, "Lock"), "lock.pdf");
  const d = await encrypt(ui, "pw", "", []);
  await ui.open(await simplePdf(1, false, "Base"), "base.pdf");
  ui.allow(/PASSWORD_REQUIRED/);
  await ui.tab("页面");
  await ui.pick("合并文档");
  await ui.choose(() => ui.button("选择或拖入 PDF").click(), pdfFile(d.bytes, "lock.pdf") as never);
  await ui.button("合并 1 个文件").click();
  await ui.idle();
  assert.equal(await ui.page.locator(".dlg-error").textContent(), "「lock.pdf」需要密码");
  await ui.dialog().getByLabel("lock.pdf 的密码").fill("bad");
  await ui.button("合并 1 个文件").click();
  await ui.idle();
  assert.equal(await ui.page.locator(".dlg-error").textContent(), "「lock.pdf」密码不正确");
  await ui.dialog().getByLabel("lock.pdf 的密码").fill("pw");
  await ui.button("合并 1 个文件").click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.doc!.pages.length), 2);
  await ui.page.locator(".pg-drop").evaluate(async (el, b64) => {
    const data = new DataTransfer();
    data.items.add(
      new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "lock.pdf", { type: "application/pdf" }),
    );
    for (const t of ["dragenter", "dragover", "drop"])
      el.dispatchEvent(new DragEvent(t, { dataTransfer: data, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 200));
  }, d.bytes.toString("base64"));
  await ui.idle();
  await ui.dialog().getByLabel("密码").fill("pw");
  await ui.button("打开").click();
  await ui.idle();
  assert.equal(await ui.state((s) => s.doc!.pages.length), 3);
  assert.ok(image());
});
