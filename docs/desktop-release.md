# Windows 桌面版：构建、发版与更新

## 本机或 Actions 试打包

Windows x64 需要 MSVC C++ Build Tools、Windows SDK、Rust 的 `x86_64-pc-windows-msvc` 工具链、Node 和 pnpm。仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm -C desktop install --ignore-workspace --frozen-lockfile
pnpm -C desktop build:win
```

安装包在 `desktop/dist/`。也可在 GitHub 的 **Actions → Windows 桌面版 → Run workflow** 手动构建，从该次运行的 **Artifacts** 下载 `windows-x64-installer`。这两种都是不发布、**不启用自动更新**的测试包；`--verify` 是另外的验收构建，打开了调试端口，不可分发。

## 正式发布（首次配置）

自动更新从 **公开的 GitHub Releases** 读取文件，不需要用户登录，也不在客户端内置 GitHub 令牌。只有已经通过公开前核查、允许分发的仓库和产物才应走正式发布；私有仓库可手动构建测试包。

1. 只生成一次 Tauri 更新密钥，保存到仓库之外，并备份私钥及密码。不要把私钥放入 Git、聊天、日志或安装包。

   ```sh
   mkdir -p "$HOME/.tauri"
   pnpm -C desktop exec tauri signer generate -w "$HOME/.tauri/tools-master.key"
   ```

2. 在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 配置：

| 类型 | 名称 | 内容 |
| --- | --- | --- |
| Variable | `TAURI_SIGNING_PUBLIC_KEY` | 生成的 `.pub` 文件完整内容，不是文件路径 |
| Secret | `TAURI_SIGNING_PRIVATE_KEY` | 生成的私钥文件完整内容 |
| Secret | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 私钥密码；无密码可不配置 |

更新公钥会编进已安装的应用。不要每次发布都换密钥，旧客户端无法验证新密钥签出的安装包。这个签名用于 **Tauri 更新验签**，不等同于 Windows Authenticode 证书，不能消除 SmartScreen 提示。

## 每次发版

- 将 [桌面版本号](../desktop/package.json)升到新的 `X.Y.Z`；在该版本提交上创建并推送 `desktop-vX.Y.Z` 标签。标签与版本号必须完全一致；版本不得复用或回退。
- [Windows 工作流](../.github/workflows/desktop-windows.yml)会构建 x64 NSIS，生成含版本的更新签名，从同一次构建收集 `*-setup.exe`、对应 `.sig` 和 `latest.json`，一起发布到同一个 Release。不要在签名后再修改 EXE。仓库的非桌面 Release 不应标为 Latest，否则会替换桌面更新入口。
- 已安装旧测试包的用户须手动覆盖安装**第一个正式包**。之后应用在启动后和运行中每 6 小时检查 GitHub，自动下载并验证更高版本的签名和版本号。用户确认后，应用会关闭所有窗口，当前用户模式安装完成再打开；不重启 Windows。选择「稍后」会在下次打开应用时再提示。
- 端到端验收应使用两个连续的正式版本，先用低版本建一条本地便签，后发高版本。确认能提示更新、选择「稍后」时不退出、同意后能重开且便签还在；另测离线及签名错误不会安装。升级测试前先保存所有窗口的工作、结束录屏和导出等任务。
