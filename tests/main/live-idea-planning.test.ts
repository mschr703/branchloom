import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { resolveExecutable } from '../../src/main/cli';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { StudioStore } from '../../src/main/store';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import { mixedNotes } from './synthetic-game-board';

/** Import invented notes from their lists and ask for a proposal. Nothing is confirmed. */
async function propose(run?: PlannerRunner) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-notes-')), store = new StudioStore(join(root, 'studio.sqlite'));
  const service = new ProjectPlanningService(store, {} as never, undefined, run);
  onTestFinished(() => { service.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id, lists = [...new Set(mixedNotes.map(note => note.list))];
  const command = run ? 'codex' : resolveExecutable('codex');
  if (!command) throw new Error('Codex CLI unavailable');
  const agentId = store.saveAgent({ name: 'Codex', kind: 'codex', command, args: [], model: null, enabled: true }).id;
  const id = (letter: string, n: number) => letter + String(n).padStart(23, '0');
  const json = JSON.stringify({ name: 'Synthetic', lists: lists.map((name, i) => ({ id: id('b', i), name })),
    cards: mixedNotes.map((note, i) => ({ id: id('a', i), idList: id('b', lists.indexOf(note.list)), name: note.title, desc: note.description, closed: false })) });
  acceptTrelloIdeas(store, { projectId, json, sourceIds: mixedNotes.map((_, i) => id('a', i)), category: 'backlog', fingerprint: previewTrelloIdeas(store, { projectId, json }).fingerprint });
  const scope = { projectId, source: 'ideas' as const }, before = await service.handle({ ...scope, action: 'read' }), began = Date.now();
  let state = await service.handle({ ...scope, action: 'start', confirmed: true, digest: before.digest, agentId, goal: '', includeDescriptions: true, ideaIds: before.cards.map(card => card.id) });
  while (state.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, run ? 20 : 2_000));
    state = await service.handle({ ...scope, action: 'status', jobId: state.jobId! });
  }
  expect(state.status).toBe('ready');
  const titles = new Map(before.cards.map(card => [card.id, card.title]));
  return { seconds: Math.round((Date.now() - began) / 1000), rows: state.suggestions.map(row => ({ note: mixedNotes.find(note => note.title === titles.get(row.id))!, kind: row.kind,
    title: row.division?.title, task: row.division ? row.passages!.filter((_, index) => row.division!.task.includes(index)) : null })) };
}

it('finds the task inside of imported notes with a simulated agent', async () => {
  const { rows } = await propose(async (_agent, _signal, _schema, prompt, parse) => {
    const { items } = JSON.parse(prompt.split('\n').at(-1)!) as { items: { n: number; title: string }[] };
    const noteOf = (title: string) => mixedNotes.find(note => note.title === title)!, mixed = items.filter(item => noteOf(item.title).task), all = items.map(item => item.n);
    return parse({ groups: [{ name: 'Teil', reason: 'Synthetic', priority: 'none', role: 'code', reviewer: 'none', items: all }], links: [], duplicates: [],
      triage: { task: all.filter(n => !mixed.some(item => item.n === n)), concept: [], reference: [], mixed: mixed.map(item => item.n), unclear: [], now: [] },
      splits: mixed.map(item => ({ item: item.n, title: 'Auftrag', quotes: noteOf(item.title).task! })) });
  });
  expect(rows).toHaveLength(mixedNotes.length);
  for (const { note, task } of rows) expect(task, note.title).toEqual(note.task);
});

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('finds the task inside of imported notes with a real agent', async () => {
  const { rows, seconds } = await propose(), mixed = rows.filter(row => row.note.task);
  const exact = mixed.filter(row => row.task?.join('\n') === row.note.task!.join('\n'));
  console.info([`${rows.length} notes, ${seconds} s, ${exact.length} of ${mixed.length} divisions as expected`,
    ...rows.map(row => `  ${row.note.title} [${row.kind}] ${row.title ?? '-'}: ${row.task?.join(' | ') ?? '-'}`)].join('\n'));
  // A person corrects a missing division with a few clicks. Work that hides in a rule is easy to overlook.
  expect(exact.length).toBeGreaterThanOrEqual(3);
  expect(mixed.filter(row => row.kind === 'concept' || row.kind === 'reference')).toEqual([]);
  expect(rows.filter(row => !row.note.task && row.task)).toEqual([]);
}, 1_800_000);
