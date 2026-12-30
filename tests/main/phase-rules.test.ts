import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentForEntry, setCardAgentChoice } from '../../src/main/card-agent-choice';
import { markCardReferences } from '../../src/main/card-reference';
import { setDirectReviewRoute } from '../../src/main/direct-auto-review';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { phaseRules, phaseWaits, setPhaseRules } from '../../src/main/phase-rules';
import { phasePreview } from '../../src/main/phase-preview';
import { approvePhaseStart } from '../../src/main/phase-start';
import { queueStartPreview } from '../../src/main/queue-start-review';
import type { SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import type { PhaseRules } from '../../src/shared/phase-rules';

const plain: PhaseRules = { start: 'none', access: 'profile', next: 'project', nextColumnId: null };
const roots: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-phase-'));
  roots.push(root);
  const path = join(root, 'studio.sqlite'), store = new StudioStore(path);
  const project = store.createProject({ name: 'Beispielprojekt', path: root });
  const columns = store.snapshot(project.id).columns;
  const agent = (name: string, kind: 'codex' | 'claude' | 'gemini' | 'antigravity' | 'custom' = 'codex', enabled = true) =>
    store.saveAgent({ name, kind, command: process.execPath, args: [], model: null, enabled });
  const builder = agent('Builder');
  const [first, , work] = columns as [typeof columns[0], typeof columns[0], typeof columns[0]];
  store.updateColumn({ id: work.id, agentId: builder.id });
  const card = store.createCard({ projectId: project.id, columnId: first.id, title: 'Set up the drinks machine' });
  const rule = (rules: Partial<PhaseRules>, columnId = work.id) => {
    const expected = phaseRules(store, columnId);
    return setPhaseRules(store, { projectId: project.id, columnId, rules: { ...expected, ...rules }, expected });
  };
  const starts: Array<Parameters<SessionRunner['start']>[0]> = [];
  const runner = { start: (input: Parameters<SessionRunner['start']>[0]) => {
    starts.push(input);
    return store.createSession({ cardId: input.cardId, agentId: input.agentId! });
  } } as unknown as SessionRunner;
  const enter = (id = card.id, columnId = work.id) => store.moveCard({ id, columnId });
  const approve = (entry: string, cardId = card.id) => approvePhaseStart(store, runner, { projectId: project.id, cardId, entry });
  return { path, store, project, columns, first, work, card, agent, builder, rule, starts, runner, enter, approve };
}

