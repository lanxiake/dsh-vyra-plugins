# 录制区域标识：分层窗口，只在录制区域外侧画一圈红色虚线。
#
# 线画在区域外面，所以不会被录进成片；整屏录制时它落在屏幕外，等于不显示。
# RequestFile 非空时，桌面顶部额外显示可点击的停止条（录制中计时 + 停止按钮），
# 点一下写 RequestFile，宿主据此停录。透明像素仍然穿透鼠标。
# StopFile 出现（或进程被杀）就退出。
param(
  [Parameter(Mandatory = $true)][int]$X,
  [Parameter(Mandatory = $true)][int]$Y,
  [Parameter(Mandatory = $true)][int]$W,
  [Parameter(Mandatory = $true)][int]$H,
  [string]$StopFile = '',
  [string]$RequestFile = '',
  [long]$StartedAt = 0
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'load-cs.ps1')
Load-CSharpType -SourcePath (Join-Path $here 'Screen.cs') -TypeName ScreenCapture -References @('System.Drawing')
Load-CSharpType -SourcePath (Join-Path $here 'Overlay.cs') -TypeName ScreenOverlay -References @('System.Drawing', 'System.Windows.Forms')

try {
  $virtual = [ScreenCapture]::VirtualScreen()
  [ScreenOverlay]::Indicator($virtual.x, $virtual.y, $virtual.w, $virtual.h, $X, $Y, $W, $H, $StopFile, $RequestFile, $StartedAt)
} catch {
  # 标识只是提示，失败不影响录制。
}
