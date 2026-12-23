import { execFile } from 'node:child_process';
import { win32 } from 'node:path';

const FRESH_MS = 15_000;
/** The settings ask every few seconds while they are open. An older answer may no longer be true. */
const VALID_MS = 60_000;
/** Windows 10 does not offer this state. Asking again would only start PowerShell for nothing. */
const UNKNOWN_MS = 15 * 60_000;
const TIMEOUT_MS = 10_000;
const READ = '[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]; '
  + '[string][Windows.UI.Notifications.ToastNotificationManager]::GetDefault().NotificationMode';

type Run = (file: string, args: string[]) => Promise<{ code: number; output: string }>;
const run: Run = (file, args) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 4_096 }, (error, stdout) =>
    resolve({ code: error ? 1 : 0, output: String(stdout) }));
});

/** Reads whether Do Not Disturb keeps notifications off the screen. It never changes the setting. */
export class WindowsQuietMode {
  private last: { at: number; quiet: boolean | null } | null = null;
  private reading = false;

  constructor(private readonly options: { systemRoot: string; run?: Run; now?: () => number }) {}

  private now(): number { return this.options.now?.() ?? performance.now(); }

  /** The last answer, or null while Windows has not given a clear one. Starts a new read when needed and never waits for it. */
  current(): boolean | null {
    const age = this.last ? this.now() - this.last.at : Infinity;
    if (age >= (this.last?.quiet === null ? UNKNOWN_MS : FRESH_MS)) void this.read();
    return age < VALID_MS ? this.last!.quiet : null;
  }

  private async read(): Promise<void> {
    if (this.reading) return;
    this.reading = true;
    let quiet: boolean | null = null;
    try {
      const { code, output } = await (this.options.run ?? run)(
        win32.join(this.options.systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', READ]);
      const mode = code === 0 ? output.trim() : '';
      if (mode === 'Unrestricted') quiet = false;
      else if (mode === 'PriorityOnly' || mode === 'AlarmsOnly') quiet = true;
    } catch { /* No answer means unknown. */ }
    this.last = { at: this.now(), quiet };
    this.reading = false;
  }
}
