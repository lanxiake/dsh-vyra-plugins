# 录制区域标识：点击穿透的分层窗口，只在录制区域外侧画一圈红色虚线。
#
# 线画在区域外面，所以不会被录进成片；整屏录制时它落在屏幕外，等于不显示。
# StopFile 出现（或进程被杀）就退出。
param(
  [Parameter(Mandatory = $true)][int]$X,
  [Parameter(Mandatory = $true)][int]$Y,
  [Parameter(Mandatory = $true)][int]$W,
  [Parameter(Mandatory = $true)][int]$H,
  [string]$StopFile = ''
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'load-cs.ps1')
Load-CSharpType -SourcePath (Join-Path $here 'Screen.cs') -TypeName ScreenCapture -References @('System.Drawing')
Load-CSharpType -SourcePath (Join-Path $here 'Overlay.cs') -TypeName ScreenOverlay -References @('System.Drawing', 'System.Windows.Forms')

try {
  $virtual = [ScreenCapture]::VirtualScreen()
  [ScreenOverlay]::Indicator($virtual.x, $virtual.y, $virtual.w, $virtual.h, $X, $Y, $W, $H, $StopFile)
} catch {
  # 标识只是提示，失败不影响录制。
}
