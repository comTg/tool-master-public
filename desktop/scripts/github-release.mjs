// GitHub Windows 发版：生成 Tauri 覆盖配置，以及和安装包签名对应的更新清单。
// 私钥只由 Tauri CLI 读取，绝不写入这份配置或发布目录。
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const tag = `desktop-v${version}`;
const repo = process.env.GITHUB_REPOSITORY;

if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) || process.env.GITHUB_REF_NAME !== tag) {
  throw new Error(`正式版标签必须与桌面版本一致：${tag}`);
}
if (!/^[\w-]+\/[\w.-]+$/.test(repo ?? "")) {
  throw new Error("缺少有效的 GITHUB_REPOSITORY");
}
const releases = `https://github.com/${repo}/releases`;
const pubkey = process.env.TAURI_SIGNING_PUBLIC_KEY?.trim();

function decodeMiniSign(text) {
  return Buffer.from(text, "base64").toString("utf8").trim().split(/\r?\n/);
}

const publicPacket = Buffer.from(decodeMiniSign(pubkey ?? "")[1] ?? "", "base64");
if (publicPacket.length !== 42 || publicPacket.toString("ascii", 0, 2) !== "Ed") {
  throw new Error("TAURI_SIGNING_PUBLIC_KEY 必须是 Tauri signer 生成的 .pub 文件内容");
}

function writeJson(file, data) {
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

const [command, ...args] = process.argv.slice(2);
if (command === "config" && args.length === 1) {
  writeJson(args[0], {
    // 正式版先单独静态导出，避免把签名私钥传给前端构建进程。
    build: { beforeBuildCommand: null, features: ["github-updater"] },
    bundle: { createUpdaterArtifacts: true },
    plugins: {
      updater: {
        pubkey,
        endpoints: [`${releases}/latest/download/latest.json`],
        requireSignedVersion: true,
        windows: { installMode: "passive" },
      },
    },
  });
} else if (command === "assets" && args.length === 2) {
  const [bundleDir, dest] = args;
  const installers = readdirSync(bundleDir).filter((file) => file.endsWith("_x64-setup.exe"));
  if (installers.length !== 1) throw new Error("预期找到一个 Windows x64 NSIS 安装包");
  const installer = path.join(bundleDir, installers[0]);
  const signature = readFileSync(`${installer}.sig`, "utf8").trim();
  const [, encoded, comment] = decodeMiniSign(signature);
  const signaturePacket = Buffer.from(encoded ?? "", "base64");
  // Tauri CLI 遇到公私钥不匹配时可能只告警。不能发布公钥不同或版本不符的安装包。
  if (signaturePacket.length !== 74 || !signaturePacket.subarray(2, 10).equals(publicPacket.subarray(2, 10))) {
    throw new Error("安装包签名与配置的公钥不匹配");
  }
  if (!comment?.startsWith("trusted comment:") || !comment.split("\t").includes(`version:${version}`)) {
    throw new Error("安装包签名未绑定到当前桌面版本");
  }
  const filename = `Tools-Master_${version}_x64-setup.exe`;
  mkdirSync(dest, { recursive: true });
  copyFileSync(installer, path.join(dest, filename));
  copyFileSync(`${installer}.sig`, path.join(dest, `${filename}.sig`));
  writeJson(path.join(dest, "latest.json"), {
    version,
    pub_date: new Date().toISOString(),
    platforms: {
      "windows-x86_64": {
        signature,
        url: `${releases}/download/${tag}/${filename}`,
      },
    },
  });
} else {
  throw new Error("用法：github-release.mjs config <配置路径> | assets <NSIS 目录> <发布目录>");
}
