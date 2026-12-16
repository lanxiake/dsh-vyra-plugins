param(
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 0,
  [int]$H = 0,
  [long]$Hwnd = 0,
  [int]$Hz = 60,
  [string]$StopFile = ''
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

# 必须先加载 Screen.cs：它的静态构造把进程切成 Per-Monitor V2 DPI 感知。
# 顺序反过来的话，GetCursorPos 返回的是 DPI 虚拟化坐标，和抓帧的物理像素对不上，
# 150% 缩放下光标会整体偏掉。
. (Join-Path $here 'load-cs.ps1')
Load-CSharpType -SourcePath (Join-Path $here 'Screen.cs') -TypeName ScreenCapture -References @('System.Drawing')
Load-CSharpType -SourcePath (Join-Path $here 'Mouse.cs') -TypeName MouseTracker

if ($W -le 0 -or $H -le 0) {
  if ($Hwnd -ne 0) {
    # 窗口源：这里只取一次初始矩形。窗口之后被拖动/缩放时，帧采集端跟着窗口走，
    # 导出端用每一帧的归一化坐标还原，所以遥测只需要一份稳定的坐标系。
    $bounds = [ScreenCapture]::WindowBounds($Hwnd)
    if ($bounds) {
      $X = $bounds.x
      $Y = $bounds.y
      $W = $bounds.w
      $H = $bounds.h
    }
  }
  if ($W -le 0 -or $H -le 0) {
    $virtual = [ScreenCapture]::VirtualScreen()
    $X = $virtual.x
    $Y = $virtual.y
    $W = $virtual.w
    $H = $virtual.h
  }
}

$maxSeconds = 3600
try { $maxSeconds = [int]$env:VSR_MOUSE_MAX_SECONDS } catch { }
if ($maxSeconds -le 0) { $maxSeconds = 3600 }

[MouseTracker]::Start($Out, $X, $Y, $W, $H, $Hz, $StopFile) | Out-Null

[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()

# 兜底：宿主崩了也要停，不能让后台线程一直写盘。
$deadline = (Get-Date).AddSeconds($maxSeconds)
try {
  while ([MouseTracker]::IsRunning()) {
    if ($StopFile -ne '' -and (Test-Path -LiteralPath $StopFile)) { break }
    if ((Get-Date) -gt $deadline) { break }
    Start-Sleep -Milliseconds 100
  }
} finally {
  [MouseTracker]::Stop()
}

Write-Output 'DONE'
