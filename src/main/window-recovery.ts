import type { WebContents } from 'electron';

const pauses = [0, 5_000, 30_000, 60_000], calm = 10 * 60_000;

/**
 * Without this the window stays blank once its process ends, for example for lack of memory. Projects and runs live in the
 * main process and go on. The window comes back by itself, with longer pauses while it keeps failing.
 */
export function recoverWindow(contents: Pick<WebContents, 'on' | 'isDestroyed' | 'reload'>): void {
  let failed: number[] = [];
  contents.on('render-process-gone', (_event, { reason }) => {
    if (reason === 'clean-exit') return;
    const now = Date.now();
    failed = [...failed.filter(time => now - time < calm), now];
    console.error(`[Branchloom] Die Anzeige wurde beendet (${reason}) und wird neu geladen.`);
    setTimeout(() => { if (!contents.isDestroyed()) contents.reload(); }, pauses[Math.min(failed.length, pauses.length) - 1]).unref();
  });
}
