import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { saveProjectLabel } from '../../src/main/project-labels';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { applyTeamWhiteboardMutation } from '../../src/main/team-whiteboard';
import { suggestTeamCardPlaces } from '../../src/main/team-whiteboard-card-suggestion';
import { whiteboardManager } from '../../src/main/team-whiteboard-manager';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } from '../../src/main/team-workspace';
import { createWhiteboardNode, createWhiteboardSection } from '../../src/main/whiteboard';
import { recipientChanged } from '../../src/shared/project-chat';
import { whiteboardManagerChanged } from '../../src/shared/team-whiteboard-ai';
import type { TeamCardPlacesInput } from '../../src/shared/whiteboard-card-places';

// The real launcher, reader and cleanup without a process. The agent is simulated.
const pipe = vi.hoisted(() => ({ start: vi.fn(), event: '' }));
vi.mock('../../src/main/cli', async original => ({ ...await original<object>(), resolveExecutable: () => '/trusted/bin/codex',
  resolveAgentLauncher: () => ({ executable: '/trusted/bin/codex', prefixArgs: [] }) }));
vi.mock('../../src/main/codex-pipe-process', () => ({ CodexPipeProcess: class {
  exit = (_result: { exitCode: number }) => {};
  started: Promise<void>;
  constructor(_command: string, args: string[], options: { stdin: string }) { this.started = Promise.resolve(pipe.start(args, options.stdin)); }
  onExit(callback: typeof this.exit) { this.exit = callback; }
  onDiagnostic() {}
  onData(callback: (chunk: string) => void) {
    void this.started.then(() => {
      callback('{"type":"thread.started"}\n{"type":"turn.started"}\n' + pipe.event + '\n{"type":"turn.completed"}\n');
      this.exit({ exitCode: 0 });
    });
  }
  kill() { this.exit({ exitCode: 1 }); }
} }));
afterEach(() => { pipe.start.mockReset(); pipe.event = ''; });

type Group = { place: string; title?: string | null; reason?: string; cards: string[] };
const answer = (...groups: Group[]) => { pipe.event = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message',
  text: JSON.stringify({ groups: groups.map(group => ({ title: null, reason: 'Gehört zusammen.', ...group })) }) } }); };
const prompt = () => pipe.start.mock.calls.at(-1)![1] as string;

/** Asks a silent team server again at once instead of after four seconds. Every other timer keeps its time, also the ones of the connection. */
function withoutTheWait() {
  const real = setTimeout, spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((done: () => void, ms?: number, ...rest: []) =>
    real(done, ms === 4_000 && new Error().stack!.includes('team-patience') ? 0 : ms, ...rest)) as typeof setTimeout);
  onTestFinished(() => spy.mockRestore());
}
/** The next read of the team reaches a server that restarts. */
function silentOnce(remote: TeamRemoteClient) {
  const real = remote.workspace;
  remote.workspace = async () => { remote.workspace = real; throw new Error('Coordinator request failed (HTTP 502).'); };
}

