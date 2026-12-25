import type { ChildProcess } from 'node:child_process';

/**
 * What a program has started can outlive it and hold its output open, and then `close` never comes. Windows ends only what it knows
 * at that moment, so a shell can start something in between. Once the program was told to stop, nobody waits for that.
 * Call the returned function when telling it, in case it has ended already.
 */
export function letGoOnceStopped(child: ChildProcess, stopped: () => boolean): () => void {
  const release = () => { if (stopped() && (child.exitCode ?? child.signalCode) !== null) { child.stdout?.destroy(); child.stderr?.destroy(); } };
  child.on('exit', release);
  return release;
}
