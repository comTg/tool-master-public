// Windows 验收的会话管理（用法见 desktop/AGENTS.md「Windows 验收」）：node desktop/verify/session.mjs <动作>
//   setup              上传辅助脚本和素材
//   install            把 dist/ 里最新的正式版安装包传上去并静默安装
//   upload-verify      上传验收构建 dist/tools-master-verify.exe
//   launch [verify]    在交互会话里启动正式版；带 verify 则启动验收构建
//   kill | status | downloads | uninstall（静默卸载，数据保留）
//   tunnel             本机 19222 → 构建机 9222，前台运行，Ctrl+C 结束
//   native <模式>      原生 UI 核对：smoke | installer-ui | uninstall-ui | uninstall（勾选删除数据）
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HOST, WORK, WORK_WIN, openTunnel, scp, ssh, tm, uploadHarness } from "./remote.mjs";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const [action, ...rest] = process.argv.slice(2);

switch (action) {
  case "setup":
    uploadHarness();
    console.log(`已上传到 ${HOST}:${WORK}`);
    break;
  case "install": {
    const setup = readdirSync(dist)
      .filter((name) => name.endsWith("-setup.exe"))
      .map((name) => path.join(dist, name))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
    if (!setup) throw new Error("dist/ 里没有安装包，先 pnpm -C desktop build:win");
    console.log(`上传 ${path.basename(setup)}（${(statSync(setup).size / 1048576).toFixed(1)} MB）`);
    scp([setup], `${HOST}:${WORK}/setup.exe`);
    tm("install", `-Setup ${WORK_WIN}\\setup.exe`);
    break;
  }
  case "upload-verify":
    // 验收构建放在独立目录、文件名保持 tools-master.exe：进程名和数据目录都和正式版一致
    ssh(`powershell -NoProfile -Command "New-Item -ItemType Directory -Force -Path '${WORK}/app' | Out-Null"`, {
      quiet: true,
    });
    scp([path.join(dist, "tools-master-verify.exe")], `${HOST}:${WORK}/app/tools-master.exe`);
    console.log("已上传验收构建");
    break;
  case "launch":
    tm("launch", rest[0] === "verify" ? `-Exe ${WORK_WIN}\\app\\tools-master.exe` : "");
    break;
  case "native":
    tm("native", `-Mode ${rest[0] ?? "smoke"}`);
    break;
  case "tunnel": {
    const child = openTunnel();
    console.log(`隧道 pid=${child.pid}（本机 19222 → ${HOST}:9222），Ctrl+C 结束`);
    child.on("exit", (code) => console.log(`隧道退出 ${code}`));
    break;
  }
  case "kill":
  case "status":
  case "downloads":
  case "uninstall":
    tm(action);
    break;
  default:
    console.log("用法见文件头注释或 desktop/AGENTS.md「Windows 验收」");
    process.exitCode = 1;
}