/** A host with a team, and the device of one member with an agent of its own. */
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-suggestion-'));
  const store = new StudioStore(join(root, 'host.sqlite')), device = new StudioStore(join(root, 'device.sqlite'));
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const invite = (role: 'editor' | 'viewer') => {
    const { member, credential } = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role, projectId).secret, role);
    return { memberId: member.id, credential };
  };
  const editor = invite('editor'), server = new TeamCoordinatorHttp(store), coordinatorUrl = await server.start();
  onTestFinished(async () => { await server.close(); store.close(); device.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const scope = { workspaceId: owner.workspaceId, projectId };
  const client = (who: { memberId: string; credential: string }) => new TeamRemoteClient({ get: async () => ({ ...scope, coordinatorUrl, ...who }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch);
  const agent = device.saveAgent({ name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  device.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'low' });
  const recipientKey = projectChatSettings(device).recipient!.key;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const card = (title: string, extra: object = {}) => store.createCard({ projectId, columnId, title, description: 'Geheime Beschreibung', ...extra }).id;
  const send = (operation: unknown, credential = owner.credential) => applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId: randomUUID() });
  const ask = (cardIds: string[], extra: Partial<TeamCardPlacesInput> = {}, who = editor, remote = client(who)) =>
    suggestTeamCardPlaces(remote, { ...scope, expectedMemberId: who.memberId, cardIds, wish: '', recipientKey, ...extra }, { store: device });
  return { store, device, projectId, owner, editor, invite, client, scope, card, send, ask, columnId };
}

describe('a suggestion for the shared Whiteboard', () => {
  it('asks the own agent of the member with titles, columns and labels, and offers only what a team can fill', async () => {
    const { store, projectId, card, send, ask, columnId } = await fixture();
    saveProjectLabel(store.db, { projectId, id: null, name: 'PDF-Ausgabe', color: 'blue', revision: null, shared: true });
    const [pay, login, late] = [card('Rechnung als PDF', { labels: ['PDF-Ausgabe', 'Nur für mich'] }), card('Anmeldung'), card('Mahnung')];
    store.db.prepare("UPDATE cards SET planning_area = 'Kasse' WHERE id = ?").run(pay);
    createWhiteboardSection(store, { projectId, title: 'Konto', x: -900, y: 0 });
    const column = send({ kind: 'create-column', title: 'Bezahlen', x: 0, y: 0 }).section!, shop = send({ kind: 'create-node', title: 'Shop', x: 600, y: 0, subBoard: true }).node!;
    send({ kind: 'create-node', title: 'Warenkorb', description: 'Auch geheim', x: 0, y: 0, sectionId: column.id });
    answer({ place: 'P1', cards: ['C1'], reason: ' Rund ums Bezahlen. ' }, { place: 'N1', title: 'Konto', cards: ['C2'] }, { place: 'P2', cards: ['C3'] });
    const reply = await ask([pay, login, late], { wish: 'Nach Themen der App' });
    // Nobody can put anything into an area of a team, so its name leads to a column of its own.
    expect(reply).toEqual({ asked: 3, withheld: 0, groups: [
      { place: { kind: 'section', id: column.id }, reason: 'Rund ums Bezahlen.', cardIds: [pay] },
      { place: { kind: 'new', title: 'Konto' }, reason: 'Gehört zusammen.', cardIds: [login] },
      { place: { kind: 'board', id: shop.id }, reason: 'Gehört zusammen.', cardIds: [late] }] });
    for (const sent of ['Rechnung als PDF', 'Kasse', 'PDF-Ausgabe', store.snapshot(projectId).columns.find(item => item.id === columnId)!.name, 'Warenkorb', 'Shop', 'Nach Themen der App']) expect(prompt()).toContain(sent);
    // Neither texts of the cards nor anything that names the team leaves the device.
    for (const kept of [/geheim/i, /Nur für mich/, /Konto/, /Beispielprojekt/, projectId, pay, column.id]) expect(prompt()).not.toMatch(kept);
    expect(pipe.start.mock.calls[0]![0]).toEqual(expect.arrayContaining(['--model', 'test-model', 'model_reasoning_effort="low"', '--sandbox', 'read-only']));
    expect(store.db.prepare('SELECT COUNT(*) FROM whiteboard_nodes').pluck().get()).toBe(2);
  });

  it('leaves out what the team did while the agent was thinking', async () => {
    const { store, projectId, card, send, ask } = await fixture();
    const [kept, placed, hidden, archived, homeless] = ['Bleibt', 'Liegt', 'Ausgeblendet', 'Archiv', 'Ohne Spalte'].map(title => card(title)) as [string, string, string, string, string];
    const column = send({ kind: 'create-column', title: 'Weg', x: 0, y: 0 }).section!;
    pipe.start.mockImplementationOnce(() => {
      send({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), cardId: placed, title: 'Liegt', x: 0, y: 400 }] });
      send({ kind: 'hide-cards', cardIds: [hidden], hidden: true });
      send({ kind: 'delete-column', id: column.id, expectedUpdatedAt: column.updatedAt });
      store.setCardArchived({ id: archived, archived: true });
    });
    answer({ place: 'N1', title: 'Konto', cards: ['C1', 'C3', 'C4'] }, { place: 'N2', title: 'Kasse', cards: ['C2'] }, { place: 'P1', cards: ['C5'] });
    expect(await ask([kept, placed, hidden, archived, homeless, kept])).toEqual({ asked: 5, withheld: 0, groups: [{ place: { kind: 'new', title: 'Konto' }, reason: 'Gehört zusammen.', cardIds: [kept] }] });
    expect(store.db.prepare('SELECT COUNT(*) FROM whiteboard_nodes WHERE project_id = ?').pluck().get(projectId)).toBe(1);
  });

  it('asks nobody without the rights, the account, the agent or the cards the person saw', async () => {
    const { projectId, owner, editor, client, invite, card, send, ask, device } = await fixture();
    const id = card('Rechnung'), done = card('Liegt'), viewer = invite('viewer');
    send({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), cardId: done, title: 'Liegt', x: 0, y: 0 }] });
    await expect(ask([id], {}, viewer)).rejects.toThrow('does not permit');
    await expect(ask([id], { expectedMemberId: owner.owner.id })).rejects.toThrow('hat sich geändert');
    await expect(ask([id], { recipientKey: 'f'.repeat(64) })).rejects.toThrow(recipientChanged);
    await expect(ask([id], { recipientKey: undefined })).rejects.toThrow(recipientChanged);
    for (const managerKey of ['f'.repeat(64), '']) await expect(ask([id], { managerKey })).rejects.toThrow(whiteboardManagerChanged);
    await expect(ask([done, randomUUID()])).rejects.toThrow('Keine der Karten wartet');
    for (const wrong of [{ cardIds: 'x' }, { cardIds: [1] }, { wish: 'x'.repeat(501) }, { wish: 1 }, { workspaceId: '../x' }, { projectId: 'x' }])
      await expect(ask([id], wrong as never), JSON.stringify(wrong)).rejects.toThrow(/Ungültig|Invalid/);
    // Only a hosted team can archive a project.
    const archived = client(editor), workspace = archived.workspace.bind(archived);
    archived.workspace = async (...input) => { const value = await workspace(...input); return { ...value, projects: value.projects.map(item => ({ ...item, archived: item.id === projectId })) }; };
    await expect(ask([id], {}, editor, archived)).rejects.toThrow('does not permit');
    device.saveAgent({ ...device.agent(device.workflowAgentSettings().agentId!), args: ['--yolo'] });
    await expect(ask([id], { recipientKey: projectChatSettings(device).recipient!.key })).rejects.toThrow('ohne eigene Startoptionen');
    expect(pipe.start).not.toHaveBeenCalled();
  });

  it('knows every card of a large board', async () => {
    const { store, card, ask, client, editor, scope } = await fixture();
    const ids = store.db.transaction(() => Array.from({ length: 260 }, (_, i) => card('Karte ' + i)))();
    const first = new Set((await client(editor).board(scope)).cards.map(item => item.id)), rest = ids.filter(id => !first.has(id));
    expect(rest).not.toEqual([]);
    answer({ place: 'N1', title: 'Konto', cards: ['C1'] });
    expect(await ask([rest[0]!])).toMatchObject({ asked: 1, groups: [{ cardIds: [rest[0]] }] });
  });

  it('withholds the answer from someone who left the project in the meantime', async () => {
    const { store, owner, editor, card, ask } = await fixture();
    const id = card('Rechnung');
    answer({ place: 'N1', title: 'Konto', cards: ['C1'] });
    pipe.start.mockImplementationOnce(() => { revokeTeamMember(store.db, owner.credential, editor.memberId); });
    await expect(ask([id])).rejects.toThrow();
    expect(pipe.start).toHaveBeenCalledOnce();
  });

  it('keeps a title that looks like a key on the device and stops an agent that wants to do more than answer', async () => {
    const { card, ask, client, editor } = await fixture();
    const key = card('Schlüssel'), id = card('Rechnung');
    answer({ place: 'N1', title: 'Konto', cards: ['C1'] });
    // A host hides such a title itself. This device does not rely on it.
    const open = client(editor), board = open.board.bind(open);
    open.board = async input => { const value = await board(input); return { ...value, cards: value.cards.map(item => item.id === key ? { ...item, title: '-----BEGIN ' + 'PRIVATE KEY-----' } : item) }; };
    expect(await ask([key, id], {}, editor, open)).toMatchObject({ asked: 1, withheld: 1, groups: [{ cardIds: [id] }] });
    expect(prompt()).not.toContain('PRIVATE KEY');
    pipe.event = '{"type":"item.started","item":{"type":"command_execution"}}';
    await expect(ask([id])).rejects.toThrow('Der Agent konnte');
    pipe.event = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{"groups":"none"}' } });
    await expect(ask([id])).rejects.toThrow('nicht lesbar');
  });

  it.each(['access', 'manager'] as const)('keeps a paid suggestion while the team server restarts right before the last look at the %s', async part => {
    withoutTheWait();
    const { store, owner, scope, client, card } = await fixture();
    const id = card('Rechnung'), agent = store.saveAgent({ kind: 'codex', name: 'Manager', model: 'own-model', enabled: true, command: 'codex', args: [] });
    saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: 'manager-model', effort: 'medium', initiative: 'balanced', expectedRevision: 0 });
    const who = { memberId: owner.owner.id, credential: owner.credential }, remote = client(who), other = client(who);
    const whiteboardProfiles = { store, remote: other, manager: { settings: vi.fn() } };
    const { manager } = await whiteboardManager(whiteboardProfiles, { ...scope, memberId: who.memberId });
    answer({ place: 'N1', title: 'Konto', cards: ['C1'] });
    pipe.start.mockImplementationOnce(() => { silentOnce(part === 'access' ? remote : other); });
    const reply = await suggestTeamCardPlaces(remote, { ...scope, expectedMemberId: who.memberId, cardIds: [id], wish: '', managerKey: manager!.key }, { store, whiteboardProfiles });
    expect(reply.groups).toHaveLength(1);
    expect(pipe.start).toHaveBeenCalledOnce();
  });

  it('asks the manager of the project where the person was shown it', async () => {
    const { store, owner, scope, client, card } = await fixture();
    const id = card('Rechnung'), agent = store.saveAgent({ kind: 'codex', name: 'Manager', model: 'own-model', enabled: true, command: 'codex', args: [] });
    saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: 'manager-model', effort: 'medium', initiative: 'balanced', expectedRevision: 0 });
    const who = { memberId: owner.owner.id, credential: owner.credential }, remote = client(who);
    const whiteboardProfiles = { store, remote, manager: { settings: vi.fn() } };
    const { manager } = await whiteboardManager(whiteboardProfiles, { ...scope, memberId: who.memberId });
    const input = { ...scope, expectedMemberId: who.memberId, cardIds: [id], wish: '', managerKey: manager!.key };
    answer({ place: 'N1', title: 'Konto', cards: ['C1'] });
    expect((await suggestTeamCardPlaces(remote, input, { store, whiteboardProfiles })).groups).toHaveLength(1);
    expect(pipe.start.mock.calls[0]![0]).toEqual(expect.arrayContaining(['--model', 'manager-model', 'model_reasoning_effort="medium"']));
    // Another manager since then is a question for another agent.
    pipe.start.mockImplementationOnce(() => { saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: 'other-model', effort: 'medium', initiative: 'balanced', expectedRevision: 1 }); });
    await expect(suggestTeamCardPlaces(remote, input, { store, whiteboardProfiles })).rejects.toThrow(whiteboardManagerChanged);
  });
});
