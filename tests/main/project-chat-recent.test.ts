import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { discussProject } from '../../src/main/project-chat';
import { getProjectChatThread, saveProjectChatThread } from '../../src/main/project-chat-history';
import { recentContext } from '../../src/main/project-recent-context';
import { StudioStore } from '../../src/main/store';
import { confirmTaskRevision, taskRevisionHistory } from '../../src/main/task-revisions';

/** 23 December 2026 on this device, whatever its time zone is. */
const at = (day: number, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: at(23, 18) }); });
afterEach(() => { vi.useRealTimers(); });

interface Told { completeFrom: string; withoutArchived?: true; events: { at: string; what: string; cards?: string[]; titles?: string[]; count?: number; from?: string; to?: string; agent?: string; result?: string }[] }
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-recent-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const project = store.createProject({ name: 'Synthetic bike workshop', path: root });
  const nora = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: nora.id, model: null, effort: null });
  const { columns } = store.snapshot(project.id), column = (name: string) => columns.find(item => item.name === name)!.id;
  function on<T>(when: Date, action: () => T): T { vi.setSystemTime(when); try { return action(); } finally { vi.setSystemTime(at(23, 18)); } }
  /** Without a day the card is older than everything that counts here. */
  const card = (title: string, when = new Date(2026, 9, 1), place = 'To Do') => on(when, () => store.createCard({ projectId: project.id, columnId: column(place), title }).id);
  const move = (id: string, to: string, when: Date) => on(when, () => store.moveCard({ id, columnId: column(to) }));
  function run(cardId: string, state: 'exited' | 'failed' | 'stopped' | 'running', exitCode: number | null, when: Date) {
    const session = on(when, () => store.createSession({ cardId, agentId: nora.id }));
    if (state !== 'running') on(new Date(when.getTime() + 5 * 60_000), () => store.finishSession(session.id, state, exitCode));
  }
  const recent = (asked = true) => {
    const snapshot = store.snapshot(project.id);
    return recentContext(store, project.id, new Map(snapshot.cards.filter(item => !item.archivedAt).map(item => [item.id, item.title])), asked) as Told;
  };
  async function ask(text: string, answers: { basis: string; cite?: string[]; answer?: string }[] = [{ basis: 'project', cite: ['board'] }], run?: { cardId: string; sessionId: string }) {
    const prompts: string[] = [];
    const reply = await discussProject(store, { projectId: project.id, language: 'de', turns: [{ role: 'user', text }], ...(run && { run }) }, async call => {
      const next = answers[prompts.push(call.stdin!) - 1];
      if (!next) throw Error('Unexpected model call');
      writeFileSync(call.outputPath, JSON.stringify({ answer: next.answer ?? 'Gern.', basis: next.basis, citedSourceIds: next.cite ?? [], organizeGoal: '',
        suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
    });
    return { reply, prompts, told: JSON.parse(/^Recent: (.*)$/mu.exec(prompts.at(-1)!)?.[1] ?? 'null') as Told | null };
  }
  return { root, store, project, nora, column, on, card, move, run, recent, ask };
}

describe('what happened lately', () => {
  it('lists the recorded events of the cards, the newest first and in the time of this device', () => {
    const f = fixture(), brake = f.card('Bremse'), bell = f.card('Klingel', at(20, 9, 5)), chain = f.card('Kette');
    f.move(brake, 'Review', at(22, 16, 30));
    f.on(at(22, 17), () => f.store.setCardCompleted({ id: chain, completed: true }));
    f.on(at(23, 8), () => f.store.setCardCompleted({ id: chain, completed: false }));
    f.on(at(23, 9), () => f.store.updateCard({ id: bell, plannedDueDate: '2026-12-30' }));
    f.on(at(23, 9, 30), () => f.store.updateCard({ id: bell, plannedDueDate: null }));
    f.on(at(23, 10), () => confirmTaskRevision(f.store, { projectId: f.project.id, cardId: bell, title: 'Klingel', description: 'Sie soll lauter sein.', reason: 'Zu leise',
      expectedContentRevision: taskRevisionHistory(f.store, { projectId: f.project.id, cardId: bell }).contentRevision }));
    expect(f.recent()).toEqual({ completeFrom: '2026-11-23', events: [
      { at: '2026-12-23 10:00', what: 'reworded', cards: ['Klingel'] },
      { at: '2026-12-23 09:30', what: 'rescheduled', cards: ['Klingel'], from: '2026-12-30' },
      { at: '2026-12-23 09:00', what: 'rescheduled', cards: ['Klingel'], to: '2026-12-30' },
      { at: '2026-12-23 08:00', what: 'reopened', cards: ['Kette'] },
      { at: '2026-12-22 17:00', what: 'finished', cards: ['Kette'] },
      { at: '2026-12-22 16:30', what: 'moved', cards: ['Bremse'], from: 'To Do', to: 'Review' },
      { at: '2026-12-20 09:05', what: 'created', cards: ['Klingel'] },
    ] });
  });

  it('says how a run ended and which one still works', () => {
    const f = fixture(), brake = f.card('Bremse'), bell = f.card('Klingel'), chain = f.card('Kette');
    f.run(brake, 'exited', 0, at(21, 9));
    f.run(bell, 'exited', 1, at(21, 10));
    f.run(chain, 'stopped', null, at(21, 11));
    f.run(brake, 'running', null, at(23, 17));
    // A run that nobody asked to end counts as failed here as in the numbers of the agents.
    expect(f.recent().events).toEqual([
      { at: '2026-12-23 17:00', what: 'run', cards: ['Bremse'], agent: 'Nora', result: 'running' },
      { at: '2026-12-21 11:05', what: 'run', cards: ['Kette'], agent: 'Nora', result: 'stopped' },
      { at: '2026-12-21 10:05', what: 'run', cards: ['Klingel'], agent: 'Nora', result: 'failed' },
      { at: '2026-12-21 09:05', what: 'run', cards: ['Bremse'], agent: 'Nora', result: 'finished' },
    ]);
  });

  it('joins what was changed in one go', () => {
    const f = fixture(), ids = Array.from({ length: 14 }, (_, index) => f.card('Teil ' + (index + 1)));
    f.on(at(23, 9), () => { for (const id of ids) f.store.moveCard({ id, columnId: f.column('Planning') }); });
    f.move(ids[0]!, 'Review', new Date(at(23, 9).getTime() + 20_000));
    const [review, planning, ...more] = f.recent().events;
    expect(review).toEqual({ at: '2026-12-23 09:00', what: 'moved', cards: ['Teil 1'], from: 'Planning', to: 'Review' });
    expect(planning).toMatchObject({ what: 'moved', from: 'To Do', to: 'Planning', count: 14 });
    expect(planning!.cards).toHaveLength(10);
    expect(more).toEqual([]);
  });

  it('names the point from which the list is complete when there is more to tell', () => {
    const f = fixture(), id = f.card('Bremse');
    for (let index = 0; index < 90; index++) f.move(id, index % 2 ? 'To Do' : 'Review', at(22, 0, index * 10));
    const [all, few] = [f.recent(), f.recent(false)];
    expect(all.events).toHaveLength(60);
    expect(all.completeFrom).toBe(all.events.at(-1)!.at);
    expect(few.events).toEqual(all.events.slice(0, 12));
    expect(few.completeFrom).toBe(few.events.at(-1)!.at);
  });

  it('covers the whole first day that it names', () => {
    const f = fixture(), id = f.card('Bremse');
    f.move(id, 'Review', new Date(2026, 10, 23, 8));
    expect(f.recent()).toEqual({ completeFrom: '2026-11-23', events: [{ at: '2026-11-23 08:00', what: 'moved', cards: ['Bremse'], from: 'To Do', to: 'Review' }] });
  });

  it('leaves out what is old, a confirmed first column and other projects', () => {
    const f = fixture(), brake = f.card('Bremse', new Date(2026, 10, 1)), other = f.store.createProject({ name: 'Zweites Beispiel', path: join(f.root, '..') });
    f.move(brake, 'Review', new Date(2026, 10, 20, 12));
    f.on(at(22), () => f.store.createCard({ projectId: other.id, columnId: f.store.snapshot(other.id).columns[0]!.id, title: 'Fremde Karte' }));
    f.store.db.prepare("INSERT INTO card_column_events (id, card_id, from_column_id, to_column_id, from_column_name, to_column_name, recorded_at) VALUES ('first', ?, 'x', 'x', 'Review', 'Review', ?)").run(brake, at(22).toISOString());
    expect(f.recent()).toEqual({ completeFrom: '2026-11-23', events: [] });
  });

  it('keeps archived cards out until somebody asks what happened, and says so', () => {
    const f = fixture(), sign = f.card('Altes Schild', at(20)), brake = f.card('Bremse', at(21));
    f.on(at(23, 9), () => f.store.setCardArchived({ id: sign, archived: true }));
    expect(f.recent(false)).toEqual({ completeFrom: '2026-11-23', withoutArchived: true, events: [{ at: '2026-12-21 12:00', what: 'created', cards: ['Bremse'] }] });
    expect(f.recent()).toEqual({ completeFrom: '2026-11-23', events: [{ at: '2026-12-23 09:00', what: 'archived', titles: ['Altes Schild'] },
      { at: '2026-12-21 12:00', what: 'created', cards: ['Bremse'] }, { at: '2026-12-20 12:00', what: 'created', titles: ['Altes Schild'] }] });
    expect(f.store.card(brake).archivedAt).toBeNull();
  });

  it('hides a secret in the name of a column as the board does', () => {
    const f = fixture(), secret = 'Mit sk-proj-' + 'a1B2c3D4e5F6g7H8i9J0'.repeat(2), id = f.card('Bremse');
    f.store.createColumn({ projectId: f.project.id, name: secret });
    const hidden = f.store.snapshot(f.project.id).columns.find(item => item.name === secret)!.id;
    f.on(at(23, 8), () => f.store.moveCard({ id, columnId: hidden }));
    f.move(id, 'Review', at(23, 9));
    expect(f.recent().events.map(({ from, to }) => [from, to])).toEqual([['[Sensitive title hidden]', 'Review'], ['To Do', '[Sensitive title hidden]']]);
  });

  it('names a card by title when the board does not list it, without a secret', () => {
    const f = fixture(), sign = f.card('Altes Schild'), key = f.card('Schlüssel sk-proj-' + 'a1B2c3D4e5F6g7H8i9J0'.repeat(2));
    f.on(at(23, 9), () => f.store.setCardArchived({ id: sign, archived: true }));
    f.on(at(23, 8), () => f.store.setCardArchived({ id: key, archived: true }));
    expect(f.recent().events).toEqual([{ at: '2026-12-23 09:00', what: 'archived', titles: ['Altes Schild'] }, { at: '2026-12-23 08:00', what: 'archived', titles: ['[Sensitive title hidden]'] }]);
  });

  it('reads the commits of the project, whatever time zone they carry', async () => {
    const f = fixture();
    const commit = (subject: string, date: string) => execFileSync('git', ['-c', 'user.name=S', '-c', 'user.email=s@example.invalid', 'commit', '-q', '--allow-empty', '-m', subject],
      { cwd: f.root, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    execFileSync('git', ['init', '-q'], { cwd: f.root });
    commit('Older than everything that counts', new Date(2026, 9, 1).toISOString());
    commit('Sort appointments by day', new Date(at(22, 9)).toISOString());
    commit('Show the weekday', new Date(at(22, 9).getTime() + 20_000).toISOString());
    // The same moment is a different hour elsewhere.
    commit('Ring the bell louder', new Date(at(22, 10).getTime() + 9 * 3_600_000).toISOString().replace(/\.\d+Z$/u, '+09:00'));
    commit('Use sk-proj-' + 'a1B2c3D4e5F6g7H8i9J0'.repeat(2), new Date(at(22, 11)).toISOString());
    const brake = f.card('Bremse');
    f.move(brake, 'Review', at(22, 9, 30));
    const { told } = await f.ask('Was ist gestern passiert?');
    expect(told!.events).toEqual([
      { at: '2026-12-22 11:00', what: 'commit' },
      { at: '2026-12-22 10:00', what: 'commit', titles: ['Ring the bell louder'] },
      { at: '2026-12-22 09:30', what: 'moved', cards: ['C1'], from: 'To Do', to: 'Review' },
      { at: '2026-12-22 09:00', what: 'commit', titles: ['Show the weekday', 'Sort appointments by day'] },
    ]);
  });
});

describe('the private manager and what happened lately', () => {
  it('gets the events with the numbers of the board and is told what they do not show', async () => {
    const f = fixture(), brake = f.card('Bremse');
    f.move(brake, 'Review', at(22, 16));
    const { prompts, told } = await f.ask('was ist denn gestern so passiert');
    expect(told!.events).toEqual([{ at: '2026-12-22 16:00', what: 'moved', cards: ['C1'], from: 'To Do', to: 'Review' }]);
    expect(prompts[0]).toMatch(/Nobody recorded who/u);
    expect(prompts[0]).toMatch(/completeFrom/u);
  });

  it('keeps the limits of the list to itself until they change the answer', async () => {
    const f = fixture();
    f.move(f.card('Bremse'), 'Review', at(22, 16));
    const [prompt] = (await f.ask('was ist denn gestern so passiert')).prompts;
    expect(prompt).toContain('Do not add these limits to an answer that is complete without them.');
    expect(prompt).toContain('Say “commit”, “branch” or “history” only when the person does.');
  });

  it('gets a longer list when the person asks for it, also in a short follow-up and in another language', async () => {
    const f = fixture(), id = f.card('Bremse');
    for (let index = 0; index < 40; index++) f.move(id, index % 2 ? 'To Do' : 'Review', at(22, 0, index * 10));
    for (const question of ['Was hat sich seit Montag getan?', 'gibts was neues', 'What happened yesterday?', 'Que s’est-il passé hier ?', '昨天发生了什么？', 'Что произошло вчера?'])
      expect((await f.ask(question)).told!.events.length, question).toBe(40);
    expect((await f.ask('Wo liegt die Bremse?')).told!.events).toHaveLength(12);
  });

  it('may rest an answer on the whole list, also that nothing happened', async () => {
    const f = fixture();
    f.card('Bremse');
    const { reply, told } = await f.ask('Was ist heute passiert?', [{ basis: 'project', cite: ['history'], answer: 'Heute wurde noch nichts festgehalten.' }]);
    expect(told).toEqual({ completeFrom: '2026-11-23', events: [] });
    expect(reply).toMatchObject({ basis: 'project', overview: ['history'], answer: 'Heute wurde noch nichts festgehalten.' });
    expect(reply).not.toHaveProperty('unproven');
    const { id } = saveProjectChatThread(f.store, { projectId: f.project.id, id: null, turns: [{ role: 'user', text: 'Was ist heute passiert?' }, { role: 'assistant', text: reply.answer, basis: 'project', overview: reply.overview }] });
    expect(getProjectChatThread(f.store, { projectId: f.project.id, id }).turns[1]!.overview).toEqual(['history']);
  });

  it('stays out of general talk and out of a question about one run', async () => {
    const f = fixture(), brake = f.card('Bremse');
    f.run(brake, 'exited', 0, at(23, 9));
    expect((await f.ask('Danke dir!', [{ basis: 'talk' }])).told).toBeNull();
    const session = f.store.snapshot(f.project.id).sessions[0]!;
    expect((await f.ask('Was ist heute passiert?', [{ basis: 'project', cite: [`conversation:${session.id}`] }], { cardId: brake, sessionId: session.id })).told).toBeNull();
  });
});
