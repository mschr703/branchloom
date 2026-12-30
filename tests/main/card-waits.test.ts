import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { cardWaits, changeCardWait, freeCards, releaseCardWaits } from '../../src/main/card-waits';
import { teamRunGate } from '../../src/main/team-run-gate';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { releaseTeamCards } from '../../src/main/team-card-releases';
import { addStarterRules } from '../../src/main/review-rules';
import { TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';
import { TEAM_RELEASE_CHANGED } from '../../src/shared/team-card-releases';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-waits-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Automatenstadt', path: root });
  const columns = store.snapshot(project.id).columns;
  const column = (name: string) => columns.find(item => item.name === name)!.id;
  const agent = store.saveAgent({ name: 'Fake', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const card = (title: string, name = 'To Do') => store.createCard({ projectId: project.id, columnId: column(name), title });
  const revision = (id: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(id) as number;
  const release = (first: string, ...next: string[]) =>
    releaseCardWaits(store, { prerequisiteCardId: first, revision: revision(first), cardIds: next, released: true });
  const finish = (id: string) => store.moveCard({ id, columnId: column('Done') });
  const state = (id: string) => cardWaits(store, project.id)[id]?.map(item => item.state);
  const run = (id: string) => {
    const session = reserveCardSession(store, { cardId: id, agentId: agent.id });
    store.finishSession(session.id, 'exited', 0);
  };
  return { root, file, store, project, column, agent, card, revision, release, finish, state, run };
}

function share(store: StudioStore, projectId: string) {
  store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', ?)").run(new Date().toISOString());
  store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', ?)").run(projectId, new Date().toISOString());
}

/** The coin slot has to work before anything can be paid out. */
function pair() {
  const all = fixture();
  const first = all.card('Münzeinwurf'), next = all.card('Ausgabe');
  changeCardWait(all.store, { cardId: next.id, prerequisiteCardId: first.id, waits: true });
  return { ...all, first, next };
}

describe('what a card waits for', () => {
  it('names the card, where the link comes from and that it is still open', () => {
    const { store, project, first, next } = pair();
    expect(cardWaits(store, project.id)).toEqual({ [next.id]: [
      { cardId: first.id, title: 'Münzeinwurf', source: 'manual', state: 'open', revision: 0 }] });
  });

  it('adds and removes one card and keeps the others', () => {
    const { store, card, first, next } = pair();
    const third = card('Wechselgeld');
    const gate = changeCardWait(store, { cardId: next.id, prerequisiteCardId: third.id, waits: true });
    expect(gate.dependencies.map(item => item.prerequisiteCardId).sort()).toEqual([first.id, third.id].sort());
    changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: false });
    expect(cardRunGate(store, next.id).dependencies.map(item => item.prerequisiteCardId)).toEqual([third.id]);
    // The same click twice is not a second change.
    const { updatedAt } = store.card(next.id);
    changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: false });
    expect(store.card(next.id).updatedAt).toBe(updatedAt);
    expect(changeCardWait(store, { cardId: next.id, prerequisiteCardId: third.id, waits: true }).dependencies).toHaveLength(1);
  });

  it('keeps the limits of a prerequisite', () => {
    const { root, store, first, next, agent } = pair();
    expect(() => changeCardWait(store, { cardId: first.id, prerequisiteCardId: next.id, waits: true })).toThrow('Zyklus');
    mkdirSync(join(root, 'other'));
    const other = store.createProject({ name: 'Andere', path: join(root, 'other') });
    const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Fremd' });
    expect(() => changeCardWait(store, { cardId: next.id, prerequisiteCardId: foreign.id, waits: true })).toThrow('desselben Projekts');
    changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: false });
    reserveCardSession(store, { cardId: next.id, agentId: agent.id });
    expect(() => changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: true })).toThrow('laufenden Karte');
  });

  it('shows a link from a split card without offering to remove it', () => {
    const { store, project, card } = fixture();
    const parent = card('Automat'), child = card('Display');
    store.db.prepare('INSERT INTO card_splits (id, parent_card_id, child_card_id, depends_on_card_id, position, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), parent.id, child.id, parent.id, 1, new Date().toISOString());
    expect(cardWaits(store, project.id)[child.id]).toMatchObject([{ cardId: parent.id, source: 'split', state: 'open' }]);
    changeCardWait(store, { cardId: child.id, prerequisiteCardId: parent.id, waits: false });
    expect(cardWaits(store, project.id)[child.id]).toHaveLength(1);
  });

  it('includes the order of a running workflow plan', () => {
    const { store, project, card, agent, column } = fixture();
    const first = card('Einwurf'), next = card('Beleg');
    const steps = [{ id: randomUUID(), columnId: column('Executing'), agentId: agent.id, requireApproval: false }];
    const [one, two] = [first, next].map(item => store.createWorkflow({ projectId: project.id, name: item.title, cardIds: [item.id], steps }));
    const add = store.db.prepare(`INSERT INTO workflow_plan_members (workflow_id, run_id, card_id, name, task, instructions_json, after_json) VALUES (?, ?, ?, ?, '', '[]', ?)`);
    const runId = randomUUID();
    add.run(one!.id, runId, first.id, 'Einwurf', '[]');
    add.run(two!.id, runId, next.id, 'Beleg', JSON.stringify([one!.id]));
    expect(cardWaits(store, project.id)[next.id]).toEqual([
      { cardId: first.id, title: 'Einwurf', source: 'plan', state: 'open', revision: 0 }]);
    share(store, project.id);
    expect(cardWaits(store, project.id)[next.id]).toMatchObject([{ source: 'plan', state: 'open' }]);
  });
});

