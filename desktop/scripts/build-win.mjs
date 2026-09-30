// 出 Windows NSIS 安装包（方案 3.2、第九节第 3 条），产物放在 desktop/dist/。
//
// - 在 Windows 上：直接 tauri build（beforeBuildCommand 会先跑 build-web.mjs）。
// - 在其它系统上：前端静态导出与平台无关，先在本机 build:web；只有 Rust 壳和 NSIS 打包必须在 Windows 上做，
//   所以把 src-tauri/ 与 .stage/out 打包传到 Windows 构建机（DESKTOP_WIN_HOST），在那边 tauri build，
//   再把安装包取回来。构建机上保留 src-tauri/target 做增量编译。
//   Rust 依赖在本机 cargo vendor 后随包上传，构建机离线编译、不访问 crates.io：151 上每个外网请求都要
//   二十多秒，首次在线拉 470 个 crate 要近一小时（方案第十一节）。vendor 按 Cargo.lock 的哈希缓存在构建机上，
//   锁文件不变就不重传。
//
// 只用 Node 内置模块和系统自带的 ssh / scp / tar（Windows 10 1803 起自带 tar 与 OpenSSH），外加本机的 cargo。
//
// 用法：pnpm -C desktop build:win [--skip-web] [--verify]
//   --skip-web            复用现有的 .stage/out，不重新 build:web
//   --verify              验收构建：打开 WebView2 远程调试端口（Cargo feature verify-cdp），不打安装包，
//                         只取回 dist/tools-master-verify.exe。只用于 CDP 自动化验收，不要分发
//   DESKTOP_WIN_HOST      Windows 构建机的 ssh 主机名（非 Windows 上必填，要能免密登录）
//   DESKTOP_WIN_DIR       构建机上的工作目录，默认是远端用户主目录下的 tool-master-desktop

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(desktopDir, "dist");
const outDir = path.join(desktopDir, ".stage", "out");
const skipWeb = process.argv.includes("--skip-web");
const verify = process.argv.includes("--verify");
/** tauri build 的额外参数：验收构建带上 verify-cdp，且只要 exe 不要安装包 */
const tauriBuildArgs = verify ? ["--features", "verify-cdp", "--no-bundle"] : [];

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) fail(`${command} ${args.join(" ")} 失败（退出码 ${result.status ?? result.signal}）`);
}

function formatMB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function reportInstaller(file) {
  console.log(
    `\n✓ 安装包：${path.relative(process.cwd(), file)}（${formatMB(statSync(file).size)}，目标不超过 30 MB）`,
  );
}

// ---------------------------------------------------------------- Windows 本机

/** 远端不跑 build-web（前端产物已经在包里）；本机 --skip-web 时同理。JSON 合并里 null 表示删掉这一项 */
function writePrebuiltConfig(dir) {
  const file = path.join(dir, "tauri.prebuilt.json");
  writeFileSync(file, `${JSON.stringify({ build: { beforeBuildCommand: null } })}\n`);
  return file;
}

