import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usualQueueColumns } from '../../src/shared/queue-route';
import { acceptTeamMemberInvite, createTeamCard, createTeamMemberInvite, createTeamWorkspace, moveTeamCard,
  setTeamCapabilityGrant, setTeamCardTitle } from '../../src/main/team-workspace';
import { board, closeBoards } from './queue-side-by-side-fixture';

afterEach(() => { closeBoards(); vi.useRealTimers(); });

const TIME = 60_000;
/** A shared project whose owner has switched the queue on. Two cards run, the rest waits in To Do. */
function shared(cards = 4) {
  const f = board({ cards, capacity: 2 });
  const owner = createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic team', projectId: f.project.id, ownerName: 'Owner' });
  const join = (role: 'admin' | 'editor') => acceptTeamMemberInvite(f.store.db, createTeamMemberInvite(f.store.db, owner.credential, owner.workspaceId, role).secret, role);
  const admin = join('admin'), editor = join('editor');
  setTeamCapabilityGrant(f.store.db, owner.credential, f.project.id, editor.member.id, 'manage_task', true);
  const { work, done } = usualQueueColumns(f.columns);
  const route = f.store.saveQueueRoute({ projectId: f.project.id, name: 'Automatik', workColumnId: work, doneColumnId: done, agentId: f.codex.id, model: null, effort: null });
  f.start({ templateWorkflowId: route.id });
  const columnId = (name: string) => f.columns.find(item => item.name === name)!.id;
  const revision = (title: string) => f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.id(title)) as number;
  return { ...f, f, owner, admin, editor, columnId, revision,
    move: (who: { credential: string }, title: string, name: string) => {
      const result = moveTeamCard(f.store, { credential: who.credential, projectId: f.project.id, cardId: f.id(title), columnId: columnId(name), expectedRevision: revision(title), mutationId: randomUUID() });
      f.queue.onBoardChanged(f.project.id);
      return result;
    },
    create: (who: { credential: string }, title: string, name: string) => {
      const result = createTeamCard(f.store, { credential: who.credential, projectId: f.project.id, columnId: columnId(name), title, mutationId: randomUUID() });
      f.queue.onBoardChanged(f.project.id);
      return result;
    },
    rename: (who: { credential: string }, title: string, next: string) => setTeamCardTitle(f.store, { credential: who.credential, projectId: f.project.id, cardId: f.id(title), title: next, expectedRevision: revision(title), mutationId: randomUUID() }) };
}

describe('the shared board while the queue runs', () => {
  it('lets a member move a card that nobody works on, and keeps the running ones where they are', () => {
    const t = shared();
    expect(t.f.running()).toEqual(['Karte 1', 'Karte 2']);
    t.move(t.editor, 'Karte 4', 'Planning');
    expect(t.f.column('Karte 4')).toBe('Planning');
    expect(() => t.move(t.owner, 'Karte 1', 'Done')).toThrow('Team card is active');
    expect(t.f.column('Karte 1')).toBe('Executing');
    expect(t.f.now().state).toBe('running');
  }, TIME);

  it('accepts a finished card by moving it on, and keeps it locked where the agent got stuck without the queue', async () => {
    const t = shared();
    await t.f.succeed('Karte 1');
    expect(t.f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'manual' });
    t.move(t.editor, 'Karte 1', 'Done');
    expect(t.f.flowOf('Karte 1')!.state).toBe('done');
    await t.f.fail('Karte 2');
    expect(t.f.flowOf('Karte 2')!.queueHold).toBeDefined();
    t.move(t.owner, 'Karte 2', 'Planning');
    expect(t.f.column('Karte 2')).toBe('Planning');
  }, TIME);

  it('puts cards into To Do only for somebody who may start agents, because the queue takes them from there', async () => {
    const t = shared(3);
    t.move(t.editor, 'Karte 3', 'Planning');
    expect(() => t.move(t.editor, 'Karte 3', 'To Do')).toThrow('not permitted');
    expect(t.f.column('Karte 3')).toBe('Planning');
    await t.f.succeed('Karte 1');
    expect(t.f.running()).toEqual(['Karte 2']);
    t.move(t.admin, 'Karte 3', 'To Do');
    expect(t.f.running()).toEqual(['Karte 2', 'Karte 3']);
  }, TIME);

  it('takes a new card of the owner right away and leaves other columns alone', async () => {
    const t = shared(2);
    await t.f.succeed('Karte 1');
    t.create(t.admin, 'Idee', 'Planning');
    expect(t.f.running()).toEqual(['Karte 2']);
    t.create(t.owner, 'Eilig', 'To Do');
    expect(t.f.running()).toEqual(['Karte 2', 'Eilig']);
  }, TIME);

  it('renames a waiting card, not one in work', async () => {
    const t = shared();
    t.rename(t.owner, 'Karte 4', 'Steg bauen');
    expect(t.f.column('Steg bauen')).toBe('To Do');
    expect(() => t.rename(t.owner, 'Karte 1', 'Anders')).toThrow('Team card is active');
    await t.f.succeed('Karte 1');
    t.rename(t.owner, 'Karte 1', 'Anders');
    expect(t.f.column('Anders')).toBe('Review');
  }, TIME);
});
