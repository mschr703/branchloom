import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { cardRunGate } from '../../src/main/parallel-runs';
import { removeFolder } from '../../src/main/remove-folder';
import { addStarterRules, createReviewRuleFromComment, deleteReviewRule, listReviewRules, reviewRulePromptContext } from '../../src/main/review-rules';
import { createPlanComment, saveReviewedPlan } from '../../src/main/plan-review';
import { StarterPack } from '../../src/main/starter-pack';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, requireHostedAccount } from '../../src/main/team-hosted-accounts';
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
async function cloud() {
  const own = local(), root = mkdtempSync(join(tmpdir(), 'branchloom-starter-team-')), store = new StudioStore(join(root, 'team.sqlite'));
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, { dataDirectory: root, workspaceName: 'Synthetic', projectName: 'Shop', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim(), { memberId } = requireHostedAccount(store.db, credential);
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true), coordinatorUrl = await server.start();
  onTestFinished(async () => { await server.close(); store.close(); removeFolder(root); });
  let answer = async (_path: string, response: Response) => response;
  const remote = new TeamRemoteClient({ get: async () => ({ workspaceId, projectId, memberId, credential, coordinatorUrl }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    (async (url, init) => answer(new URL(String(url)).pathname, await fetch(url, init))) as typeof fetch);
  const scope = { projectId, team: { workspaceId, expectedMemberId: memberId } }, columnId = store.snapshot(projectId).columns[0]!.id;
  const board = () => store.snapshot(projectId).cards.sort((a, b) => a.position - b.position);
  return { own, store, projectId, columnId, scope, board, titles: () => board().map(({ title }) => title), via(next: typeof answer) { answer = next; },
    pack: () => new StarterPack({ store: own.store, remote, boardChanged: () => undefined }), create: { ...scope, action: 'create', columnId, cards, ordered: true } as Extract<StarterCardsCall, { action: 'create' }>,
    before: (title: string) => teamRunGate(store, projectId, board().find(card => card.title === title)!.id, true).dependencies.map(({ prerequisiteCardId }) => store.card(prerequisiteCardId).title).sort() };
}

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
