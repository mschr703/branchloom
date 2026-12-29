import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, onTestFinished, vi } from 'vitest';
import { protectLocalProfile, recoverLocalCopy } from '../../src/main/local-profile-backup';
import { cardCriteria } from '../../src/main/card-acceptance';
import { localCardReferences } from '../../src/main/card-reference';
import type { ReferenceRequest } from '../../src/shared/card-reference';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { taskSections } from '../../src/main/idea-task-sections';
import { deferSection } from '../../src/shared/idea-task-ancestors';
import { checkedTaskPlan, taskLayers, type TaskNode } from '../../src/shared/idea-task-plan';
import { cardRunGate } from '../../src/main/parallel-runs';
import { removeFolder } from '../../src/main/remove-folder';
import { addStarterRules, createReviewRuleFromComment, deleteReviewRule, listReviewRules, reviewRulePromptContext } from '../../src/main/review-rules';
import { createPlanComment, saveReviewedPlan } from '../../src/main/plan-review';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StarterPack } from '../../src/main/starter-pack';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite, requireHostedAccount } from '../../src/main/team-hosted-accounts';
import { createTeamMemberInvite, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamRunGate } from '../../src/main/team-run-gate';
import { CARD_DETAILS_PROTECTED } from '../../src/shared/new-card';
import { chosenCards, type StarterCard, type StarterCardsCall } from '../../src/shared/starter-pack';

const cards: StarterCard[] = [
  { key: 'pages', title: 'Seiten festlegen', description: 'Welche Seiten braucht es?', after: [] },
  { key: 'look', title: 'Aussehen festlegen', description: 'Farben und Schrift.', after: ['pages'] },
  { key: 'home', title: 'Startseite bauen', description: 'Mit echten Texten.', after: ['pages', 'look'] },
];

function local() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-starter-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic shop', path: root }), columnId = store.snapshot(project.id).columns[0]!.id;
  const boardChanged = vi.fn(), remote = {} as TeamRemoteClient;
  return { get store() { return store; }, project, columnId, boardChanged, pack: () => new StarterPack({ store, remote, boardChanged }),
    titles: () => store.snapshot(project.id).cards.map(({ title }) => title), reopen() { store.close(); store = new StudioStore(file); } };
}