describe('rules of one phase', () => {
  it('starts without rules and keeps the automatic start that was already set', () => {
    const { store, project, work, rule } = fixture();
    expect(phaseRules(store, work.id)).toEqual(plain);
    expect(store.snapshot(project.id).phaseRules).toBeUndefined();
    store.updateColumn({ id: work.id, autoStart: true });
    expect(phaseRules(store, work.id)).toEqual({ ...plain, start: 'auto' });
    rule({ access: 'read-only' });
    expect(store.column(work.id).autoStart).toBe(true);
    expect(store.snapshot(project.id).phaseRules).toEqual({ [work.id]: { ...plain, start: 'auto', access: 'read-only' } });
    store.close();
  });

  it('writes the automatic start to the column and takes it back', () => {
    const { store, work, rule } = fixture();
    expect(rule({ start: 'auto' }).start).toBe('auto');
    expect(store.column(work.id).autoStart).toBe(true);
    expect(rule({ start: 'ask' }).start).toBe('ask');
    // Every path that refuses automatic columns can rely on this value.
    expect(store.column(work.id).autoStart).toBe(false);
    expect(rule({ start: 'none' }).start).toBe('none');
    store.close();
  });

  it('forgets the offered start once the column was saved without an agent', () => {
    const { store, project, work, agent, rule, enter } = fixture();
    rule({ start: 'ask' });
    store.updateColumn({ id: work.id, agentId: null, autoStart: false });
    expect(phaseRules(store, work.id).start).toBe('none');
    expect(rule({ access: 'read-only' })).toEqual({ ...plain, access: 'read-only' });
    enter();
    store.updateColumn({ id: work.id, agentId: agent.id });
    expect(phaseRules(store, work.id)).toEqual({ ...plain, access: 'read-only' });
    expect(store.snapshot(project.id).phaseWaits ?? {}).toEqual({});
    store.close();
  });

  it('refuses a rule that is out of date, unknown or cannot work, and changes nothing', () => {
    const { store, project, first, work, agent, rule } = fixture();
    const expected = phaseRules(store, work.id);
    rule({ start: 'ask' });
    expect(() => setPhaseRules(store, { projectId: project.id, columnId: work.id, rules: { ...plain, start: 'auto' }, expected })).toThrow('inzwischen geändert');
    expect(() => rule({ access: 'everything' as never })).toThrow('ungültig');
    expect(() => rule({ start: 'ask' }, first.id)).toThrow('Agenten');
    expect(() => setPhaseRules(store, { projectId: 'other', columnId: work.id, rules: plain, expected: phaseRules(store, work.id) })).toThrow('Projekt');
    const gemini = agent('Gem', 'gemini');
    store.updateColumn({ id: work.id, agentId: gemini.id });
    expect(() => rule({ access: 'read-only' })).toThrow('Gem');
    expect(phaseRules(store, work.id)).toEqual({ ...plain, start: 'ask' });
    store.close();
  });

  it('does not offer a card that arrived in the very moment the rule was set', () => {
    vi.useFakeTimers({ now: new Date('2026-01-05T10:00:00.000Z'), toFake: ['Date'] });
    try {
      const { store, project, first, work, card, rule } = fixture();
      store.moveCard({ id: card.id, columnId: work.id });
      rule({ start: 'ask' });
      expect(phaseWaits(store, project.id)).toEqual({});
      vi.setSystemTime(new Date('2026-01-05T10:00:01.000Z'));
      store.moveCard({ id: card.id, columnId: first.id });
      store.moveCard({ id: card.id, columnId: work.id });
      expect(phaseWaits(store, project.id)[card.id]).toMatchObject({ kind: 'start' });
      store.close();
    } finally { vi.useRealTimers(); }
  });

  it('keeps the rules after a restart, renaming and sorting, and starts nothing with them', () => {
    const { path, store, project, work, card, rule } = fixture();
    store.moveCard({ id: card.id, columnId: work.id });
    rule({ start: 'ask', access: 'read-only' });
    store.updateColumn({ id: work.id, name: 'Cooking' });
    store.reorderColumn({ id: work.id, direction: 'left' });
    store.close();
    const next = new StudioStore(path);
    expect(phaseRules(next, work.id)).toEqual({ ...plain, start: 'ask', access: 'read-only' });
    expect(next.snapshot(project.id).sessions).toEqual([]);
    // The card was already there. A rule does not work backwards.
    expect(phaseWaits(next, project.id)).toEqual({});
    next.close();
  });

  it('cannot change the rules of a phase in the route of a running queue', () => {
    const { store, project, columns, work, card, builder, rule } = fixture();
    const workflow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card.id], steps: [{ id: 'one', columnId: work.id, agentId: builder.id, requireApproval: false }] });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: workflow.id, activeWorkflowId: null, pauseReason: null });
    expect(() => rule({ access: 'read-only' })).toThrow('Warteschlange');
    store.updateColumn({ id: columns[3]!.id, agentId: builder.id });
    expect(rule({ access: 'read-only' }, columns[3]!.id).access).toBe('read-only');
    // The queue takes its cards from here. Its start showed which steps need an approval.
    const todo = columns.find(column => column.name === 'To Do')!;
    expect(() => rule({ next: 'approval', nextColumnId: work.id }, todo.id)).toThrow('Warteschlange');
    store.close();
  });

  it('makes a confirmed queue start ask again after a rule changed', () => {
    const { store, project, work, card, builder, rule } = fixture();
    const workflow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card.id], steps: [{ id: 'one', columnId: work.id, agentId: builder.id, requireApproval: true }] });
    const read = () => queueStartPreview(store, { projectId: project.id, templateWorkflowId: workflow.id, durationHours: 0 }).token;
    const before = read();
    rule({ access: 'read-only' });
    expect(read()).not.toBe(before);
    store.close();
  });

  it('keeps every rule when the project is shared with a team', () => {
    const { store, project, card, rule, enter } = fixture();
    rule({ start: 'ask', access: 'read-only' });
    store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', '2026-01-01')").run();
    store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(project.id);
    expect(store.snapshot(project.id).phaseRules).toEqual({ [store.snapshot(project.id).columns[2]!.id]: { ...plain, start: 'ask', access: 'read-only' } });
    enter();
    expect(phaseWaits(store, project.id)[card.id]).toMatchObject({ kind: 'start' });
    expect(rule({ start: 'auto' }).start).toBe('auto');
    expect(rule({ start: 'none' }).start).toBe('none');
    expect(rule({ access: 'profile' })).toEqual(plain);
    store.close();
  });
});

