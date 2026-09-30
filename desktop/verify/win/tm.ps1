# Windows 验收辅助，在构建机上执行（由 desktop/verify/session.mjs 经 SSH 调用，用法见 desktop/AGENTS.md「Windows 验收」）。
# 验收目录就是本脚本所在的目录。
param(
  [Parameter(Mandatory = $true)][string]$Action,
  [string]$Setup = '',
  [string]$Exe = '',
  [string]$Mode = ''
)
$ErrorActionPreference = 'Continue'
$work = $PSScriptRoot
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Tools Master'

function Get-InstallDir {
  $key = Get-ItemProperty -Path $uninstallKey -ErrorAction SilentlyContinue
  if ($key -and $key.InstallLocation) { return $key.InstallLocation.Trim('"') }
  return (Join-Path $env:LOCALAPPDATA 'Tools Master')
}

# SSH 跑在会话 0，起不了 GUI：用 /IT 计划任务把命令送进用户已登录的交互会话（断开的远程会话也行）
function Invoke-Interactive([string]$name, [string]$cmdFile) {
  schtasks /create /tn $name /tr "`"$cmdFile`"" /sc once /st 23:59 /f /it | Out-Null
  schtasks /run /tn $name | Out-Null
  Start-Sleep -Seconds 2
  schtasks /delete /tn $name /f | Out-Null
}

switch ($Action) {
  'install' {
    # /S 静默安装；currentUser 模式不需要管理员权限
    $p = Start-Process -FilePath $Setup -ArgumentList '/S' -PassThru -Wait
    "install exit=$($p.ExitCode)"
    Get-ItemProperty -Path $uninstallKey -ErrorAction SilentlyContinue |
      Select-Object DisplayName, DisplayVersion, Publisher, InstallLocation, UninstallString | Format-List
    Get-ChildItem (Get-InstallDir) | Select-Object Name, Length | Format-Table -AutoSize
  }
  'uninstall' {
    # 静默卸载：「删除应用程序数据」保持默认不勾选，数据目录应该留着
    $key = Get-ItemProperty -Path $uninstallKey -ErrorAction SilentlyContinue
    if (-not $key) { 'not installed'; break }
    $p = Start-Process -FilePath ($key.UninstallString -replace '"', '') -ArgumentList '/S' -PassThru -Wait
    "uninstall exit=$($p.ExitCode)"
    Start-Sleep -Seconds 3
    "install dir exists: $(Test-Path (Get-InstallDir))"
    "appdata exists: $(Test-Path (Join-Path $env:LOCALAPPDATA 'com.toolsmaster.desktop'))"
  }
  'launch' {
    # 默认启动已安装的正式版；-Exe 指定验收构建（verify-cdp，自带 9222 调试端口）
    $target = if ($Exe) { $Exe } else { Join-Path (Get-InstallDir) 'tools-master.exe' }
    # 系统 WebView2 损坏时，用验收目录 wv2\ 下的固定版本运行时（见 wv2-setup.ps1），不装进系统
    $rt = Get-ChildItem (Join-Path $work 'wv2') -Directory -ErrorAction SilentlyContinue |
      Where-Object Name -like 'Microsoft.WebView2.FixedVersionRuntime.*' | Select-Object -First 1
    $useRt = if ($rt) { "set WEBVIEW2_BROWSER_EXECUTABLE_FOLDER=$($rt.FullName)`r`n" } else { '' }
    $cmd = Join-Path $work 'launch.cmd'
    Set-Content -Path $cmd -Encoding ASCII -Value "@echo off`r`n$($useRt)start `"`" `"$target`""
    Invoke-Interactive 'tm-desktop-launch' $cmd
    Start-Sleep -Seconds 3
    Get-Process tools-master -ErrorAction SilentlyContinue | Select-Object Id, SessionId, StartTime | Format-Table -AutoSize
  }
  'kill' {
    Get-Process tools-master -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Seconds 2
    "remaining: $((Get-Process tools-master -ErrorAction SilentlyContinue | Measure-Object).Count)"
  }
  'status' {
    Get-Process tools-master, msedgewebview2 -ErrorAction SilentlyContinue | Select-Object Id, Name, SessionId, StartTime | Format-Table -AutoSize
    "install dir: $(Get-InstallDir)"
    netstat -ano | Select-String ':9222 '
  }
  'downloads' {
    Get-ChildItem (Join-Path $env:USERPROFILE 'Downloads') | Sort-Object LastWriteTime -Descending |
      Select-Object -First 15 Name, Length, LastWriteTime | Format-Table -AutoSize
  }
  'native' {
    # 原生 UI 的核对要在交互会话里做（见 native.ps1），这里负责送进去、等结果、打印出来
    $out = Join-Path $work "native-$Mode.txt"
    Remove-Item $out -ErrorAction SilentlyContinue
    $cmd = Join-Path $work 'native.cmd'
    Set-Content -Path $cmd -Encoding ASCII -Value "powershell -NoProfile -ExecutionPolicy Bypass -File `"$work\native.ps1`" -Mode $Mode -Out `"$out`""
    Invoke-Interactive 'tm-desktop-native' $cmd
    foreach ($i in 1..90) { if (Test-Path $out) { break }; Start-Sleep -Seconds 2 }
    Get-Content $out -Encoding UTF8 -ErrorAction SilentlyContinue
  }
}
