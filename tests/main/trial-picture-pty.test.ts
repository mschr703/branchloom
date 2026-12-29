import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { attachTrialPicture } from '../../src/main/card-feedback';
import { SessionRunner } from '../../src/main/cli';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { sessionFinalization } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';

const terminal = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('../../src/main/pty-process', () => terminal);
vi.mock('../../src/main/session-evidence', async original => ({
  ...await original<typeof import('../../src/main/session-evidence')>(),
  captureRunGit: () => ({ scope: 'project', head: null, dirty: null, checkedAt: new Date().toISOString() }),
  recordSessionGitResult: async () => false,
}));

it('stops the waiting PTY without sending a prompt when a trial picture loses its source', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-deferred-picture-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const runner = new SessionRunner(store, () => undefined, () => undefined);
  try {
    const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
    const columnId = store.snapshot(projectId).columns[0]!.id;
    const agentId = store.saveAgent({ name: 'Terminal', kind: 'custom', command: process.execPath,
      args: [], model: null, enabled: true }).id;
    const source = store.createCard({ projectId, columnId, title: 'Source' });
    const writer = store.createSession({ cardId: source.id, agentId });
    store.finishSession(writer.id, 'exited', 0);
    const cardId = store.createCard({ projectId, columnId, title: 'Target' }).id;
    store.db.transaction(() => attachTrialPicture(store, cardId, randomUUID(), Buffer.from('image'),
      'Check the label', new Date().toISOString(), [writer.id]))();

    let exit: (event: { exitCode: number }) => void;
    const write = vi.fn(), kill = vi.fn(() => exit({ exitCode: 1 }));
    terminal.spawn.mockReturnValue({ pid: 0, write, kill, onData: vi.fn(),
      onExit: (listener: typeof exit) => { exit = listener; } });
    vi.useFakeTimers();
    const run = runner.start({ cardId, agentId, mode: 'interactive', prompt: 'Review the picture' });
    const receipt = () => sessionRunEvidence(store, { projectId, sessionId: run.id });
    expect(receipt().launch?.promptDelivery).toBe('pty-delayed');
    expect(receipt().startPackage?.parts.some(part => part.id === 'pictures')).toBe(true);
    expect(terminal.spawn.mock.calls[0]![1]).toEqual([]);
    vi.advanceTimersByTime(1499);
    expect(runner.hasLiveProcess(run.id)).toBe(true);
    // No knowledge reference or polling timer. Only the deferred image check can notice the loss.
    expect(store.db.prepare('DELETE FROM sessions WHERE id=?').run(writer.id).changes).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(write).not.toHaveBeenCalled();
    expect(kill).toHaveBeenCalledOnce();
    expect(runner.hasLiveProcess(run.id)).toBe(false);
    expect(store.session(run.id).state).toBe('stopped');
    expect(sessionFinalization(store, run.id)?.processExitedAt).toEqual(expect.any(String));
    expect(receipt().launch?.promptDelivery).not.toBe('pty-written');
  } finally {
    runner.dispose();
    vi.useRealTimers();
    store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 3 });
  }
});