describe('start with approval', () => {
  it('waits after an entry and starts exactly one run for it', async () => {
    const { store, project, card, builder, work, rule, starts, enter, approve } = fixture();
    rule({ start: 'ask' });
    expect(agentForEntry(store, card.id, store.column(work.id))).toBeNull();
    enter();
    const wait = store.snapshot(project.id).phaseWaits![card.id]!;
    expect(wait).toMatchObject({ kind: 'start', columnId: work.id, agentId: builder.id });
    const results = await Promise.allSettled([approve(wait.entry), approve(wait.entry)]);
    expect(results.map(item => item.status)).toEqual(['fulfilled', 'rejected']);
    expect(starts).toEqual([{ cardId: card.id, agentId: builder.id, useWorktree: false }]);
    expect(phaseWaits(store, project.id)).toEqual({});
    store.close();
  });

  it('does not accept the approval of an earlier entry', async () => {
    const { store, project, card, first, rule, starts, enter, approve } = fixture();
    rule({ start: 'ask' });
    enter();
    const old = phaseWaits(store, project.id)[card.id]!.entry;
    enter(card.id, first.id);
    expect(phaseWaits(store, project.id)).toEqual({});
    await expect(approve(old)).rejects.toThrow('wartet nicht mehr');
    enter();
    await expect(approve(old)).rejects.toThrow('wartet nicht mehr');
    expect(starts).toEqual([]);
    store.close();
  });

  it('takes the fixed agent of the card and names the reason when it is gone', async () => {
    const { store, project, card, agent, rule, starts, enter, approve } = fixture();
    const fixed = agent('Fixed');
    setCardAgentChoice(store, { projectId: project.id, cardId: card.id, choice: { agentId: fixed.id, model: null, effort: null } });
    rule({ start: 'ask' });
    enter();
    const wait = phaseWaits(store, project.id)[card.id]!;
    expect(wait.agentId).toBe(fixed.id);
    store.saveAgent({ ...fixed, enabled: false });
    await expect(approve(wait.entry)).rejects.toThrow('abgeschaltet');
    expect(starts).toEqual([]);
    expect(phaseWaits(store, project.id)[card.id]).toBeTruthy();
    store.close();
  });

  it('leaves references, archived, finished and planned cards alone', () => {
    const { store, project, work, builder, rule } = fixture();
    rule({ start: 'ask' });
    const add = (title: string) => { const made = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title }); store.moveCard({ id: made.id, columnId: work.id }); return made; };
    const note = add('Opening hours'), archived = add('Old'), done = add('Done'), planned = add('Planned'), open = add('Open');
    markCardReferences(store, [note.id]);
    store.setCardArchived({ id: archived.id, archived: true });
    store.db.prepare('UPDATE cards SET completed_at=? WHERE id=?').run(new Date().toISOString(), done.id);
    const flow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [planned.id], steps: [{ id: 'one', columnId: work.id, agentId: builder.id, requireApproval: true }] });
    store.setWorkflowState(flow.id, 'paused');
    expect(Object.keys(phaseWaits(store, project.id))).toEqual([open.id]);
    store.close();
  });
});

