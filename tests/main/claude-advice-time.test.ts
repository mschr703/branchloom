import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ kill: vi.fn(), exit: (_event: { exitCode: number }) => {} }));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: class {
    onData() {}
    onDiagnostic() {}
    onExit(callback: typeof fake.exit) { fake.exit = callback; }
    kill() { fake.kill(); fake.exit({ exitCode: -1 }); }
  },
}));
const { executePlanner } = await import('../../src/main/workflow-planner');

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

it.each([[false, 90_000], [true, 240_000]])('stops Claude Code when it takes too long (patient: %s)', async (patient, limit) => {
  const ended = executePlanner({ executable: 'claude', args: [], cwd: '/synthetic', outputPath: '', claude: { patient } }).then(() => '', (error: Error) => error.message);
  await vi.advanceTimersByTimeAsync(limit - 1);
  expect(fake.kill).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(fake.kill).toHaveBeenCalledOnce();
  // Without an exit code the conversation says that the agent took too long.
  expect(await ended).toMatch(/^Workflow agent failed or timed out \(unknown\)/);
});
