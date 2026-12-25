import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { letGoOnceStopped } from '../../src/main/stopped-output';

/** A program that ends at once, while what it started goes on for so long and holds its output. */
async function closesAfter(ms: number): Promise<number> {
  const child = spawn(process.execPath, ['-e', `require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, ${ms})'], { stdio: 'inherit', detached: true, windowsHide: true }).unref()`],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  letGoOnceStopped(child, () => true);
  const exited = once(child, 'exit').then(() => performance.now()), closed = once(child, 'close').then(() => performance.now());
  return await closed - await exited;
}

describe('a program that was told to stop', () => {
  it('gives what ends with it a moment, so its folder is free afterwards', async () => { expect(await closesAfter(700)).toBeGreaterThan(400); });
  it('does not wait for something that goes on', async () => { expect(await closesAfter(20_000)).toBeLessThan(10_000); });
});
