import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { finishedCard, git, put } from './finished-card';

/** A busy computer. Each start of Git takes this long on a clock of its own, so that nobody waits for it here. */
const computer = vi.hoisted(() => ({ start: 0, now: 0, limits: [] as Array<{ at: number; stop: AbortController }> }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>(), { promisify } = await import('node:util');
  const run = promisify(real.execFile);
  const slow = async (file: string, args: string[], options: { signal?: AbortSignal }) => {
    // Questions asked side by side also end side by side.
    const end = computer.now + computer.start, answer = await run(file, args, options);
    computer.now = Math.max(computer.now, end);
    for (const { at, stop } of computer.limits) if (computer.now >= at) stop.abort();
    options.signal?.throwIfAborted();
    return answer;
  };
  return { ...real, execFile: Object.assign((...given: Parameters<typeof real.execFile>) => real.execFile(...given), { [promisify.custom]: slow }) };
});
const { finishedWork, folderWork } = await import('../../src/main/finished-work');
const { lookAtProject } = await import('../../src/main/manager-watch-look');

let card: ReturnType<typeof finishedCard>;
beforeEach(async () => {
  Object.assign(computer, { start: 0, now: 0, limits: [] });
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const stop = new AbortController();
    computer.limits.push({ at: computer.now + ms, stop });
    return stop.signal;
  });
  card = finishedCard({ title: 'Checkout', description: 'The pay button is green.' });
  card.store.saveAgent({ ...card.store.agent(card.agentId), command: process.execPath });
  card.store.saveWorkflowAgentSettings({ agentId: card.agentId, model: null, effort: null });
  await card.run(cwd => put(cwd, 'page.css', 'button { color: green }\n'));
});
afterEach(() => { vi.restoreAllMocks(); card.remove(); });

it('reads a finished card while every start of Git takes two seconds', async () => {
  computer.start = 2_000;
  const files = [{ path: 'page.css', status: 'modified' }];
  expect(await finishedWork(card.store, card.cardId)).toMatchObject({ files });
  // The folder of a member's run in a team project.
  expect(await folderWork(card.cardId, card.folder(), git(card.repo, 'rev-parse', 'HEAD'))).toMatchObject({ files });
});

it('keeps a card in the report when the computer becomes busy while the model answers', async () => {
  const { store, projectId, cardId } = card;
  const { result } = await lookAtProject(store, { projectId, goal: 'Check the button.', level: 'report', language: 'en', recipientKey: projectChatSettings(store).recipient!.key },
    Date.now(), async call => {
      computer.start = 2_000;
      writeFileSync(call.outputPath, JSON.stringify({ note: '', cards: [{ id: 'C1', reason: 'The button is green.', points: [
        { id: '', text: 'Green button', state: 'met', source: 'files', quote: 'button { color: green }' },
      ] }] }));
    });
  expect(result.cards).toMatchObject([{ cardId, points: [{ text: 'Green button', state: 'met' }] }]);
});

it('still gives up when Git does not come back', async () => {
  computer.start = 60_000;
  expect(await finishedWork(card.store, card.cardId)).toEqual({ missing: 'unreadable' });
  expect(await folderWork(card.cardId, card.folder(), git(card.repo, 'rev-parse', 'HEAD'))).toEqual({ missing: 'unreadable' });
});
