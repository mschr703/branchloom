import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { cardLinks } from '../../src/main/card-links';
import { setPlanningOnly } from '../../src/main/team-code-access';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import { addTeamProject, revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { TEAM_AGENT_UNRELEASED } from '../../src/shared/team-card-agent';
import type { TeamCardChange, TeamCardChangeCommand, TeamCardChangeResult } from '../../src/shared/team-card-change';
import { TEAM_PHASE_APPROVAL } from '../../src/shared/team-phase-rules';
import type { Column } from '../../src/shared/types';
import { teamCardFixture } from './team-card-fixture';

type Actor = Awaited<ReturnType<typeof teamCardFixture>>['admin'];
type Proposal = Extract<TeamCardChangeCommand, { action: 'submit' | 'apply' }>;

async function fixture(startAgent?: (cardId: string, agentId: string) => { id: string }) {
  const f = await teamCardFixture(startAgent);
  f.store.updateCard({ id: f.card.id, description: 'Der Automat steht am Bahnhof.\nPreis offen.\nEr ist rot.' });
  const host = { member: f.owner.owner, credential: f.owner.credential };
  const scope = (actor: Actor = host) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, expectedMemberId: actor.member.id });
  const revision = (cardId = f.card.id) => f.store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
  const card = () => f.store.card(f.card.id);
  const proposal = (actor: Actor, change: Omit<TeamCardChange, 'cardId'>, extra: Partial<Proposal> = {}): Proposal => ({ ...scope(actor), action: 'submit',
    replyId: null, change: { cardId: f.card.id, ...change }, reason: 'So haben wir es besprochen', expectedRevision: revision(), mutationId: randomUUID(), ...extra } as Proposal);
  const submit = (actor: Actor, change: Omit<TeamCardChange, 'cardId'>, extra?: Partial<Proposal>) => f.client(actor).cardChange(proposal(actor, change, extra));
  const apply = (actor: Actor, change: Omit<TeamCardChange, 'cardId'>, expectedAutoStart = false, extra?: Partial<Proposal>) =>
    f.client(actor).cardChange(proposal(actor, change, { action: 'apply', expectedAutoStart, ...extra } as Partial<Proposal>));
  const accept = (actor: Actor, { item }: TeamCardChangeResult, extra: object = {}) => f.client(actor).cardChange({ ...scope(actor), action: 'accept',
    requestId: item.id, expectedRevision: revision(), expectedAutoStart: false, mutationId: randomUUID(), ...extra });
  const reject = (actor: Actor, { item }: TeamCardChangeResult, reason = 'Der Preis steht schon da', mutationId = randomUUID()) =>
    f.client(actor).cardChange({ ...scope(actor), action: 'reject', requestId: item.id, reason, mutationId });
  const list = (actor: Actor = host) => f.client(actor).cardChanges(scope(actor));
  const grant = (actor: Actor, right: Parameters<typeof setTeamCapabilityGrant>[4], allowed: boolean) =>
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, actor.member.id, right, allowed);
  const second = () => {
    const path = join(f.store.project(f.projectId).path, 'other');
    mkdirSync(path);
    return f.store.createProject({ name: 'Anderes', path });
  };
  /** An answer of the manager below which a change stands. */
  const reply = (isProtected: boolean) => {
    const change = { cardIds: [f.card.id], body: 'Neu' };
    const message = randomUUID(), id = randomUUID(), now = new Date().toISOString();
    f.store.db.prepare(`INSERT INTO team_project_messages (id,workspace_id,project_id,mutation_id,author_id,author_name,body,created_at)
      VALUES (?,?,?,?,?,'Owner','Der Preis soll sichtbar sein.',?)`).run(message, f.scope.workspaceId, f.projectId, randomUUID(), host.member.id, now);
    f.store.db.prepare(`INSERT INTO team_manager_replies (id,workspace_id,project_id,mutation_id,requested_by,source_message_id,source_created_at,
      question,body,cited_message_ids,agent_id,agent_name,created_at,protected_json,finding_json) VALUES (?,?,?,?,?,?,?,'Frage','Antwort','[]','a','Nora',?,?,?)`)
      .run(id, f.scope.workspaceId, f.projectId, randomUUID(), host.member.id, message, now, now, isProtected ? JSON.stringify({ body: 'x', citedCards: [], change }) : null,
        isProtected ? null : JSON.stringify({ change }));
    return id;
  };
  return { ...f, get store() { return f.store; }, host, scope, revision, cardNow: card, proposal, submit, apply, accept, reject, list, grant, second, reply };
}

