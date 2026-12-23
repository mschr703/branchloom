import type { EventEmitter } from 'node:events';
import { spawn as spawnPty, type IPty } from 'node-pty';

const CHECK_MS = 50;
const QUIET_MS = 250;

/**
 * On Windows, node-pty holds back every stop, input and resize until the terminal has sent its first data.
 * The Windows 11 console sends control codes as soon as it starts. The Windows 10 console sends nothing before
 * the program prints, so a quiet agent kept working after a stop and never received its prompt.
 * Once the program is connected, an empty first chunk opens the terminal as the newer console would.
 */
export function releaseQuietTerminal(child: IPty): void {
  let quiet = true;
  let connectedAt = 0;
  const release = () => {
    // Without a process ID there is no program yet that could be stopped or read input.
    if (!quiet || !(child.pid > 0)) return;
    quiet = false;
    clearInterval(watch);
    (child as unknown as EventEmitter).emit('data', '');
  };
  const watch = setInterval(() => {
    if (!(child.pid > 0)) return;
    connectedAt ||= Date.now();
    if (Date.now() - connectedAt >= QUIET_MS) release();
  }, CHECK_MS);
  watch.unref();
  child.onData(() => { quiet = false; clearInterval(watch); });
  child.onExit(() => clearInterval(watch));
  const kill = child.kill.bind(child);
  // A stop cannot wait for the watch. The app may be closing.
  child.kill = signal => { release(); kill(signal); };
}

/** Start a program in a terminal that can be stopped even if the program never prints anything. */
export const spawn: typeof spawnPty = (file, args, options) => {
  const child = spawnPty(file, args, options);
  if (process.platform === 'win32') releaseQuietTerminal(child);
  return child;
};
