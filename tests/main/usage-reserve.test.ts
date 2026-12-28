import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { runTeamMemberWorker, type TeamMemberRunRemote } from '../../src/main/team-member-worker';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import { checkCodexReserve, DeviceReserve, ReserveError } from '../../src/main/usage-reserve';
import { executePlanner } from '../../src/main/workflow-planner';
import { executePictures } from '../../src/main/picture-proposal';
import { launchIsolatedCodexReview } from '../../src/main/visual-review-cli';
import { readingLifetime, reserveBlock } from '../../src/shared/usage-reserve';
import type { ProviderUsage } from '../../src/shared/team-providers';

const now = Date.now(), at = (delta: number) => new Date(now + delta).toISOString();
const choice = { fiveHours: 20, week: 15 };
const report: ProviderUsage = { measuredAt: at(-5000), windows: [
  { minutes: 300, leftPercent: 20, resetsAt: at(900000) },
  { minutes: 10080, leftPercent: 17, resetsAt: at(1800000) },
] };
const below = { ...report, windows: report.windows.map(row => ({ ...row, leftPercent: 10 })) };
function setup() {
  const cwd = mkdtempSync(join(tmpdir(), 'branchloom-reserve-'));
  const store = new StudioStore(join(cwd, 'store.sqlite'));
  const project = store.createProject({ name: 'Example', path: cwd });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const agent = store.agents().find(a => a.kind === 'codex')!;
  const card = store.createCard({ projectId: project.id, columnId, title: 'Card' });
  const reserve = new DeviceReserve(store.db, async () => below, () => false);
  onTestFinished(() => { reserve.dispose(); store.close(); rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }); });
  return { store, reserve, card, agent, cwd };
}
it('guards each chosen window independently, using only recent and unambiguous reports', () => {
  expect(reserveBlock(choice, report, now)).toBeNull();
  expect(reserveBlock({ fiveHours: 0, week: 18 }, report, now)).toBe('low');
  expect(reserveBlock({ fiveHours: 21, week: 0 }, report, now)).toBe('low');
  expect(reserveBlock({ fiveHours: 0, week: 0 }, null, now)).toBeNull();
  for (const bad of [null, { ...report, measuredAt: at(1) }, { ...report, measuredAt: at(-readingLifetime - 1) },
    { ...report, windows: report.windows.slice(0, 1) }, { ...report, windows: [...report.windows, report.windows[0]!] },
    ...[{ minutes: 123 }, { leftPercent: -1 }, { leftPercent: 101 }, { resetsAt: at(0) }].map(patch =>
      ({ ...report, windows: report.windows.map(row => ({ ...row, ...patch })) }))]) {
    expect(reserveBlock(choice, bad, now)).toBe('unknown');
  }
});
it('does not trust an IPC reading, survives restarts, and allows opting out after a login change', async () => {
  const { reserve, store } = setup();
  expect((await reserve.details()).choice).toEqual({ fiveHours: 0, week: 0 });
  await expect(reserve.details({ ...choice, fiveHours: 0.1 })).rejects.toThrow();
  await expect(reserve.details({ ...choice, week: 101 })).rejects.toThrow();
  expect((await reserve.details(Object.assign({ reading: report }, choice))).blocked).toBe('low');
  reserve.dispose();
  const next = new DeviceReserve(store.db, async () => report, () => true);
  onTestFinished(() => next.dispose());
  expect(() => checkCodexReserve('codex')).toThrow(ReserveError);
  expect(await next.details()).toEqual({ reading: null, blocked: 'unknown', choice });
  expect(() => checkCodexReserve('claude')).not.toThrow();
  await next.details({ fiveHours: 0, week: 0 });
  expect(() => checkCodexReserve('codex')).not.toThrow();
});
it('does not start using a previous reading during a refresh and rechecks after exit', async () => {
  const { reserve, store } = setup();
  reserve.dispose();
  const measure = vi.fn().mockResolvedValueOnce(report).mockResolvedValue(below);
  const next = new DeviceReserve(store.db, measure, () => false);
  onTestFinished(() => next.dispose());
  await next.details(choice);
  expect(() => checkCodexReserve('codex')).not.toThrow();
  const read = next.details();
  expect(() => checkCodexReserve('codex')).toThrow(ReserveError);
  await Promise.all([read, next.afterRun()]);
  expect(measure).toHaveBeenCalledTimes(3);
  expect(() => checkCodexReserve('codex')).toThrow(/unterschritten/);
});
it('resumes both independent queues after simultaneous exits and one shared reading', async () => {
  const { reserve, store } = setup();
  reserve.dispose();
  const measure = vi.fn().mockResolvedValue(report);
  const next = new DeviceReserve(store.db, measure, () => false);
  onTestFinished(() => next.dispose());
  await next.details(choice);
  const follow = () => next.afterRun().then(() => checkCodexReserve('codex'));
  await expect(Promise.all([follow(), follow()])).resolves.toEqual([undefined, undefined]);
  expect(measure).toHaveBeenCalledTimes(2);
});
it('reserves no team run when the device will not start the agent', async () => {
  const { reserve, agent, cwd } = setup();
  const reserveMemberRun = vi.fn();
  await reserve.details(choice);
  await expect(runTeamMemberWorker({ workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(),
    expectedRevision: 0, mutationId: randomUUID(), deviceId: randomUUID(), checkoutPath: cwd, worktreeBase: cwd, agent,
    remote: { reserveMemberRun } as unknown as TeamMemberRunRemote })).rejects.toThrow(ReserveError);
  expect(reserveMemberRun).not.toHaveBeenCalled();
});
it('stops starts, continuations, planning and reviews without creating a run or touching the CLI', async () => {
  const { reserve, store, cwd, card, agent } = setup();
  await reserve.details(choice);
  const runner = new SessionRunner(store, () => {}, () => {});
  onTestFinished(() => runner.dispose());
  expect(() => runner.start({ cardId: card.id, agentId: agent.id, mode: 'interactive', useWorktree: false })).toThrow(ReserveError);
  expect(store.latestSession(card.id)).toBeFalsy();
  const session = store.createSession({ cardId: card.id, agentId: agent.id });
  store.finishSession(session.id, 'exited', 0);
  expect(() => runner.resumeCodex({ sessionId: session.id })).toThrow(ReserveError);
  expect(() => launchIsolatedCodexReview(agent, cwd, 'Inspect', 'text')).toThrow(ReserveError);
  await expect(executePlanner({ executable: 'missing', args: [], cwd, outputPath: '' })).rejects.toThrow(ReserveError);
  await expect(executePictures({ executable: 'missing', args: [], cwd, env: {}, stdin: '', signal: new AbortController().signal })).rejects.toThrow(ReserveError);
});
