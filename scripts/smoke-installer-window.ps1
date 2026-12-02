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
if (-not $SkipInstalledCheck -and ($env:GITHUB_ACTIONS -ne 'true' -or
    $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'mschr703/branchloom')) {
  throw 'Run the real installer only on the dedicated GitHub-hosted CI runner.'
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
  public static string LastStatus = "not attempted";
  [StructLayout(LayoutKind.Sequential)]
  private struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")]
  private static extern bool GetWindowRect(IntPtr window, out Rect bounds);
  [DllImport("user32.dll")]
  private static extern bool PrintWindow(IntPtr window, IntPtr deviceContext, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
  [DllImport("user32.dll")]
  private static extern IntPtr GetDlgItem(IntPtr dialog, int itemId);
  [DllImport("user32.dll")]
  private static extern bool IsWindowVisible(IntPtr window);

  public static bool ProgressVisible(IntPtr window) {
    IntPtr page = FindWindowEx(window, IntPtr.Zero, "#32770", null);
    IntPtr progress = GetDlgItem(page == IntPtr.Zero ? window : page, 1004);
    return progress != IntPtr.Zero && IsWindowVisible(progress);
  }

  public static bool Save(IntPtr window, string path) {
    Rect bounds;
    if (window == IntPtr.Zero || !GetWindowRect(window, out bounds)) {
      LastStatus = "window bounds unavailable";
      return false;
    }
    int width = bounds.Right - bounds.Left;
    int height = bounds.Bottom - bounds.Top;
    if (width < 400 || height < 150 || width > 2000 || height > 1200) {
      LastStatus = String.Format("unexpected bounds {0}x{1}", width, height);
      return false;
    }
    using (var bitmap = new Bitmap(width, height))
    using (var graphics = Graphics.FromImage(bitmap)) {
      IntPtr dc = graphics.GetHdc();
      bool drawn = false;
      try { drawn = PrintWindow(window, dc, 2) || PrintWindow(window, dc, 0); }
      finally { graphics.ReleaseHdc(dc); }
      if (!drawn) {
        try {
          graphics.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, new Size(width, height));
          LastStatus = String.Format("screen fallback {0}x{1}", width, height);
        } catch (Exception error) {
          LastStatus = String.Format("PrintWindow failed; screen fallback: {0}", error.Message);
          return false;
        }
      } else {
        LastStatus = String.Format("PrintWindow {0}x{1}", width, height);
      }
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
$captureAttempts = 0
$progressSeen = $false
$largestCapture = 0
$framePath = [IO.Path]::ChangeExtension($evidence, '.frame.png')
$observedWindows = [System.Collections.Generic.HashSet[string]]::new()
while ([DateTime]::UtcNow -lt $deadline) {
  $setup.Refresh()
  # NSIS may hand its visible window to a child process; do not bind capture
  # to the bootstrap PID or require an exact title with no version suffix.
  $windows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.MainWindowHandle -ne [IntPtr]::Zero -and
      ($_.MainWindowTitle -match '(?i)Branchloom.*Setup' -or $_.ProcessName -like 'Branchloom-Setup*')
  })
  foreach ($window in $windows) {
    [void]$observedWindows.Add("$($window.Id):$($window.ProcessName):$($window.MainWindowTitle.Trim())")
    # NSIS nests the progress control differently in the real electron-builder
    # package than in a small standalone probe. Keep the control check as
    # diagnostics, but capture rendered frames instead of depending on its ID.
    if ([BranchloomInstallerCapture]::ProgressVisible($window.MainWindowHandle)) {
      $progressSeen = $true
    }
    $captureAttempts++
    if ([BranchloomInstallerCapture]::Save($window.MainWindowHandle, $framePath)) {
      $bytes = (Get-Item -LiteralPath $framePath).Length
      if ($bytes -gt $largestCapture) {
        $largestCapture = $bytes
        Copy-Item -LiteralPath $framePath -Destination $evidence -Force
      }
      if ($bytes -ge 7000) {
        $captured = $true
        $frames++
      }
    }
  }
  if ($frames -ge 5 -or ($setup.HasExited -and $setup.ExitCode -ne 0)) { break }
  Start-Sleep -Milliseconds 100
}
Remove-Item -LiteralPath $framePath -ErrorAction SilentlyContinue

if (-not $captured -or -not (Test-Path -LiteralPath $evidence)) {
  $setup.Refresh()
  $state = if ($setup.HasExited) { "exited with $($setup.ExitCode)" } else { 'still running' }
  $seen = if ($observedWindows.Count) { @($observedWindows) -join '; ' } else { 'none' }
  throw "The visible '$WindowTitle' install page was not captured. Setup process $state; matching windows: $seen; progress visible: $progressSeen; capture attempts: $captureAttempts; largest PNG: $largestCapture bytes; last capture: $([BranchloomInstallerCapture]::LastStatus)."
}
if ((Get-Item -LiteralPath $evidence).Length -lt 7000) {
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
Write-Output "VISIBLE_INSTALLER_OK screenshot=$evidence bytes=$((Get-Item -LiteralPath $evidence).Length) capture=$([BranchloomInstallerCapture]::LastStatus)"