describe('preview of one phase', () => {
  it('names what an entry would do without doing it', () => {
    const { store, project, work, card, builder, rule } = fixture();
    const look = (rules: Partial<PhaseRules> = {}) => { rule(rules); return phasePreview(store, { projectId: project.id, columnId: work.id, cardId: card.id }); };
    expect(look().entry).toMatchObject({ outcome: 'nothing', blockers: [] });
    expect(look({ start: 'ask' }).entry).toMatchObject({ outcome: 'asks', agent: { name: builder.name }, fixed: false, own: false });
    expect(look({ start: 'auto', access: 'read-only' }).entry).toMatchObject({ outcome: 'starts', blockers: [] });
    expect(store.snapshot(project.id).sessions).toEqual([]);
    expect(store.card(card.id).columnId).not.toBe(work.id);
    store.close();
  });

  it('names what would stop the start of this card', () => {
    const { store, project, work, card, agent, first, rule } = fixture();
    const look = (cardId: string | null = card.id) => phasePreview(store, { projectId: project.id, columnId: work.id, cardId }).entry;
    rule({ start: 'auto' });
    const before = store.createCard({ projectId: project.id, columnId: first.id, title: 'Buy the machine' });
    setCardRunDependencies(store, { cardId: card.id, prerequisiteCardIds: [before.id] });
    expect(look().blockers.join(' ')).toContain('Buy the machine');
    const other = agent('Agy', 'antigravity');
    setCardAgentChoice(store, { projectId: project.id, cardId: card.id, choice: { agentId: other.id, model: null, effort: null } });
    expect(look()).toMatchObject({ fixed: true, agent: { name: 'Agy' } });
    rule({ access: 'read-only' });
    expect(look().blockers.join(' ')).toContain('Agy');
    setCardRunDependencies(store, { cardId: card.id, prerequisiteCardIds: [] });
    markCardReferences(store, [before.id]);
    expect(look(before.id)).toMatchObject({ outcome: 'reference' });
    store.moveCard({ id: card.id, columnId: work.id });
    expect(look()).toMatchObject({ outcome: 'here' });
    expect(look(null)).toMatchObject({ outcome: 'starts', blockers: [] });
    store.close();
  });

  it('gives the reason the start itself would give when the agent is switched off or gone', () => {
    const { store, project, work, card, agent, builder, rule } = fixture();
    const look = () => phasePreview(store, { projectId: project.id, columnId: work.id, cardId: card.id }).entry.blockers;
    rule({ start: 'ask' });
    store.saveAgent({ ...builder, enabled: false });
    expect(look()).toEqual(['„Builder“ ist abgeschaltet. Schalte das Profil ein oder wähle ein anderes.']);
    store.updateColumn({ id: work.id, agentId: null });
    expect(look()).toEqual([]);
    store.db.prepare("INSERT INTO team_column_agents (column_id, kind) VALUES (?, 'codex')").run(work.id);
    expect(look()).toEqual(['Wähle für diese Spalte zuerst einen Agenten.']);
    const fixed = agent('Fixed');
    setCardAgentChoice(store, { projectId: project.id, cardId: card.id, choice: { agentId: fixed.id, model: null, effort: null } });
    expect(look()).toEqual([]);
    store.saveAgent({ ...fixed, enabled: false });
    expect(look()).toEqual(['Der fest gewählte Agent „Fixed“ ist abgeschaltet. Schalte ihn ein oder wähle an der Karte einen anderen oder „Nach Spalte“.']);
    store.close();
  });

  it('says what happens after the run and before leaving as it works today', () => {
    const { store, project, columns, work, card, rule } = fixture();
    const look = () => phasePreview(store, { projectId: project.id, columnId: work.id, cardId: card.id });
    expect(look()).toMatchObject({ turnEnd: { outcome: 'stays' }, leave: { outcome: 'free' } });
    setDirectReviewRoute(store, { projectId: project.id, enabled: true, targetColumnId: columns[3]!.id, expectedRevision: 0 });
    expect(look().turnEnd).toEqual({ outcome: 'moves', column: { id: columns[3]!.id, name: columns[3]!.name } });
    store.db.prepare("INSERT INTO board_reviews (id, project_id, card_id, role, required, instruction) VALUES ('r', ?, ?, 'security', 1, '')").run(project.id, card.id);
    expect(look().leave).toEqual({ outcome: 'reviewed', open: 1 });
    // Without a proven change the card is never moved on, so a reading column keeps it.
    rule({ access: 'read-only' });
    expect(look().turnEnd).toEqual({ outcome: 'stays' });
    store.close();
  });
});
