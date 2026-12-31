// 汇总各组用例的记录：界面上出现过的控件里，还有哪些从没被真的操作过。有漏网的就以非零退出。
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { OUT } from "./driver";

/** 不是单独的控件：同一个按钮在处理中或条件不满足时的文字 */
const SKIP = new Set([
  "对话框「压缩优化」 压缩中…",
  "对话框「合并文档」 合并",
  "对话框「合并文档」 合并中…",
  "对话框「数字签章」 导入中…",
  "对话框「数字签章」 生成中…",
]);

const seen = new Set<string>(),
  used = new Set<string>(),
  enabled = new Set<string>();
for (const f of readdirSync(OUT).filter((f) => /^cover-.*\.json$/.test(f))) {
  const c = JSON.parse(readFileSync(path.join(OUT, f), "utf8")) as {
    seen: string[];
    used: string[];
    enabled: string[];
  };
  c.seen.forEach((k) => seen.add(k));
  c.used.forEach((k) => used.add(k));
  c.enabled.forEach((k) => enabled.add(k));
}
const left = [...seen].filter((k) => !used.has(k) && !SKIP.has(k)).sort();
for (const k of SKIP) seen.delete(k);
console.log(`控件 ${seen.size} 个，操作过 ${[...seen].filter((k) => used.has(k)).length} 个`);
for (const k of left) console.log(`  未操作：${k}${enabled.has(k) ? "" : "（始终不可用）"}`);
process.exitCode = left.length ? 1 : 0;
