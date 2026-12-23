import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { boardPrompt, today } from '../../src/main/manager-prompt';
import { boardContext } from '../../src/main/project-board-context';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';
import type { Card } from '../../src/shared/types';

const TODAY = 'Today is Wednesday, 2026-12-23.';
/** Local noon, so that no time zone moves the day. */
const day = (date: number) => new Date(2026, 11, date, 12);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: day(23) }); });
afterEach(() => { vi.useRealTimers(); });

type Row = { title: string; due?: string; done?: string; since?: string; note?: string };
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-today-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const project = store.createProject({ name: 'Synthetic bike workshop', path: root });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  const { columns } = store.snapshot(project.id);
  const column = (name: string) => columns.find(item => item.name === name)!.id;
  /** Created on this day of the month. */
  const card = (title: string, created: number, place = 'To Do') => {
    vi.setSystemTime(day(created));
    const { id } = store.createCard({ projectId: project.id, columnId: column(place), title });
    vi.setSystemTime(day(23));
    return id;
  };
  const on = (date: number, action: () => unknown) => { vi.setSystemTime(day(date)); action(); vi.setSystemTime(day(23)); };
  async function ask(text: string, basis = 'project') {
    let prompt = '';
    await discussProject(store, { projectId: project.id, turns: [{ role: 'user', text }] }, async call => {
      prompt = call.stdin!;
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Gern.', basis, organizeGoal: '', citedSourceIds: basis === 'project' ? ['board'] : [],
        suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
    });
    const rows = (JSON.parse(/^Board: (.*)$/mu.exec(prompt)?.[1] ?? '{"cards":[]}') as { cards: Row[] }).cards;
    return { prompt, row: (title: string) => rows.find(item => item.title === title) };
  }
  return { store, project, agent, card, column, on, ask };
}

describe('what the manager knows about time', () => {
  it('is the day where the person is, right up to midnight', () => {
    expect(today(new Date(2026, 11, 23, 0, 0, 1))).toBe(TODAY);
    expect(today(new Date(2026, 11, 23, 23, 59, 59))).toBe(TODAY);
    expect(today(new Date(2027, 0, 4, 9))).toBe('Today is Monday, 2027-01-04.');
  });

  it('comes with every private conversation, also without a word about the project', async () => {
    const f = fixture();
    f.card('Reifenwechsel', 20);
    expect((await f.ask('Welche Karten gibt es im Projekt?')).prompt).toContain(TODAY);
    expect((await f.ask('Danke dir!', 'talk')).prompt).toContain(TODAY);
  });

  it('comes with a question about one run', async () => {
    const f = fixture(), cardId = f.card('Bremse', 20), session = f.store.createSession({ cardId, agentId: f.agent.id });
    let prompt = '';
    await discussProject(f.store, { projectId: f.project.id, turns: [{ role: 'user', text: 'Wie lange ist das her?' }], run: { cardId, sessionId: session.id } }, async call => {
      prompt = call.stdin!;
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Von heute.', basis: 'project', organizeGoal: '', citedSourceIds: [`conversation:${session.id}`],
        suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
    });
    expect(prompt).toContain(TODAY);
  });

  it('tells due, finished and long waiting cards apart', async () => {
    const f = fixture();
    const late = f.card('Bremse prüfen', 1), old = f.card('Lenker richten', 2);
    f.card('Klingel', 19);
    f.store.updateCard({ id: late, plannedDueDate: '2026-12-21' });
    f.on(5, () => f.store.moveCard({ id: old, columnId: f.column('Review') }));
    f.on(22, () => f.store.setCardCompleted({ id: late, completed: true }));
    const { row, prompt } = await f.ask('Welche Karten im Projekt sind überfällig?');
    expect(row('Bremse prüfen')).toMatchObject({ due: '2026-12-21', done: '2026-12-22', since: '2026-12-01' });
    expect(row('Lenker richten')).toMatchObject({ since: '2026-12-05' });
    expect(row('Klingel')).toMatchObject({ since: '2026-12-19' });
    expect(row('Klingel')).not.toHaveProperty('done');
    expect(prompt).toMatch(/overdue when its planned day has passed/u);
    expect(prompt).toMatch(/since is the day when a card came into its column/u);
  });

  it('counts from the last move, not from an earlier stay in the same column', async () => {
    const f = fixture(), id = f.card('Kette ölen', 1);
    f.on(4, () => f.store.moveCard({ id, columnId: f.column('Review') }));
    f.on(9, () => f.store.moveCard({ id, columnId: f.column('To Do') }));
    f.on(12, () => f.store.updateCard({ id, description: 'Mit frischem Öl.' }));
    expect((await f.ask('Was liegt im Projekt am längsten?')).row('Kette ölen')).toMatchObject({ since: '2026-12-09' });
  });

  it('says nothing about a card whose arrival nobody recorded', async () => {
    const f = fixture(), id = f.card('Sattel', 1);
    f.on(4, () => f.store.moveCard({ id, columnId: f.column('Review') }));
    f.store.db.prepare('UPDATE cards SET column_id=? WHERE id=?').run(f.column('Testing'), id);
    expect((await f.ask('Was liegt im Projekt am längsten?')).row('Sattel')).not.toHaveProperty('since');
  });

  it('leaves history alone', async () => {
    const f = fixture(), id = f.card('Altes Schild', 1);
    f.card('Neues Schild', 2);
    f.store.setCardArchived({ id, archived: true });
    const { row } = await f.ask('Gib mir einen Überblick über das ganze Projekt.');
    expect(row('Altes Schild')).toMatchObject({ note: 'archived' });
    expect(row('Altes Schild')).not.toHaveProperty('since');
    expect(row('Neues Schild')).toMatchObject({ since: '2026-12-02' });
  });

  it('explains the arrival only where the board carries it', () => {
    const card = { id: 'a', title: 'Pedal', columnId: 'todo', description: '', priority: 'none', archivedAt: null } as Card;
    const prompt = (arrivals?: ReadonlyMap<string, string>) => boardPrompt(boardContext([card], [{ id: 'todo', name: 'To Do' }], '', { arrivals })).join('\n');
    expect(prompt()).not.toMatch(/since/u);
    expect(prompt(new Map([['a', day(3).toISOString()]]))).toMatch(/since is the day .*"since":"2026-12-03"/su);
  });
});
