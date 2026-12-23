import { randomUUID } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamBoardWatches, readBoardStream } from '../../src/main/team-board-watch';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { createTeamWorkspace, revokeTeamMember, createTeamMemberInvite, claimTeamMemberInvite } from '../../src/main/team-workspace';
import type { TeamBoardWatchEvent } from '../../src/shared/team-board-watch';

const cleanup: Array<() => unknown> = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

async function until(done: () => boolean, ms = 2_000) {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) throw new Error('Nothing happened in time.');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function team() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-board-watch-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic team', path: root });
  const columns = store.snapshot(project.id).columns;
  const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Pour a drink', description: '' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
  cleanup.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  return { store, project, columns, card, owner };
}

function watches(coordinatorUrl: string, credential: string, retry = { lost: 40, refused: 5_000 }) {
  const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, credential }) } as never, {} as never);
  const events: TeamBoardWatchEvent[] = [];
  const boards = new TeamBoardWatches((input, onEvent, signal) => client.streamBoard(input, onEvent, signal),
    (event) => events.push(event), retry);
  cleanup.push(() => boards.stopAll());
  return { boards, events, types: () => events.map((event) => event.type) };
}

/** A small stand-in for servers and proxies that behave differently from the current coordinator. */
async function server(answer: (response: ServerResponse, count: number) => void) {
  let count = 0;
  const http: Server = createServer((_request, response) => answer(response, ++count));
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => { http.closeAllConnections(); http.close(); });
  return { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, count: () => count };
}
const stream = (response: ServerResponse) => response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });

it('reports the connection and each change to the window that asked for it', async () => {
  const { store, project, columns, card, owner } = team();
  const coordinator = new TeamCoordinatorHttp(store);
  cleanup.push(() => coordinator.close());
  const { boards, events, types } = watches(await coordinator.start(), owner.credential);
  const watchId = randomUUID();
  boards.start({ watchId, workspaceId: owner.workspaceId, projectId: project.id });
  await until(() => types().includes('connected'));
  store.moveCard({ id: card.id, columnId: columns[1]!.id });
  await until(() => types().includes('changed'), 1_000);
  expect(events).toEqual([{ watchId, type: 'connected' }, { watchId, type: 'changed' }]);
  boards.stop(watchId);
  store.moveCard({ id: card.id, columnId: columns[0]!.id });
  await pause(700);
  expect(types()).toEqual(['connected', 'changed']);
});

it('says once that the connection is gone and connects again after the host restarted', async () => {
  const { store, project, columns, card, owner } = team();
  let coordinator = new TeamCoordinatorHttp(store);
  const url = await coordinator.start();
  cleanup.push(() => coordinator.close());
  const { boards, types } = watches(url, owner.credential);
  boards.start({ watchId: randomUUID(), workspaceId: owner.workspaceId, projectId: project.id });
  await until(() => types().includes('connected'));
  await coordinator.close();
  await until(() => types().includes('disconnected'));
  await pause(250);
  expect(types()).toEqual(['connected', 'disconnected']);
  coordinator = new TeamCoordinatorHttp(store);
  await coordinator.start(Number(new URL(url).port));
  await until(() => types().length === 3);
  store.moveCard({ id: card.id, columnId: columns[1]!.id });
  await until(() => types().length === 4, 1_000);
  expect(types()).toEqual(['connected', 'disconnected', 'connected', 'changed']);
});

it('leaves an older host without this connection alone instead of asking again and again', async () => {
  const old = await server((response) => { response.writeHead(404, { 'Content-Type': 'application/json' }); response.end('{"error":"Route is unavailable"}'); });
  const { boards, types } = watches(old.url, 'a'.repeat(43));
  boards.start({ watchId: randomUUID(), workspaceId: randomUUID(), projectId: randomUUID() });
  await until(() => old.count() === 1);
  await pause(300);
  expect(old.count()).toBe(1);
  expect(types()).toEqual(['disconnected']);
});

it('finds the connection later when an older host was updated meanwhile', async () => {
  const updated = await server((response, count) => {
    if (count === 1) { response.writeHead(404); response.end(); return; }
    stream(response).write('event: ready\ndata: {}\n\n');
  });
  const { boards, types } = watches(updated.url, 'a'.repeat(43), { lost: 5_000, refused: 60 });
  boards.start({ watchId: randomUUID(), workspaceId: randomUUID(), projectId: randomUUID() });
  await until(() => types().includes('connected'));
  expect(types()).toEqual(['disconnected', 'connected']);
});