const replaced = { old: 'Preis offen.', text: 'Der Preis steht am Automaten.' };
const changed = 'Der Automat steht am Bahnhof.\nDer Preis steht am Automaten.\nEr ist rot.';

it('keeps a member’s change as a request until a project admin accepts exactly this preview', async () => {
  const f = await fixture();
  f.grant(f.editor, 'start_agent', true);
  const before = f.cardNow().description, command = f.proposal(f.editor, replaced);
  const sent = await f.client(f.editor).cardChange(command);
  expect(sent).toMatchObject({ revision: null, repeated: false, agentLaunch: null, item: { cardId: f.card.id, cardTitle: 'Route', authorId: f.editor.member.id,
    authorName: 'editor', replyId: null, change: { cardId: f.card.id, ...replaced }, reason: 'So haben wir es besprochen', status: 'pending', decidedAt: null } });
  expect(f.cardNow().description).toBe(before);
  // A lost answer is asked for again, never proposed twice.
  expect(await f.client(f.editor).cardChange(command)).toEqual({ ...sent, repeated: true });
  await expect(f.client(f.editor).cardChange({ ...command, reason: 'Anders' })).rejects.toThrow('Card changed. Reload');
  await expect(f.client(f.admin).cardChange({ ...command, ...f.scope(f.admin) })).rejects.toThrow('Card changed. Reload');
  const shown = await f.list(f.admin);
  expect(shown).toMatchObject({ mayPropose: true, mayDecide: true, mayRead: true, truncated: false, items: [sent.item] });
  expect(await f.list(f.editor)).toMatchObject({ mayPropose: true, mayDecide: false, mayRead: true });
  await f.restart();
  const decision = { ...f.scope(f.admin), action: 'accept' as const, requestId: sent.item.id, expectedRevision: f.revision(), expectedAutoStart: false, mutationId: randomUUID() };
  const accepted = await f.client(f.admin).cardChange(decision);
  expect(accepted).toMatchObject({ revision: f.revision(), repeated: false, item: { status: 'accepted', decidedByName: 'admin', decidedAt: expect.any(String) } });
  expect(f.cardNow()).toMatchObject({ title: 'Route', description: changed });
  expect(await f.client(f.admin).cardChange(decision)).toEqual({ ...accepted, repeated: true });
  // The earlier wording stays in the card's history like after every other approval.
  const { versions } = await f.client().cardDescription({ ...f.scope(), cardId: f.card.id });
  expect(await f.client().cardDescriptionVersion({ ...f.scope(), cardId: f.card.id, versionId: versions[0]!.id })).toMatchObject({ text: before });
  await expect(f.accept(f.admin, sent)).rejects.toThrow('already decided');
  // The author learns the outcome even from a late retry. What is still open stays first.
  expect(await f.client(f.editor).cardChange(command)).toEqual({ ...accepted, repeated: true });
  expect(f.store.db.prepare("SELECT base_revision,committed_revision FROM team_card_commands WHERE command='card_description'").all())
    .toEqual([{ base_revision: accepted.revision! - 1, committed_revision: accepted.revision }]);
  const open = await f.submit(f.editor, { title: 'Automat' });
  await f.reject(f.admin, await f.submit(f.editor, { title: 'Kiosk' }));
  expect((await f.list()).items.map(item => item.status)).toEqual(['pending', 'rejected', 'accepted']);
  expect((await f.list()).items[0]!.id).toBe(open.item.id);
});

