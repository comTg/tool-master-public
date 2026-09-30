# 原生 UI 的核对，必须在用户的交互会话里执行（由 tm.ps1 -Action native 经计划任务送进去）。
# CDP 看不到原生窗口，这里用 Win32 API 读窗口文字、发按钮消息：
#   smoke          启动已安装的正式版，25 秒后记下主窗口标题和 WebView2 进程数
#   installer-ui   启动验收目录里的 setup.exe，读出安装向导首页的文字（不继续安装）
#   uninstall-ui   启动卸载程序，读出确认页的文字（不卸载）
#   uninstall      走卸载向导：勾选「删除应用程序数据」再点「卸载」，核对安装目录和数据目录都没了
param([Parameter(Mandatory = $true)][string]$Mode, [Parameter(Mandatory = $true)][string]$Out)
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class Ui {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  public static string Text(IntPtr h) { var t = new StringBuilder(1024); GetWindowText(h, t, 1024); return t.ToString(); }
  public static IntPtr Top(string contains) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { if (IsWindowVisible(h) && Text(h).Contains(contains)) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  public static IntPtr Child(IntPtr p, string contains) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(p, (h, l) => { if (Text(h).Contains(contains)) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  public static List<string> Dump(IntPtr p) {
    var lines = new List<string>();
    lines.Add("[窗口] " + Text(p));
    EnumChildWindows(p, (h, l) => {
      var t = Text(h);
      if (t.Length > 0 && IsWindowVisible(h)) { var c = new StringBuilder(256); GetClassName(h, c, 256); lines.Add("  " + c + ": " + t.Replace("\r", " ").Replace("\n", " ")); }
      return true;
    }, IntPtr.Zero);
    return lines;
  }
}
"@
$BM_CLICK = 0x00F5; $BM_SETCHECK = 0x00F1; $BM_GETCHECK = 0x00F0
$work = $PSScriptRoot
$install = Join-Path $env:LOCALAPPDATA 'Tools Master'
$data = Join-Path $env:LOCALAPPDATA 'com.toolsmaster.desktop'
$lines = @()

function Wait-Window([string]$title, [int]$seconds = 30) {
  foreach ($i in 1..$seconds) { $w = [Ui]::Top($title); if ($w -ne [IntPtr]::Zero) { return $w }; Start-Sleep 1 }
  return [IntPtr]::Zero
}
function Stop-WindowProcess([IntPtr]$w) {
  [uint32]$procId = 0; [Ui]::GetWindowThreadProcessId($w, [ref]$procId) | Out-Null
  if ($procId) { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }
}

switch ($Mode) {
  'smoke' {
    $rt = Get-ChildItem (Join-Path $work 'wv2') -Directory -ErrorAction SilentlyContinue |
      Where-Object Name -like 'Microsoft.WebView2.FixedVersionRuntime.*' | Select-Object -First 1
    if ($rt) { $env:WEBVIEW2_BROWSER_EXECUTABLE_FOLDER = $rt.FullName }
    $p = Start-Process (Join-Path $install 'tools-master.exe') -PassThru
    Start-Sleep 25
    $p.Refresh()
    $wv = @(Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -ge $p.StartTime }).Count
    $lines += "运行中=$(-not $p.HasExited) 主窗口标题='$($p.MainWindowTitle)' WebView2进程=$wv 固定版本运行时=$([bool]$rt)"
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
  }
  'installer-ui' {
    Start-Process (Join-Path $work 'setup.exe') | Out-Null
    $w = Wait-Window 'Tools Master 安装'
    if ($w -eq [IntPtr]::Zero) { $lines += '没等到安装向导窗口' } else { $lines += [Ui]::Dump($w); Stop-WindowProcess $w }
  }
  'uninstall-ui' {
    Start-Process (Join-Path $install 'uninstall.exe') | Out-Null
    $w = Wait-Window 'Tools Master 卸载'
    if ($w -eq [IntPtr]::Zero) { $lines += '没等到卸载向导窗口' } else { $lines += [Ui]::Dump($w); Stop-WindowProcess $w }
  }
  'uninstall' {
    $lines += "卸载前：安装目录=$(Test-Path $install) 数据目录=$(Test-Path $data)"
    Start-Process (Join-Path $install 'uninstall.exe') | Out-Null
    $w = Wait-Window 'Tools Master 卸载'
    $box = [Ui]::Child($w, '删除应用程序数据')
    [Ui]::SendMessage($box, $BM_SETCHECK, [IntPtr]1, [IntPtr]0) | Out-Null
    $lines += "「删除应用程序数据」勾选状态=$([Ui]::SendMessage($box, $BM_GETCHECK, [IntPtr]0, [IntPtr]0))"
    [Ui]::SendMessage([Ui]::Child($w, '卸载(&U)'), $BM_CLICK, [IntPtr]0, [IntPtr]0) | Out-Null
    # 卸载完成后向导停在完成页，点「关闭」
    $close = [IntPtr]::Zero
    foreach ($i in 1..60) {
      Start-Sleep 1
      $w2 = [Ui]::Top('Tools Master 卸载')
      if ($w2 -eq [IntPtr]::Zero) { break }
      $close = [Ui]::Child($w2, '关闭')
      if ($close -ne [IntPtr]::Zero) { break }
    }
    if ($close -ne [IntPtr]::Zero) { $lines += "完成页按钮：$([Ui]::Text($close))"; [Ui]::SendMessage($close, $BM_CLICK, [IntPtr]0, [IntPtr]0) | Out-Null }
    Start-Sleep 3
    $lines += "卸载后：安装目录=$(Test-Path $install) 数据目录=$(Test-Path $data) 卸载注册表项=$(Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Tools Master')"
  }
}
$lines | Set-Content -Encoding UTF8 $Out
