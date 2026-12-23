import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';

const limits = vi.hoisted(() => [] as unknown[]);
vi.mock('node:child_process', async original => {
  // Only the limit matters here, not how the program is started.
  const start = (_file: string, _args: string[], options: { timeout?: number }, done?: (error: null) => void) => {
    limits.push(options.timeout);
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
    setImmediate(() => { done?.(null); child.emit('close', 0, null); });
    return child;
  };
  return { ...await original<typeof import('node:child_process')>(), execFile: start, spawn: start };
});
const { executePlanner } = await import('../../src/main/workflow-planner');

it('gives Extra High more time to think, and nothing else', async () => {
  for (const args of [[], ['--config', 'model_reasoning_effort="high"'], ['--config', 'model_reasoning_effort="xhigh"']])
    await executePlanner({ executable: 'codex', args, cwd: '/synthetic', outputPath: '' });
  expect(limits).toEqual([90_000, 90_000, 240_000]);
});
