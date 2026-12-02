param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [string]$EvidencePath = 'out/installer/setup-window.png',
  [string]$WindowTitle = 'Branchloom Setup',
  [switch]$SkipInstalledCheck
)

$ErrorActionPreference = 'Stop'

if (-not $IsWindows -and $PSVersionTable.PSEdition -eq 'Core') {
  throw 'The visible installer test requires Windows.'
}
$installer = (Resolve-Path -LiteralPath $InstallerPath).Path
$evidence = [IO.Path]::GetFullPath($EvidencePath)
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($evidence)) | Out-Null

$drawingDir = Split-Path ([System.Drawing.Bitmap].Assembly.Location)
$drawingReferences = @(
  [System.Drawing.Bitmap].Assembly.Location
  [System.Drawing.Point].Assembly.Location
  @(Get-ChildItem -LiteralPath $drawingDir -Filter 'System.Private.Windows.*.dll' -File | ForEach-Object FullName)
) | Select-Object -Unique
Add-Type -ReferencedAssemblies $drawingReferences -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class BranchloomInstallerCapture {
  [StructLayout(LayoutKind.Sequential)]
  private struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")]
  private static extern bool GetWindowRect(IntPtr window, out Rect bounds);
  [DllImport("user32.dll")]
  private static extern bool PrintWindow(IntPtr window, IntPtr deviceContext, uint flags);

  public static bool Save(IntPtr window, string path) {
    Rect bounds;
    if (window == IntPtr.Zero || !GetWindowRect(window, out bounds)) return false;
    int width = bounds.Right - bounds.Left;
    int height = bounds.Bottom - bounds.Top;
    if (width < 400 || height < 150 || width > 2000 || height > 1200) return false;
    using (var bitmap = new Bitmap(width, height))
    using (var graphics = Graphics.FromImage(bitmap)) {
      IntPtr dc = graphics.GetHdc();
      bool drawn;
      try { drawn = PrintWindow(window, dc, 2); }
      finally { graphics.ReleaseHdc(dc); }
      if (!drawn) return false;
      bitmap.Save(path, ImageFormat.Png);
      return true;
    }
  }
}
'@

# Run only on an isolated Windows runner: this installs a per-user package.
$setup = Start-Process -FilePath $installer -PassThru
$captured = $false
$deadline = [DateTime]::UtcNow.AddSeconds(40)
$frames = 0
while ([DateTime]::UtcNow -lt $deadline) {
  $setup.Refresh()
  $window = @(
    Get-Process -Id $setup.Id -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowTitle.Trim() -eq $WindowTitle -and $_.MainWindowHandle -ne [IntPtr]::Zero }
  ) | Select-Object -First 1
  if ($window -and [BranchloomInstallerCapture]::Save($window.MainWindowHandle, $evidence)) {
    $captured = $true
    $frames++
    if ($frames -ge 5) { break }
  }
  if ($setup.HasExited) { break }
  Start-Sleep -Milliseconds 100
}

if (-not $captured -or -not (Test-Path -LiteralPath $evidence)) {
  throw "The visible '$WindowTitle' window was not captured."
}
if ((Get-Item -LiteralPath $evidence).Length -lt 2000) {
  throw 'The captured setup window appears blank.'
}
if (-not $setup.WaitForExit(180000)) {
  $setup.Kill()
  throw 'The setup did not finish within three minutes.'
}
if ($setup.ExitCode -ne 0) {
  throw "The setup failed with exit code $($setup.ExitCode)."
}
if (-not $SkipInstalledCheck) {
  $programs = Join-Path $env:LOCALAPPDATA 'Programs'
  $installed = @(Get-ChildItem -LiteralPath $programs -Filter Branchloom.exe -File -Recurse -ErrorAction SilentlyContinue)
  if ($installed.Count -ne 1) {
    throw "Expected one installed Branchloom.exe below the per-user Programs directory; found $($installed.Count)."
  }
}
Write-Output "VISIBLE_INSTALLER_OK screenshot=$evidence bytes=$((Get-Item -LiteralPath $evidence).Length)"