describe('a card finished by hand', () => {
  it('asks first and releases the next card after one confirmation', () => {
    const { file, store, project, first, next, finish, release, state } = pair();
    finish(first.id);
    expect(state(next.id)).toEqual(['confirm']);
    expect(cardRunGate(store, next.id)).toMatchObject({ canStart: false,
      blockers: ['Vorgänger „Münzeinwurf“ ist erledigt. Gib die Karte unter „Wartet auf“ frei.'] });
    expect(release(first.id, next.id)).toEqual({ projectId: project.id, free: [next.id] });
    expect(state(next.id)).toEqual(['done']);
    expect(cardRunGate(store, next.id)).toMatchObject({ canStart: true, dependencies: [{ status: 'released' }] });
    const reopened = new StudioStore(file);
    stores.push(reopened);
    expect(cardRunGate(reopened, next.id).canStart).toBe(true);
    expect(cardWaits(reopened, project.id)[next.id]).toMatchObject([{ state: 'done', releasedAt: expect.any(String) }]);
  });

  it('counts the mark on the card like the column', () => {
    const { store, first, next, state, release } = pair();
    store.setCardCompleted({ id: first.id, completed: true });
    expect(state(next.id)).toEqual(['confirm']);
    release(first.id, next.id);
    store.setCardArchived({ id: first.id, archived: true });
    expect(state(next.id)).toEqual(['done']);
  });

  it('releases all waiting cards together or none', () => {
    const { store, card, first, next, finish, release, state } = pair();
    const third = card('Beleg'), fourth = card('Kasse'), other = card('Licht');
    changeCardWait(store, { cardId: third.id, prerequisiteCardId: first.id, waits: true });
    changeCardWait(store, { cardId: third.id, prerequisiteCardId: fourth.id, waits: true });
    finish(first.id);
    expect(() => release(first.id, next.id, other.id)).toThrow('wartet nicht');
    expect(state(next.id)).toEqual(['confirm']);
    // The second card still waits for another one, so only the first is free now.
    expect(release(first.id, next.id, third.id).free).toEqual([next.id]);
    expect(state(third.id)?.sort()).toEqual(['done', 'open']);
  });

  it('refuses while the work is open or has changed since the question', () => {
    const { store, column, first, next, revision, finish, release, agent } = pair();
    expect(() => release(first.id, next.id)).toThrow('noch nicht erledigt');
    finish(first.id);
    const seen = revision(first.id);
    store.updateCard({ id: first.id, title: 'Münzeinwurf mit Prüfung' });
    expect(() => releaseCardWaits(store, { prerequisiteCardId: first.id, revision: seen, cardIds: [next.id], released: true })).toThrow('inzwischen geändert');
    const session = reserveCardSession(store, { cardId: first.id, agentId: agent.id });
    expect(() => release(first.id, next.id)).toThrow('läuft noch');
    store.finishSession(session.id, 'exited', 0);
    release(first.id, next.id);
    store.moveCard({ id: first.id, columnId: column('Review') });
    expect(cardRunGate(store, next.id).canStart).toBe(false);
  });

  it.each([
    ['the content of the finished card changes', ({ store, first }: ReturnType<typeof pair>) => { store.updateCard({ id: first.id, description: 'Auch Scheine annehmen.' }); }],
    ['the finished card waits for another one itself', ({ store, card, first }: ReturnType<typeof pair>) => {
      changeCardWait(store, { cardId: first.id, prerequisiteCardId: card('Licht').id, waits: true }); }],
    ['an agent ran on the finished card again', ({ run, first }: ReturnType<typeof pair>) => { run(first.id); }],
    ['the finished card was opened again in between', ({ store, column, finish, first }: ReturnType<typeof pair>) => {
      store.moveCard({ id: first.id, columnId: column('Executing') }); finish(first.id); }],
    ['the finished card lost and regained its mark', ({ store, first }: ReturnType<typeof pair>) => {
      store.setCardCompleted({ id: first.id, completed: true }); store.setCardCompleted({ id: first.id, completed: false }); }],
  ])('asks again after %s', (_reason, change) => {
    const all = pair();
    all.finish(all.first.id);
    all.release(all.first.id, all.next.id);
    change(all);
    expect(cardWaits(all.store, all.project.id)[all.next.id]).toMatchObject([{ state: 'confirm', again: true }]);
    expect(cardRunGate(all.store, all.next.id).canStart).toBe(false);
    all.release(all.first.id, all.next.id);
    expect(all.state(all.next.id)).toEqual(['done']);
  });

  it('names what the team still has to settle before the finished card counts', () => {
    const { store, project, first, next, run, finish, release } = pair();
    run(first.id);
    // The run belonged to an agreement that no longer exists.
    store.db.prepare("INSERT INTO team_coordination_launches (session_id, group_id, revision) SELECT id, 'gone', 1 FROM sessions WHERE card_id=?").run(first.id);
    finish(first.id);
    const reason = 'Die Team-Absprache dieses Laufs wurde getrennt. Bitte das Ergebnis prüfen.';
    expect(cardWaits(store, project.id)[next.id]).toMatchObject([{ state: 'open', reason }]);
    expect(() => release(first.id, next.id)).toThrow(reason);
  });

  it('accepts a release although the clock was set back after the link', () => {
    const { store, first, next, finish, release, state } = pair();
    store.db.prepare("UPDATE card_run_dependencies SET created_at='2099-01-01T00:00:00.000Z' WHERE child_card_id=?").run(next.id);
    finish(first.id);
    expect(release(first.id, next.id).free).toEqual([next.id]);
    expect(state(next.id)).toEqual(['done']);
  });

  it('asks again for a link that was removed and set once more', () => {
    const { store, first, next, finish, release, state } = pair();
    finish(first.id);
    release(first.id, next.id);
    changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: false });
    changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: true });
    expect(state(next.id)).toEqual(['confirm']);
  });

  it('takes a confirmation back', () => {
    const { store, first, next, finish, release, revision, state } = pair();
    finish(first.id);
    release(first.id, next.id);
    releaseCardWaits(store, { prerequisiteCardId: first.id, revision: revision(first.id), cardIds: [next.id], released: false });
    expect(state(next.id)).toEqual(['confirm']);
    expect(cardWaits(store, store.card(next.id).projectId)[next.id]![0]).not.toHaveProperty('again');
  });

  it.each(['running', 'paused', 'done', 'cancelled', 'same-folder', 'elsewhere', 'team'] as const)(
    'separates a finished run from its pending worktree handoff (%s)', mode => {
      const { store, root, project, card, column, agent, first, next } = pair();
      const last = card('Zähler');
      changeCardWait(store, { cardId: last.id, prerequisiteCardId: first.id, waits: true });
      const ids = [first.id, mode === 'elsewhere' ? last.id : next.id];
      const flow = store.createWorkflow({ projectId: project.id, name: 'Einwurf', cardIds: ids,
        steps: [{ id: randomUUID(), columnId: column('Executing'), agentId: agent.id, requireApproval: false }] });
      store.setWorkflowState(flow.id, 'running');
      store.ensureWorkflowProgress(flow.id, 0, ids);
      const worktreePath = mode === 'same-folder' ? undefined : store.saveCardWorktree({
        projectId: project.id, cardId: first.id, sourceRoot: root, path: join(root, 'copy'), branch: 'test/first',
      }).path;
      const run = reserveCardSession(store, { cardId: first.id, agentId: agent.id, worktreePath });
      store.beginWorkflowCard(flow.id, 0, first.id, run.id);
      store.finishSession(run.id, 'exited', 0);
      store.finishWorkflowCard(run.id, true);
      if (mode === 'paused' || mode === 'done') store.setWorkflowState(flow.id, mode);
      // A returned queue run can leave this historical state. It is not a switch in the editor.
      if (mode === 'cancelled') store.db.prepare("UPDATE workflows SET state = 'cancelled' WHERE id = ?").run(flow.id);
      if (mode === 'team') share(store, project.id);
      const waits = cardWaits(store, project.id);
      const needsReview = mode === 'running' || mode === 'paused';
      const free = freeCards(store);
      expect(waits[next.id]![0]!.state).toBe('done');
      expect(!!waits[next.id]![0]!.reviewInWorkflow).toBe(needsReview);
      expect(!!waits[last.id]![0]!.reviewInWorkflow).toBe(mode === 'elsewhere');
      expect(free.has(next.id)).toBe(!needsReview);
      expect(free.has(last.id)).toBe(mode !== 'elsewhere');
      // Display information cannot change the run permission or release any link.
      expect(cardRunGate(store, next.id).dependencies[0]!.status).toBe('workflow');
    });

  it('needs no confirmation where a check already released the card', () => {
    const { store, project, column, agent, first, next, finish, state, release } = pair();
    const flow = store.createWorkflow({ projectId: project.id, name: 'Einwurf', cardIds: [first.id],
      steps: [{ id: randomUUID(), columnId: column('Executing'), agentId: agent.id, requireApproval: false }] });
    store.setWorkflowState(flow.id, 'running');
    store.ensureWorkflowProgress(flow.id, 0, [first.id]);
    const session = reserveCardSession(store, { cardId: first.id, agentId: agent.id });
    store.beginWorkflowCard(flow.id, 0, first.id, session.id);
    store.finishSession(session.id, 'exited', 0);
    store.finishWorkflowCard(session.id, true);
    expect(state(next.id)).toEqual(['done']);
    finish(first.id);
    expect(() => release(first.id, next.id)).toThrow('bereits frei');
  });

  it('does not take a reference for finished work', () => {
    const { store, card, next, finish, release, state } = pair();
    const info = card('Eine Münze ist die kleinste Währung');
    changeCardWait(store, { cardId: next.id, prerequisiteCardId: info.id, waits: true });
    store.db.prepare('INSERT INTO card_references(id,stamp,created_at) VALUES(?,?,?)').run(info.id, randomUUID(), new Date().toISOString());
    finish(info.id);
    expect(state(next.id)).not.toContain('confirm');
    expect(() => release(info.id, next.id)).toThrow('Referenz');
  });

  it('does not count for a team, which has to answer for itself', () => {
    const { store, project, first, next, finish, release, run } = pair();
    run(first.id);
    finish(first.id);
    release(first.id, next.id);
    share(store, project.id);
    expect(cardRunGate(store, next.id)).toMatchObject({ canStart: false,
      blockers: ['Vorgänger „Münzeinwurf“ ist erledigt. Gib die Karte unter „Wartet auf“ frei.'] });
    expect(cardWaits(store, project.id)[next.id]).toMatchObject([{ cardId: first.id, state: 'confirm' }]);
    expect(() => release(first.id, next.id)).toThrow('Teamprojekt');
    expect(teamRunGate(store, project.id, next.id)).toMatchObject({ canStart: false,
      dependencies: [{ status: 'blocked', detail: TEAM_RUN_WAITING.local, hand: { releasedAt: null } }] });
  });

  it.each(['a new team rule', 'withdrawn source access'])('requires the team’s own release and blocks it again on %s', change => {
    const { store, project, first, next, finish, release, revision, run } = pair();
    run(first.id);
    finish(first.id);
    release(first.id, next.id);
    const projectId = project.id;
    const team = createTeamWorkspace(store.db, { workspaceName: 'Arcade', projectId, ownerName: 'Owner' });
    const gate = () => teamRunGate(store, projectId, next.id);
    expect(gate()).toMatchObject({ canStart: false, dependencies: [{ hand: { releasedAt: null } }] });
    const approve = (hosted = false) => releaseTeamCards(store, team.credential, { workspaceId: team.workspaceId, projectId,
      expectedMemberId: team.owner.id, cardId: first.id, expectedRevision: revision(first.id), cardIds: [next.id], released: true }, hosted);
    expect(approve().free).toEqual([next.id]);
    expect(gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'released', hand: { by: team.owner.id } }] });
    if (change === 'a new team rule') addStarterRules(store, { projectId, rules: ['Check the display before starting.'] });
    else store.db.prepare('INSERT INTO run_reference_access (run_id,member,source_id,withdrawn) VALUES (?,0,?,1)')
      .run(store.latestSession(first.id)!.id, randomUUID());
    expect(gate()).toMatchObject({ canStart: false, dependencies: [{ detail: TEAM_RUN_WAITING.supplement }] });
    expect(gate().dependencies[0]).not.toHaveProperty('hand');
    const receipt = () => store.db.prepare('SELECT rowid, * FROM card_dependency_releases WHERE child_card_id=?').get(next.id);
    const previous = receipt();
    expect(previous).toMatchObject({ released_by: team.owner.id });
    expect(approve().free).toEqual([]);
    expect(receipt()).toEqual(previous);
    expect(gate().canStart).toBe(false);
    expect(() => approve(true)).toThrow(TEAM_RELEASE_CHANGED);
    store.db.prepare('DELETE FROM card_dependency_releases WHERE child_card_id=?').run(next.id);
    expect(() => approve()).toThrow(TEAM_RELEASE_CHANGED);
    expect(receipt()).toBeUndefined();
  });

  it('goes with the card when it is deleted for good', () => {
    const { store, first, next, finish, release } = pair();
    finish(first.id);
    release(first.id, next.id);
    store.db.prepare('DELETE FROM cards WHERE id=?').run(first.id);
    expect(store.db.prepare('SELECT count(*) FROM card_dependency_releases').pluck().get()).toBe(0);
  });

  it('rejects anything that is not such a request', () => {
    const { store, first, next, finish } = pair();
    finish(first.id);
    const good = { prerequisiteCardId: first.id, revision: 0, cardIds: [next.id], released: true };
    for (const bad of [null, {}, { ...good, cardIds: [] }, { ...good, cardIds: [next.id, next.id] }, { ...good, cardIds: 'x' },
      { ...good, revision: '0' }, { ...good, released: 1 }]) expect(() => releaseCardWaits(store, bad as never)).toThrow('Freigabe');
    for (const bad of [null, {}, { cardId: next.id, prerequisiteCardId: 3, waits: true }, { cardId: next.id, prerequisiteCardId: first.id }])
      expect(() => changeCardWait(store, bad as never)).toThrow('Karte auswählen');
  });

  it('leaves the picker of earlier versions working', () => {
    const { store, first, next, finish, release } = pair();
    finish(first.id);
    release(first.id, next.id);
    // Saving the same list again must not cost the confirmation.
    expect(setCardRunDependencies(store, { cardId: next.id, prerequisiteCardIds: [first.id] }).canStart).toBe(true);
  });
});

