# 原生框选：铺满整个虚拟桌面的分层窗口，拖出一块后返回它的屏幕坐标。
#
# 为什么不用网页浮层：DSH 是 Electron 窗口，网页里的浮层只能盖住自己那块
# 窗口；用户要在"原生界面"上框选，得能跨出 DSH 窗口选到其它应用。
#
# 用法：powershell -File select-region.ps1 [-Preset 'x,y,w,h'] [-Mode record|shot]
# 输出：OK x,y,w,h（取消时是 OK 加空串）
#       record 模式带上工具条里选的参数：OK x,y,w,h|mp4|1|1
param(
  [string]$Preset = '',
  [string]$Mode = 'shot'
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'load-cs.ps1')
Load-CSharpType -SourcePath (Join-Path $here 'Screen.cs') -TypeName ScreenCapture -References @('System.Drawing')
Load-CSharpType -SourcePath (Join-Path $here 'Overlay.cs') -TypeName ScreenOverlay -References @('System.Drawing', 'System.Windows.Forms')

[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

try {
  $virtual = [ScreenCapture]::VirtualScreen()
  $rect = [ScreenOverlay]::Pick($Preset, $virtual.x, $virtual.y, $virtual.w, $virtual.h, $Mode)
  [Console]::Out.WriteLine('OK ' + $rect)
} catch {
  [Console]::Out.WriteLine('ERR ' + $_.Exception.Message)
}
[Console]::Out.Flush()
