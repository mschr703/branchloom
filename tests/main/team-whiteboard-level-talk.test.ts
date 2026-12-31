import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { discussTeamWhiteboardLevel } from '../../src/main/team-whiteboard-level-talk';
import { whiteboardManager } from '../../src/main/team-whiteboard-manager';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } from '../../src/main/team-workspace';
import { createWhiteboardNode, createWhiteboardSection } from '../../src/main/whiteboard';
import { answerTime } from '../../src/shared/device-manager';
import { recipientChanged } from '../../src/shared/project-chat';
import { whiteboardManagerChanged } from '../../src/shared/team-whiteboard-ai';
import type { TeamWhiteboardTalkInput } from '../../src/shared/whiteboard-talk';

// The real launcher, reader and cleanup without a process. The agent is simulated.
type Row = { id: string; title: string; text?: string; whiteboard?: true; draft?: true; card?: string };
type Seen = { canvas: { boxes: Row[]; areas: Row[] }; inner: Array<{ title: string; boxes: Row[] }> };
const pipe = vi.hoisted(() => ({ start: vi.fn(), reply: (_prompt: string): object => ({}) }));
vi.mock('../../src/main/cli', async original => ({ ...await original<object>(), resolveExecutable: () => '/trusted/bin/codex',
  resolveAgentLauncher: () => ({ executable: '/trusted/bin/codex', prefixArgs: [] }) }));
vi.mock('../../src/main/codex-pipe-process', () => ({ CodexPipeProcess: class {
  exit = (_result: { exitCode: number }) => {};
  started: Promise<void>;
  constructor(_command: string, args: string[], private readonly options: { stdin: string }) { this.started = Promise.resolve(pipe.start(args, options.stdin)); }
  onExit(callback: typeof this.exit) { this.exit = callback; }
  onDiagnostic() {}
  onData(callback: (chunk: string) => void) {
    void this.started.then(() => {
      callback('{"type":"thread.started"}\n{"type":"turn.started"}\n' + JSON.stringify({ type: 'item.completed', item: { type: 'agent_message',
        text: JSON.stringify(pipe.reply(this.options.stdin)) } }) + '\n{"type":"turn.completed"}\n');
      this.exit({ exitCode: 0 });
    });
  }
  kill() { this.exit({ exitCode: 1 }); }
} }));
afterEach(() => { pipe.start.mockReset(); pipe.reply = () => ({}); });

const line = (prompt: string, name: string) => JSON.parse(prompt.split('\n').find(item => item.startsWith(name + ': '))!.slice(name.length + 2)) as unknown;
const seenIn = (prompt: string) => ({ canvas: line(prompt, 'canvas'), inner: line(prompt, 'inner') }) as Seen;
const answer = (reply: object | ((seen: Seen) => object) = {}) => { pipe.reply = prompt => ({ answer: 'Es fehlt die Kasse.', cited: [], sources: [], ...(prompt.includes('`changes`') && { changes: [] }),
  ...(typeof reply === 'function' ? reply(seenIn(prompt)) : reply) }); };
const prompt = () => pipe.start.mock.calls.at(-1)![1] as string;
const edit = (action: string, extra: object) => ({ action, box: null, title: null, text: null, shape: null, in: null, x: null, y: null, from: null, to: null, label: null, ...extra });
const named = (rows: Row[], title: string) => rows.find(row => row.title === title)!.id;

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
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-talk-'));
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
  const send = (operation: unknown, credential = editor.credential) => applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId: randomUUID() });
  const add = (title: string, extra: object = {}) => send({ kind: 'create-node', title, x: 0, y: 0, ...extra }).node!;
  const board = () => readTeamWhiteboard(store, { projectId, credential: owner.credential, levels: true });
  const ask = (extra: Partial<TeamWhiteboardTalkInput> = {}, who = editor, remote = client(who)) =>
    discussTeamWhiteboardLevel(remote, { ...scope, expectedMemberId: who.memberId, boardId: null, question: 'Was fehlt hier?', recipientKey, ...extra }, { store: device });
  return { store, projectId, owner, editor, invite, client, scope, send, add, board, ask };
}

