// Windows 验收的远程操作：执行 win/tm.ps1、上传素材、开 CDP 端口转发（用法见 desktop/AGENTS.md「Windows 验收」）。
// 构建机上每建一个 SSH 会话都可能很慢（151 上约 20 秒），能合并的操作尽量合并成一次。
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..", "..");

export const HOST = process.env.DESKTOP_WIN_HOST;
if (!HOST) throw new Error("先设置 DESKTOP_WIN_HOST（Windows 构建机的 ssh 主机名），见 desktop/AGENTS.md");
/** 构建机上的验收目录（正斜杠写法，scp 和 PowerShell 都认） */
export const WORK = (process.env.DESKTOP_VERIFY_DIR ?? "C:/tm-desktop-verify").replace(/\\/g, "/");
export const WORK_WIN = WORK.replace(/\//g, "\\");

/** 素材在构建机上的 Windows 路径（DOM.setFileInputFiles 要的是 WebView2 所在机器上的路径） */
export const fixture = (name) => `${WORK_WIN}\\fixtures\\${name}`;

export function ssh(command, { quiet = false } = {}) {
  const result = spawnSync("ssh", ["-o", "BatchMode=yes", HOST, command], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (!quiet) process.stdout.write(output);
  return { code: result.status, output };
}

export function scp(sources, target) {
  const result = spawnSync("scp", ["-q", "-o", "BatchMode=yes", ...sources, target], { stdio: "inherit" });
  if (result.status !== 0) throw new Error(`scp 失败：${sources.join(" ")} → ${target}`);
}

/** 在构建机上执行 win/tm.ps1 的某个动作 */
export function tm(action, extra = "") {
  return ssh(`powershell -NoProfile -ExecutionPolicy Bypass -File ${WORK}/tm.ps1 -Action ${action} ${extra}`);
}

/**
 * 上传 win/*.ps1 与素材。素材里提交在仓库的是自己生成的小文件；
 * 字体和图标直接取仓库里现成的（KaTeX 字体来自 node_modules，图标来自 public/），不另外提交。
 */
export function uploadHarness() {
  const staging = mkdtempSync(path.join(tmpdir(), "tm-verify-"));
  try {
    const fixtures = path.join(staging, "fixtures");
    mkdirSync(fixtures);
    for (const name of readdirSync(path.join(here, "fixtures"))) {
      copyFileSync(path.join(here, "fixtures", name), path.join(fixtures, name));
    }
    const katex = readdirSync(path.join(webRoot, "node_modules", ".pnpm")).find((name) => name.startsWith("katex@"));
    const font =
      katex &&
      path.join(
        webRoot,
        "node_modules",
        ".pnpm",
        katex,
        "node_modules",
        "katex",
        "dist",
        "fonts",
        "KaTeX_Main-Regular.ttf",
      );
    if (!font || !existsSync(font)) throw new Error("找不到 KaTeX 字体，先在根目录 pnpm install");
    copyFileSync(font, path.join(fixtures, "font.ttf"));
    copyFileSync(path.join(webRoot, "public", "icons", "icon-192x192.png"), path.join(fixtures, "icon.png"));

    ssh(`powershell -NoProfile -Command "New-Item -ItemType Directory -Force -Path '${WORK}' | Out-Null"`, {
      quiet: true,
    });
    const scripts = readdirSync(path.join(here, "win")).map((name) => path.join(here, "win", name));
    // -r 要放在所有源文件之前：BSD 的 getopt 遇到第一个非选项参数就不再解析选项
    scp(["-r", ...scripts, fixtures], `${HOST}:${WORK}/`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** 把本机 19222 转发到构建机的 127.0.0.1:9222（验收构建的 WebView2 调试端口）。不用本机 9222：常被本机 Chrome 占着 */
export function openTunnel(port = 19222) {
  return spawn(
    "ssh",
    [
      "-o",
      "BatchMode=yes",
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "ServerAliveInterval=30",
      "-N",
      "-L",
      `127.0.0.1:${port}:127.0.0.1:9222`,
      HOST,
    ],
    { stdio: "inherit" },
  );
}