/** A real team server and client. `answer` can lose or change what comes back over the wire. */
async function cloud(send = (url: string, init?: RequestInit) => fetch(url, init), asAdmin = false) {
  const own = local(), root = mkdtempSync(join(tmpdir(), 'branchloom-starter-team-')), store = new StudioStore(join(root, 'team.sqlite'));
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, { dataDirectory: root, workspaceName: 'Synthetic', projectName: 'Shop', ownerName: 'Owner' });
  const owner = readFileSync(credentialFile, 'utf8').trim(), credential = asAdmin ? randomBytes(32).toString('base64url') : owner;
  if (asAdmin) claimHostedTeamInvite(store.db, { credential, requestId: randomUUID(), displayName: 'Planner',
    inviteSecret: createTeamMemberInvite(store.db, owner, workspaceId, 'admin', projectId).secret });
  const { memberId } = requireHostedAccount(store.db, credential);
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true), coordinatorUrl = await server.start();
  onTestFinished(async () => { await server.close(); store.close(); removeFolder(root); });
  let answer = async (_path: string, response: Response) => response;
  let currentMember = memberId;
  const remote = new TeamRemoteClient({ get: async () => ({ workspaceId, projectId, memberId: currentMember, credential, coordinatorUrl }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    (async (url, init) => answer(new URL(String(url)).pathname, await send(String(url), init))) as typeof fetch);
  const scope = { projectId, team: { workspaceId, expectedMemberId: memberId } }, columnId = store.snapshot(projectId).columns[0]!.id;
  const board = () => store.snapshot(projectId).cards.sort((a, b) => a.position - b.position);
  return { own, store, remote, projectId, columnId, scope, board, titles: () => board().map(({ title }) => title), via(next: typeof answer) { answer = next; },
    access: (value: 'read' | 'edit') => setTeamProjectAccess(store.db, owner, projectId, memberId, value),
    switchMember(next = memberId) { currentMember = next; },
    post: (path: string, body: object) => fetch(`${coordinatorUrl}/v1/projects/${projectId}/${path}`, {
      method: 'POST', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }),
    pack: () => new StarterPack({ store: own.store, remote, boardChanged: () => undefined }), create: { ...scope, action: 'create', columnId, cards, ordered: true } as Extract<StarterCardsCall, { action: 'create' }>,
    before: (title: string) => teamRunGate(store, projectId, board().find(card => card.title === title)!.id, true).dependencies.map(({ prerequisiteCardId }) => store.card(prerequisiteCardId).title).sort() };
}

async function teamPlanHandoff() {
  const f = await cloud(), planId = randomUUID();
  const scope = { projectId: f.projectId, ...f.scope.team };
  const { digest } = await f.remote.projectPlanning(scope, { action: 'read', source: 'ideas', whole: true });
  const result = await f.pack().submit({ ...f.create, plan: { id: planId, digest, confirmed: true } });
  const board = await f.remote.board(scope);
  const links = result.cards.map(({ cardId }) => ({
    taskId: randomUUID(), cardId, revision: board.cards.find(item => item.id === cardId)!.revision,
  }));
  expect(links).toHaveLength(3);
  const tasks = cards.map((card, index) => ({
    id: links[index]!.taskId, title: card.title, description: '',
    after: (card.after ?? []).map(key => links[cards.findIndex(target => target.key === key)]!.taskId),
    steps: [{ columnId: f.columnId, role: null, requireApproval: true, instruction: '' }],
  }));
  const operation = { action: 'save' as const, confirmed: true as const, mutationId: planId,
    plan: { name: 'Artikelkatalog', tasks }, previous: null };
  return { ...f, scope, planId, boardCards: board.cards, links,
    save: { ...scope, operation, fromTaskPlan: links },
    read: { projectId: f.projectId, team: f.scope.team, action: 'read' as const } };
}

it('restores a team template with the original cards and revisions before a separate application', async () => {
  const f = await teamPlanHandoff();
  const { planId, links, save, scope } = f;
  expect(f.boardCards.every(card => card.workflowBound === false)).toBe(true);
  expect(f.boardCards.find(item => item.id === links[0]!.cardId)!.runGate).toBeUndefined();
  expect(f.boardCards.find(item => item.id === links[2]!.cardId)!.runGate?.dependencies).toHaveLength(2);
  const sent = vi.spyOn(f.remote, 'teamWorkflowPlans');
  const template = await f.pack().teamWorkflowPlans(save);
  expect(sent).toHaveBeenCalledExactlyOnceWith({ ...scope, operation: save.operation });
  expect(template.selected?.active).toBe(false);
  expect(f.titles()).toEqual(cards.map(card => card.title));
  expect(f.store.snapshot(f.projectId).sessions).toHaveLength(0);
  const source = { id: template.selected!.id, revision: template.selected!.revision };
  f.own.reopen();
  const saved = await f.pack().taskTransfer(f.read);
  expect(saved).toEqual({ state: 'complete', planId, cardIds: links.map(item => item.cardId),
    teamDraft: { source, links } });
  const metadata = JSON.stringify(f.own.store.db.prepare('SELECT * FROM task_plan_team_drafts').all());
  expect(metadata).not.toContain('Artikelkatalog');
  expect(metadata).not.toContain(cards[0]!.title);
  f.switchMember(randomUUID());
  await expect(f.pack().taskTransfer(f.read)).rejects.toThrow();
  f.switchMember();
  const bindings = links.map(({ cardId, revision }) => ({ cardId, revision }));
  const application = await f.pack().teamWorkflowPlans({ ...scope, operation: {
    action: 'apply', confirmed: true, mutationId: randomUUID(), source, bindings, columnId: f.columnId } });
  expect(application.selected?.active).toBe(true);
  expect(application.selected?.cards.map(item => item.cardId)).toEqual(bindings.map(item => item.cardId));
  expect(f.before(cards[2]!.title)).toEqual(cards.slice(0, 2).map(card => card.title).sort());
  expect(f.titles()).toEqual(cards.map(card => card.title));
  expect(f.store.snapshot(f.projectId).sessions).toHaveLength(0);
  await f.pack().taskTransfer({ ...f.read, action: 'acknowledge', planId });
  expect(await f.pack().taskTransfer(f.read)).toBeNull();
  expect(f.own.store.db.prepare('SELECT * FROM task_plan_team_drafts').all()).toEqual([]);
  await expect(f.pack().teamWorkflowPlans(save)).rejects.toThrow();
});

it('limits team handoff saves to selected current cards with a confirmed receipt', async () => {
  const { pack, save, remote, links, own, scope, store } = await teamPlanHandoff();
  const sent = vi.spyOn(remote, 'teamWorkflowPlans');
  for (const change of [
    { operation: { ...save.operation, mutationId: randomUUID() } },
    { operation: { ...save.operation, previous: { id: randomUUID(), revision: 1 } } },
    { fromTaskPlan: [] },
    { fromTaskPlan: [links[0]!, links[0]!] },
    { fromTaskPlan: [{ ...links[1]!, cardId: randomUUID() }] },
    { fromTaskPlan: [{ ...links[1]!, revision: links[1]!.revision + 1 }] },
    { fromTaskPlan: [{ ...links[1]!, taskId: randomUUID() }] },
    { expectedMemberId: randomUUID() },
    { projectId: randomUUID() },
  ]) await expect(pack().teamWorkflowPlans({ ...save, ...change })).rejects.toThrow();
  store.db.prepare('UPDATE cards SET content_revision = content_revision + 1 WHERE id = ?').run(links[0]!.cardId);
  await expect(pack().teamWorkflowPlans(save)).rejects.toThrow();
  expect(sent).not.toHaveBeenCalled();
  expect(own.store.db.prepare('SELECT * FROM task_plan_team_drafts').all()).toEqual([]);
  expect(store.snapshot(scope.projectId).sessions).toHaveLength(0);
});

it('retains identifiers after a lost team save and reuses the mutation after the device restarts', async () => {
  const f = await teamPlanHandoff();
  let first = true;
  f.via(async (path, response) => {
    if (path.endsWith('/workflow-plans') && first) { first = false; throw Error('reply lost'); }
    return response;
  });
  await expect(f.pack().teamWorkflowPlans(f.save)).rejects.toThrow();
  f.own.reopen();
  const receipt = await f.pack().taskTransfer(f.read);
  expect(receipt).toMatchObject({ state: 'complete', teamDraft: { links: f.links } });
  if (receipt?.state !== 'complete') throw Error();
  expect(receipt.teamDraft?.source).toBeUndefined();
  const retried = await f.pack().teamWorkflowPlans(f.save);
  expect(retried.receipt?.repeated).toBe(true);
  expect(retried.entries).toHaveLength(1);
  expect(await f.pack().taskTransfer(f.read)).toMatchObject({ teamDraft: {
    source: { id: retried.selected!.id, revision: 1 }, links: f.links } });
  expect(f.titles()).toHaveLength(3);
});

it.each(['before', 'after'] as const)('rechecks card bindings after interruption %s the team saves', async phase => {
  const f = await teamPlanHandoff(), send = f.remote.teamWorkflowPlans.bind(f.remote);
  const sent = vi.spyOn(f.remote, 'teamWorkflowPlans').mockImplementationOnce(async input => {
    if (phase === 'after') await send(input);
    throw Error('interrupted');
  });
  await expect(f.pack().teamWorkflowPlans(f.save)).rejects.toThrow('interrupted');
  f.own.reopen();
  f.store.db.prepare('UPDATE cards SET content_revision = content_revision + 1 WHERE id = ?').run(f.links[0]!.cardId);
  const links = f.links.map((item, i) => i ? item : { ...item, revision: item.revision + 1 });
  const latest = { ...f.save, fromTaskPlan: links };
  await expect(f.pack().teamWorkflowPlans(f.save)).rejects.toThrow();
  await expect(f.pack().teamWorkflowPlans({ ...latest, fromTaskPlan: links.slice(1) })).rejects.toThrow();
  const swapped = links.map((item, i) => i < 2 ? { ...item, taskId: links[1 - i]!.taskId } : item);
  await expect(f.pack().teamWorkflowPlans({ ...latest, fromTaskPlan: swapped })).rejects.toThrow();
  f.switchMember(randomUUID());
  await expect(f.pack().teamWorkflowPlans(latest)).rejects.toThrow();
  f.switchMember();
  expect(sent).toHaveBeenCalledTimes(1);
  expect(await f.pack().taskTransfer(f.read)).toMatchObject({ state: 'complete', teamDraft: { links: f.links } });
  const result = await f.pack().teamWorkflowPlans(latest);
  expect(result.receipt).toEqual({ mutationId: f.planId, repeated: phase === 'after' });
  expect(result.entries).toHaveLength(1);
  expect(sent.mock.calls[1]![0]).toEqual(sent.mock.calls[0]![0]);
  f.own.reopen();
  expect(await f.pack().taskTransfer(f.read)).toMatchObject({ teamDraft: {
    links: phase === 'after' ? f.links : links, source: { id: result.selected!.id, revision: 1 } } });
  expect(f.titles()).toHaveLength(3);
  expect(f.store.snapshot(f.projectId).sessions).toHaveLength(0);
});

it('keeps the order when a card in the middle is left out', () => {
  expect(chosenCards(cards, key => key !== 'look').map(({ key, after }) => [key, after])).toEqual([['pages', []], ['home', ['pages']]]);
  expect(chosenCards(cards, key => key === 'home')[0]!.after).toEqual([]);
});

it('creates the first cards in their order, and none of them starts by itself', async () => {
  const f = local(), result = await f.pack().cards({ projectId: f.project.id, action: 'create', columnId: f.columnId, cards, ordered: true });
  expect(f.titles()).toEqual(['Seiten festlegen', 'Aussehen festlegen', 'Startseite bauen']);
  const [pages, look, home] = result.cards.map(({ cardId }) => cardId!);
  expect(cardRunGate(f.store, home!).dependencies.map(({ prerequisiteCardId }) => prerequisiteCardId).sort()).toEqual([pages, look].sort());
  expect(cardRunGate(f.store, pages!).canStart).toBe(true);
  expect(f.store.snapshot(f.project.id).sessions).toEqual([]);
  expect(f.boardChanged).toHaveBeenCalledWith(f.project.id);
});

it('sees whether the folder already holds work', async () => {
  const f = local(), read = () => f.pack().cards({ projectId: f.project.id, action: 'read' });
  // The database of the test lies in the same folder.
  expect(await read()).toEqual({ cards: [], filled: true });
  const empty = join(f.project.path, 'empty');
  for (const name of ['', '.git', 'README.md', 'LICENSE']) mkdirSync(join(empty, name), { recursive: true });
  const other = f.store.createProject({ name: 'Empty', path: empty });
  expect(await f.pack().cards({ projectId: other.id, action: 'read' })).toEqual({ cards: [] });
});

it('creates cards without an order when the person wants that, and all of them or none', async () => {
  const f = local(), call = { projectId: f.project.id, action: 'create' as const, columnId: f.columnId, ordered: false };
  await expect(f.pack().cards({ ...call, cards: [cards[0]!, { ...cards[1]!, title: ' ' }] })).rejects.toThrow('kurzen Titel');
  await expect(f.pack().cards({ ...call, cards: [] })).rejects.toThrow('mindestens eine Karte');
  expect(f.titles()).toEqual([]);
  const result = await f.pack().cards({ ...call, cards });
  expect(cardRunGate(f.store, result.cards[2]!.cardId!).dependencies).toEqual([]);
});

it('refuses the whole pack when the chosen column now starts agents', async () => {
  const f = local(), projectId = f.project.id;
  const create = () => f.pack().cards({ projectId, action: 'create', columnId: f.columnId, cards, ordered: true });
  const queue = { projectId, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null };
  f.store.saveProjectQueue({ ...queue, state: 'running' });
  await expect(create()).rejects.toThrow('Choose a manual column');
  f.store.saveProjectQueue({ ...queue, state: 'off' });
  f.store.updateColumn({ id: f.columnId, autoStart: true, agentId: f.store.agents()[0]!.id });
  await expect(create()).rejects.toThrow('Choose a manual column');
  expect(f.titles()).toEqual([]);
  expect(f.boardChanged).not.toHaveBeenCalled();
});

it('stops between team cards when the queue starts and resumes without duplicates', async () => {
  const f = await cloud(), queue = { projectId: f.projectId, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null };
  let created = 0;
  f.via(async (path, response) => {
    if (path.endsWith('/cards') && ++created === 1) f.store.saveProjectQueue({ ...queue, state: 'running' });
    return response;
  });
  const partial = await f.pack().cards(f.create);
  expect(partial.failure).toContain('Choose a manual column');
  expect(f.titles()).toEqual([cards[0]!.title]);
  expect(created).toBe(1);
  f.store.saveProjectQueue({ ...queue, state: 'off' });
  expect((await f.pack().cards(f.create)).failure).toBeUndefined();
  expect(f.titles()).toEqual(cards.map(({ title }) => title));
  expect(created).toBe(cards.length);
});

it('refuses a starter card when the team queue starts after the last board read', async () => {
  const f = await cloud();
  let status = 0;
  f.via(async (path, response) => {
    if (path.endsWith('/board')) f.store.saveProjectQueue({ projectId: f.projectId, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    if (path.endsWith('/cards')) status = response.status;
    return response;
  });
  const result = await f.pack().cards(f.create);
  expect(status).toBe(409);
  expect(result.failure).toContain('Choose a manual column');
  expect(f.titles()).toEqual([]);
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_creations').pluck().get()).toBe(0);
});

it('explains a missing capability before the first write and keeps the remaining cards after restart', async () => {
  const f = await cloud();
  let writes = 0;
  f.via(async (path, response) => {
    if (path.endsWith('/workspace')) return Response.json({ ...await response.json(), protocolCapabilities: {} });
    if (path.endsWith('/cards')) writes++;
    return response;
  });
  const result = await f.pack().cards(f.create);
  expect(result.failure).toContain('Update the team server');
  expect(writes).toBe(0);
  expect(f.titles()).toEqual([]);
  f.own.reopen();
  expect((await f.pack().cards({ ...f.scope, action: 'read' })).cards).toEqual(result.cards);
  f.via(async (_, response) => response);
  expect((await f.pack().cards(f.create)).failure).toBeUndefined();
  expect(f.titles()).toEqual(cards.map(card => card.title));
});

it('keeps the approved draft pending if an older server takes over after the capability check', async () => {
  let legacy = true;
  const writes: { columnId?: string; manualColumnId?: string; mutationId: string }[] = [];
  const f = await cloud(async (url, init) => {
    if (new URL(url).pathname.endsWith('/cards')) {
      const body = JSON.parse(String(init?.body));
      writes.push(body);
      // Old coordinators only forward the original fields. They require columnId and ignore manualOnly.
      if (legacy) {
        const { columnId, title, mutationId, details, dataState } = body;
        return fetch(url, { ...init, body: JSON.stringify({ columnId, title, mutationId, details, dataState }) });
      }
    }
    return fetch(url, init);
  });
  const queue = { projectId: f.projectId, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null };
  const { digest } = await f.remote.projectPlanning({ projectId: f.projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
  const call = { ...f.create, plan: { id: randomUUID(), confirmed: true as const, digest } };
  f.via(async (path, response) => {
    if (legacy && path.endsWith('/board')) f.store.saveProjectQueue({ ...queue, state: 'running' });
    if (legacy && writes.length && path.endsWith('/workspace')) return Response.json({ protocolCapabilities: {} });
    return response;
  });
  const stopped = await f.pack().cards(call);
  expect(f.titles()).toEqual([]);
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_creations').pluck().get()).toBe(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ manualColumnId: f.columnId });
  expect(writes[0]).not.toHaveProperty('columnId');
  expect(stopped.failure).toContain('Update the team server');
  expect(stopped.cards.every(card => card.cardId === null)).toBe(true);
  // An ordinary card is still allowed to enter this running queue in the same session.
  await f.remote.createCard({ ...f.scope.team, projectId: f.projectId, columnId: f.columnId, title: 'Normal', mutationId: randomUUID() });
  expect(writes[1]).toMatchObject({ columnId: f.columnId });
  expect(writes[1]).not.toHaveProperty('manualColumnId');
  expect(f.titles()).toEqual(['Normal']);
  legacy = false;
  f.store.saveProjectQueue({ ...queue, state: 'off' });
  f.own.reopen();
  const resumed = await f.pack().cards(call);
  expect(resumed.failure).toBeUndefined();
  expect(writes[2]?.mutationId).toBe(writes[0]?.mutationId);
  expect(await f.pack().cards(call)).toEqual(resumed);
  expect(f.titles()).toEqual(['Normal', ...cards.map(card => card.title)]);
  expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
});

it('rejects ambiguous targets and honors a previous client sending the manualOnly flag', async () => {
  const f = await cloud();
  const command = { columnId: f.columnId, title: 'Manuell', mutationId: randomUUID() };
  const manual = { manualColumnId: f.columnId, title: command.title, mutationId: command.mutationId };
  const queue = { projectId: f.projectId, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null };
  expect((await f.post('cards', { ...command, manualColumnId: f.columnId })).status).toBe(400);
  expect((await f.post('cards', { ...manual, manualOnly: false })).status).toBe(400);
  f.store.saveProjectQueue({ ...queue, state: 'running' });
  expect((await f.post('cards', manual)).status).toBe(409);
  expect((await f.post('cards', { ...command, manualOnly: true })).status).toBe(409);
  expect(f.titles()).toEqual([]);
  f.store.saveProjectQueue({ ...queue, state: 'off' });
  const first = await f.post('cards', { ...command, manualOnly: true });
  expect(first.status).toBe(200);
  const { cardId } = await first.json();
  const retried = await f.remote.createCard({ ...f.scope.team, projectId: f.projectId, ...command, manualOnly: true });
  expect(retried).toEqual({ cardId, repeated: true });
  expect(f.titles()).toEqual(['Manuell']);
});

it('returns an existing receipt and still permits ordinary team cards while the queue runs', async () => {
  const f = await cloud();
  const command = { ...f.scope.team, projectId: f.projectId, columnId: f.columnId, title: 'Manuell', mutationId: randomUUID(), manualOnly: true };
  const first = await f.remote.createCard(command, false);
  f.store.saveProjectQueue({ projectId: f.projectId, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
  expect(await f.remote.createCard(command, false)).toEqual({ cardId: first.cardId, repeated: true });
  await f.remote.createCard({ ...f.scope.team, projectId: f.projectId, columnId: f.columnId, title: 'Normal', mutationId: randomUUID() });
  expect(f.titles()).toEqual(['Manuell', 'Normal']);
});

it('writes the cards of a team project to its server, in their order', async () => {
  const f = await cloud(), result = await f.pack().cards(f.create);
  expect(result).toEqual({ cards: f.board().map(({ id, title }, index) => ({ key: cards[index]!.key, title, cardId: id })) });
  expect(f.titles()).toEqual(cards.map(({ title }) => title));
  expect(f.store.card(f.board()[1]!.id).description).toBe('Farben und Schrift.');
  expect(f.before('Startseite bauen')).toEqual(['Aussehen festlegen', 'Seiten festlegen']);
  expect(await f.pack().cards({ ...f.scope, action: 'read' })).toEqual({ cards: [] });
});

it('creates nothing twice when the connection breaks and the app starts again', async () => {
  const f = await cloud();
  let count = 0;
  // The server has the second card, but its answer never arrives.
  f.via(async (path, response) => { if (path.endsWith('/cards') && ++count === 2) throw new Error('Lost reply'); return response; });
  const broken = await f.pack().cards(f.create);
  expect(broken.failure).toBeTruthy();
  expect(broken.cards.map(({ cardId }) => cardId !== null)).toEqual([true, false, false]);
  f.own.reopen();
  expect((await f.pack().cards({ ...f.scope, action: 'read' })).cards.map(({ cardId }) => cardId !== null)).toEqual([true, false, false]);
  // What the window shows by now does not matter. The saved commands go on.
  const rest = await f.pack().cards({ ...f.create, cards: [{ ...cards[0]!, title: 'Etwas anderes' }] });
  expect(rest.failure).toBeUndefined();
  expect(f.titles()).toEqual(cards.map(({ title }) => title));
  expect(f.before('Startseite bauen')).toEqual(['Aussehen festlegen', 'Seiten festlegen']);
  expect(await f.pack().cards({ ...f.scope, action: 'read' })).toEqual({ cards: [] });
});

it('lets the person change or drop the rest', async () => {
  const f = await cloud();
  let count = 0;
  f.via(async (path, response) => path.endsWith('/cards') && ++count === 2 ? new Response('{"error":"no"}', { status: 400, headers: { 'Content-Type': 'application/json' } }) : response);
  // The server refused this card as it is, so repeating it would not help.
  expect((await f.pack().cards(f.create)).failure).toContain('400');
  expect(await f.pack().cards({ ...f.scope, action: 'read' })).toEqual({ cards: [] });
  f.via(async (path, response) => { if (path.endsWith('/cards')) throw new Error('Lost reply'); return response; });
  await f.pack().cards({ ...f.create, cards: [cards[2]!] });
  expect((await f.pack().cards({ ...f.scope, action: 'read' })).cards).toEqual([{ key: 'home', title: 'Startseite bauen', cardId: null }]);
  await f.pack().cards({ ...f.scope, action: 'drop' });
  expect(await f.pack().cards({ ...f.scope, action: 'read' })).toEqual({ cards: [] });
});

it('says when only the order is missing', async () => {
  const f = await cloud();
  f.via(async (path, response) => { if (path.endsWith('/manager/order')) throw new Error('Lost reply'); return response; });
  const result = await f.pack().cards(f.create);
  expect(result).toMatchObject({ unordered: true });
  expect(result.failure).toBeUndefined();
  expect(f.titles()).toHaveLength(3);
});

it('refuses protected texts before the first card is there', async () => {
  const f = await cloud();
  await expect(f.pack().cards({ ...f.create, cards: [cards[0]!, { ...cards[1]!, description: 'password=hunter2-synthetic-secret' }] })).rejects.toThrow(CARD_DETAILS_PROTECTED);
  expect(f.titles()).toEqual([]);
  await expect(f.pack().cards({ ...f.create, projectId: 'forged' })).rejects.toThrow('Projekt');
});

it('adds rules with the most important one first and never twice', () => {
  const f = local(), rules = ['Ziel: ein kleiner Laden.', 'Nur machen, was auf der Karte steht.', 'Fertig heißt ausprobiert.'];
  expect(addStarterRules(f.store, { projectId: f.project.id, rules }).map(({ body }) => body)).toEqual(rules);
  const [first] = addStarterRules(f.store, { projectId: f.project.id, rules: [...rules, ` ${rules[0]} `, 'Neu dazu.'] });
  expect(first!.body).toBe('Neu dazu.');
  expect(listReviewRules(f.store, f.project.id)).toHaveLength(4);
  expect(reviewRulePromptContext(f.store, f.project.id)).toMatchObject({ included: 4 });
  deleteReviewRule(f.store, { projectId: f.project.id, id: first!.id });
  expect(listReviewRules(f.store, f.project.id).map(({ body }) => body)).toEqual(rules);
  expect(() => addStarterRules(f.store, { projectId: f.project.id, rules: Array.from({ length: 16 }, (_, index) => `Regel ${index}`) })).toThrow();
});

it('counts rules from separate comments even when their wording is the same', () => {
  const { store, project: { id: projectId }, columnId } = local();
  const proposal = { title: 'Plan', explanation: 'Check', cards: [{ title: 'Work', description: 'Do it.' }], columnIds: [columnId] };
  const plan = saveReviewedPlan(store, { projectId, request: 'Do it', proposal });
  for (let index = 0; index < 29; index++) {
    const comment = createPlanComment(store, { planId: plan.id, fingerprint: plan.fingerprint, line: 1, body: 'Check error states.' });
    createReviewRuleFromComment(store, { projectId, sourceKind: 'plan', sourceId: comment.id });
  }
  expect(() => addStarterRules(store, { projectId, rules: ['Erste.', 'Zweite.'] })).toThrow('Maximal 30 Projektregeln');
  expect(listReviewRules(store, projectId)).toHaveLength(29);
  expect(addStarterRules(store, { projectId, rules: ['Check error states.', 'Erste.', 'Erste.'] })).toHaveLength(30);
  expect(() => addStarterRules(store, { projectId, rules: ['Zweite.'] })).toThrow('Maximal 30 Projektregeln');
});

it('keeps the rules of an earlier version of the app', () => {
  const f = local(), { store, project } = f;
  const proposal = { title: 'Plan', explanation: 'Check', cards: [{ title: 'Work', description: 'Do it.' }], columnIds: [f.columnId] };
  const plan = saveReviewedPlan(store, { projectId: project.id, request: 'Do it', proposal });
  const comment = createPlanComment(store, { planId: plan.id, fingerprint: plan.fingerprint, line: 1, body: 'Check error states.' });
  const rule = createReviewRuleFromComment(store, { projectId: project.id, sourceKind: 'plan', sourceId: comment.id });
  // The table as the earlier version made it.
  const sql = (store.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'review_rules'").pluck().get() as string).replace(",'starter'", '').replace('review_rules', 'review_rules_old');
  store.db.exec(`${sql}; INSERT INTO review_rules_old SELECT * FROM review_rules; DROP TABLE review_rules; ALTER TABLE review_rules_old RENAME TO review_rules`);
  expect(() => addStarterRules(store, { projectId: project.id, rules: ['Neu.'] })).toThrow('CHECK');
  f.reopen();
  expect(addStarterRules(f.store, { projectId: project.id, rules: ['Neu.'] }).map(({ body }) => body)).toEqual(['Neu.', 'Check error states.']);
  expect(createReviewRuleFromComment(f.store, { projectId: project.id, sourceKind: 'plan', sourceId: comment.id }).id).toBe(rule.id);
  expect(f.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_review_rules_project'").get()).toBeTruthy();
});

it('accepts a confirmed draft once in a manual column and rejects missing prerequisites before writing', async () => {
  const f = local(), projectId = f.project.id;
  const { digest } = projectPlanningData(f.store, projectId, { action: 'read', source: 'ideas', whole: true });
  const call = { action: 'create' as const, projectId, columnId: f.columnId, ordered: true,
    plan: { id: randomUUID(), confirmed: true as const, digest }, cards: cards.map(card => ({ ...card, priority: 'high' as const })) };
  await expect(f.pack().cards({ ...call, cards: call.cards.slice(1) })).rejects.toThrow();
  await expect(f.pack().cards({ ...call, plan: { ...call.plan, confirmed: false } } as never)).rejects.toThrow();
  expect(f.titles()).toEqual([]);
  const first = await f.pack().cards(call);
  f.reopen();
  expect(await f.pack().cards(call)).toEqual(first);
  expect(f.titles()).toHaveLength(3);
  const last = first.cards.at(-1)!.cardId!;
  expect(f.store.card(last).priority).toBe('high');
  expect(cardRunGate(f.store, last).dependencies).toHaveLength(2);
  expect(f.store.snapshot(projectId).sessions).toEqual([]);
  await expect(f.pack().cards({ ...call, plan: { ...call.plan, id: randomUUID() } })).rejects.toThrow('Reload');
});

it('distinguishes a rejected local approval from a lost reply after commit and binds the plan across restarts', async () => {
  const f = local(), projectId = f.project.id;
  const digest = () => projectPlanningData(f.store, projectId, { action: 'read', source: 'ideas', whole: true }).digest;
  const call = { action: 'create' as const, projectId, columnId: f.columnId, ordered: true, cards,
    plan: { id: randomUUID(), confirmed: true as const, digest: digest() } };
  const pack = f.pack();
  await expect(pack.submit({ ...call, cards: cards.slice(1) })).resolves.toEqual({ cards: [], notApplied: true });
  expect(f.titles()).toEqual([]);
  f.boardChanged.mockImplementationOnce(() => { throw Error('Synthetic private error'); });
  await expect(pack.submit(call)).rejects.toThrow('Reload');
  const ids = f.store.snapshot(projectId).cards.map(card => card.id).sort();
  f.reopen();
  expect((await f.pack().submit(call)).cards.map(card => card.cardId).sort()).toEqual(ids);
  const changed = { ...call, plan: { ...call.plan, digest: digest() }, cards: [{ ...cards[0]!, title: 'Revised' }] };
  await expect(f.pack().submit(changed)).rejects.toThrow('Reload');
  await expect(f.pack().cards({ ...call, plan: changed.plan })).rejects.toThrow('Reload');
  expect(f.titles()).toEqual(cards.map(card => card.title));
  expect(f.boardChanged).toHaveBeenCalledOnce();
  expect(f.store.snapshot(projectId).sessions).toEqual([]);
});

it('associates an old receipt on exact replay without storing another copy of the plan', async () => {
  const f = local(), projectId = f.project.id, columnId = f.columnId, card = cards[0]!;
  const plan = { id: randomUUID(), confirmed: true as const, digest: 'original' };
  const call = { action: 'create' as const, projectId, columnId, ordered: true, cards: [card], plan };
  const approval = createHash('sha256').update(JSON.stringify([projectId, undefined, columnId, [card], plan])).digest('hex');
  const existing = f.store.createCard({ projectId, columnId, title: card.title });
  f.store.db.exec('CREATE TABLE task_plan_receipts (approval TEXT PRIMARY KEY, ids_json TEXT NOT NULL)');
  f.store.db.prepare('INSERT INTO task_plan_receipts VALUES (?, ?)').run(approval, JSON.stringify([existing.id]));
  f.reopen();
  expect((await f.pack().cards(call)).cards[0]?.cardId).toBe(existing.id);
  expect(f.store.db.prepare('SELECT * FROM task_plan_bindings').all()).toEqual([
    { project_id: projectId, workspace_id: '', member_id: '', plan_id: plan.id, approval },
  ]);
  const { digest } = projectPlanningData(f.store, projectId, { action: 'read', source: 'ideas', whole: true });
  await expect(f.pack().cards({ ...call, plan: { ...plan, digest } })).rejects.toThrow('Reload');
  expect(f.titles()).toEqual([card.title]);
});

it('never reports a competing, pending or already completed team transfer as unstarted', async () => {
  const f = await cloud(), team = f.scope.team, pack = f.pack();
  const digest = async () => (await f.remote.projectPlanning({ projectId: f.projectId, ...team }, { action: 'read', source: 'ideas', whole: true })).digest;
  const call = { ...f.create, plan: { id: randomUUID(), confirmed: true as const, digest: await digest() } };
  expect(await pack.submit({ ...call, plan: { ...call.plan, digest: 'stale' } })).toEqual({ cards: [], notApplied: true });
  let lose = true;
  f.via(async (path, response) => {
    if (lose && path.endsWith('/cards')) { lose = false; throw Error('Lost reply'); }
    return response;
  });
  const first = pack.submit(call);
  await expect(pack.submit(call)).rejects.toThrow('Reload');
  expect((await first).failure).toBeTruthy();
  expect(f.titles()).toEqual([cards[0]!.title]);
  f.own.reopen();
  await expect(f.pack().submit({ ...call, cards: cards.slice(0, 1) })).rejects.toThrow('Reload');
  const done = await f.pack().submit(call);
  expect(done.cards.map(card => card.cardId)).toEqual(f.board().map(card => card.id));
  f.own.reopen();
  expect(await f.pack().submit(call)).toEqual(done);
  await expect(f.pack().submit({ ...call, plan: { ...call.plan, digest: await digest() },
    cards: [{ ...cards[0]!, description: 'Revised' }] })).rejects.toThrow('Reload');
  expect(await f.pack().submit({ ...call, team: { ...team, expectedMemberId: randomUUID() } })).toEqual({ cards: [], notApplied: true });
  const localProject = f.own.project.id;
  const localDigest = projectPlanningData(f.own.store, localProject, { action: 'read', source: 'ideas', whole: true }).digest;
  const localResult = await f.own.pack().submit({ ...call, projectId: localProject, team: undefined, columnId: f.own.columnId,
    plan: { ...call.plan, digest: localDigest } });
  expect(localResult.cards).toHaveLength(cards.length);
  expect(localResult.cards[0]?.cardId).not.toBe(done.cards[0]?.cardId);
  expect(f.titles()).toEqual(cards.map(card => card.title));
  expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
});

it('stops a partial transfer on lost planning rights and frees unsent items on drop', async () => {
  const f = await cloud();
  const { digest } = await f.remote.projectPlanning({ projectId: f.projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
  const call = { ...f.create, plan: { id: randomUUID(), confirmed: true as const, digest } };
  const read = f.remote.projectPlanning.bind(f.remote);
  const permissions = vi.spyOn(f.remote, 'projectPlanning').mockImplementation(async (...args) => {
    const data = await read(...args);
    return f.titles().length ? { ...data, canPlan: false } : data;
  });
  const pack = f.pack();
  expect((await pack.submit(call)).failure).toBeTruthy();
  expect(f.titles()).toEqual([cards[0]!.title]);
  permissions.mockRestore();
  await pack.cards({ ...f.scope, action: 'drop' });
  expect(f.own.store.db.prepare('SELECT position FROM task_plan_items ORDER BY position').pluck().all()).toEqual([0]);
  expect(f.titles()).toHaveLength(1);
});

it('keeps the in-flight reservation when the second team reply is lost before restart', async () => {
  const f = await cloud();
  const { digest } = await f.remote.projectPlanning({ projectId: f.projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
  const call = { ...f.create, plan: { id: randomUUID(), confirmed: true as const, digest } };
  const create = f.remote.createCard.bind(f.remote);
  vi.spyOn(f.remote, 'createCard').mockImplementation(async (...args) => {
    const reply = await create(...args);
    if (f.titles().length === 2) throw Error('reply lost');
    return reply;
  });
  expect((await f.pack().submit(call)).failure).toBeTruthy();
  f.own.reopen();
  await f.pack().cards({ ...f.scope, action: 'drop' });
  expect(f.own.store.db.prepare('SELECT position FROM task_plan_items ORDER BY position').pluck().all()).toEqual([0, 1]);
  expect(f.titles()).toHaveLength(2);
});

it('keeps a dropped team transfer from silently issuing fresh card commands under the same plan ID', async () => {
  const f = await cloud();
  const { digest } = await f.remote.projectPlanning({ projectId: f.projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
  const call = { ...f.create, plan: { id: randomUUID(), confirmed: true as const, digest } };
  f.via(async (path, response) => {
    if (!path.endsWith('/workspace')) return response;
    const workspace = await response.json();
    delete workspace.protocolCapabilities.manualCardCreation;
    return Response.json(workspace);
  });
  expect((await f.pack().submit(call)).failure).toContain('Update the team server');
  await f.pack().cards({ ...f.scope, action: 'drop' });
  f.own.reopen();
  f.via(async (_, response) => response);
  expect(await f.pack().taskTransfer({ ...f.scope, action: 'read' })).toBeNull();
  await expect(f.pack().submit(call)).rejects.toThrow('Reload');
  expect(f.titles()).toEqual([]);
});

it('acknowledges local cards only in the same commit as their saved workflow draft', async () => {
  const f = local(), projectId = f.project.id, planId = randomUUID();
  const { digest } = projectPlanningData(f.store, projectId, { action: 'read', source: 'ideas', whole: true });
  const read = { projectId, action: 'read' as const };
  const submit = { action: 'create' as const, projectId, columnId: f.columnId, ordered: true, cards,
    plan: { id: planId, confirmed: true as const, digest } };
  const cardIds = (await f.pack().submit(submit)).cards.map(card => card.cardId!);
  const input = { projectId, taskPlanId: planId, name: 'Pages', cardIds,
    steps: [{ id: randomUUID(), columnId: f.columnId, agentId: null, requireApproval: false }] };
  // An unrelated project, a stale receipt and invalid steps must not consume the handoff.
  const path = join(f.project.path, 'other');
  mkdirSync(path);
  const other = f.store.createProject({ name: 'Other', path });
  expect(() => f.pack().createWorkflow({ ...input, projectId: other.id })).toThrow();
  expect(() => f.pack().createWorkflow({ ...input, taskPlanId: randomUUID() })).toThrow();
  expect(() => f.pack().createWorkflow({ ...input, steps: [] })).toThrow();
  f.reopen();
  expect(await f.pack().taskTransfer(read)).toEqual({ state: 'complete', planId, cardIds });
  expect(f.store.snapshot(projectId).workflows).toHaveLength(0);
  const picked = cardIds.slice(0, 2);
  const draft = f.pack().createWorkflow({ ...input, cardIds: picked });
  expect(draft).toMatchObject({ state: 'draft', cardIds: picked });
  f.reopen();
  expect(await f.pack().taskTransfer(read)).toBeNull();
  expect(() => f.pack().createWorkflow(input)).toThrow();
  expect(f.store.snapshot(projectId).workflows.map(item => item.id)).toEqual([draft.id]);
  expect(f.store.snapshot(projectId).sessions).toHaveLength(0);
  expect(f.titles()).toEqual(cards.map(card => card.title));
});

it('finds an unseen local receipt after reopening the database without the original request or any plan text', async () => {
  const f = local(), projectId = f.project.id, planId = randomUUID();
  const { digest } = projectPlanningData(f.store, projectId, { action: 'read', source: 'ideas', whole: true });
  const read = { projectId, action: 'read' as const };
  const submit = { action: 'create' as const, projectId, columnId: f.columnId, ordered: true, cards,
    plan: { id: planId, confirmed: true as const, digest } };
  f.boardChanged.mockImplementationOnce(() => { throw Error('Lost renderer reply'); });
  await expect(f.pack().submit(submit)).rejects.toThrow('Reload');
  f.reopen();
  const cardIds = f.store.snapshot(projectId).cards.sort((a, b) => a.position - b.position).map(card => card.id);
  const saved = { state: 'complete', planId, cardIds };
  const pack = f.pack();
  expect(await pack.taskTransfer(read)).toEqual(saved);
  expect(f.store.db.prepare('SELECT * FROM task_plan_unseen').all()).toEqual([{ approval: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
  // The profile backup includes this same committed transfer. Never start the restored copy.
  await protectLocalProfile(f.project.path, 'next-version');
  const copy = new Database(recoverLocalCopy(f.project.path)!.database, { readonly: true });
  try {
    expect(copy.prepare(`SELECT plan_id, ids_json FROM task_plan_unseen JOIN task_plan_bindings USING (approval)
      JOIN task_plan_receipts USING (approval)`).all()).toEqual([{ plan_id: planId, ids_json: JSON.stringify(cardIds) }]);
  } finally { copy.close(); }
  expect(await pack.taskTransfer({ ...read, projectId: randomUUID() })).toBeNull();
  await expect(pack.taskTransfer({ projectId, action: 'acknowledge', planId: randomUUID() })).rejects.toThrow('Reload');
  expect(await pack.taskTransfer({ projectId, action: 'resume', planId })).toEqual(saved);
  expect(f.boardChanged).toHaveBeenCalledOnce();
  expect(await pack.taskTransfer({ projectId, action: 'acknowledge', planId })).toBeNull();
  f.reopen();
  expect(await f.pack().taskTransfer(read)).toBeNull();
  expect((await f.pack().submit(submit)).cards.map(card => card.cardId)).toEqual(cardIds);
  expect(await f.pack().taskTransfer({ projectId, action: 'acknowledge', planId })).toBeNull();
  expect(await f.pack().taskTransfer(read)).toBeNull();
  expect(f.titles()).toEqual(cards.map(card => card.title));
});

it('keeps an unseen receipt until acknowledged and ignores stale acknowledgements of a previous transfer', async () => {
  const f = local(), projectId = f.project.id, pack = f.pack();
  const create = (id: string, title: string) => pack.submit({ action: 'create', projectId, columnId: f.columnId, ordered: true,
    cards: [{ ...cards[0]!, title }], plan: { id, confirmed: true, digest: projectPlanningData(f.store, projectId, { action: 'read', source: 'ideas', whole: true }).digest } });
  const first = randomUUID(), second = randomUUID(), seen = { projectId, action: 'acknowledge' as const, planId: first };
  await create(first, 'First');
  expect(await create(second, 'Second')).toEqual({ cards: [], notApplied: true });
  expect(f.titles()).toEqual(['First']);
  await pack.taskTransfer(seen);
  await create(second, 'Second');
  await pack.taskTransfer(seen);
  expect(await pack.taskTransfer({ projectId, action: 'read' })).toMatchObject({ state: 'complete', planId: second });
  expect(f.titles()).toEqual(['First', 'Second']);
});

it('checks current team access before showing or resuming a transfer and never sends from a read', async () => {
  const f = await cloud(), planId = randomUUID(), { projectId } = f;
  const { digest } = await f.remote.projectPlanning({ projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
  const read = { ...f.scope, action: 'read' as const }, resume = { ...f.scope, action: 'resume' as const, planId };
  const acknowledge = { ...f.scope, action: 'acknowledge' as const, planId };
  let writes = 0;
  f.via(async (path, response) => {
    if (path.endsWith('/cards') && ++writes === 1) throw Error('Dropped reply');
    return response;
  });
  expect((await f.pack().submit({ ...f.create, plan: { id: planId, confirmed: true, digest } })).failure).toBeTruthy();
  f.own.reopen();
  const pack = f.pack();
  const pending = { state: 'pending', planId, titles: cards.map(card => card.title) };
  expect(await pack.taskTransfer(read)).toEqual(pending);
  expect(await pack.taskTransfer({ ...read, team: { ...read.team, expectedMemberId: randomUUID() } })).toBeNull();
  expect(await pack.taskTransfer({ ...read, team: { ...read.team, workspaceId: randomUUID() } })).toBeNull();
  await expect(pack.taskTransfer(acknowledge)).rejects.toThrow('Reload');
  await expect(pack.taskTransfer({ ...resume, planId: randomUUID() })).rejects.toThrow('Reload');
  // A stale click from a stopped addition cannot resume a new card transfer with the same plan ID.
  await expect(pack.taskTransfer({ ...resume, deliveryId: randomUUID() })).rejects.toThrow('Reload');
  f.via(async (path, response) => {
    if (path.endsWith('/project-planning')) f.switchMember(randomUUID());
    return response;
  });
  await expect(pack.taskTransfer(read)).rejects.toThrow('Reload');
  await expect(pack.taskTransfer(resume)).rejects.toThrow('Reload');
  f.switchMember();
  f.via(async (path, response) => path.endsWith('/project-planning')
    ? Response.json({ ...await response.json(), canPlan: false, canApply: false }) : response);
  await expect(pack.taskTransfer(read)).rejects.toThrow('Reload');
  await expect(pack.taskTransfer(resume)).rejects.toThrow('Reload');
  await expect(pack.cards(read)).rejects.toThrow('Reload');
  expect(writes).toBe(1);
  expect(f.titles()).toEqual([cards[0]!.title]);
  // A team command created before the marker table existed still has its binding and durable progress.
  f.own.store.db.exec('DROP TABLE task_plan_unseen');
  f.own.reopen();
  f.via(async (path, response) => { if (path.endsWith('/cards')) writes++; return response; });
  expect(await f.pack().taskTransfer(read)).toEqual(pending);
  const done = await f.pack().taskTransfer(resume);
  expect(done).toEqual({ state: 'complete', planId, cardIds: f.board().map(card => card.id) });
  expect(f.before(cards[2]!.title)).toEqual([cards[1]!.title, cards[0]!.title]);
  f.own.reopen();
  f.switchMember(randomUUID());
  await expect(f.pack().taskTransfer(read)).rejects.toThrow('Reload');
  await expect(f.pack().taskTransfer(acknowledge)).rejects.toThrow('Reload');
  f.switchMember();
  expect(await f.pack().taskTransfer(read)).toEqual(done);
  expect(await f.pack().taskTransfer(resume)).toEqual(done);
  expect(writes).toBe(cards.length + 1);
  expect(await f.pack().taskTransfer(acknowledge)).toBeNull();
  expect(await f.pack().taskTransfer(read)).toBeNull();
  expect(f.titles()).toEqual(cards.map(card => card.title));
  expect(f.store.snapshot(projectId).sessions).toEqual([]);
});

it.each([false, true])('links a new stage to the exact earlier cards and receipts only its children (team %s)', async shared => {
  const team = shared ? await cloud() : undefined;
  const device = team?.own ?? local(), pack = team?.pack ?? device.pack;
  const scope = team?.scope ?? { projectId: device.project.id }, { projectId } = scope;
  const create = { ...scope, action: 'create' as const, columnId: team?.columnId ?? device.columnId, ordered: true };
  const query = { action: 'read', source: 'ideas', whole: true } as const;
  const digest = async () => (team ? await team.remote.projectPlanning({ projectId, ...team.scope.team }, query)
    : projectPlanningData(device.store, projectId, query)).digest;
  const previous = { id: randomUUID(), confirmed: true as const, digest: await digest() };
  const earlier = await pack().submit({ ...create, cards: cards.slice(0, 2), plan: previous });
  const first = earlier.cards[0]!.cardId!, parent = earlier.cards[1]!.cardId!;
  await pack().taskTransfer({ ...scope, action: 'acknowledge', planId: previous.id });
  const existing = [{ cardId: parent, revision: 1 }], planId = randomUUID();
  const next = [
    { ...cards[0]!, title: 'Build navigation', existing },
    { ...cards[1]!, title: 'Check the menu', existing },
  ];
  await expect(pack().cards({ ...create, cards: next })).rejects.toThrow(); // A template has no such confirmation.
  const call = { ...create, cards: next, plan: { id: planId, confirmed: true as const, digest: await digest() } };
  let links = 0;
  team?.via(async (path, response) => {
    if (response.ok && path.endsWith('/manager/order') && ++links === 1) throw Error('Lost');
    return response;
  });
  const result = await pack().submit(call);
  if (team) expect(result.unordered).toBe(true);
  else expect(result.failure).toBeUndefined();
  const resume = { ...scope, action: 'resume' as const, planId };
  const cardIds = result.cards.map(card => card.cardId!);
  expect(cardIds).toHaveLength(2);
  device.reopen();
  if (team) {
    team.switchMember(randomUUID());
    await expect(pack().taskTransfer(resume)).rejects.toThrow('Reload');
    expect(links).toBe(1);
    team.switchMember();
    team.via(async (path, response) => path.endsWith('/project-planning')
      ? Response.json({ ...await response.json(), canApply: false }) : response);
    await expect(pack().taskTransfer(resume)).rejects.toThrow('Reload');
    expect(links).toBe(1);
    team.via(async (path, response) => { if (path.endsWith('/manager/order')) links++; return response; });
  }
  expect(await pack().taskTransfer(resume)).toEqual({ state: 'complete', planId, cardIds });
  expect(await pack().submit(call)).toEqual({ cards: result.cards });
  await expect(pack().cards({ ...call, cards: next.map(card => ({ ...card, existing: [] })) })).rejects.toThrow('Reload');
  if (team) expect(links).toBe(3);
  const store = team?.store ?? device.store;
  const before = (id: string) => (team ? teamRunGate(store, projectId, id, true) : cardRunGate(store, id))
    .dependencies.map(item => item.prerequisiteCardId).sort();
  expect(before(parent)).toEqual([first]);
  expect(before(cardIds[0]!)).toEqual([parent]);
  expect(before(cardIds[1]!)).toEqual([parent, cardIds[0]!].sort());
  expect(store.snapshot(projectId).cards).toHaveLength(4);
  expect(store.snapshot(projectId).sessions).toEqual([]);
});

it('rejects invalid existing prerequisites before committing any local part of the plan', async () => {
  const f = local(), projectId = f.project.id, columnId = f.columnId;
  const parent = f.store.createCard({ projectId, columnId, title: 'Earlier' });
  const path = join(f.project.path, 'other');
  mkdirSync(path);
  const other = f.store.createProject({ name: 'Other', path });
  const foreign = f.store.createCard({ projectId: other.id, columnId: f.store.snapshot(other.id).columns[0]!.id, title: 'Earlier' });
  const ref = { cardId: parent.id, revision: 0 };
  const check = async (existing: NonNullable<StarterCard['existing']>) => {
    const { digest } = projectPlanningData(f.store, projectId, { action: 'read', source: 'ideas', whole: true });
    const result = await f.pack().submit({ projectId, columnId, action: 'create', ordered: true,
      plan: { id: randomUUID(), confirmed: true, digest }, cards: [cards[0]!, { ...cards[1]!, existing }] });
    expect(result).toEqual({ cards: [], notApplied: true });
  };
  await check([ref, ref]);
  await check([{ cardId: foreign.id, revision: 0 }]);
  await check([{ ...ref, revision: -1 }]);
  await check([{ ...ref, revision: 0.5 }]);
  await check([{ ...ref, cardId: 'pages' }]);
  const eight = Array.from({ length: 8 }, (_, i) => ({
    cardId: f.store.createCard({ projectId, columnId, title: 'Prior ' + i }).id, revision: 0,
  }));
  await check(eight); // Plus one new prerequisite.
  const create = f.store.createCard.bind(f.store);
  const write = vi.spyOn(f.store, 'createCard').mockImplementationOnce(create)
    .mockImplementationOnce(() => { throw Error('Interrupted'); });
  await check([ref]); // The first new card and its pending receipt must roll back with the second.
  expect(write).toHaveBeenCalledTimes(2);
  write.mockRestore();
  f.store.updateCard({ id: parent.id, title: 'Revised' });
  await check([ref]);
  f.store.setCardArchived({ id: parent.id, archived: true });
  const revision = f.store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(parent.id) as number;
  await check([{ ...ref, revision }]);
  expect(f.store.db.prepare('SELECT count(*) FROM cards WHERE project_id=?').pluck().get(projectId)).toBe(9);
  expect(f.store.db.prepare('SELECT count(*) FROM task_plan_bindings').pluck().get()).toBe(0);
  expect(f.boardChanged).not.toHaveBeenCalled();
});

it.each([false, true])('rejects a newly marked reference without creating any cards and preserves completed receipts (team %s)', async shared => {
  const team = shared ? await cloud() : undefined;
  const device = team?.own ?? local(), store = team?.store ?? device.store, pack = team?.pack ?? device.pack;
  const scope = team?.scope ?? { projectId: device.project.id }, { projectId } = scope;
  const columnId = team?.columnId ?? device.columnId;
  const id = store.createCard({ projectId, columnId, title: 'Earlier' }).id;
  const query = { action: 'read', source: 'ideas', whole: true } as const;
  const plan = async (title: string) => {
    const { digest } = team ? await team.remote.projectPlanning({ projectId, ...team.scope.team }, query)
      : projectPlanningData(store, projectId, query);
    return { ...scope, columnId, action: 'create' as const, ordered: true,
      plan: { id: randomUUID(), confirmed: true as const, digest },
      cards: [{ ...cards[0]!, title, existing: [{ cardId: id, revision: 0 }] }] };
  };
  const first = await plan('Already linked'), sent = await pack().submit(first);
  expect(sent.cards[0]?.cardId).toBeTruthy();
  await pack().taskTransfer({ ...scope, action: 'acknowledge', planId: first.plan.id });
  const next = await plan('Not yet linked');
  if (team) {
    // An older coordinator cannot attest to the current marker. An exact receipt
    // remains readable, but the client must not add another link on that basis.
    const unavailable = vi.spyOn(team.remote, 'cardReferences').mockResolvedValue(undefined);
    expect((await pack().submit(first)).cards).toEqual(sent.cards);
    expect(unavailable).not.toHaveBeenCalled();
    expect(await pack().submit(next)).toEqual({ cards: [], notApplied: true });
    expect(unavailable).toHaveBeenCalledOnce();
    unavailable.mockRestore();
  }
  const references = (request: ReferenceRequest) => team ? team.remote.cardReferences({ projectId, ...team.scope.team }, request)
    : localCardReferences(store, request);
  const preview = await references({ projectId, action: 'preview', cardIds: [id] });
  await references({ projectId, action: 'convert', confirmed: true, cards: [{ id, stamp: preview!.preview![0]!.stamp }] });
  expect(store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(id)).toBe(0);
  expect(await pack().submit(next)).toEqual({ cards: [], notApplied: true });
  expect((await pack().submit(first)).cards).toEqual(sent.cards);
  expect(store.snapshot(projectId).cards.map(c => c.title).sort()).toEqual(['Already linked', 'Earlier']);
  expect(store.snapshot(projectId).sessions).toEqual([]);
});

it('checks the confirmed team revision before creation and again between new cards', async () => {
  const f = await cloud(), projectId = f.projectId;
  const { id } = f.store.createCard({ projectId, columnId: f.columnId, title: 'Earlier' });
  f.store.updateCard({ id, title: 'New name' });
  const { digest } = await f.remote.projectPlanning({ projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
  const call = (revision: number) => ({ ...f.create, plan: { id: randomUUID(), confirmed: true as const, digest },
    cards: [cards[0]!, { ...cards[1]!, existing: [{ cardId: id, revision }] }] });
  const write = vi.spyOn(f.remote, 'createCard');
  expect(await f.pack().submit(call(0))).toEqual({ cards: [], notApplied: true });
  expect(write).not.toHaveBeenCalled();
  f.via(async (path, response) => {
    if (response.ok && path.endsWith('/cards')) f.store.updateCard({ id, title: 'Updated during transfer' });
    return response;
  });
  const result = await f.pack().submit(call(1));
  expect(result.failure).toBeTruthy();
  expect(result.cards[1]!.cardId).toBeNull();
  expect(write).toHaveBeenCalledTimes(1);
  expect(f.store.snapshot(projectId).sessions).toEqual([]);
});

it.each(['single', 'edited single', 'archived single', 'archived independent'] as const)(
  'checks every card after losing the last creation reply, including a plan without any links (%s)', async mode => {
    const f = await cloud(), planId = randomUUID();
    const { digest } = await f.remote.projectPlanning({ projectId: f.projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
    const batch = mode === 'archived independent' ? [cards[0]!, cards[1]!, { ...cards[2]!, after: [] }] : [cards[0]!];
    const call = { ...f.create, cards: batch, plan: { id: planId, confirmed: true as const, digest } };
    let writes = 0;
    const link = vi.spyOn(f.remote, 'changeTeamRunOrder');
    f.via(async (path, response) => {
      if (response.ok && path.endsWith('/cards') && ++writes === batch.length) throw Error('Lost');
      return response;
    });
    expect((await f.pack().submit(call)).failure).toBeTruthy();
    const cardIds = f.board().map(card => card.id);
    expect(cardIds).toHaveLength(batch.length);
    const archived = mode.startsWith('archived');
    if (archived) f.store.setCardArchived({ id: cardIds.at(-1)!, archived: true });
    if (mode === 'edited single') await f.remote.setCardTitle({ ...f.scope.team, projectId: f.projectId,
      cardId: cardIds[0]!, expectedRevision: 0, mutationId: randomUUID(), title: 'Edited in the meantime' });

    // The local work item has not seen the last creation receipt yet.
    f.own.reopen();
    const result = await f.pack().taskTransfer({ ...f.scope, action: 'resume', planId });
    if (archived) expect(result).toMatchObject({ state: 'pending', planId });
    else expect(result).toEqual({ state: 'complete', planId, cardIds });
    if (mode === 'edited single') expect(f.titles()).toEqual(['Edited in the meantime']);
    expect(f.own.store.db.prepare('SELECT count(*) FROM task_plan_receipts').pluck().get()).toBe(archived ? 0 : 1);
    expect(f.store.db.prepare('SELECT count(*) FROM team_card_creations').pluck().get()).toBe(batch.length);
    expect(writes).toBe(batch.length + 1);
    expect(link).not.toHaveBeenCalled();
  });

it.each(['keep', 'remove'] as const)('uses the moved card revision before linking and respects a later decision after restart (%s)', async action => {
  const f = await cloud(), planId = randomUUID(), target = f.store.snapshot(f.projectId).columns.find(c => c.name === 'Executing')!;
  const { digest } = await f.remote.projectPlanning({ projectId: f.projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
  const call = { ...f.create, plan: { id: planId, confirmed: true as const, digest } };
  const resume = { ...f.scope, action: 'resume' as const, planId };
  const links = vi.spyOn(f.remote, 'changeTeamRunOrder');
  let writes = 0, orders = 0;
  f.via(async (path, response) => {
    if (response.ok && path.endsWith('/cards') && ++writes === 2) throw Error('Lost creation response');
    if (response.ok && path.endsWith('/manager/order') && ++orders === 1) throw Error('Lost link response');
    return response;
  });
  expect((await f.pack().submit(call)).failure).toBeTruthy();
  expect(f.board()).toHaveLength(2);
  const partial = await f.pack().taskTransfer({ ...f.scope, action: 'read' });
  expect(partial).not.toHaveProperty('orderPending');
  const keep = { ...f.scope, planId, action: 'keepCards' as const, confirmed: true as const, deliveryId: randomUUID() };
  await expect(f.pack().taskTransfer(keep)).rejects.toThrow();
  expect(links).not.toHaveBeenCalled();
  const [first, second] = f.board().map(card => card.id);
  const move = await f.remote.moveCard({ workspaceId: f.scope.team.workspaceId, projectId: f.projectId, expectedMemberId: f.scope.team.expectedMemberId,
    cardId: second!, columnId: target.id, expectedRevision: 0, expectedAutoStart: false, mutationId: randomUUID() });
  expect(move).toMatchObject({ revision: 1, agentLaunch: null });
  f.own.reopen();
  expect(await f.pack().taskTransfer(resume)).toMatchObject({ state: 'pending', planId });
  expect(links).toHaveBeenCalledTimes(1);
  const [sent] = links.mock.calls[0]!;
  expect(sent).toMatchObject({ childCardId: second, prerequisiteCardId: first, expectedChildRevision: 1, expectedPrerequisiteRevision: 0 });
  expect(f.before(cards[1]!.title)).toEqual([cards[0]!.title]);
  if (action === 'remove') {
    await f.remote.changeTeamRunOrder({ ...sent, action: 'remove', expectedChildRevision: 2, mutationId: randomUUID() });
  }
  f.own.reopen();
  const result = await f.pack().taskTransfer(resume);
  if (action === 'remove') {
    expect(result).toMatchObject({ state: 'pending', planId, orderPending: true, deliveryId: expect.any(String) });
    if (result?.state !== 'pending' || !result.deliveryId) throw Error();
    await expect(f.pack().taskTransfer(keep)).rejects.toThrow();
    const current = { ...keep, deliveryId: result.deliveryId };
    await expect(f.pack().taskTransfer({ ...current, confirmed: false as true })).rejects.toThrow();
    expect(await f.pack().taskTransfer({ ...f.scope, action: 'read' })).toMatchObject({ orderPending: true, deliveryId: result.deliveryId });
    f.own.reopen();
    const ids = f.board().map(card => card.id);
    expect(await f.pack().taskTransfer(current)).toBeNull();
    f.own.reopen();
    expect(await f.pack().taskTransfer({ ...f.scope, action: 'read' })).toBeNull();
    await f.pack().submit(call).catch(() => undefined);
    expect(f.board().map(card => card.id)).toEqual(ids);
    expect(links.mock.calls.map(([command]) => command.action)).toEqual(['add', 'remove']);
    expect(f.before(cards[1]!.title)).toEqual([]);
    expect(f.before(cards[2]!.title)).toEqual([]);
  } else {
    expect(result).toMatchObject({ state: 'complete', planId });
    expect(links.mock.calls.map(([c]) => [c.expectedChildRevision, c.expectedPrerequisiteRevision])).toEqual([[1, 0], [0, 0], [1, 2]]);
    expect(f.before(cards[2]!.title)).toEqual([cards[1]!.title, cards[0]!.title]);
  }
  expect(f.store.card(second!).columnId).toBe(target.id);
  expect(f.board()).toHaveLength(3);
  expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
});


it('recovers the exact team draft including links after a lost order reply and a restart', async () => {
  const f = await cloud();
  const { digest } = await f.remote.projectPlanning({ projectId: f.projectId, ...f.scope.team }, { action: 'read', source: 'ideas', whole: true });
  const call = { ...f.create, plan: { id: randomUUID(), confirmed: true as const, digest },
    cards: cards.map(card => ({ ...card, priority: 'high' as const })) };
  let lose = true;
  f.via(async (path, response) => {
    if (lose && path.endsWith('/manager/order')) { lose = false; throw Error('Lost'); }
    return response;
  });
  const first = await f.pack().cards(call);
  expect(first.unordered).toBe(true);
  expect(first.failure).toBeTruthy();
  f.own.reopen();
  await expect(f.pack().cards({ ...call, cards: cards.slice(0, 1) })).rejects.toThrow('Reload');
  const retry = await f.pack().cards(call);
  expect(retry).toEqual({ cards: first.cards });
  expect(await f.pack().cards(call)).toEqual(retry);
  expect(f.titles()).toEqual(cards.map(card => card.title));
  expect(f.board().every(card => card.priority === 'high')).toBe(true);
  expect(f.before(cards[2]!.title)).toEqual([cards[1]!.title, cards[0]!.title]);
  expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
});

// One reviewed draft. Its first twenty tasks fan out from the programme.
// Each of the six booking views needs four specific outputs from that first part.
function workshopPlan() {
  const subjects = ['Glass', 'Clay', 'Paper', 'Metal', 'Wood', 'Ink'];
  const task = (key: string, title: string, result: string, test: string, after: string[]): TaskNode =>
    ({ key, title, result, test, after, later: false, role: 'manual', priority: after.length ? 'medium' : 'high' });
  return checkedTaskPlan({ concept: 'Choose a workshop', question: '', stage: 'Open day', tasks: [
    task('programme', 'Open the programme', 'Show workshops by subject', 'Opening the day lists six workshops', []),
    task('picker', 'Choose a workshop', 'Remember the chosen workshop', 'Pick a different subject and see the selection change', ['programme']),
    ...subjects.flatMap((name, i) => [
      task('room' + i, name + ' room', 'Label room ' + (i + 1), name + ' shows room ' + (i + 1), ['programme']),
      task('time' + i, name + ' time', 'Show the start time', name + ' starts at ' + (10 + i) + ':00', ['programme']),
      task('free' + i, name + ' availability', 'Show free seats', name + ' has ' + (12 - i) + ' seats', ['programme']),
    ]),
    ...subjects.map((name, i) => task('book' + i, 'Reserve a place for ' + name,
      'Confirm the selected room and time', 'Booking ' + name + ' shows room ' + (i + 1) + ' and leaves ' + (11 - i) + ' seats',
      ['picker', 'room' + i, 'time' + i, 'free' + i])),
  ] });
}

it('keeps the ordinary starter template at twenty cards even when a reviewed plan may be larger', async () => {
  const f = local(), pack = f.pack();
  const template = Array.from({ length: 21 }, (_, i) => ({
    key: 'part' + i, title: 'Volume ' + i, description: 'Add volume ' + i, after: i ? ['part' + (i - 1)] : [],
  }));
  const call = { action: 'create', projectId: f.project.id, columnId: f.columnId, ordered: true } as const;
  await expect(pack.submit({ ...call, cards: template })).rejects.toThrow();
  expect(f.titles()).toEqual([]);
  expect((await pack.submit({ ...call, cards: template.slice(0, 20) })).cards).toHaveLength(20);
  expect(f.store.snapshot(f.project.id).sessions).toEqual([]);
});

it.each([false, true])('restores one approved graph of 26 tasks and every cross-boundary prerequisite (team %s)', async shared => {
  const team = shared ? await cloud() : undefined;
  const device = team?.own ?? local(), pack = team?.pack ?? device.pack;
  const scope = team?.scope ?? { projectId: device.project.id }, { projectId } = scope;
  const store = () => team?.store ?? device.store;
  const board = () => store().snapshot(projectId).cards.sort((a, b) => a.position - b.position);
  const planning = () => new ProjectPlanningService(device.store, team?.remote ?? ({} as TeamRemoteClient));
  const source = { ...scope, source: 'ideas', ideaIds: [] as string[] } as const;
  const plan = workshopPlan(), section = { text: 'Open day for six workshops', plan, depth: 'full' } as const;
  const initial = planning();
  const { taskSelection } = await initial.handle({ ...source, action: 'prepareTasks' });
  const base = { ...source, action: 'taskSection', selection: taskSelection! } as const;
  const saved = await initial.handle({ ...base, operation: 'save', id: randomUUID(), confirmed: true, section });
  expect(saved.taskSections).toMatchObject([{ count: 26, bound: false }]);
  initial.dispose();
  device.reopen();
  const restored = planning();
  const opened = await restored.handle({ ...base, operation: 'open', id: saved.taskSavedId! });
  expect(opened.taskSection).toEqual(section);
  const reviewed = await restored.handle({ ...source, action: 'prepareTasks', checkPlan: opened.taskSection!.plan });
  restored.dispose();
  const planId = reviewed.taskIdentity!.transferId;
  expect(planId).toBe(saved.taskSections![0]!.transferId);
  const planned = taskLayers(opened.taskSection!.plan.tasks).flat();
  expect(planned[20]!.after).toEqual(['picker', 'room0', 'time0', 'free0']);
  const items = planned.map(({ key, title, result, test, after, priority }) => ({
    key, title, after, priority, description: [result, ...(team ? ['Check · ' + test] : []), 'Do it myself'].join('\n\n'),
    ...(!team && { criterion: test }),
  }));
  const create = { ...scope, action: 'create' as const, columnId: reviewed.ideaColumns![0]!.id, ordered: true, cards: items };
  const submit = { ...create, plan: { id: planId, sourceIds: [] as string[], confirmed: true as const, digest: reviewed.digest } };
  const read = { ...scope, action: 'read' as const }, resume = { ...scope, action: 'resume' as const, planId };
  await expect(pack().submit({ ...submit, plan: { ...submit.plan, confirmed: false as never } })).rejects.toThrow();
  if (team) await expect(pack().submit({ ...create, cards: items.slice(0, 21) })).rejects.toThrow();
  expect(await pack().taskTransfer(read)).toBeNull();
  expect(board()).toEqual([]);

  let writes = 0, links = 0;
  team?.via(async (path, response) => {
    // Drop successful replies only, first for card 21, then halfway through that card's four links.
    if (response.ok && path.endsWith('/cards') && ++writes === 21) throw Error('Lost creation reply');
    if (response.ok && path.endsWith('/manager/order') && ++links === 21) throw Error('Lost order reply');
    return response;
  });
  const result = await pack().submit(submit);
  const proof = () => taskSections(device.store, source, [], undefined, plan).taskIdentity?.applied;
  if (team) {
    expect(result.failure).toBeTruthy();
    expect(result.cards.filter(item => item.cardId)).toHaveLength(20);
    const pending = { state: 'pending', planId, titles: planned.map(t => t.title) };
    device.reopen();
    expect(proof()).toBeUndefined();
    expect(await pack().taskTransfer(read)).toEqual(pending);
    expect([writes, links, board().length]).toEqual([21, 0, 21]);
    const created = board().map(card => card.id);
    const order = await pack().taskTransfer(resume);
    expect(order).toEqual({ ...pending, orderPending: true, deliveryId: expect.any(String) });
    device.reopen();
    expect(await pack().taskTransfer(read)).toEqual(order);
    expect(proof()).toBeUndefined(); // All cards exist, but the order is still pending.
    expect([writes, links, board().length]).toEqual([27, 21, 26]);
    expect(board().slice(0, 21).map(card => card.id)).toEqual(created);
    expect(team.before(planned[20]!.title)).toEqual([planned[1]!.title, planned[2]!.title].sort());
    expect(await pack().taskTransfer(resume)).toMatchObject({ state: 'complete', planId });
  } else {
    expect(result.failure).toBeUndefined();
    expect(result.cards).toHaveLength(26);
  }

  device.reopen();
  const rows = board(), cardIds = rows.map(row => row.id);
  expect(cardIds).toHaveLength(26);
  expect(new Set(cardIds).size).toBe(26);
  const receipt = { state: 'complete', planId, cardIds };
  expect(await pack().taskTransfer(read)).toEqual(receipt);
  expect(await pack().taskTransfer(resume)).toEqual(receipt);
  expect(await pack().submit(submit)).toEqual({ cards: planned.map(({ key, title }, i) => ({ key, title, cardId: cardIds[i] })) });
  expect(await pack().taskTransfer({ ...scope, action: 'acknowledge', planId })).toBeNull();
  expect(await pack().taskTransfer(read)).toBeNull();
  const after = planning();
  const revisited = await after.handle({ ...base, operation: 'open', id: saved.taskSavedId! });
  after.dispose();
  const pairs = planned.map(({ key }, i) => ({ key, cardId: cardIds[i]! }));
  const version = store().db.prepare('SELECT content_revision FROM cards WHERE project_id=? AND id=?').pluck();
  const applied = pairs.map((pair, i) => ({ ...pair, currentTitle: planned[i]!.title, revision: version.get(projectId, pair.cardId) }));
  expect(revisited.taskIdentity).toEqual({ transferId: planId, bound: true, reserved: planned.map(t => t.key), applied });
  expect(revisited.taskSection).toEqual(section);
  expect(proof()).toEqual(pairs); // The receipt alone never supplies a live title or a revision.
  if (team) {
    for (const other of [{ expectedMemberId: randomUUID() }, { workspaceId: randomUUID() }]) {
      const wrong = { ...source, team: { ...team.scope.team, ...other } };
      expect(taskSections(device.store, wrong, [], undefined, plan).taskIdentity?.applied).toBeUndefined();
    }
  }
  expect(board().map(c => c.title)).toEqual(plan.tasks.map(t => t.title));
  const ids = new Map(planned.map((task, i) => [task.key, cardIds[i]!]));
  for (const [i, id] of cardIds.entries()) {
    const item = items[i]!;
    expect(store().card(id)).toMatchObject({ title: item.title, description: item.description, priority: item.priority });
    expect(cardCriteria(store(), id).map(row => row.text)).toEqual(team ? [] : [plan.tasks[i]!.test]);
    const gate = team ? teamRunGate(store(), projectId, id, true) : cardRunGate(store(), id);
    expect(gate.dependencies.map(d => d.prerequisiteCardId).sort()).toEqual(item.after.map(key => ids.get(key)!).sort());
    expect(gate.canStart).toBe(i === 0);
  }
  expect(store().snapshot(projectId).sessions).toEqual([]);
  if (team) {
    expect([writes, links]).toEqual([27, 43]);
    expect(device.store.snapshot(device.project.id).sessions).toEqual([]);
    expect(team.store.db.prepare('SELECT 1 FROM team_agent_launches WHERE project_id=?').get(projectId)).toBeUndefined();
    expect(team.store.db.prepare('SELECT 1 FROM team_member_runs WHERE project_id=?').get(projectId)).toBeUndefined();
  }
}, 60_000);

it('restores a team selection of 16 stops and separately approves 15 connections against the current stop IDs', async () => {
  const f = await cloud(undefined, true), { own, scope, projectId, store, pack } = f;
  const source = { ...scope, source: 'ideas', ideaIds: [] as string[] } as const;
  const read = { ...scope, action: 'read' } as const;
  const stops = Array.from({ length: 16 }, (_, i): TaskNode => ({
    key: 'stop' + i, title: 'Station ' + (i + 1), result: 'Mark stop ' + (i + 1) + ' on the route',
    test: 'The map lists platform ' + (i + 1), after: [], role: 'manual', priority: 'high', later: false,
  }));
  const legs = stops.slice(1).map((stop, i): TaskNode => ({
    key: 'leg' + i, title: 'Connect stations ' + (i + 1) + ' and ' + (i + 2), result: 'Add a direct connection',
    test: 'A train can go from ' + stops[i]!.title + ' to ' + stop.title, after: [stops[i]!.key, stop.key],
    role: 'manual', priority: 'medium', later: true,
  }));
  const plan = checkedTaskPlan({ concept: 'Regional line', question: '', tasks: [...stops, ...legs] });
  const layers = taskLayers(plan.tasks);
  expect(layers.map(layer => layer.length)).toEqual([16, 15]);
  const active = layers.flat().filter(task => !task.later);
  const card = ({ key, title, result, test, after, priority }: TaskNode) => ({
    key, title, priority, after, description: [result, 'Check · ' + test, 'Do it myself'].join('\n\n'),
  });
  expect(active).toEqual(stops);
  const planning = new ProjectPlanningService(own.store, f.remote);
  const preview = await planning.handle({ ...source, action: 'prepareTasks', checkPlan: plan });
  expect(preview.canApply).toBe(true);
  expect(preview.taskIdentity).toMatchObject({ bound: false, reserved: [] });
  const section = { ...source, action: 'taskSection', selection: preview.taskSelection! } as const;
  const saved = await planning.handle({ ...section, operation: 'save', confirmed: true, id: randomUUID(),
    section: { plan, depth: 'full', text: 'Build a line with sixteen stations' } });
  planning.dispose();
  const planId = preview.taskIdentity!.transferId;
  expect(saved.taskSections).toMatchObject([{ count: 31, transferId: planId, bound: false }]);
  expect(saved.digest).toBe(preview.digest);
  expect(f.board()).toHaveLength(0);
  const first = await pack().submit({ ...f.create, columnId: preview.ideaColumns![0]!.id, cards: active.map(card),
    plan: { id: planId, sourceIds: [], digest: preview.digest, confirmed: true } });
  expect(first.failure).toBeUndefined();
  const stopIds = f.board().map(row => row.id);
  expect(first.cards).toEqual(stops.map(({ key, title }, i) => ({ key, title, cardId: stopIds[i] })));
  expect(stopIds).toHaveLength(16);

  own.reopen();
  // Neither another session nor the original admin with only read access can continue.
  f.switchMember(randomUUID());
  await expect(pack().taskTransfer(read)).rejects.toThrow('Reload');
  f.switchMember();
  f.access('read');
  await expect(pack().taskTransfer(read)).rejects.toThrow('Reload');
  await expect(pack().taskTransfer({ ...scope, action: 'acknowledge', planId })).rejects.toThrow('Reload');
  f.access('edit');
  expect(await pack().taskTransfer(read)).toEqual({ state: 'complete', planId, cardIds: stopIds, deferredCount: 15 });
  const restored = new ProjectPlanningService(own.store, f.remote);
  onTestFinished(() => restored.dispose());
  const current = await restored.handle({ ...source, action: 'prepareTasks' });
  expect(current.taskSelection).toBe(section.selection);
  expect(current.taskSections).toMatchObject([{ id: saved.taskSavedId, transferId: planId, bound: true, count: 31 }]);
  const opened = await restored.handle({ ...section, operation: 'open', id: saved.taskSavedId! });
  const stage = opened.taskSection!, receipt = opened.taskIdentity!;
  expect(receipt.transferId).toBe(planId);
  expect(receipt.applied).toEqual(stops.map(({ key, title }, i) => ({ key, cardId: stopIds[i], currentTitle: title, revision: 0 })));
  const taken = taskLayers(stage.plan.tasks).flat().filter(task => !task.later);
  const rest = deferSection(stage.plan, taken, receipt, stage.ancestors);
  expect(rest.plan.tasks.map(task => task.key)).toEqual(legs.map(task => task.key));
  expect(rest.plan.tasks.every(task => task.later && !task.after.length)).toBe(true);
  expect(rest.ancestors).toHaveLength(30);
  expect(rest.ancestors.every(item => item.cardId && item.revision === 0)).toBe(true);
  expect(await pack().taskTransfer({ ...scope, action: 'acknowledge', planId })).toBeNull();

  // An edit after reopening must surface in the review, even though the original title is still in the draft.
  const currentTitle = 'Central junction', cardId = stopIds[7]!;
  await f.remote.setCardTitle({ ...scope.team, projectId, cardId, expectedRevision: 0, mutationId: randomUUID(), title: currentTitle });
  const checkPlan = checkedTaskPlan({ ...rest.plan, tasks: rest.plan.tasks.map(task => ({ ...task, later: false })) });
  const checkAncestors = rest.ancestors.map(({ child, key, title, transferId, cardId }) => ({ child, key, title, transferId, cardId }));
  const review = () => restored.handle({ ...source, action: 'prepareTasks', checkPlan, checkAncestors });
  const changed = await review();
  expect(changed.taskSection!.ancestors!.filter(item => item.cardId === cardId)).toEqual(
    ['leg6', 'leg7'].map(child => ({ child, key: 'stop7', title: stops[7]!.title, transferId: planId, cardId, currentTitle, revision: 1 })));
  const fresh = await review();
  expect(fresh.canApply && fresh.canPlan).toBe(true);
  expect(fresh.taskSection!.ancestors).toEqual(changed.taskSection!.ancestors);
  expect(fresh.taskIdentity).toMatchObject({ bound: false, reserved: [] });
  expect(fresh.taskIdentity!.transferId).not.toBe(planId);
  expect(await pack().taskTransfer(read)).toBeNull();
  expect(f.board().map(row => row.id)).toEqual(stopIds);

  const next = { ...f.create, columnId: fresh.ideaColumns![0]!.id,
    cards: checkPlan.tasks.map(task => ({ ...card(task), existing: fresh.taskSection!.ancestors!
      .filter(item => item.child === task.key).map(item => ({ cardId: item.cardId!, revision: item.revision! })) })),
    plan: { id: fresh.taskIdentity!.transferId, sourceIds: [] as string[], digest: fresh.digest, confirmed: true as const } };
  await expect(pack().submit({ ...next, plan: { ...next.plan, confirmed: false as never } })).rejects.toThrow('Reload');
  expect(f.board().map(row => row.id)).toEqual(stopIds);
  const second = await pack().submit(next);
  expect(second.failure).toBeUndefined();
  const ids = f.board().map(row => row.id);
  expect(ids.slice(0, 16)).toEqual(stopIds);
  expect(ids).toHaveLength(31);
  expect(new Set(ids).size).toBe(31);
  expect(second.cards).toEqual(legs.map(({ key, title }, i) => ({ key, title, cardId: ids[16 + i] })));
  expect(await pack().taskTransfer(read)).toEqual({ state: 'complete', planId: next.plan.id, cardIds: ids.slice(16) });
  expect(await pack().submit(next)).toEqual(second);
  expect(f.board().map(row => row.id)).toEqual(ids);
  expect(store.card(cardId).title).toBe(currentTitle);
  expect(store.db.prepare('SELECT DISTINCT actor_id FROM team_card_creations WHERE project_id=?').pluck().all(projectId))
    .toEqual([scope.team.expectedMemberId]);
  const byKey = new Map(stops.map(({ key }, i) => [key, stopIds[i]!]));
  for (const [i, id] of ids.entries()) {
    const gate = teamRunGate(store, projectId, id, true);
    const expected = plan.tasks[i]!;
    expect(store.card(id).description).toBe(card(expected).description);
    const parents = expected.after.map(key => byKey.get(key)!).sort();
    expect(gate.canStart).toBe(!parents.length);
    expect(gate.dependencies.map(d => d.prerequisiteCardId).sort()).toEqual(parents);
    expect(gate.dependencies.every(d => d.source === 'manual' && d.status === 'blocked')).toBe(true);
  }
  expect(own.store.snapshot(own.project.id).sessions).toEqual([]);
  expect(store.snapshot(projectId).sessions).toEqual([]);
  expect(store.db.prepare('SELECT 1 FROM team_member_runs WHERE project_id=?').get(projectId)).toBeUndefined();
  expect(store.db.prepare('SELECT 1 FROM team_agent_launches WHERE project_id=?').get(projectId)).toBeUndefined();
}, 90_000);

it('reads only the current team receipt cards and rechecks access before showing a title', async () => {
  const f = await cloud(), service = new ProjectPlanningService(f.own.store, f.remote);
  onTestFinished(() => service.dispose());
  const full = workshopPlan(), task = full.tasks[0]!;
  const request = { ...f.scope, action: 'prepareTasks', source: 'ideas', ideaIds: [] as string[],
    checkPlan: { ...full, tasks: [task] } } as const;
  const read = () => service.handle(request);
  const prepared = await read(), id = prepared.taskIdentity!.transferId;
  const transferred = await f.pack().submit({ ...f.create, plan: { id, sourceIds: [], confirmed: true, digest: prepared.digest },
    cards: [{ key: task.key, title: task.title, description: task.result + '\n\nCheck · ' + task.test, after: [], priority: task.priority }] });
  const cardId = transferred.cards[0]!.cardId!, currentTitle = 'Renamed in the team';
  const target = { ...f.scope.team, projectId: f.projectId };
  const revision = f.store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
  await f.remote.setCardTitle({ ...target, cardId, expectedRevision: revision, mutationId: randomUUID(), title: currentTitle });
  const fetchBoard = f.remote.board.bind(f.remote);
  const board = vi.spyOn(f.remote, 'board').mockImplementationOnce(async input =>
    ({ ...await fetchBoard(input), cards: [], truncated: true }));
  expect((await read()).taskIdentity!.applied).toEqual([{ cardId, key: task.key, currentTitle, revision: revision + 1 }]);
  expect(board).toHaveBeenLastCalledWith({ ...target, focusCardId: cardId });

  board.mockImplementationOnce(async input => {
    const reply = await fetchBoard(input);
    f.switchMember(randomUUID());
    return reply;
  });
  await expect(read()).rejects.toThrow();
  f.switchMember();
  let revoked = false;
  f.via(async (path, response) => {
    if (path.endsWith('/board')) revoked = true;
    if (revoked && path.endsWith('/project-planning')) return Response.json({ ...await response.json(), canApply: false });
    return response;
  });
  await expect(read()).rejects.toThrow('Reload');
  expect(revoked).toBe(true);
  f.via(async (_path, response) => response);
  board.mockImplementationOnce(async input => {
    const reply = await fetchBoard(input);
    f.store.updateCard({ id: cardId, title: 'Another edit' });
    return reply;
  });
  await expect(read()).rejects.toThrow('Reload');
  f.store.setCardArchived({ id: cardId, archived: true });
  expect((await read()).taskIdentity!.applied).toEqual([{ cardId, key: task.key }]);
  expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
});