describe('talking about the shared whiteboard', () => {
  it('supplies the open whiteboard with everything inside, but no local file and nothing that names the team', async () => {
    const { store, projectId, scope, send, add, ask } = await fixture();
    const shop = add('Shop', { x: 600, subBoard: true }), pay = add('Bezahlen', { boardId: shop.id, description: 'Mit Karte' });
    const columnId = store.snapshot(projectId).columns[0]!.id, card = store.createCard({ projectId, columnId, title: 'Rechnung als PDF', description: 'Geheime Beschreibung' });
    send({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), cardId: card.id, title: card.title, x: 0, y: 300 }] });
    writeFileSync(join(store.project(projectId).path, 'geheim.pdf'), 'x');
    createWhiteboardNode(store, { projectId, title: 'Vertrag', x: 0, y: 600, reference: { kind: 'file', path: 'geheim.pdf' } });
    createWhiteboardSection(store, { projectId, title: 'Später', x: -900, y: 0 });
    answer(({ inner }) => ({ cited: [named(inner[0]!.boxes, 'Bezahlen')] }));
    expect(await ask()).toEqual({ answer: 'Es fehlt die Kasse.', cited: [{ id: pay.id, title: 'Bezahlen' }], sources: [], proposal: [], withheld: 1, left: 0 });
    const { canvas, inner } = seenIn(prompt());
    expect(canvas.boxes).toMatchObject([{ title: 'Shop', whiteboard: true }, { title: 'Rechnung als PDF', card: store.snapshot(projectId).columns[0]!.name }]);
    expect(inner).toMatchObject([{ title: 'Shop', boxes: [{ title: 'Bezahlen', text: 'Mit Karte', draft: true }] }]);
    // Nobody can put anything into an area of a team, so it has no name to use.
    expect(canvas.areas).toMatchObject([{ title: 'Später' }]);
    expect(canvas.areas[0]).not.toHaveProperty('id');
    for (const kept of [/geheim/i, /Vertrag/, /Local attachment/, /Beispielprojekt/, projectId, scope.workspaceId, shop.id, pay.id, card.id]) expect(prompt()).not.toMatch(kept);
    expect(pipe.start.mock.calls[0]![0]).toEqual(expect.arrayContaining(['--model', 'test-model', 'model_reasoning_effort="low"', '--sandbox', 'read-only']));
  });

  it('sends only open cards with safe column names when planning', async () => {
    const { store, projectId, ask } = await fixture();
    const key = 'sk-' + 'a'.repeat(24), columnId = store.snapshot(projectId).columns[0]!.id;
    const privateColumn = store.snapshot(projectId).columns[1]!.id;
    store.db.prepare('UPDATE columns SET name = ? WHERE id = ?').run('Note ' + key, privateColumn);
    store.createCard({ projectId, columnId: privateColumn, title: 'Private column' });
    const done = store.createCard({ projectId, columnId, title: 'Finished task' });
    store.db.prepare('UPDATE cards SET completed_at = ? WHERE id = ?').run(new Date().toISOString(), done.id);
    store.createCard({ projectId, columnId, title: 'Open task' });
    answer();
    await ask({ question: '', plan: true });
    expect(line(prompt(), 'Kanban cards')).toEqual([['Open task', store.snapshot(projectId).columns[0]!.name]]);
    expect(prompt()).not.toContain(key);
  });

  it('proposes new whiteboards with boxes that the team can save, and leaves approved boxes alone', async () => {
    const { store, projectId, send, add, ask, board } = await fixture();
    const pay = add('Bezahlen'), plan = createWhiteboardNode(store, { projectId, title: 'Beschlossen', x: 300, y: 0 });
    store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Mahnung schreiben' });
    const changes = [edit('add', { box: 'N1', title: 'Kasse', shape: 'whiteboard', x: 0, y: 300 }), edit('add', { box: 'N2', title: 'Beleg', in: 'N1', x: 40, y: 40 }), edit('connect', { from: 'B1', to: 'N1', label: '' })];
    answer(({ canvas }) => ({ changes: [...changes.slice(0, 2), { ...changes[2]!, from: named(canvas.boxes, 'Bezahlen') }] }));
    const { proposal, proposalRefused } = await ask({ question: '', plan: true });
    expect(proposalRefused).toBeUndefined();
    expect(prompt()).toContain('Mahnung schreiben');
    expect(prompt()).toContain('A box without `draft` is approved.');
    expect(proposal).toMatchObject([{ kind: 'create-node', title: 'Kasse', subBoard: true }, { kind: 'create-node', title: 'Beleg', boardId: proposal[0]!.id }, { kind: 'create-edge', sourceId: pay.id, targetId: proposal[0]!.id }]);
    expect(board().nodes).toHaveLength(2);
    // A follow-up corrects it.
    await ask({ question: 'Ohne Beleg', proposal });
    expect(prompt()).toMatch(/Current proposal: \[.*Kasse/);
    expect(prompt()).not.toContain('Mahnung schreiben');
    expect(send({ kind: 'change-set', changes: proposal })).toMatchObject({ changed: 3 });
    answer(({ canvas }) => ({ changes: [edit('edit', { box: named(canvas.boxes, 'Beschlossen'), title: 'Anders' })] }));
    expect(await ask()).toMatchObject({ proposal: [], proposalRefused: true });
    // The new whiteboard has nothing to approve, so its name can change.
    answer(({ canvas }) => ({ changes: [edit('edit', { box: named(canvas.boxes, 'Kasse'), title: 'Bezahlvorgang' })] }));
    expect((await ask()).proposal).toMatchObject([{ kind: 'update-node', title: 'Bezahlvorgang' }]);
    expect(board().nodes.find(node => node.id === plan.id)!.title).toBe('Beschlossen');
  });

  it('offers no edits to somebody who only reads, and no new whiteboards where the host cannot save them', async () => {
    const { client, editor, invite, add, ask } = await fixture();
    add('Bezahlen');
    answer({ changes: [edit('add', { box: 'N1', title: 'Kasse', x: 0, y: 300 })] });
    expect(await ask({}, invite('viewer'))).toMatchObject({ answer: 'Es fehlt die Kasse.', proposal: [] });
    expect(prompt()).not.toContain('`changes`');
    const older = client(editor), read = older.whiteboard.bind(older);
    older.whiteboard = async input => { const { boardSetsEnabled: _, ...board } = await read(input); return board; };
    answer({ changes: [edit('add', { box: 'N1', title: 'Kasse', shape: 'whiteboard', x: 0, y: 300 })] });
    expect(await ask({}, editor, older)).toMatchObject({ proposal: [], proposalRefused: true });
    expect(prompt()).not.toContain('"whiteboard" makes a new');
    older.whiteboard = async input => { const { changeSetsEnabled: _, ...board } = await read(input); return board; };
    expect(await ask({}, editor, older)).toMatchObject({ proposal: [] });
    expect(prompt()).not.toContain('`changes`');
  });

  it('asks nobody without the account, the agent or a whiteboard that exists', async () => {
    const { owner, editor, client, projectId, add, ask, invite, store } = await fixture();
    add('Bezahlen');
    await expect(ask({ expectedMemberId: owner.owner.id })).rejects.toThrow('hat sich geändert');
    for (const wrong of ['f'.repeat(64), undefined]) await expect(ask({ recipientKey: wrong })).rejects.toThrow(recipientChanged);
    for (const managerKey of ['f'.repeat(64), '']) await expect(ask({ managerKey })).rejects.toThrow(whiteboardManagerChanged);
    await expect(ask({ boardId: randomUUID() })).rejects.toThrow('gibt es in diesem Projekt nicht');
    await expect(ask({ question: ' ' })).rejects.toThrow('1 bis 2000');
    for (const wrong of [{ workspaceId: '../x' }, { projectId: 'x' }]) await expect(ask(wrong)).rejects.toThrow('Invalid');
    const archived = client(editor), workspace = archived.workspace.bind(archived);
    archived.workspace = async (...input) => { const value = await workspace(...input); return { ...value, projects: value.projects.map(item => ({ ...item, archived: item.id === projectId })) }; };
    await expect(ask({}, editor, archived)).rejects.toThrow('does not permit');
    expect(pipe.start).not.toHaveBeenCalled();
    // Whoever leaves the team meanwhile gets no answer about it.
    const leaving = invite('editor');
    answer();
    pipe.start.mockImplementationOnce(() => { revokeTeamMember(store.db, owner.credential, leaving.memberId); });
    await expect(ask({}, leaving)).rejects.toThrow('access was revoked');
    expect(pipe.start).toHaveBeenCalledOnce();
  });

  it.each(['access', 'manager'] as const)('keeps a paid answer while the team server restarts right before the last look at the %s', async part => {
    withoutTheWait();
    const { store, owner, client, scope, add } = await fixture();
    add('Bezahlen');
    const agent = store.saveAgent({ kind: 'codex', name: 'Manager', model: 'own-model', enabled: true, command: 'codex', args: [] });
    saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: 'manager-model', effort: 'medium', initiative: 'balanced', expectedRevision: 0 });
    const who = { memberId: owner.owner.id, credential: owner.credential }, remote = client(who), other = client(who);
    const whiteboardProfiles = { store, remote: other, manager: { settings: vi.fn() } };
    const { manager } = await whiteboardManager(whiteboardProfiles, { ...scope, memberId: who.memberId });
    answer();
    pipe.start.mockImplementationOnce(() => { silentOnce(part === 'access' ? remote : other); });
    const reply = await discussTeamWhiteboardLevel(remote, { ...scope, expectedMemberId: who.memberId, boardId: null, question: 'Was fehlt?', managerKey: manager!.key }, { store, whiteboardProfiles });
    expect(reply.answer).toBe('Es fehlt die Kasse.');
    expect(pipe.start).toHaveBeenCalledOnce();
  });

  it('lets the manager of the project answer, and gives a long answer more time', async () => {
    const { store, owner, client, scope, add } = await fixture();
    add('Bezahlen');
    const agent = store.saveAgent({ kind: 'codex', name: 'Manager', model: 'own-model', enabled: true, command: 'codex', args: [] });
    saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: 'manager-model', effort: 'medium', initiative: 'balanced', expectedRevision: 0 });
    const who = { memberId: owner.owner.id, credential: owner.credential }, remote = client(who);
    const whiteboardProfiles = { store, remote, manager: { settings: vi.fn() } };
    const { manager } = await whiteboardManager(whiteboardProfiles, { ...scope, memberId: who.memberId });
    const input = { ...scope, expectedMemberId: who.memberId, boardId: null, question: 'Was fehlt?', managerKey: manager!.key };
    const limit = vi.spyOn(AbortSignal, 'timeout');
    onTestFinished(() => limit.mockRestore());
    answer();
    expect((await discussTeamWhiteboardLevel(remote, input, { store, whiteboardProfiles })).answer).toBe('Es fehlt die Kasse.');
    expect(pipe.start.mock.calls[0]![0]).toEqual(expect.arrayContaining(['--model', 'manager-model', 'model_reasoning_effort="medium"']));
    expect(answerTime('xhigh')).toBeGreaterThan(answerTime('medium'));
    expect(limit).toHaveBeenCalledWith(answerTime('xhigh'));
    // Another manager since then is a question for another agent.
    pipe.start.mockImplementationOnce(() => { saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: 'other-model', effort: 'medium', initiative: 'balanced', expectedRevision: 1 }); });
    await expect(discussTeamWhiteboardLevel(remote, input, { store, whiteboardProfiles })).rejects.toThrow(whiteboardManagerChanged);
  });
});
