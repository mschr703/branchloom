import type { ChildProcess } from 'node:child_process';

/** What is ending with a program still has its folder for a moment. */
const PATIENCE_MS = 2_000;

/**
 * What a program has started can outlive it and hold its output open, and then `close` never comes. Windows ends only what it knows
 * at that moment, so a shell can start something in between. Once the program was told to stop, nobody waits long for that.
 * Call the returned function when telling it, in case it has ended already.
 */
export function letGoOnceStopped(child: ChildProcess, stopped: () => boolean): () => void {
  let timer: NodeJS.Timeout | undefined;
  const release = () => {
    if (timer || !stopped() || (child.exitCode ?? child.signalCode) === null) return;
    timer = setTimeout(() => { child.stdout?.destroy(); child.stderr?.destroy(); }, PATIENCE_MS);
  };
  child.on('exit', release);
  child.on('close', () => clearTimeout(timer));
  return release;
}
