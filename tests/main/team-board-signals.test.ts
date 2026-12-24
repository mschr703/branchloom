import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TeamCoordinatorHttp, TeamCoordinatorLiveState } from '../../src/main/team-coordinator-http';
import { StudioStore } from '../../src/main/store';
import { addTeamProject, claimTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';

let root: string;
let store: StudioStore;
let live: TeamCoordinatorLiveState;
let coordinator: TeamCoordinatorHttp;
let base: string;
let projectId: string;
let columns: Array<{ id: string }>;
let cardId: string;
let owner: ReturnType<typeof createTeamWorkspace>;
let colleague: { id: string; credential: string };
const open: AbortController[] = [];

function enter(name: string, role: 'viewer' | 'editor' | 'developer') {
  const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role);
  const credential = randomBytes(32).toString('base64url');
  const member = claimTeamMemberInvite(store.db, { inviteSecret: invite.secret, displayName: name,
    credential, requestId: randomUUID() });
  return { id: member.id, credential };
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-board-signal-'));
  store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic team', path: root });
  projectId = project.id;
  columns = store.snapshot(projectId).columns;
  cardId = store.createCard({ projectId, columnId: columns[0]!.id, title: 'Pour a drink', description: 'One coin' }).id;
  owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  colleague = enter('Colleague', 'editor');
  live = new TeamCoordinatorLiveState();
  coordinator = new TeamCoordinatorHttp(store, undefined, Date.now, live);
  base = await coordinator.start();
});