describe('what the manager may do', () => {
  it('only proposes what waits for what until a person confirms it, and the person can take it back on the card', async () => {
    const { store, project, card, agent } = fixture();
    const first = card('Münzeinwurf'), next = card('Ausgabe');
    const model = async (_agent: unknown, _signal: unknown, _schema: unknown, _prompt: string, parse: (value: unknown) => unknown) => parse({
      groups: [{ name: 'Automat', reason: 'Ohne Münze keine Ausgabe', role: 'code', reviewer: 'qa', priority: 'high', items: [1, 2] }],
      links: [{ item: 2, after: 1 }], duplicates: [] });
    const codex = store.saveAgent({ ...agent, id: undefined, kind: 'codex', command: 'codex', name: 'Codex', role: 'coding' } as never);
    const service = new ProjectPlanningService(store, {} as never, undefined, model as never);
    try {
      const { digest } = await service.handle({ projectId: project.id, action: 'read' });
      let plan = await service.handle({ projectId: project.id, action: 'start', agentId: codex.id, confirmed: true, goal: 'Ordne die Karten', digest });
      while (plan.status === 'running') {
        await new Promise(resolve => setTimeout(resolve, 10));
        plan = await service.handle({ projectId: project.id, jobId: plan.jobId!, action: 'status' });
      }
      expect(plan.suggestions.find(item => item.id === next.id)?.after).toEqual([first.id]);
      expect(cardWaits(store, project.id)).toEqual({});
      expect(cardRunGate(store, next.id).dependencies).toEqual([]);

      const apply = { action: 'apply' as const, projectId: project.id, jobId: plan.jobId!, digest: plan.digest, reorder: false,
        edits: [{ id: next.id, priority: 'high' as const, after: [first.id] }] };
      await expect(service.handle({ ...apply, confirmed: false } as never)).rejects.toThrow();
      expect(cardWaits(store, project.id)).toEqual({});
      await service.handle({ ...apply, confirmed: true });
      expect(cardWaits(store, project.id)[next.id]).toMatchObject([{ cardId: first.id, source: 'manual', state: 'open' }]);
      changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: false });
      expect(cardWaits(store, project.id)).toEqual({});
    } finally { service.dispose(); }
  });
});
