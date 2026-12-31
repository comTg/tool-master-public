// 桌面端暂存区构建：按 stage.config.mjs 把 web 源码派生成 .stage/，跑 next build 静态导出，
// 再做产物断言、输出体积报告。规则都在 stage.config.mjs，这里只负责执行和校验。
//
// 约束（见 desktop/AGENTS.md）：
// - 只用 Node 内置模块，兼容 Node 18（Windows 构建机上是 18.18）；
// - 任何一条规则没按预期命中就立刻失败，并指出是哪条规则、该怎么处理（方案 3.3），绝不悄悄打出一个坏包；
// - 只写 desktop/.stage/，不碰 web 的工作区。暂存区里的 .next/cache 保留，重复构建能快一些。
//
// 用法：pnpm -C desktop build:web（tauri 的 beforeDevCommand / beforeBuildCommand 也调它）

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import * as rules from "../stage.config.mjs";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webRoot = path.dirname(desktopDir);
const stageDir = path.join(desktopDir, ".stage");
const overlayDir = path.join(desktopDir, "overlay");
const outDir = path.join(stageDir, "out");

/** 会被当成文本扫描的扩展名（替换模型 URL、检查产物时用） */
const TEXT_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", ".html", ".txt"]);

/** 规则失效：带上规则类别与处理建议，main() 统一打印后退出 */
class RuleError extends Error {
  constructor(kind, message, hint) {
    super(message);
    this.kind = kind;
    this.hint = hint;
  }
}

// ---------------------------------------------------------------- 工具函数

const toPosix = (p) => p.split(path.sep).join("/");

function step(title) {
  console.log(`\n▸ ${title}`);
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function sha256(file) {
  // 覆盖锚点都是文本；Git 在 Windows 上可能检出 CRLF，按仓库中的 LF 校验实际内容。
  const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  return createHash("sha256").update(text).digest("hex");
}

function countOccurrences(text, needle) {
  return text.split(needle).length - 1;
}

/** 深度优先列出目录下所有文件，返回绝对路径 */
function listFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else files.push(full);
  }
  return files;
}

/** 复制单个文件并保留修改时间：内容没变的文件能继续命中 webpack 的持久缓存 */
function copyPreservingTime(from, to) {
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(from, to);
  const { atime, mtime } = statSync(from);
  utimesSync(to, atime, mtime);
}

function copyTree(from, to) {
  for (const file of listFiles(from)) copyPreservingTime(file, path.join(to, path.relative(from, file)));
}

/** 目录树快照：相对路径 → 字节数，用来比对「暂存区里准备的资源」与「导出产物」是否一致 */
function treeSnapshot(dir) {
  return new Map(listFiles(dir).map((file) => [toPosix(path.relative(dir, file)), statSync(file).size]));
}

/**
 * 按 Node 的查找方式定位包目录：从 fromDir 逐级向上找 node_modules/<name>。
 * 不走 require.resolve，是因为有的包（如 @tldraw/tldraw）的 exports 不暴露 package.json。
 */
function findPackage(name, fromDir) {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const manifest = path.join(dir, "node_modules", name, "package.json");
    if (existsSync(manifest)) {
      const pkgDir = realpathSync(path.dirname(manifest));
      return { dir: pkgDir, version: JSON.parse(readFileSync(manifest, "utf8")).version };
    }
    if (dir === path.dirname(dir)) return null;
  }
}

/** 排除规则 → 正则。以 / 结尾匹配目录本身及其下所有内容；* 匹配单段内任意字符，** 匹配任意多段 */
function compileExclude(pattern) {
  const isDir = pattern.endsWith("/");
  const segments = (isDir ? pattern.slice(0, -1) : pattern).split("/");
  const source = segments
    .map((segment, index) => {
      const last = index === segments.length - 1;
      if (segment === "**") return last ? ".*" : "(?:[^/]+/)*";
      const escaped = segment.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
      return last ? escaped : `${escaped}/`;
    })
    .join("");
  return new RegExp(`^${source}${isDir ? "(?:/.*)?" : ""}$`);
}

// ---------------------------------------------------------------- 1. 准备暂存区

