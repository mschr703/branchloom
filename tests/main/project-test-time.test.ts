import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { integrateResultBatch, previewResultBatch, testResultBatch } from '../../src/main/result-batch';
import { commit, finishedCard, put } from './finished-card';

/** The test of the project passes in the end, but it takes its time. */
const suite = vi.hoisted(() => ({ minutes: 0 }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  return { ...real, spawn: (...call: Parameters<typeof real.spawn>) => {
    if (!call[1].includes('--workspaces=false')) return real.spawn(...call);
    // Without a process id there is nothing to end once the time is up.
    const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    queueMicrotask(() => {
      vi.advanceTimersByTime(suite.minutes * 60_000);
      child.emit('close', 0);
      vi.useRealTimers();
    });
    return child;
  } };
});

const projects: ReturnType<typeof finishedCard>[] = [];
afterEach(() => { for (const project of projects.splice(0)) project.remove(); });

/** Two finished cards in a project with a test of its own. */
async function finished() {
  const project = finishedCard(), { store, repo, projectId, columnId, cardId } = project;
  projects.push(project);
  put(repo, 'package.json', JSON.stringify({ name: 'shop', scripts: { test: 'node check.cjs' } }));
  commit(repo);
  const cardIds = [cardId, store.createCard({ projectId, columnId, title: 'Shop sign' }).id];
  for (const card of cardIds) {
    const run = await project.run(cwd => { put(cwd, `${card}.txt`, 'done\n'); commit(cwd); }, { card });
    store.db.prepare('INSERT INTO session_card_revisions (session_id, card_id, content_revision) SELECT ?, id, content_revision FROM cards WHERE id = ?').run(run, card);
  }
  setIntegrationTestScript(store, { projectId, scriptName: 'test' });
  return { store, projectId, cardIds };
}

it('gives a test ten minutes before its card is adopted, as on the card itself', async () => {
  const { store, cardIds: [cardId] } = await finished();
  enqueueIntegration(store, cardId!);
  prepareIntegration(store, cardId!);
  suite.minutes = 9;
  expect(await runIntegrationTest(store, cardId!)).toMatchObject({ state: 'passed', exitCode: 0 });
  suite.minutes = 11;
  expect(await runIntegrationTest(store, cardId!)).toMatchObject({ state: 'failed', outputTail: expect.stringContaining('[Test timed out.]') });
});

it.each(['tried out', 'adopted'])('gives it as long when several cards are %s together', async how => {
  const { store, ...selection } = await finished();
  const run = (minutes: number) => {
    suite.minutes = minutes;
    const { previewToken } = previewResultBatch(store, selection);
    return how === 'adopted' ? integrateResultBatch(store, { ...selection, previewToken, confirm: true })
      : testResultBatch(store, { ...selection, previewToken, testOnly: true });
  };
  await expect(run(11)).rejects.toThrow('ist fehlgeschlagen');
  expect(await run(9)).toMatchObject({ scriptName: 'test' });
});