it('says who declined a change and why, and leaves the card alone', async () => {
  const f = await fixture();
  const sent = await f.submit(f.editor, { title: 'Route mit Preis' }), mutationId = randomUUID();
  const declined = await f.reject(f.admin, sent, 'Der Titel passt so', mutationId);
  expect(declined).toMatchObject({ revision: null, repeated: false, item: { status: 'rejected', decidedByName: 'admin', decisionReason: 'Der Titel passt so' } });
  expect(await f.reject(f.admin, sent, 'Der Titel passt so', mutationId)).toEqual({ ...declined, repeated: true });
  await expect(f.reject(f.admin, sent, 'Doch nicht', mutationId)).rejects.toThrow('Card changed. Reload');
  await expect(f.accept(f.admin, sent)).rejects.toThrow('already decided');
  expect(f.cardNow().title).toBe('Route');
  expect((await f.list(f.editor)).items).toEqual([declined.item]);
});

it('lets a project admin apply the same change in one step', async () => {
  const f = await fixture();
  const command = f.proposal(f.admin, { ...replaced, title: 'Cola-Maschine' }, { action: 'apply', expectedAutoStart: false } as Partial<Proposal>);
  const done = await f.client(f.admin).cardChange(command);
  expect(done).toMatchObject({ revision: f.revision(), item: { status: 'accepted', authorName: 'admin', decidedByName: 'admin' } });
  expect(f.cardNow()).toMatchObject({ title: 'Cola-Maschine', description: changed });
  expect(await f.client(f.admin).cardChange(command)).toEqual({ ...done, repeated: true });
  await expect(f.apply(f.editor, { title: 'Nein' })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  // More single rights do not turn a member into someone who decides.
  for (const right of ['start_agent', 'manage_task', 'accept_plan'] as const) f.grant(f.editor, right, true);
  await expect(f.apply(f.editor, { text: 'Nein' })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(await f.list(f.editor)).toMatchObject({ mayPropose: true, mayDecide: false });
  await expect(f.apply(f.viewer, { title: 'Nein' })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(f.submit(f.viewer, { title: 'Nein' })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(await f.list(f.viewer)).toMatchObject({ mayPropose: false, mayDecide: false });
});

it('adds text at the end, removes a passage and marks a card as information', async () => {
  const f = await fixture();
  await f.apply(f.host, { text: 'Er nimmt Münzen.' });
  expect(f.cardNow().description).toBe('Der Automat steht am Bahnhof.\nPreis offen.\nEr ist rot.\n\nEr nimmt Münzen.');
  await f.apply(f.host, { old: 'Er nimmt Münzen.', text: '' });
  await f.apply(f.host, { old: 'Preis offen.', text: '' });
  expect(f.cardNow().description).toBe('Der Automat steht am Bahnhof.\nEr ist rot.');
  await f.apply(f.host, { mark: 'info' });
  expect(f.store.snapshot(f.projectId).references).toEqual([f.card.id]);
  await expect(f.apply(f.host, { mark: 'info' })).rejects.toThrow('Card changed. Reload');
  await expect(f.submit(f.editor, { mark: 'info' })).rejects.toThrow('Card changed. Reload');
  await f.apply(f.host, { mark: 'task' });
  expect(f.store.snapshot(f.projectId).references ?? []).toEqual([]);
});

it('moves, dates and weighs a card together, or not at all', async () => {
  const f = await fixture();
  const columns = f.store.snapshot(f.projectId).columns, target = columns[2]!.id;
  const sent = await f.submit(f.editor, { plan: { columnId: target, due: '2028-05-05', priority: 'high' } });
  await f.accept(f.admin, sent);
  expect(f.cardNow()).toMatchObject({ columnId: target, plannedDueDate: '2028-05-05', priority: 'high' });
  f.store.updateCard({ id: f.card.id, planningArea: 'Bahnhof', nextStep: 'Preis klären' });
  await f.apply(f.host, { plan: { due: null } });
  expect(f.cardNow()).toMatchObject({ planningArea: 'Bahnhof', nextStep: 'Preis klären' });
  expect(f.cardNow()).toMatchObject({ columnId: target, plannedDueDate: null, priority: 'high' });
  const other = await f.submit(f.editor, { plan: { columnId: columns[0]!.id, priority: 'low' } });
  const elsewhere = f.second();
  const foreign = f.store.snapshot(elsewhere.id).columns[0]!.id;
  await expect(f.apply(f.host, { plan: { columnId: foreign, priority: 'urgent' } })).rejects.toThrow('Card changed. Reload');
  expect(f.cardNow()).toMatchObject({ columnId: target, priority: 'high' });
  // The move is refused while the queue runs, so the priority stays as well and the request stays open.
  f.store.db.prepare("INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,'running',?)").run(f.projectId, new Date().toISOString());
  await expect(f.accept(f.admin, other)).rejects.toThrow('Pause the project queue');
  expect(f.cardNow()).toMatchObject({ columnId: target, priority: 'high' });
  expect((await f.list()).items[0]).toMatchObject({ id: other.item.id, status: 'pending' });
});

it('starts an agent only when the admin saw that the column starts one', async () => {
  const start = vi.fn(() => ({ id: randomUUID() })), f = await fixture(start);
  const agent = f.store.saveAgent({ name: 'Tim', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  const column = f.store.snapshot(f.projectId).columns[3]!;
  f.store.updateColumn({ id: column.id, agentId: agent.id, autoStart: true });
  const command = f.proposal(f.editor, { plan: { columnId: column.id } }), sent = await f.client(f.editor).cardChange(command);
  await expect(f.accept(f.admin, sent)).rejects.toThrow('Card changed. Reload');
  await expect(f.apply(f.admin, { plan: { priority: 'high' } }, true)).rejects.toThrow('Card changed. Reload');
  expect(start).not.toHaveBeenCalled();
  const decision = { mutationId: randomUUID(), expectedRevision: f.revision(), expectedAutoStart: true };
  const done = await f.accept(f.admin, sent, decision);
  expect(start).toHaveBeenCalledExactlyOnceWith(f.card.id, agent.id);
  expect(done.agentLaunch).toMatchObject({ state: 'started', agentId: agent.id });
  expect(await f.accept(f.admin, sent, decision)).toMatchObject({ repeated: true, agentLaunch: { state: 'started' } });
  expect(start).toHaveBeenCalledTimes(1);
  expect(await f.client(f.editor).cardChange(command)).toMatchObject({ item: { status: 'accepted' }, agentLaunch: null });
});

it('names the reason when the fixed agent of the card is not released on the host yet', async () => {
  const start = vi.fn(() => ({ id: randomUUID() })), f = await fixture(start);
  const agent = f.store.saveAgent({ name: 'Tim', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  const { columns } = f.store.snapshot(f.projectId), column = columns[3]!;
  f.store.updateColumn({ id: column.id, agentId: agent.id, autoStart: true });
  await f.client(f.admin).setCardAgent({ ...f.scope(f.admin), cardId: f.card.id, expectedRevision: f.revision(), mutationId: randomUUID(),
    agent: { kind: 'claude', model: null, effort: null } });
  const sent = await f.submit(f.editor, { plan: { columnId: column.id } });
  await expect(f.accept(f.admin, sent, { expectedAutoStart: true })).rejects.toThrow(TEAM_AGENT_UNRELEASED);
  expect(start).not.toHaveBeenCalled();
  expect(f.cardNow().columnId).toBe(columns[0]!.id);
  expect((await f.list()).items).toMatchObject([{ id: sent.item.id, status: 'pending' }]);
});

it('names the reason when the column lets the card go on only with an approval', async () => {
  const f = await fixture(), [plan, build] = f.store.snapshot(f.projectId).columns as [Column, Column];
  const { revision } = (await f.client(f.admin).board(f.scope(f.admin))).columns.find(item => item.id === plan.id)!;
  await f.client(f.admin).changePhaseRules({ ...f.scope(f.admin), columnId: plan.id, expectedRevision: revision!,
    rules: { start: 'none', access: 'profile', next: 'approval', nextColumnId: build.id } });
  const sent = await f.submit(f.editor, { plan: { columnId: build.id } });
  await expect(f.accept(f.admin, sent)).rejects.toThrow(TEAM_PHASE_APPROVAL);
  await expect(f.apply(f.admin, { plan: { columnId: build.id } })).rejects.toThrow(TEAM_PHASE_APPROVAL);
  expect(f.cardNow().columnId).toBe(plan.id);
  expect((await f.list()).items).toMatchObject([{ id: sent.item.id, status: 'pending' }]);
});

it('shows wording from a description only to members who may read descriptions', async () => {
  const f = await fixture();
  // Without that right there is no old passage to compare with.
  await expect(f.submit(f.editor, replaced)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  const own = await f.submit(f.editor, { text: 'Der Preis soll sichtbar sein.' });
  expect(own.item.change).toEqual({ cardId: f.card.id, text: 'Der Preis soll sichtbar sein.' });
  const hidden = await f.submit(f.admin, replaced);
  const secret = await f.submit(f.admin, { text: 'Laut Beschreibung am Bahnhof.' }, { replyId: f.reply(true) });
  const open = await f.submit(f.admin, { text: 'Er steht am Platz.' }, { replyId: f.reply(false) });
  const seen = (await f.list(f.editor)).items;
  expect(Object.fromEntries(seen.map(item => [item.id, item.change]))).toEqual({ [own.item.id]: own.item.change, [hidden.item.id]: null,
    [secret.item.id]: null, [open.item.id]: open.item.change });
  expect(JSON.stringify(seen)).not.toMatch(/Preis offen|Bahnhof/);
  await expect(f.submit(f.editor, { title: 'Neu' }, { replyId: secret.item.replyId })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(f.submit(f.admin, { title: 'Neu' }, { replyId: randomUUID() })).rejects.toThrow('unavailable');
  // An admin who only plans decides on everything but wording.
  setPlanningOnly(f.store.db, f.admin.member.id, true);
  const title = await f.submit(f.editor, { title: 'Automat' });
  const secretTitle = await f.submit(f.host, { title: 'Bahnhof' }, { replyId: secret.item.replyId });
  await expect(f.accept(f.admin, secretTitle)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(f.reject(f.admin, secretTitle)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(f.accept(f.admin, own)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(f.accept(f.admin, hidden)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect((await f.accept(f.admin, title)).item.status).toBe('accepted');
  expect((await f.list(f.admin)).items.find(item => item.id === hidden.item.id)?.change).toBeNull();
});

it('compares with the card as it is now, not as it was proposed', async () => {
  const f = await fixture();
  const first = await f.submit(f.admin, replaced), second = await f.submit(f.editor, { title: 'Automat' });
  const seen = f.revision();
  f.store.updateCard({ id: f.card.id, title: 'Cola-Maschine' });
  await expect(f.accept(f.host, first, { expectedRevision: seen })).rejects.toThrow('Card changed. Reload');
  // The passage is still there, so the change still means the same.
  await f.accept(f.host, first);
  expect(f.cardNow()).toMatchObject({ title: 'Cola-Maschine', description: changed });
  await f.accept(f.host, second);
  const gone = await f.submit(f.admin, { old: 'Er ist rot.', text: 'Er ist blau.' });
  f.store.updateCard({ id: f.card.id, description: 'Ganz neu.' });
  await expect(f.accept(f.host, gone)).rejects.toThrow('Card changed. Reload');
  await expect(f.submit(f.admin, { old: 'Er ist rot.', text: 'Er ist blau.' })).rejects.toThrow('Card changed. Reload');
  await expect(f.submit(f.editor, { title: 'Alt' }, { expectedRevision: seen })).rejects.toThrow('Card changed. Reload');
  // A title does not go through on its own when the passage beside it is gone.
  await expect(f.submit(f.admin, { old: 'Er ist rot.', text: 'Er ist blau.', title: 'Blau' })).rejects.toThrow('Card changed. Reload');
  // Nothing would be different.
  await expect(f.submit(f.admin, { old: 'Ganz neu.', text: 'Ganz neu.' })).rejects.toThrow('Card changed. Reload');
  await expect(f.submit(f.editor, { title: f.cardNow().title })).rejects.toThrow('Card changed. Reload');
  await expect(f.submit(f.editor, { plan: { due: '2028-04-04' } })).rejects.toThrow('Card changed. Reload');
});

it('checks rights, card and project again when the change is decided', async () => {
  const f = await fixture();
  const sent = await f.submit(f.editor, { title: 'Automat' });
  await expect(f.accept(f.editor, sent)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(f.reject(f.editor, sent)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.member.id, 'read');
  await expect(f.accept(f.admin, sent)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(await f.list(f.admin)).toMatchObject({ mayDecide: false });
  setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'read');
  await expect(f.accept(f.host, sent)).rejects.toThrow('no longer has planning rights');
  expect((await f.reject(f.host, sent)).item.status).toBe('rejected');
  setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'edit');
  const late = await f.submit(f.editor, { title: 'Automat' });
  const other = f.create('Zweite Karte');
  await expect(f.submit(f.editor, { title: 'Automat' }, { change: { cardId: randomUUID(), title: 'Automat' } })).rejects.toThrow('unavailable');
  f.store.db.prepare('UPDATE cards SET archived_at=? WHERE id=?').run(new Date().toISOString(), f.card.id);
  await expect(f.accept(f.host, late)).rejects.toThrow('unavailable');
  await expect(f.submit(f.editor, { title: 'Automat' })).rejects.toThrow('unavailable');
  expect((await f.list()).items).toEqual([]);
  expect(f.store.card(other.id).title).toBe('Zweite Karte');
  revokeTeamMember(f.store.db, f.owner.credential, f.editor.member.id);
  await expect(f.list(f.editor)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
});

it('keeps secrets, floods and busy cards out', async () => {
  const f = await fixture();
  const secret = 'Schlüssel sk-' + 'abcdefghijklmnopqrstuvwxyz123456';
  await expect(f.submit(f.editor, { text: secret })).rejects.toThrow('sensitive');
  await expect(f.submit(f.editor, { title: secret })).rejects.toThrow('sensitive');
  await expect(f.submit(f.editor, { title: 'Automat' }, { reason: secret })).rejects.toThrow('sensitive');
  await expect(f.reject(f.host, await f.submit(f.editor, { title: 'Kiosk' }), secret)).rejects.toThrow('sensitive');
  // A card that already holds a secret, or almost no space, is a matter for its own page.
  const { description } = f.cardNow();
  f.store.updateCard({ id: f.card.id, description: secret });
  await expect(f.apply(f.host, { text: 'Neu' })).rejects.toThrow('sensitive');
  f.store.updateCard({ id: f.card.id, description: 'Wort '.repeat(5_999) });
  await expect(f.apply(f.host, { text: 'Viel zu lang' })).rejects.toThrow('Invalid');
  f.store.updateCard({ id: f.card.id, description, title: secret });
  expect((await f.list()).items[0]!.cardTitle).toBe('[Sensitive title hidden]');
  const busy = await f.submit(f.editor, { text: 'Neu' });
  const agent = f.store.saveAgent({ name: 'Tim', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  f.store.db.prepare(`INSERT INTO sessions (id,project_id,card_id,agent_id,state,started_at) VALUES (?,?,?,?,'running',?)`)
    .run(randomUUID(), f.projectId, f.card.id, agent.id, new Date().toISOString());
  await expect(f.accept(f.host, busy)).rejects.toThrow('active run');
  f.store.db.prepare('DELETE FROM sessions').run();
  for (let index = 2; index < 30; index++) await f.submit(f.editor, { title: 'Titel ' + index });
  await expect(f.submit(f.editor, { title: 'Zu viel' })).rejects.toThrow('Too many');
  await f.reject(f.host, busy);
  await f.submit(f.editor, { title: 'Wieder Platz' });
  expect(cardLinks(f.store.db, f.projectId, f.card.id)).toMatchObject({ drafts: 31, other: false });
});

it('tells every open window of the card after a change went through', async () => {
  const f = await fixture(), revisions: number[] = [];
  const stream = await f.raw(`/cards/${f.card.id}/draft/events`);
  const reader = stream.body!.getReader(), text = new TextDecoder();
  const reading = (async () => { for (let all = ''; ;) { const { value, done } = await reader.read(); if (done) return; all += text.decode(value);
    const found = /event: card\ndata: \{"revision":(\d+)/.exec(all); if (found) { revisions.push(Number(found[1])); return; } } })();
  await f.apply(f.host, { title: 'Automat' });
  await reading;
  await reader.cancel();
  expect(revisions).toEqual([f.revision()]);
});

it('gives no answer about another project or under another account', async () => {
  const f = await fixture();
  const sent = await f.submit(f.editor, { title: 'Automat' });
  const second = f.second();
  await expect(f.client(f.admin).cardChanges({ ...f.scope(f.admin), projectId: second.id })).rejects.toThrow();
  // Deciding in one project says nothing about the next one, even in the same team.
  addTeamProject(f.store.db, f.owner.credential, second.id);
  await expect(f.client(f.admin).cardChange({ ...f.scope(f.admin), projectId: second.id, action: 'reject', requestId: sent.item.id, reason: 'x', mutationId: randomUUID() }))
    .rejects.toThrow('unavailable');
  expect((await f.client(f.admin).cardChanges({ ...f.scope(f.admin), projectId: second.id })).items).toEqual([]);
  await expect(f.client(f.admin).cardChange({ ...f.scope(f.editor), action: 'reject', requestId: sent.item.id, reason: 'x', mutationId: randomUUID() }))
    .rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  const response = await f.raw('/card-changes', { ...f.scope(f.editor), action: 'list' });
  expect(response.status).toBe(403);
  expect((await f.raw('/card-changes', { ...f.scope(), action: 'list', projectId: second.id })).status).toBe(400);
  expect((await f.raw('/card-changes', { ...f.scope(), action: 'purge' })).status).toBe(400);
});

it('writes nothing without the current project revision when a host guards its projects', async () => {
  const f = await fixture();
  const guarded = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, null, false, () => true);
  const url = await guarded.start() + '/v1/projects/' + f.projectId + '/card-changes';
  onTestFinished(() => guarded.close());
  const post = (command: object, headers = {}) => fetch(url, { method: 'POST', body: JSON.stringify(command),
    headers: { Authorization: 'Bearer ' + f.host.credential, 'Content-Type': 'application/json', ...headers } });
  expect((await post({ ...f.scope(), action: 'list' })).status).toBe(200);
  expect((await post(f.proposal(f.host, { title: 'Automat' }))).status).toBe(403);
  expect((await post(f.proposal(f.host, { title: 'Automat' }), { 'X-Branchloom-Project-Revision': '2' })).status).toBe(200);
});