function prepareStage() {
  mkdirSync(stageDir, { recursive: true });
  for (const entry of readdirSync(stageDir)) {
    if (entry === ".next") continue; // next build 自己会清掉 .next 里除 cache 以外的内容
    rmSync(path.join(stageDir, entry), { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- 2. 复制 web 源码

function copyWeb() {
  const excludes = rules.exclude.map((rule) => ({ ...rule, regex: compileExclude(rule.path), hits: 0 }));
  const isExcluded = (rel) => {
    const rule = excludes.find((candidate) => candidate.regex.test(rel));
    if (rule) rule.hits += 1;
    return Boolean(rule);
  };

  let copied = 0;
  const walk = (rel, destRel) => {
    const from = path.join(webRoot, rel);
    if (isExcluded(rel)) return;
    if (statSync(from).isDirectory()) {
      for (const name of readdirSync(from)) walk(`${rel}/${name}`, `${destRel}/${name}`);
      return;
    }
    copyPreservingTime(from, path.join(stageDir, destRel));
    copied += 1;
  };

  for (const entry of rules.copy) {
    if (!existsSync(path.join(webRoot, entry.from))) {
      throw new RuleError(
        "复制清单",
        `web 里没有 ${entry.from}`,
        "web 可能删除或移动了它，确认后更新 stage.config.mjs 的 copy",
      );
    }
    walk(entry.from, entry.as ?? entry.from);
  }

  const stale = excludes.filter((rule) => !rule.optional && rule.hits === 0);
  if (stale.length) {
    throw new RuleError(
      "排除",
      `这些排除规则一个文件都没命中：${stale.map((rule) => rule.path).join("、")}`,
      "web 可能删除或移动了对应文件。确认它确实不需要再排除后，从 stage.config.mjs 的 exclude 里去掉，并同步方案 4.1",
    );
  }

  // 以「没人引用」为理由排除的资源：web 源码一旦引用它，就不能再排除
  const sources = listFiles(path.join(stageDir, "src")).filter((file) => TEXT_EXTENSIONS.has(path.extname(file)));
  for (const rule of excludes.filter((candidate) => candidate.unreferenced)) {
    const user = sources.find((file) => readFileSync(file, "utf8").includes(rule.unreferenced));
    if (user) {
      throw new RuleError(
        "排除",
        `${toPosix(path.relative(stageDir, user))} 引用了 ${rule.unreferenced}，不能再排除 ${rule.path}`,
        "从 stage.config.mjs 的 exclude 里去掉这条（同步方案 4.1），再确认安装包体积仍然达标",
      );
    }
  }
  console.log(`  复制 ${copied} 个文件`);
  for (const rule of excludes) {
    if (rule.hits) console.log(`  排除 ${rule.path}（${rule.hits} 处）`);
  }
}

// ---------------------------------------------------------------- 3. 应用 overlay

function applyOverlay() {
  const overlayFiles = listFiles(overlayDir)
    .filter((file) => path.basename(file) !== ".DS_Store")
    .map((file) => toPosix(path.relative(overlayDir, file)));
  for (const rel of overlayFiles) {
    const target = path.join(stageDir, rel);
    const registered = rules.overrides[rel];
    if (existsSync(target)) {
      if (!registered) {
        throw new RuleError(
          "覆盖",
          `overlay/${rel} 会覆盖 web 的同路径文件，但没有登记`,
          `确认确实要覆盖后，在 stage.config.mjs 的 overrides 里登记 web 原文件的 sha256：${sha256(target)}`,
        );
      }
      const actual = sha256(target);
      if (actual !== registered) {
        throw new RuleError(
          "覆盖",
          `web 的 ${rel} 变了（登记的 sha256 ${registered.slice(0, 12)}…，现在是 ${actual.slice(0, 12)}…）`,
          `用 git log -p ${rel} 看 web 改了什么，把需要的改动同步进 overlay/${rel}，再把登记的哈希更新为 ${actual}`,
        );
      }
      console.log(`  覆盖 ${rel}`);
    } else {
      if (registered) {
        throw new RuleError(
          "覆盖",
          `${rel} 登记为覆盖，但 web 里已经没有这个文件`,
          "web 删除或移动了它：重新评估这个覆盖还要不要，再更新 overrides",
        );
      }
      console.log(`  新增 ${rel}`);
    }
    copyPreservingTime(path.join(overlayDir, rel), target);
  }

  const orphans = Object.keys(rules.overrides).filter((rel) => !overlayFiles.includes(rel));
  if (orphans.length) {
    throw new RuleError(
      "覆盖",
      `登记了覆盖但 overlay 里没有对应文件：${orphans.join("、")}`,
      "补上 overlay 文件，或删掉这条登记",
    );
  }
}

// ---------------------------------------------------------------- 4. 锚点补丁

function applyPatches() {
  for (const patch of rules.patches) {
    const file = path.join(stageDir, patch.file);
    if (!existsSync(file)) {
      throw new RuleError("补丁", `要打补丁的 ${patch.file} 不存在`, "web 删除或移动了它，重新评估这条补丁还要不要");
    }
    const text = readFileSync(file, "utf8");
    const hits = countOccurrences(text, patch.find);
    if (hits !== patch.count) {
      throw new RuleError(
        "补丁",
        `${patch.file} 里锚点 ${JSON.stringify(patch.find)} 出现 ${hits} 次，预期 ${patch.count} 次`,
        "web 改了这段代码：找到新锚点并更新补丁；锚点已经不存在的话，说明 web 结构变了，要重新评估这条补丁",
      );
    }
    writeFileSync(file, text.split(patch.find).join(patch.replace));
    console.log(`  ${patch.file}：${JSON.stringify(patch.find)} ×${hits}`);
  }
}

// ---------------------------------------------------------------- 5. 模型 URL 改为远端

/** 从 web 下载脚本的 MODELS 里解析「文件名 → 远端路径」，写法变了就失败，不猜 */
function parseModelManifest() {
  const manifest = path.join(webRoot, rules.models.manifest);
  const text = readFileSync(manifest, "utf8");
  const entries = [...text.matchAll(/name:\s*"([^"]+)",\s*url:\s*`\$\{baseUrl\}(\/[^`]+)`/g)];
  const declared = countOccurrences(text.replace(/\/\/.*$/gm, ""), "name:");
  if (!entries.length || entries.length !== declared) {
    throw new RuleError(
      "模型映射",
      `没能从 ${rules.models.manifest} 解析出全部模型（name: 出现 ${declared} 次，解析出 ${entries.length} 条）`,
      'MODELS 的写法变了：每条须是 name: "<文件名>", url: `${baseUrl}/<路径>`，否则调整 build-web.mjs 的解析规则',
    );
  }
  const baseUrl = (process.env[rules.models.baseUrlEnv] ?? rules.models.defaultBaseUrl).replace(/\/$/, "");
  return { baseUrl, urls: new Map(entries.map(([, name, remotePath]) => [name, `${baseUrl}${remotePath}`])) };
}

function rewriteModelUrls() {
  const { baseUrl, urls } = parseModelManifest();
  const prefix = rules.models.prefix;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const literal = new RegExp(`(["'\`])${escaped}([^"'\`\\s]+)\\1`, "g");
  const used = new Map([...urls.keys()].map((name) => [name, 0]));

  for (const scanDir of rules.models.scan) {
    for (const file of listFiles(path.join(stageDir, scanDir))) {
      if (!TEXT_EXTENSIONS.has(path.extname(file))) continue;
      const text = readFileSync(file, "utf8");
      if (!text.includes(prefix)) continue;
      const rel = toPosix(path.relative(stageDir, file));
      let hits = 0;
      const next = text.replace(literal, (_match, quote, name) => {
        const url = urls.get(name);
        if (!url) {
          throw new RuleError(
            "模型映射",
            `${rel} 引用了 ${prefix}${name}，但 ${rules.models.manifest} 的 MODELS 里没有这个文件`,
            "web 新增或重命名了模型：同步 MODELS，或调整映射规则",
          );
        }
        used.set(name, used.get(name) + 1);
        hits += 1;
        return `${quote}${url}${quote}`;
      });
      writeFileSync(file, next);
      if (hits) console.log(`  ${rel} ×${hits}`);
      // 注释里提到路径无妨（压缩时会去掉）；拼接出来的路径替换不了，交给产物断言兜底
      if (next.includes(prefix))
        console.warn(`  注意：${rel} 里还有非字面量形式的 ${prefix}，产物断言会检查它有没有进包`);
    }
  }

  const unused = [...used].filter(([, count]) => count === 0).map(([name]) => name);
  if (unused.length) {
    throw new RuleError(
      "模型映射",
      `这些模型在 MODELS 里有映射，但源码里没有引用：${unused.join("、")}`,
      "web 删除或重命名了模型引用：确认后同步 MODELS，或调整映射规则",
    );
  }
  console.log(`  下载源 ${baseUrl}（${rules.models.baseUrlEnv}），共 ${urls.size} 个模型`);
  return [...urls.values()];
}

// ---------------------------------------------------------------- 6. 运行时与第三方资源

function runRuntimeScripts() {
  for (const { script, output, env = {} } of rules.runtimeScripts) {
    const result = spawnSync(process.execPath, [path.join(stageDir, script)], {
      cwd: stageDir,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    if (result.status !== 0) {
      throw new RuleError(
        "运行时",
        `${script} 执行失败：\n${result.stderr || result.stdout}`,
        "先在根目录单独跑这个脚本排查",
      );
    }
    const dir = path.join(stageDir, output);
    if (!existsSync(dir) || !listFiles(dir).length) {
      throw new RuleError(
        "运行时",
        `${script} 没有在 ${output} 下产出文件`,
        "脚本的产物目录变了：同步 stage.config.mjs 的 runtimeScripts",
      );
    }
    console.log(`  ${output}（${script}）`);
  }
}

function copyVendorAssets() {
  const env = {};
  const targets = [];
  for (const asset of rules.vendorAssets) {
    const base = asset.resolveFrom === "desktop" ? desktopDir : webRoot;
    const pkg = findPackage(asset.package, base);
    if (!pkg) {
      throw new RuleError(
        "第三方资源",
        `找不到 ${asset.package}`,
        asset.resolveFrom === "desktop"
          ? "先运行 pnpm -C desktop install --ignore-workspace"
          : "先在根目录 pnpm install",
      );
    }
    if (asset.sameVersionAs) {
      const ref = findPackage(
        asset.sameVersionAs.package,
        asset.sameVersionAs.resolveFrom === "desktop" ? desktopDir : webRoot,
      );
      if (!ref || ref.version !== pkg.version) {
        throw new RuleError(
          "第三方资源",
          `${asset.package}@${pkg.version} 与 web 的 ${asset.sameVersionAs.package}@${ref?.version ?? "?"} 版本不一致`,
          `把 desktop/package.json 里的 ${asset.package} 改成 ${ref?.version ?? "对应版本"}，再 pnpm -C desktop install --ignore-workspace`,
        );
      }
    }
    const target = asset.target.replace("{version}", pkg.version);
    for (const include of asset.include) {
      const from = path.join(pkg.dir, include);
      if (!existsSync(from)) {
        throw new RuleError(
          "第三方资源",
          `${asset.package}@${pkg.version} 里没有 ${include}`,
          "包结构变了：更新 vendorAssets 的 include",
        );
      }
      copyTree(from, path.join(stageDir, target, include));
    }
    for (const [key, value] of Object.entries(asset.env)) env[key] = value.replace("{version}", pkg.version);
    targets.push(target);
    console.log(`  ${asset.name}：${asset.package}@${pkg.version} → ${target}`);
  }
  return { env, targets };
}

/**
 * Tailwind v4 以 cwd（暂存区）为起点自动扫描类名，并遵守 .gitignore（方案 8.2）：
 * - 写 .stage/.gitignore，让扫描范围和 web 一致（原因见 stage.config.mjs 的 tailwindIgnore）；
 * - 每次构建写一个随机哨兵类名，产物 CSS 里有它，才说明这次构建确实扫描了暂存区。
 *   哨兵必须写成字符串字面量：前面紧挨着非 ASCII 字符（如全角冒号）时，Tailwind 提取不出任意属性类。
 */
function prepareTailwindScan() {
  writeFileSync(
    path.join(stageDir, ".gitignore"),
    `# build-web.mjs 生成，见 stage.config.mjs 的 tailwindIgnore\n${rules.tailwindIgnore.join("\n")}\n`,
  );
  const token = `desktop-stage-${randomBytes(4).toString("hex")}`;
  writeFileSync(
    path.join(stageDir, "src", "desktop", "stage-sentinel.ts"),
    `// build-web.mjs 生成的 Tailwind 扫描哨兵，见 prepareTailwindScan()\nexport const tailwindSentinel = "[--${token}:1]";\n`,
  );
  return token;
}

// ---------------------------------------------------------------- 7. next build

/**
 * 走 web 自己的 pnpm 命令垫片（node_modules/.bin/next）启动，而不是直接 node next/dist/bin/next。
 * 垫片会导出 NODE_PATH（含 node_modules/.pnpm/node_modules），Next 把它加进 webpack 的解析路径；
 * web 里有靠这个才解析得到、没在 package.json 声明的依赖（如 novel-editor 引的 katex 样式）。
 * 桌面构建的模块解析必须和 web 的 pnpm build 完全一致，所以用同一个垫片。
 */
function nextBuild(env) {
  const windows = process.platform === "win32";
  const shim = path.join(webRoot, "node_modules", ".bin", windows ? "next.cmd" : "next");
  if (!existsSync(shim)) {
    throw new RuleError("静态导出", `找不到 ${toPosix(path.relative(webRoot, shim))}`, "先在根目录 pnpm install");
  }
  // Windows 上 .cmd 只能经 shell 启动，路径里可能有空格，要自己加引号
  const result = spawnSync(windows ? `"${shim}"` : shim, ["build", "--no-lint"], {
    cwd: stageDir,
    stdio: "inherit",
    shell: windows,
    env: { ...process.env, ...env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  if (result.status !== 0) {
    throw new RuleError(
      "静态导出",
      `next build 失败（退出码 ${result.status}）`,
      "导出报错只能靠暂存区规则解决（排除 / 覆盖 / 补丁），不要改 web 源码；实在绕不开先单独提出来",
    );
  }
}

// ---------------------------------------------------------------- 8. 产物断言

function assertOutput({ modelUrls, vendor, sentinel }) {
  if (!existsSync(path.join(outDir, "index.html"))) {
    throw new RuleError("产物", "out/index.html 不存在", "检查 overlay/next.config.js 是否还是 output: 'export'");
  }
  const files = listFiles(outDir);
  const textFiles = files.filter((file) => TEXT_EXTENSIONS.has(path.extname(file)));
  const bundleText = textFiles
    .filter((file) => toPosix(path.relative(outDir, file)).startsWith("_next/"))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");

  // 漏掉的模型路径会被 Tauri 回退成 200 的 index.html，写进 Cache Storage 后一直加载失败（方案第五节）
  const leaked = textFiles.filter((file) => readFileSync(file, "utf8").includes(rules.models.prefix));
  if (leaked.length) {
    throw new RuleError(
      "产物",
      `产物里还有 ${rules.models.prefix}：${leaked.map((file) => toPosix(path.relative(outDir, file))).join("、")}`,
      "源码里有拼接出来的模型路径，字面量替换覆盖不到：调整模型映射规则",
    );
  }
  const missingUrls = modelUrls.filter((url) => !bundleText.includes(url));
  if (missingUrls.length) {
    throw new RuleError("产物", `这些模型地址没有进包：${missingUrls.join("、")}`, "检查模型 URL 替换是否生效");
  }

  // 暂存区里准备的运行时与第三方资源必须原样出现在产物里
  const prepared = [...rules.runtimeScripts.map(({ output }) => output), ...vendor.targets];
  for (const rel of prepared) {
    const expected = treeSnapshot(path.join(stageDir, rel));
    const exportedDir = path.join(outDir, rel.replace(/^public\//, ""));
    const actual = existsSync(exportedDir) ? treeSnapshot(exportedDir) : new Map();
    const broken = [...expected].filter(([file, size]) => actual.get(file) !== size);
    if (broken.length) {
      throw new RuleError(
        "产物",
        `${rel} 没有完整进入产物（${broken.length} 个文件缺失或大小不符，如 ${broken[0][0]}）`,
        "检查 public 的复制与导出",
      );
    }
  }
  const missingEnv = Object.entries(vendor.env).filter(([, value]) => !bundleText.includes(value));
  if (missingEnv.length) {
    throw new RuleError(
      "产物",
      `这些本地资源路径没有进包：${missingEnv.map(([key]) => key).join("、")}`,
      "检查 overlay/src/desktop 里是否还在读对应的 process.env.NEXT_PUBLIC_DESKTOP_*",
    );
  }

  const css = files.filter((file) => file.endsWith(".css")).map((file) => readFileSync(file, "utf8"));
  if (!css.some((text) => text.includes(`--${sentinel}`))) {
    throw new RuleError(
      "产物",
      "产物 CSS 里没有本次构建的 Tailwind 哨兵类名，说明 Tailwind 没有扫描暂存区，大量工具类会缺失",
      '加一条补丁，在暂存区的 src/app/globals.css 里显式写 @source（如 @source "../";）',
    );
  }

  // src/app 下的每个页面都要导出对应的 html（_ 开头的私有目录不是路由，(group) 不进路径）
  const pages = listFiles(path.join(stageDir, "src", "app"))
    .filter((file) => /^page\.(tsx|ts|jsx|js)$/.test(path.basename(file)))
    .map((file) => toPosix(path.relative(path.join(stageDir, "src", "app"), path.dirname(file))))
    .filter((route) => !route.split("/").some((segment) => segment.startsWith("_")));
  const missingPages = pages
    .map((route) =>
      route
        .split("/")
        .filter((segment) => segment && segment !== "." && !/^\(.*\)$/.test(segment))
        .join("/"),
    )
    .map((route) => (route ? `${route}.html` : "index.html"))
    .filter((html) => !existsSync(path.join(outDir, html)));
  if (missingPages.length) {
    throw new RuleError("产物", `这些页面没有导出：${missingPages.join("、")}`, "检查页面是否用了静态导出不支持的特性");
  }
  if (existsSync(path.join(outDir, "api"))) {
    throw new RuleError("产物", "产物里出现了 api/ 目录", "检查 exclude 是否还覆盖 src/app/api/");
  }

  console.log(
    `  ${pages.length} 个页面都已导出；没有 ${rules.models.prefix}；运行时与第三方资源齐全；Tailwind 已扫描暂存区`,
  );
  return files;
}

// ---------------------------------------------------------------- 9. 体积报告

function report(files) {
  let total = 0;
  let gzipped = 0;
  const groups = new Map();
  const sized = files.map((file) => {
    const rel = toPosix(path.relative(outDir, file));
    const size = statSync(file).size;
    total += size;
    gzipped += gzipSync(readFileSync(file), { level: 6 }).byteLength;
    const [first, second] = rel.split("/");
    const group =
      first === "noprecache" || first === "_next"
        ? `${first}/${second}`
        : first.includes(".")
          ? "（根目录文件）"
          : first;
    groups.set(group, (groups.get(group) ?? 0) + size);
    return { rel, size };
  });

  console.log(
    `  总计 ${formatBytes(total)}，${files.length} 个文件；gzip 估算 ${formatBytes(gzipped)}（NSIS 用 LZMA，实际安装包会更小）`,
  );
  for (const [group, size] of [...groups].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    console.log(`    ${group.padEnd(28)} ${formatBytes(size).padStart(9)}`);
  }
  console.log("  最大的 8 个文件：");
  for (const { rel, size } of sized.sort((a, b) => b.size - a.size).slice(0, 8)) {
    console.log(`    ${formatBytes(size).padStart(9)}  ${rel}`);
  }

  // 前端包里出现的外链主机，供离线可用性评估参考（出现不等于会请求，比如注释和命名空间）
  const hosts = new Map();
  for (const file of files) {
    const rel = toPosix(path.relative(outDir, file));
    if (!/\.(js|css|html)$/.test(rel) || rel.startsWith("noprecache/")) continue;
    for (const [, host] of readFileSync(file, "utf8").matchAll(/https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) {
      hosts.set(host.toLowerCase(), (hosts.get(host.toLowerCase()) ?? 0) + 1);
    }
  }
  const topHosts = [...hosts].sort((a, b) => b[1] - a[1]).slice(0, 20);
  console.log(`  前端包里出现的外链主机（前 20）：${topHosts.map(([host, count]) => `${host}×${count}`).join("  ")}`);
}

// ---------------------------------------------------------------- main

function main() {
  const startedAt = Date.now();
  try {
    step("1/8 准备暂存区");
    prepareStage();
    step("2/8 复制 web 源码");
    copyWeb();
    step("3/8 应用 overlay");
    applyOverlay();
    step("4/8 锚点补丁");
    applyPatches();
    step("5/8 模型地址改为远端");
    const modelUrls = rewriteModelUrls();
    step("6/8 运行时与第三方资源");
    runRuntimeScripts();
    const vendor = copyVendorAssets();
    const sentinel = prepareTailwindScan();
    step("7/8 next build（静态导出）");
    nextBuild(vendor.env);
    step("8/8 产物断言与体积报告");
    const files = assertOutput({ modelUrls, vendor, sentinel });
    report(files);
    console.log(
      `\n✓ 桌面端前端构建完成（${((Date.now() - startedAt) / 1000).toFixed(0)} 秒）：${toPosix(path.relative(webRoot, outDir))}`,
    );
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    console.error(`\n✗ [${error.kind}] ${error.message}`);
    console.error(`  处理：${error.hint}`);
    console.error("  （规则失效的处理方式见 docs/desktop-tauri-plan.md 3.3）");
    process.exit(1);
  }
}

main();