it('stops hurrying after access was withdrawn', async () => {
  const { store, project, owner } = team();
  const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor');
  const credential = 'b'.repeat(43);
  const member = claimTeamMemberInvite(store.db, { inviteSecret: invite.secret, displayName: 'Colleague', credential, requestId: randomUUID() });
  const coordinator = new TeamCoordinatorHttp(store);
  cleanup.push(() => coordinator.close());
  const url = await coordinator.start();
  let requests = 0;
  const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: url, credential }) } as never, {} as never,
    (...input: Parameters<typeof fetch>) => { requests += 1; return fetch(...input); });
  const types: string[] = [];
  const boards = new TeamBoardWatches((input, onEvent, signal) => client.streamBoard(input, onEvent, signal),
    (event) => types.push(event.type), { lost: 40, refused: 5_000 });
  cleanup.push(() => boards.stopAll());
  boards.start({ watchId: randomUUID(), workspaceId: owner.workspaceId, projectId: project.id });
  await until(() => types.includes('connected'));
  revokeTeamMember(store.db, owner.credential, member.id);
  await until(() => types.includes('disconnected'), 3_500);
  await pause(400);
  // One request opened the stream, one learned about the withdrawal.
  expect(requests).toBe(2);
  expect(types.at(-1)).toBe('disconnected');
}, 20_000);

it('does not call a connection live while a proxy holds back its first line', async () => {
  const silent = await server((response) => { stream(response).flushHeaders(); });
  const seen: string[] = [];
  const started = Date.now();
  await expect(readBoardStream((signal) => fetch(silent.url, { signal }), (event) => seen.push(event),
    new AbortController().signal, 150)).rejects.toThrow('Coordinator board stream closed.');
  expect(seen).toEqual([]);
  expect(Date.now() - started).toBeLessThan(1_000);
});

it('gives up a connection that went silent and keeps one that still sends its regular line', async () => {
  let lively: NodeJS.Timeout | undefined;
  const mixed = await server((response, count) => {
    stream(response).write('event: ready\ndata: {}\n\n');
    if (count === 1) lively = setInterval(() => response.write(': open\n\n'), 50);
  });
  cleanup.push(() => clearInterval(lively));
  const stop = new AbortController();
  let ended = false;
  const kept = readBoardStream((signal) => fetch(mixed.url, { signal }), () => undefined, stop.signal, 200).then(() => { ended = true; });
  await pause(600);
  expect(ended).toBe(false);
  await expect(readBoardStream((signal) => fetch(mixed.url, { signal }), () => undefined,
    new AbortController().signal, 200)).rejects.toThrow('Coordinator board stream closed.');
  stop.abort();
  await kept;
});

it('refuses an endless line and a page that is not an event stream', async () => {
  const wrong = await server((response, count) => {
    if (count === 1) { stream(response).write('x'.repeat(40_000)); return; }
    response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<p>Sign in</p>');
  });
  const read = () => readBoardStream((signal) => fetch(wrong.url, { signal }), () => undefined, new AbortController().signal);
  await expect(read()).rejects.toThrow('Coordinator board stream closed.');
  await expect(read()).rejects.toThrow('Coordinator refused the board stream.');
});

it('accepts only valid, single and limited watches and ends all of them together', async () => {
  const quiet = await server((response) => { stream(response).write('event: ready\ndata: {}\n\n'); });
  const { boards, types } = watches(quiet.url, 'a'.repeat(43));
  const input = () => ({ watchId: randomUUID(), workspaceId: randomUUID(), projectId: randomUUID() });
  expect(() => boards.start({ ...input(), watchId: 'x' })).toThrow('Invalid team board watch.');
  expect(() => boards.start(null as never)).toThrow('Invalid team board watch.');
  const first = input();
  boards.start(first);
  expect(() => boards.start(first)).toThrow('Invalid team board watch.');
  for (let index = 1; index < 20; index += 1) boards.start(input());
  expect(() => boards.start(input())).toThrow('Invalid team board watch.');
  await until(() => types().length === 20);
  boards.stopAll();
  boards.start(first);
  await until(() => types().length === 21);
  expect(new Set(types())).toEqual(new Set(['connected']));
});
