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
using System.Text;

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
  [DllImport("user32.dll")]
  private static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
  [DllImport("user32.dll")]
  private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

  public static bool ProgressVisible(IntPtr window) {
    IntPtr page = FindWindowEx(window, IntPtr.Zero, "#32770", null);
    IntPtr progress = GetDlgItem(page == IntPtr.Zero ? window : page, 1004);
    return progress != IntPtr.Zero && IsWindowVisible(progress);
  }

  public static bool FinishReady(IntPtr window) {
    IntPtr button = GetDlgItem(window, 1);
    if (button == IntPtr.Zero || !IsWindowVisible(button) || !IsWindowEnabled(button)) return false;
    var title = new StringBuilder(100);
    GetWindowText(button, title, title.Capacity);
    string label = title.ToString().Replace("&", "").Trim().ToLowerInvariant();
    return label.Contains("finish") || label.Contains("fertig") || label.Contains("close") || label.Contains("schließen");
  }

  public static bool ClickFinishIfReady(IntPtr window) {
    if (!FinishReady(window)) return false;
    return PostMessage(GetDlgItem(window, 1), 0x00F5, IntPtr.Zero, IntPtr.Zero);
  }

  private static double LitFraction(Bitmap image) {
    int lit = 0;
    int samples = 0;
    for (int y = 0; y < image.Height; y += Math.Max(1, image.Height / 12)) {
      for (int x = 0; x < image.Width; x += Math.Max(1, image.Width / 20)) {
        Color pixel = image.GetPixel(x, y);
        if (pixel.R + pixel.G + pixel.B > 90) lit++;
        samples++;
      }
    }
    return samples == 0 ? 0 : (double)lit / samples;
  }

  public static bool Save(IntPtr window, string path) {
    Rect bounds;
    if (window == IntPtr.Zero || !GetWindowRect(window, out bounds)) {
      LastStatus = "window bounds unavailable";
      return false;
    }
    int width = bounds.Right - bounds.Left;
    int height = bounds.Bottom - bounds.Top;
    if (width < 300 || height < 120 || width > 2000 || height > 1200) {
      LastStatus = String.Format("unexpected bounds {0}x{1}", width, height);
      return false;
    }
    using (var bitmap = new Bitmap(width, height))
    using (var graphics = Graphics.FromImage(bitmap)) {
      IntPtr dc = graphics.GetHdc();
      bool printed = false;
      try { printed = PrintWindow(window, dc, 0); }
      finally { graphics.ReleaseHdc(dc); }
      double printedLight = printed ? LitFraction(bitmap) : 0;
      if (printedLight >= 0.75) {
        bitmap.Save(path, ImageFormat.Png);
        LastStatus = String.Format("PrintWindow {0}x{1} light={2:F2}", width, height, printedLight);
        return true;
      }
      try {
        graphics.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, new Size(width, height));
        double screenLight = LitFraction(bitmap);
        LastStatus = String.Format("PrintWindow light={0:F2}; screen {1}x{2} light={3:F2}", printedLight, width, height, screenLight);
        if (screenLight < 0.75) return false;
        bitmap.Save(path, ImageFormat.Png);
        return true;
      } catch (Exception error) {
        LastStatus = String.Format("PrintWindow light={0:F2}; screen fallback: {1}", printedLight, error.Message);
        return false;
      }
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
    # Capture the installation page, not the larger finish page.
    if (-not [BranchloomInstallerCapture]::ProgressVisible($window.MainWindowHandle)) { continue }
    $progressSeen = $true
    $captureAttempts++
    if ([BranchloomInstallerCapture]::Save($window.MainWindowHandle, $framePath)) {
      $bytes = (Get-Item -LiteralPath $framePath).Length
      if ($bytes -gt $largestCapture) {
        $largestCapture = $bytes
        Copy-Item -LiteralPath $framePath -Destination $evidence -Force
      }
      if ($bytes -ge 2500) {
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
if ((Get-Item -LiteralPath $evidence).Length -lt 2500) {
  throw 'The captured setup window appears blank.'
}
$installDeadline = [DateTime]::UtcNow.AddMinutes(3)
$finishClicked = $false
$finishReadySince = $null
$finishReadyHandle = [IntPtr]::Zero
while ([DateTime]::UtcNow -lt $installDeadline) {
  $setup.Refresh()
  if ($setup.HasExited) { break }
  $windows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.MainWindowHandle -ne [IntPtr]::Zero -and
      ($_.MainWindowTitle -match '(?i)Branchloom.*Setup' -or $_.ProcessName -like 'Branchloom-Setup*')
  })
  $readyFinish = @($windows | Where-Object {
    [BranchloomInstallerCapture]::FinishReady($_.MainWindowHandle)
  })
  if ($readyFinish.Count -eq 0) {
    $finishReadySince = $null
    $finishReadyHandle = [IntPtr]::Zero
  } elseif ($null -eq $finishReadySince -or $finishReadyHandle -ne $readyFinish[0].MainWindowHandle) {
    # NSIS briefly exposes a Close button while AutoCloseWindow dismisses the
    # install page. Only a persistent finish page requires an extra click.
    $finishReadySince = [DateTime]::UtcNow
    $finishReadyHandle = $readyFinish[0].MainWindowHandle
  } elseif (([DateTime]::UtcNow - $finishReadySince).TotalSeconds -ge 3) {
    if ([BranchloomInstallerCapture]::ClickFinishIfReady($finishReadyHandle)) {
      $finishClicked = $true
    }
  }
  Start-Sleep -Milliseconds 200
}
if (-not $setup.HasExited) {
  $setup.Kill()
  throw 'The setup did not finish within three minutes.'
}
if ($setup.ExitCode -ne 0) {
  throw "The setup failed with exit code $($setup.ExitCode)."
}
if ($finishClicked) {
  throw 'The manual setup required an extra Finish click.'
}
$launchObserved = $false
if (-not $SkipInstalledCheck) {
  $programs = Join-Path $env:LOCALAPPDATA 'Programs'
  $installed = @(Get-ChildItem -LiteralPath $programs -Filter Branchloom.exe -File -Recurse -ErrorAction SilentlyContinue)
  if ($installed.Count -ne 1) {
    throw "Expected one installed Branchloom.exe below the per-user Programs directory; found $($installed.Count)."
  }
  $launchDeadline = [DateTime]::UtcNow.AddSeconds(25)
  while ([DateTime]::UtcNow -lt $launchDeadline) {
    $running = @(Get-Process -Name Branchloom -ErrorAction SilentlyContinue | Where-Object {
      $_.Path -eq $installed[0].FullName
    })
    if ($running.Count -gt 0) {
      $launchObserved = $true
      break
    }
    Start-Sleep -Milliseconds 250
  }
  if (-not $launchObserved) {
    throw 'The manual setup did not launch the installed Branchloom app.'
  }
}
Write-Output "VISIBLE_INSTALLER_OK screenshot=$evidence bytes=$((Get-Item -LiteralPath $evidence).Length) capture=$([BranchloomInstallerCapture]::LastStatus) finishClicked=$finishClicked launchObserved=$launchObserved"
