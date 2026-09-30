# 只在构建机的系统 WebView2 损坏时需要（如 151：注册表登记着运行时，文件却被删了，应用会弹「Could not find the WebView2 Runtime」）。
# 把微软官方的「固定版本运行时」解压到验收目录的 wv2\ 下，不安装、不改系统；tm.ps1 / native.ps1 启动应用时会自动
# 用 WEBVIEW2_BROWSER_EXECUTABLE_FOLDER 指过去。
#
# 1. 在网络好的机器上从 https://developer.microsoft.com/microsoft-edge/webview2/ 下载 x64 的
#    Microsoft.WebView2.FixedVersionRuntime.<版本>.x64.cab（大版本尽量和系统登记的一致），scp 到验收目录；
# 2. 在构建机上执行：powershell -File <验收目录>\wv2-setup.ps1 -Cab <验收目录>\<文件名>.cab
param([Parameter(Mandatory = $true)][string]$Cab)
$dir = Join-Path $PSScriptRoot 'wv2'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
expand.exe $Cab -F:* $dir | Select-Object -Last 2
$rt = Get-ChildItem $dir -Directory | Where-Object Name -like 'Microsoft.WebView2.FixedVersionRuntime.*' | Select-Object -First 1
# 固定版本运行时放在非默认位置时，官方要求给 AppContainer 沙箱授读 / 执行权限，否则渲染进程起不来
icacls $rt.FullName /grant '*S-1-15-2-2:(OI)(CI)(RX)' /T /Q | Select-Object -Last 1
icacls $rt.FullName /grant '*S-1-15-2-1:(OI)(CI)(RX)' /T /Q | Select-Object -Last 1
"runtime: $($rt.FullName)"
"msedgewebview2.exe exists: $(Test-Path (Join-Path $rt.FullName 'msedgewebview2.exe'))"