afterEach(async () => {
  for (const controller of open.splice(0)) controller.abort();
  await coordinator.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function send(path: string, credential: string, body: unknown, at = base) {
  return fetch(`${at}/v1/projects/${projectId}${path}`, { method: 'POST',
    headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function move(card: string, columnId: string, expectedRevision: number, at = base) {
  return send(`/cards/${card}/column`, owner.credential, { mutationId: randomUUID(), columnId, expectedRevision }, at);
}

async function connect(credential: string, project = projectId, at = base) {
  const controller = new AbortController();
  open.push(controller);
  return { controller, response: await fetch(`${at}/v1/projects/${project}/board/events`,
    { headers: { Authorization: `Bearer ${credential}` }, signal: controller.signal }) };
}

/** Collects every frame with its arrival time, so a test can also prove that nothing came. */
async function watch(credential: string, project = projectId, at = base) {
  const { controller, response } = await connect(credential, project, at);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const frames: Array<{ name: string; data: string; at: number }> = [];
  const state = { ended: false };
  const reader = response.body!.getReader();
  void (async () => {
    let text = '';
    const decoder = new TextDecoder();
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        text += decoder.decode(item.value, { stream: true });
        for (let end = text.indexOf('\n\n'); end >= 0; end = text.indexOf('\n\n')) {
          const frame = text.slice(0, end);
          text = text.slice(end + 2);
          const name = /^event: (.+)$/m.exec(frame)?.[1];
          if (name) frames.push({ name, data: /^data: (.*)$/m.exec(frame)?.[1] ?? '', at: Date.now() });
        }
      }
    } catch { /* Aborted by the test. */ }
    state.ended = true;
  })();
  await until(() => frames.some((frame) => frame.name === 'ready'));
  return { controller, frames, state, changes: () => frames.filter((frame) => frame.name === 'board') };
}

async function until(done: () => boolean, ms = 2_000) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error('Nothing arrived in time.');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it('tells an open board about a moved card right away and sends no content', async () => {
  const board = await watch(colleague.credential);
  const before = Date.now();
  expect((await move(cardId, columns[1]!.id, 0)).status).toBe(200);
  await until(() => board.changes().length > 0, 1_000);
  expect(board.changes()[0]!.at - before).toBeLessThan(1_000);
  expect(board.frames.map((frame) => frame.data)).toEqual(['{}', '{}']);
});

it('reports a new card, a renamed column and a change made on the host itself', async () => {
  const board = await watch(colleague.credential);
  expect((await send('/cards', owner.credential, { mutationId: randomUUID(), columnId: columns[0]!.id, title: 'Return change' })).status).toBe(200);
  await until(() => board.changes().length === 1, 1_000);
  await pause(600);
  store.db.prepare('UPDATE columns SET name = ? WHERE id = ?').run('Machine', columns[1]!.id);
  await until(() => board.changes().length === 2, 1_000);
  await pause(600);
  store.moveCard({ id: cardId, columnId: columns[1]!.id });
  await until(() => board.changes().length === 3, 1_000);
});

it('tells an open idea page about shared ideas right away', async () => {
  const board = await watch(colleague.credential);
  const add = store.db.prepare('INSERT INTO team_trello_ideas (id, project_id, source_id, title, description, actor_id, created_at) VALUES (?,?,?,?,?,?,?)');
  const id = randomUUID(), at = '2026-12-24T10:00:00.000Z', actor = store.db.prepare('SELECT id FROM team_members').pluck().get();
  const steps = [() => add.run(id, projectId, 'a'.repeat(24), 'Longer opening hours', '', actor, at),
    () => store.db.prepare('UPDATE team_trello_ideas SET position = 1 WHERE id = ?').run(id),
    () => store.db.prepare('DELETE FROM team_trello_ideas WHERE id = ?').run(id)];
  for (const [index, step] of steps.entries()) {
    const before = Date.now();
    step();
    await until(() => board.changes().length === index + 1, 1_000);
    expect(board.changes()[index]!.at - before).toBeLessThan(1_000);
    await pause(600);
  }
});

it('keeps another project quiet until its regular check', async () => {
  const other = store.createProject({ name: 'Second project', path: mkdtempSync(join(root, 'second-')) });
  addTeamProject(store.db, owner.credential, other.id);
  const board = await watch(owner.credential, other.id);
  expect((await move(cardId, columns[1]!.id, 0)).status).toBe(200);
  await pause(800);
  expect(board.changes()).toEqual([]);
});

it('reports every other stored change with the regular check, at most three seconds later', async () => {
  const board = await watch(colleague.credential);
  await pause(50);
  store.db.prepare('UPDATE projects SET name = ? WHERE id = ?').run('Drinks', projectId);
  await until(() => board.changes().length === 1, 3_500);
  // Nothing new was stored, so the next checks stay silent and only keep the connection open.
  await pause(3_500);
  expect(board.changes()).toHaveLength(1);
  expect(board.state.ended).toBe(false);
}, 20_000);

it('combines a burst of moves instead of asking every viewer to reload each time', async () => {
  const cards = Array.from({ length: 30 }, (_, index) => store.createCard({ projectId, columnId: columns[0]!.id,
    title: `Synthetic ${index}`, description: '' }).id);
  await pause(20);
  const board = await watch(colleague.credential);
  const started = Date.now();
  for (const id of cards) store.moveCard({ id, columnId: columns[1]!.id });
  await until(() => board.changes().length > 0, 1_000);
  await pause(1_200);
  expect(board.changes().length).toBeLessThanOrEqual(2);
  expect(board.changes()[0]!.at - started).toBeLessThan(1_000);
});

it('sends the last change of a burst too', async () => {
  const board = await watch(colleague.credential);
  store.moveCard({ id: cardId, columnId: columns[1]!.id });
  await until(() => board.changes().length === 1, 1_000);
  store.moveCard({ id: cardId, columnId: columns[2]!.id });
  const last = Date.now();
  await until(() => board.changes().length === 2, 1_500);
  expect(board.changes()[1]!.at).toBeGreaterThanOrEqual(last);
});

it('shows a started run right away and leaves repeated run reports to the regular check', async () => {
  const run = randomUUID();
  const now = new Date().toISOString();
  const board = await watch(colleague.credential);
  store.db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id,
    card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', '', '', 'dispatching', ?, ?, ?)`)
    .run(run, owner.workspaceId, projectId, cardId, owner.owner.id, randomUUID(), randomUUID(), now, now, now);
  await until(() => board.changes().length === 1, 1_000);
  await pause(600);
  store.db.prepare("UPDATE team_member_runs SET state = 'running' WHERE id = ?").run(run);
  await until(() => board.changes().length === 2, 1_000);
  await pause(100);
  store.db.prepare("UPDATE team_member_runs SET state = 'running', updated_at = ? WHERE id = ?").run('later', run);
  await pause(700);
  expect(board.changes()).toHaveLength(2);
  await until(() => board.changes().length === 3, 3_500);
}, 20_000);

it('never disturbs the write itself', async () => {
  const board = await watch(colleague.credential);
  expect(() => store.db.transaction(() => {
    store.moveCard({ id: cardId, columnId: columns[1]!.id });
    throw new Error('Synthetic stop');
  })()).toThrow('Synthetic stop');
  expect(store.card(cardId).columnId).toBe(columns[0]!.id);
  board.controller.abort();
  await until(() => board.state.ended);
  await pause(50);
  // Nobody is connected any more, and the stored change still goes through.
  store.moveCard({ id: cardId, columnId: columns[1]!.id });
  expect(store.card(cardId).columnId).toBe(columns[1]!.id);
  const next = await watch(colleague.credential);
  store.moveCard({ id: cardId, columnId: columns[0]!.id });
  await until(() => next.changes().length > 0, 1_000);
});

it('reaches boards on both addresses of one host and closes only its own', async () => {
  const second = new TeamCoordinatorHttp(store, undefined, Date.now, live);
  const secondBase = await second.start();
  try {
    const first = await watch(owner.credential);
    const other = await watch(colleague.credential, projectId, secondBase);
    expect((await move(cardId, columns[1]!.id, 0)).status).toBe(200);
    await until(() => first.changes().length > 0 && other.changes().length > 0, 1_000);
    await second.close();
    await until(() => other.state.ended);
    expect(first.state.ended).toBe(false);
    await pause(600);
    const count = first.changes().length;
    store.moveCard({ id: cardId, columnId: columns[0]!.id });
    await until(() => first.changes().length > count, 1_000);
  } finally { await second.close(); }
});

it('ends the connection of a member whose access was withdrawn', async () => {
  const board = await watch(colleague.credential);
  expect((await fetch(`${base}/v1/workspace/members/${colleague.id}/revoke`, { method: 'POST',
    headers: { Authorization: `Bearer ${owner.credential}` } })).status).toBe(200);
  await until(() => board.state.ended, 3_500);
  const again = await connect(colleague.credential);
  expect(again.response.status).toBe(401);
  // The change itself still works after a viewer was dropped.
  expect((await move(cardId, columns[1]!.id, 0)).status).toBe(200);
}, 20_000);

it('refuses an unknown project, a missing key and more connections than one person needs', async () => {
  expect((await connect(owner.credential, randomUUID())).response.status).not.toBe(200);
  expect((await fetch(`${base}/v1/projects/${projectId}/board/events`)).status).toBe(401);
  for (let index = 0; index < 10; index += 1) expect((await connect(colleague.credential)).response.status).toBe(200);
  expect((await connect(colleague.credential)).response.status).toBe(429);
  expect((await connect(owner.credential)).response.status).toBe(200);
  open[1]!.abort();
  open[2]!.abort();
  await pause(100);
  expect((await connect(colleague.credential)).response.status).toBe(200);
});

it('serves many people at once and ends every connection when the host stops', async () => {
  const people = Array.from({ length: 12 }, (_, index) => enter(`Person ${index}`, 'viewer'));
  const boards = await Promise.all(people.flatMap((person) => [watch(person.credential), watch(person.credential)]));
  const before = Date.now();
  expect((await move(cardId, columns[1]!.id, 0)).status).toBe(200);
  await until(() => boards.every((board) => board.changes().length > 0), 1_000);
  expect(Date.now() - before).toBeLessThan(1_000);
  await coordinator.close();
  await until(() => boards.every((board) => board.state.ended));
}, 20_000);
