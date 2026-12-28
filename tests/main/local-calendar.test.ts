import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { localCalendar } from '../../src/main/local-calendar';
import { cardLinks } from '../../src/main/card-links';
import { snapshotTeamPlan } from '../../src/main/team-plan-snapshot';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-private-event-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const create = { action: 'save' as const, projectId, title: 'Private appointment', agenda: 'Synthetic private details',
    cardId: null, location: 'Local only', eventId: null, expectedRevision: 0, mutationId: randomUUID(),
    startsAt: '2026-10-25T00:30:00.000Z', endsAt: '2026-10-25T01:30:00.000Z', timeZone: 'Europe/Berlin' };
  const submit = (request: Parameters<typeof localCalendar>[1]) => localCalendar(store, request);
  const read = () => submit({ action: 'read', projectId });
  return { root, projectId, create, submit, read, store, restart() { store.close(); store = new StudioStore(file); } };
}

it('keeps private appointments without cards across restart, including both occurrences of a repeated hour', () => {
  const { projectId, create, submit, read, restart, store } = fixture();
  expect(read().events).toEqual([]);
  const saved = submit(create).events[0]!;
  expect(saved).toMatchObject({ title: create.title, startsAt: create.startsAt, endsAt: create.endsAt,
    timeZone: create.timeZone, location: create.location, cardId: null, revision: 1 });
  expect(store.snapshot(projectId).cards).toEqual([]);
  expect(JSON.stringify(store.exportProjectPackage(projectId))).not.toContain(create.title);
  restart();
  expect(read().events).toEqual([saved]);
  expect(submit(create)).toEqual({ projectId, events: [saved], repeated: true });
  expect(() => submit({ ...create, title: 'Altered' })).toThrow(/changed/);
  const edit = { ...create, mutationId: randomUUID(), expectedRevision: saved.revision, eventId: saved.id,
    startsAt: '2026-10-25T01:00:00.000Z' };
  const moved = submit(edit).events[0]!;
  expect(moved).toMatchObject({ id: saved.id, revision: 2, startsAt: edit.startsAt });
  expect(() => submit({ ...edit, mutationId: randomUUID() })).toThrow(/changed/);
  expect(submit(create).events).toEqual([moved]);
  const cancel = { action: 'cancel' as const, projectId, eventId: moved.id, mutationId: randomUUID(), expectedRevision: moved.revision };
  expect(() => submit({ ...cancel, expectedRevision: 1 })).toThrow(/changed/);
  expect(submit(cancel).events).toEqual([]);
  restart();
  expect(submit(cancel)).toMatchObject({ repeated: true, events: [] });
  expect(submit(create).events).toEqual([]);
  expect(() => submit({ ...edit, mutationId: randomUUID(), expectedRevision: 2 })).toThrow(/changed/);
});

it('rejects invalid data, foreign cards and sharing fields and never returns appointments from another project', () => {
  const { root, store, projectId, create, submit } = fixture();
  const path = join(root, 'other');
  mkdirSync(path);
  const other = store.createProject({ name: 'Other', path }).id;
  expect(() => submit({ action: 'read', projectId: randomUUID() })).toThrow(/unavailable/);
  const card = (id: string) => store.createCard({ title: 'Optional', projectId: id, columnId: store.snapshot(id).columns[0]!.id });
  for (const patch of [{ title: ' ' }, { title: 'x'.repeat(161) }, { timeZone: 'Moon' }, { endsAt: create.startsAt },
    { startsAt: '2026-02-31T12:00:00.000Z' }, { endsAt: '2026-10-26T01:31:00.000Z' }, { participantIds: [] },
    { workspaceId: randomUUID() }, { managerLeadMinutes: 5 }, { cardId: card(other).id }])
    expect(() => submit({ ...create, ...patch })).toThrow();
  const own = card(projectId);
  const sharedBefore = cardLinks(store.db, projectId, own.id);
  const transferBefore = snapshotTeamPlan(store, projectId);
  expect(submit({ ...create, cardId: own.id }).events[0]!.cardId).toBe(own.id);
  expect(cardLinks(store.db, projectId, own.id, true).other).toBe(true);
  expect(cardLinks(store.db, projectId, own.id)).toEqual(sharedBefore);
  expect(snapshotTeamPlan(store, projectId)).toEqual(transferBefore);
  expect(submit({ action: 'read', projectId: other }).events).toEqual([]);
  expect(() => submit({ ...create, projectId: other })).toThrow(/changed/);
});

it('denies both reads and writes once the private project is transferring or belongs to a team', () => {
  const { store, projectId, create, read, submit } = fixture();
  submit(create);
  store.db.exec('CREATE TABLE project_team_transfers (project_id TEXT)');
  store.db.prepare('INSERT INTO project_team_transfers VALUES (?)').run(projectId);
  expect(read).toThrow(/unavailable/);
  expect(() => submit(create)).toThrow(/unavailable/);
  store.db.prepare('DELETE FROM project_team_transfers').run();
  createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
  expect(read).toThrow(/unavailable/);
  expect(() => submit(create)).toThrow(/unavailable/);
  expect(store.db.prepare('SELECT * FROM team_calendar_events').all()).toEqual([]);
});