function buildOnWindows() {
  // 直接用 node 调 CLI 入口，不经 cmd：cmd 的引号规则会把带空格的路径和 JSON 参数搞乱
  const tauriCli = path.join(desktopDir, "node_modules", "@tauri-apps", "cli", "tauri.js");
  if (!existsSync(tauriCli)) fail("找不到 @tauri-apps/cli，先运行 pnpm -C desktop install --ignore-workspace");
  const work = mkdtempSync(path.join(tmpdir(), "tm-desktop-"));
  try {
    // tauri build 的 beforeBuildCommand 会先跑 build-web.mjs
    const args = [tauriCli, "build", "--ci", ...tauriBuildArgs];
    if (skipWeb) args.push("--config", writePrebuiltConfig(work));
    run(process.execPath, args, { cwd: desktopDir });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (verify) {
    mkdirSync(distDir, { recursive: true });
    const target = path.join(distDir, "tools-master-verify.exe");
    copyFileSync(path.join(desktopDir, "src-tauri", "target", "release", "tools-master.exe"), target);
    console.log(`\n✓ 验收构建：${path.relative(process.cwd(), target)}（开了 9222 调试端口，不要分发）`);
    return;
  }
  const bundleDir = path.join(desktopDir, "src-tauri", "target", "release", "bundle", "nsis");
  const installer = readdirSync(bundleDir)
    .filter((name) => name.endsWith("-setup.exe"))
    .map((name) => path.join(bundleDir, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  if (!installer) fail(`${bundleDir} 里没有安装包`);
  mkdirSync(distDir, { recursive: true });
  const target = path.join(distDir, path.basename(installer));
  copyFileSync(installer, target);
  reportInstaller(target);
}

// ---------------------------------------------------------------- 经 SSH 交给 Windows 构建机

/** 构建机上执行的脚本：换上新的 vendor（如果随包带了），清掉上次的源码与前端产物（保留 target 增量编译），解包，安装 CLI，tauri build */
const remoteScript = () => `$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
if (Test-Path vendor.tgz) {
  if (Test-Path vendor) { Remove-Item vendor -Recurse -Force }
  tar -xzf vendor.tgz
  if ($LASTEXITCODE) { exit $LASTEXITCODE }
  Remove-Item vendor.tgz
}
if (Test-Path .stage) { Remove-Item .stage -Recurse -Force }
if (Test-Path src-tauri) { Get-ChildItem src-tauri -Force | Where-Object Name -ne 'target' | Remove-Item -Recurse -Force }
tar -xf payload.tar
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Remove-Item payload.tar
pnpm install --frozen-lockfile --ignore-workspace
if ($LASTEXITCODE) { exit $LASTEXITCODE }
pnpm exec tauri build --ci --config tauri.prebuilt.json ${tauriBuildArgs.join(" ")}
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Write-Output ('EXE_BYTES=' + (Get-Item src-tauri/target/release/tools-master.exe).Length)
Write-Output ('EXE=' + ((Get-Item src-tauri/target/release/tools-master.exe).FullName -replace '\\\\', '/'))
if (${verify ? "$true" : "$false"}) { exit 0 }
$installer = Get-ChildItem src-tauri/target/release/bundle/nsis/*-setup.exe | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { Write-Output 'NO_INSTALLER'; exit 1 }
Write-Output ('INSTALLER=' + ($installer.FullName -replace '\\\\', '/'))
`;

/** 构建机的 cargo 配置：只认随包上传的 vendor，离线编译 */
const CARGO_OFFLINE_CONFIG = `# build-win.mjs 生成：Rust 依赖由发起构建的机器 cargo vendor 后随包上传，这里离线编译，不访问 crates.io
[source.crates-io]
replace-with = "vendored-sources"

[source.vendored-sources]
directory = "vendor"

[net]
offline = true
`;

/** 远端命令：默认把输出实时转给终端，同时收集下来找结果标记 */
function runRemote(host, command, { echo = true } = {}) {
  return new Promise((resolve) => {
    const child = spawn("ssh", ["-o", "BatchMode=yes", host, command], { stdio: ["ignore", "pipe", "inherit"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (echo) process.stdout.write(chunk);
    });
    child.on("close", (code) => resolve({ code, output }));
  });
}

async function buildRemotely() {
  const host = process.env.DESKTOP_WIN_HOST;
  if (!host) fail("非 Windows 上要设置 DESKTOP_WIN_HOST（Windows 构建机的 ssh 主机名），见 desktop/AGENTS.md");
  const remoteDir = (process.env.DESKTOP_WIN_DIR ?? "tool-master-desktop").replace(/\\/g, "/");

  if (!skipWeb) run(process.execPath, [path.join(desktopDir, "scripts", "build-web.mjs")]);
  if (!existsSync(path.join(outDir, "index.html"))) fail("没有 .stage/out，先跑 pnpm -C desktop build:web");

  // 顺带读出构建机上 vendor 对应的 Cargo.lock 哈希：151 每建一个 SSH 会话要 ~20 秒，能合并就合并
  const tauriDir = path.join(desktopDir, "src-tauri");
  const lockHash = createHash("sha256")
    .update(readFileSync(path.join(tauriDir, "Cargo.lock")))
    .digest("hex");
  // 不能用 Get-Content -ErrorAction SilentlyContinue：-Command 模式下最后一条命令出错，即使静默了退出码也是 1
  const hashFile = `${remoteDir}/vendor/.lock-sha256`;
  const prepare = await runRemote(
    host,
    `powershell -NoProfile -Command "New-Item -ItemType Directory -Force -Path '${remoteDir}' | Out-Null; if (Test-Path '${hashFile}') { Get-Content '${hashFile}' }"`,
    { echo: false },
  );
  if (prepare.code !== 0) fail(`在 ${host} 上创建 ${remoteDir} 失败`);
  const vendorFresh = prepare.output.trim() === lockHash;

  console.log("\n▸ 打包 src-tauri 与 .stage/out");
  const work = mkdtempSync(path.join(tmpdir(), "tm-desktop-"));
  try {
    writePrebuiltConfig(work);
    writeFileSync(path.join(work, "remote-build.ps1"), remoteScript());
    mkdirSync(path.join(work, ".cargo"));
    writeFileSync(path.join(work, ".cargo", "config.toml"), CARGO_OFFLINE_CONFIG);
    const uploads = [path.join(work, "payload.tar"), path.join(work, "remote-build.ps1")];
    if (vendorFresh) {
      console.log("  构建机上的 vendor 与 Cargo.lock 一致，不重传");
    } else {
      // --locked：严格按提交的 Cargo.lock vendor，锁文件和 Cargo.toml 对不上就直接失败
      run("cargo", ["vendor", "--locked", "--quiet", path.join(work, "vendor")], {
        cwd: tauriDir,
        stdio: ["ignore", "ignore", "inherit"],
      });
      writeFileSync(path.join(work, "vendor", ".lock-sha256"), lockHash);
      run("tar", ["-czf", path.join(work, "vendor.tgz"), "-C", work, "vendor"], {
        env: { ...process.env, COPYFILE_DISABLE: "1" },
      });
      uploads.push(path.join(work, "vendor.tgz"));
      console.log(`  Rust 依赖（cargo vendor）${formatMB(statSync(path.join(work, "vendor.tgz")).size)}`);
    }
    const payload = uploads[0];
    // COPYFILE_DISABLE：macOS 的 tar 默认会把扩展属性打成 ._* 文件，解到 Windows 上就成了垃圾文件
    run(
      "tar",
      [
        "-cf",
        payload,
        "--exclude=src-tauri/target",
        "--exclude=src-tauri/gen",
        "--exclude=.DS_Store",
        "-C",
        desktopDir,
        "package.json",
        "pnpm-lock.yaml",
        "src-tauri",
        ".stage/out",
        "-C",
        work,
        "tauri.prebuilt.json",
        ".cargo",
      ],
      { env: { ...process.env, COPYFILE_DISABLE: "1" } },
    );
    console.log(`  src-tauri 与前端产物 ${formatMB(statSync(payload).size)}`);

    console.log(`\n▸ 上传到 ${host}:${remoteDir}`);
    run("scp", ["-q", "-o", "BatchMode=yes", ...uploads, `${host}:${remoteDir}/`]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  console.log(`\n▸ 在 ${host} 上 tauri build`);
  const build = await runRemote(
    host,
    `powershell -NoProfile -ExecutionPolicy Bypass -File "${remoteDir}/remote-build.ps1"`,
  );
  const installer = build.output.match(/^INSTALLER=(.+?)\s*$/m)?.[1];
  const exe = build.output.match(/^EXE=(.+?)\s*$/m)?.[1];
  if (build.code !== 0 || !(verify ? exe : installer))
    fail(`${host} 上的 tauri build 失败（退出码 ${build.code}），见上方输出`);
  const exeBytes = Number(build.output.match(/^EXE_BYTES=(\d+)/m)?.[1]);

  if (verify) {
    console.log("\n▸ 取回验收构建");
    mkdirSync(distDir, { recursive: true });
    const target = path.join(distDir, "tools-master-verify.exe");
    run("scp", ["-q", "-o", "BatchMode=yes", `${host}:${exe}`, target]);
    console.log(
      `\n✓ 验收构建：${path.relative(process.cwd(), target)}（${formatMB(exeBytes)}，开了 9222 调试端口，不要分发）`,
    );
    return;
  }

  console.log("\n▸ 取回安装包");
  mkdirSync(distDir, { recursive: true });
  const target = path.join(distDir, path.basename(installer));
  run("scp", ["-q", "-o", "BatchMode=yes", `${host}:${installer}`, target]);
  if (exeBytes) console.log(`  tools-master.exe ${formatMB(exeBytes)}（前端资源以 brotli 压缩后嵌在里面）`);
  reportInstaller(target);
}

if (process.platform === "win32") buildOnWindows();
else await buildRemotely();
