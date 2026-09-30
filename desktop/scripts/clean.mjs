// 清理桌面端构建产物：暂存区、取回的安装包、Rust 编译目录与 Tauri 生成的 schema。
// 这些目录都已 gitignore，随时可删（见 desktop/AGENTS.md「目录约定」）。
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

for (const dir of [".stage", "dist", "src-tauri/target", "src-tauri/gen"]) {
  const target = path.join(desktopDir, dir);
  if (!existsSync(target)) continue;
  rmSync(target, { recursive: true, force: true });
  console.log(`已删除 desktop/${dir}`);
}
