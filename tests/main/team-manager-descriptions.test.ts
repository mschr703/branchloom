import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as Y from 'yjs';
import { setTeamMemberCodeAccess } from '../../src/main/coordinator-runtime';
import { saveProjectChatThread } from '../../src/main/project-chat-history';
import { StudioStore } from '../../src/main/store';
import { applyTeamCardDraftUpdate } from '../../src/main/team-card-draft';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { proposeTeamCardPlanning, teamCardPlanningSource } from '../../src/main/team-card-planning-requests';
import { installTeamManagerReplies, listTeamManagerReplies, requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { checkedTeamManagerSettings, TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { AssignableTeamRole, TeamRole } from '../../src/main/team-workspace';

type Supplied = { id: string; title: string; column: string; description?: string; descriptionState?: string };
type Citation = { id: string; quote: string };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-descriptions-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Synthetic harbour', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const join_ = (role: AssignableTeamRole, name: string) => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role).secret, name);
  const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  const settings = { credential: owner.credential, agentId: agent.id, model: null, effort: null, initiative: 'attentive' as const };
  saveTeamManagerSettings(store, { ...settings, expectedRevision: 0 });
  const columns = store.snapshot(project.id).columns;
  const card = (title: string, description: string, column = 0, projectId = project.id) => store.createCard({ projectId,
    columnId: store.snapshot(projectId).columns[column]!.id, title, description });
  const say = (body: string, credential = owner.credential, topicCardId: string | null = null) =>
    postTeamProjectMessage(store, { credential, projectId: project.id, mutationId: randomUUID(), body, topicCardId }).message;
  /** Runs the real request path. Only the external CLI process is replaced. */
  const ask = async (question: string, answer: (cards: Supplied[], prompt: string) => { answer: string; citedCards?: Citation[] } | void,
    change: Partial<Parameters<typeof requestTeamManagerReply>[1]> = {}) => {
    const sourceMessageId = change.sourceMessageId ?? say(question, change.credential).id;
    return requestTeamManagerReply(store, { credential: owner.credential, projectId: project.id, sourceMessageId,
      question, mutationId: randomUUID(), includeDescriptions: true, ...change }, async call => {
      const reply = answer(cardsIn(call.stdin!), call.stdin!);
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Dazu gibt es noch keinen Beleg.', citedCards: [], ...reply,
        citedMessageIds: [sourceMessageId] }));
    });
  };
  const list = (credential: string, topicCardId: string | null = null) =>
    listTeamManagerReplies(store, { credential, projectId: project.id, topicCardId });
  return { root, store, project, owner, agent, settings, columns, card, say, ask, list, join: join_ };
}

function cardsIn(prompt: string): Supplied[] {
  return JSON.parse(/^Project cards \([^\n]*?\): (\[.*\])$/mu.exec(prompt)![1]!) as Supplied[];
}

it('answers from approved descriptions and links the card behind the fact when two cards share a title', async () => {
  const f = fixture();
  const other = f.card('Steg', 'Das Geländer wird später gestrichen.', 1);
  const right = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const { reply } = await f.ask('Wie viele Bohlen braucht der Steg?', cards => {
    const source = cards.find(item => item.description?.includes('sechs Bohlen'))!;
    expect(cards.map(({ id, title, column, description }) => ({ id, title, column, description }))).toEqual(expect.arrayContaining([
      { id: right.id, title: 'Steg', column: f.columns[0]!.name, description: 'Für den Belag sind sechs Bohlen eingeplant.' },
      { id: other.id, title: 'Steg', column: f.columns[1]!.name, description: 'Das Geländer wird später gestrichen.' },
    ]));
    return { answer: 'Es sind sechs Bohlen eingeplant.', citedCards: [{ id: source.id, quote: 'sechs Bohlen' }] };
  });
  expect(reply).toMatchObject({ body: 'Es sind sechs Bohlen eingeplant.', usesDescriptions: true });
  expect(reply.citedCards).toEqual([{ id: right.id, title: 'Steg', column: f.columns[0]!.name,
    updatedAt: right.updatedAt, quote: 'sechs Bohlen' }]);
  expect(f.list(f.owner.credential)).toEqual([reply]);
});

it('corrects a mixed-up namesake by the quoted passage and never saves an unproven quote', async () => {
  const f = fixture();
  const first = f.card('Automat', 'Ein Los kostet zwei Münzen.');
  const second = f.card('Automat', 'Ein Los kostet fünf Münzen.', 1);
  const { reply } = await f.ask('Was kostet ein Los am Automat?', () => ({ answer: 'Im zweiten Entwurf sind es fünf Münzen.',
    citedCards: [{ id: first.id, quote: 'kostet FÜNF\n Münzen' }] }));
  // The link and the passage come from the saved card, not from the model's wording.
  expect(reply.citedCards).toMatchObject([{ id: second.id, column: f.columns[1]!.name, quote: 'kostet fünf Münzen' }]);
  const { reply: unproven } = await f.ask('Was kostet ein Los am Automat?', () => ({ answer: 'Der Preis ist unklar.',
    citedCards: [{ id: first.id, quote: 'kostet neun Münzen' }] }));
  expect(unproven.citedCards).toHaveLength(1);
  expect(unproven.citedCards![0]).toMatchObject({ id: first.id });
  expect(unproven.citedCards![0]).not.toHaveProperty('quote');
});

it('shows an answer from descriptions only to members who may open them right now', async () => {
  const f = fixture();
  const card = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const developer = f.join('developer', 'Colleague');
  const admin = f.join('admin', 'Lead');
  const planner = f.join('planner', 'Planner');
  const { reply } = await f.ask('Wie viele Bohlen braucht der Steg?', () => ({ answer: 'Es sind sechs Bohlen eingeplant.',
    citedCards: [{ id: card.id, quote: 'sechs Bohlen' }] }));
  const grant = (active: boolean) => setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id,
    developer.member.id, 'start_agent', active);
  const hidden = (credential = developer.credential) => {
    const [seen] = f.list(credential);
    expect(seen).toMatchObject({ id: reply.id, question: reply.question, restricted: true, citedCards: [] });
    expect(JSON.stringify(seen)).not.toMatch(/sechs|Steg"/);
    expect(seen!.body.trim()).not.toBe('');
  };
  expect(f.list(admin.credential)).toEqual([reply]);
  hidden(planner.credential);
  setTeamMemberCodeAccess(f.store.db, admin.member.id, false);
  hidden(admin.credential);
  setTeamMemberCodeAccess(f.store.db, admin.member.id, true);
  expect(f.list(admin.credential)).toEqual([reply]);
  hidden();
  grant(true);
  expect(f.list(developer.credential)).toEqual([reply]);
  setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, developer.member.id, 'read');
  hidden();
  setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, developer.member.id, 'edit');
  expect(f.list(developer.credential)).toEqual([reply]);
  grant(false);
  hidden();
  revokeTeamMember(f.store.db, f.owner.credential, developer.member.id);
  expect(() => f.list(developer.credential)).toThrow();
});

it('keeps the protected answer out of the columns that older app versions and other readers use', async () => {
  const f = fixture();
  const card = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const { reply } = await f.ask('Wie viele Bohlen braucht der Steg?', () => ({ answer: 'Es sind sechs Bohlen eingeplant.',
    citedCards: [{ id: card.id, quote: 'sechs Bohlen' }] }));
  const row = f.store.db.prepare('SELECT body, cited_cards_json FROM team_manager_replies WHERE id = ?').get(reply.id);
  expect(row).toMatchObject({ cited_cards_json: '[]' });
  expect(JSON.stringify(row)).not.toContain('sechs');
});

it('lets only members who may open descriptions ask with them', async () => {
  const f = fixture();
  f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const developer = f.join('developer', 'Colleague');
  saveTeamManagerSettings(f.store, { ...f.settings, expectedRevision: 1, memberQuestionsEnabled: true });
  const run = vi.fn(() => ({ answer: 'Dazu fehlen mir die Beschreibungen.' }));
  await expect(f.ask('Wie viele Bohlen braucht der Steg?', run, { credential: developer.credential })).rejects.toThrow('not permitted');
  expect(run).not.toHaveBeenCalled();
  const { reply } = await f.ask('Wie viele Bohlen braucht der Steg?', (_, prompt) => {
    expect(prompt).not.toContain('sechs');
    return run();
  }, { credential: developer.credential, includeDescriptions: undefined });
  expect(reply).not.toHaveProperty('usesDescriptions');
  expect(f.list(f.join('viewer', 'Guest').credential)).toEqual([reply]);
});

it.each([
  ['the right to open descriptions is withdrawn', 'grant'],
  ['project access is reduced to reading', 'access'],
  ['the description changes', 'description'],
] as const)('saves nothing when %s while the manager answers', async (_, change) => {
  const f = fixture();
  const card = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const developer = f.join('developer', 'Colleague');
  const grant = (active: boolean) => setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id,
    developer.member.id, 'start_agent', active);
  grant(true);
  let edits = 0;
  saveTeamManagerSettings(f.store, { ...f.settings, expectedRevision: 1, memberQuestionsEnabled: true });
  await expect(f.ask('Wie viele Bohlen braucht der Steg?', () => {
    if (change === 'grant') grant(false);
    if (change === 'access') setTeamProjectAccess(f.store.db, f.owner.credential, f.project.id, developer.member.id, 'read');
    if (change === 'description') f.store.updateCard({ id: card.id, description: `Der Belag wird aus Stein, Entwurf ${++edits}.` });
    return { answer: 'Es sind sechs Bohlen eingeplant.', citedCards: [{ id: card.id, quote: 'sechs Bohlen' }] };
  }, { credential: developer.credential })).rejects.toThrow(change === 'description' ? 'cards changed' : 'not permitted');
  expect(f.store.db.prepare('SELECT COUNT(*) FROM team_manager_replies').pluck().get()).toBe(0);
});

it('rechecks description access when a lost answer is fetched again, without another model call', async () => {
  const f = fixture();
  const card = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const developer = f.join('developer', 'Colleague');
  const grant = (active: boolean) => setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id,
    developer.member.id, 'start_agent', active);
  grant(true);
  saveTeamManagerSettings(f.store, { ...f.settings, expectedRevision: 1, memberQuestionsEnabled: true });
  const source = f.say('Wie viele Bohlen braucht der Steg?', developer.credential);
  const request = { credential: developer.credential, sourceMessageId: source.id, mutationId: randomUUID() };
  const run = vi.fn(() => ({ answer: 'Es sind sechs Bohlen eingeplant.', citedCards: [{ id: card.id, quote: 'sechs Bohlen' }] }));
  const first = await f.ask(source.body, run, request);
  expect(await f.ask(source.body, run, request)).toEqual({ reply: first.reply, repeated: true });
  await expect(f.ask(source.body, run, { ...request, includeDescriptions: undefined })).rejects.toThrow('already used');
  grant(false);
  const later = await f.ask(source.body, run, request).catch((reason: unknown) => reason);
  expect(JSON.stringify(later instanceof Error ? later.message : later)).not.toContain('sechs');
  expect(run).toHaveBeenCalledTimes(1);
});

it('uses approved text of active cards in this project and nothing private', async () => {
  const f = fixture();
  const card = f.card('Steg', 'Bestätigt sind Bohlen aus Lärche.');
  const draft = new Y.Doc();
  draft.getText('body').insert(0, 'Bohlen ENTWURF');
  applyTeamCardDraftUpdate(f.store.db, { credential: f.owner.credential, projectId: f.project.id, cardId: card.id,
    mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(draft)).toString('base64') });
  draft.destroy();
  const archived = f.card('Steg', 'Bohlen ARCHIV');
  f.store.db.prepare('UPDATE cards SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), archived.id);
  saveProjectChatThread(f.store, { projectId: f.project.id, id: null, turns: [{ role: 'user', text: 'Bohlen PRIVAT?' },
    { role: 'assistant', text: 'Bohlen PRIVAT.', sources: [] }] });
  mkdirSync(join(f.root, 'other'));
  const second = f.store.createProject({ name: 'Second synthetic project', path: join(f.root, 'other') });
  addTeamProject(f.store.db, f.owner.credential, second.id);
  const foreign = f.card('Steg', 'Bohlen FREMD', 0, second.id);
  await f.ask('Welche Bohlen bekommt der Steg?', (cards, prompt) => {
    expect(cards.find(item => item.id === card.id)?.description).toBe('Bestätigt sind Bohlen aus Lärche.');
    expect(prompt).not.toMatch(/ENTWURF|ARCHIV|PRIVAT|FREMD/);
    expect(prompt).not.toContain(foreign.id);
  });
  await expect(f.ask('Welche Bohlen bekommt der Steg?', () => ({ answer: 'Aus einem anderen Projekt.',
    citedCards: [{ id: foreign.id, quote: 'Bohlen FREMD' }] }))).rejects.toThrow('did not cite a supplied planning card');
});

it('withholds protected descriptions and still answers from the others', async () => {
  const f = fixture();
  const path = 'Bohlen liegen unter C:\\Users\\synthetic\\steg.txt';
  const secret = f.card('Steg außen', path);
  const open = f.card('Steg innen', 'Bohlen aus Lärche.');
  const { reply } = await f.ask('Welche Bohlen bekommt der Steg?', (cards, prompt) => {
    expect(prompt).not.toMatch(/synthetic\\|steg\.txt/);
    expect(cards.find(item => item.id === secret.id)).toMatchObject({ description: null, descriptionState: 'withheld' });
    expect(cards.find(item => item.id === open.id)).toMatchObject({ description: 'Bohlen aus Lärche.', descriptionState: 'complete' });
    return { answer: 'Innen sind es Bohlen aus Lärche.', citedCards: [{ id: open.id, quote: 'Bohlen aus Lärche' }] };
  });
  expect(reply.citedCards).toMatchObject([{ id: open.id }]);
});

it('finds the decisive passages of a very long description among unrelated cards and keeps the request bounded', async () => {
  const f = fixture();
  const filler = (topic: string, times: number) => `${topic} braucht noch eine Absprache. `.repeat(times);
  for (let i = 0; i < 40; i++) f.card(`Abschnitt ${i}`, filler('Der Uferweg', 60));
  const right = f.card('Anleger', `${filler('Die Beleuchtung', 300)}Der Belag bekommt sechs Bohlen je Feld. ${
    filler('Das Geländer', 300)}Am Schluss kostet die Miete elf Taler.`);
  await f.ask('Wie viele Bohlen braucht ein Feld, und was kostet die Miete?', (cards, prompt) => {
    expect(right.description.length).toBeGreaterThan(25_000);
    expect(cards.map(item => item.id)).toEqual([right.id]);
    expect(cards[0]!.descriptionState).toBe('excerpt');
    expect(cards[0]!.description).toContain('Der Belag bekommt sechs Bohlen je Feld.');
    expect(cards[0]!.description).toContain('kostet die Miete elf Taler.');
    // The matching text, and at most 24,000 characters for the openings of all other cards.
    expect(prompt.length).toBeLessThan(45_000);
  });
});

it('shares the space between several long descriptions and leaves short ones whole', async () => {
  const f = fixture();
  const long = Array.from({ length: 7 }, (_, i) => f.card(`Steg ${i}`,
    `${'Der Uferweg braucht noch eine Absprache. '.repeat(500)}Bohlen für Steg ${i}: ${i + 20} Stück.`));
  const short = f.card('Steg kurz', 'Bohlen: drei Stück.');
  await f.ask('Wie viele Bohlen braucht jeder Steg?', (cards, prompt) => {
    expect(cards).toHaveLength(8);
    expect(cards.find(item => item.id === short.id)).toMatchObject({ description: 'Bohlen: drei Stück.', descriptionState: 'complete' });
    for (const item of cards.filter(card => card.id !== short.id)) {
      const index = long.findIndex(card => card.id === item.id);
      expect(item.description).toContain(`Bohlen für Steg ${index}: ${index + 20} Stück.`);
    }
    expect(prompt.length).toBeLessThan(25_000);
  });
});

it('tells the manager when more cards match than it receives', async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) f.card(`Steg ${i}`, 'Bohlen aus Lärche.');
  await f.ask('Welche Bohlen bekommt der Steg?', (cards, prompt) => {
    expect(cards).toHaveLength(8);
    expect(prompt).toContain('2 more matching cards only stand on the board');
  });
});

it('finds a description by an inflected word and leaves cards without a matching topic out', async () => {
  const f = fixture();
  const right = f.card('Übergang', 'Eine Brücke verbindet beide Ufer.');
  f.card('Beleuchtung', 'Die Lampen sind bestellt.');
  await f.ask('Welche Brücken sind geplant, und wo?', cards => {
    expect(cards.map(item => item.id)).toEqual([right.id]);
  }, { sourceMessageId: f.say('Welche Brücken sind geplant, und wo?').id });
});

it('uses the opening of descriptions for a project overview and says which cards were left out', async () => {
  const f = fixture();
  for (let i = 0; i < 25; i++) f.card(`Abschnitt ${i}`, `Ziel ${i}. ${'Weitere Einzelheiten. '.repeat(40)}`);
  await f.ask('Was ist im Projekt geplant?', cards => {
    expect(cards).toHaveLength(25);
    const described = cards.filter(item => item.description);
    expect(described).toHaveLength(20);
    expect(described.every(item => /^Ziel \d+\./.test(item.description!) && item.description!.length <= 340)).toBe(true);
    expect(cards.filter(item => item.descriptionState === 'omitted')).toHaveLength(5);
    return { answer: 'Geplant sind mehrere Abschnitte.', citedCards: [{ id: cards[0]!.id, quote: '' }] };
  });
});

it('writes card titles instead of technical IDs and names the column when a title repeats', async () => {
  const f = fixture();
  const first = f.card('Steg', 'Sechs Bohlen.');
  const second = f.card('Steg', 'Neun Bohlen.', 1);
  const single = f.card('Geländer', 'Passt zu den Bohlen.');
  const { reply } = await f.ask('Welche Bohlen gibt es?', () => ({
    answer: `Karte ${first.id} nennt sechs, Karte ${second.id} neun. Dazu passt ${single.id}.`,
    citedCards: [{ id: first.id, quote: 'Sechs Bohlen' }, { id: second.id, quote: 'Neun Bohlen' }, { id: single.id, quote: '' }] }));
  expect(reply.body).toBe(`Karte „Steg“ (${f.columns[0]!.name}) nennt sechs, Karte „Steg“ (${f.columns[1]!.name}) neun. Dazu passt „Geländer“.`);
});

it('protects a description-based answer when it becomes the source of a plan proposal', async () => {
  const f = fixture();
  const card = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const developer = f.join('developer', 'Colleague');
  const { reply } = await f.ask('Wie viele Bohlen braucht der Steg?', () => ({ answer: 'Es sind sechs Bohlen eingeplant.',
    citedCards: [{ id: card.id, quote: 'sechs Bohlen' }] }));
  const revision = f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(card.id) as number;
  const proposal = (credential: string) => proposeTeamCardPlanning(f.store, { credential, projectId: f.project.id, cardId: card.id,
    planningArea: null, nextStep: 'Belag bestellen', rationale: 'Passt zur Antwort', baseRevision: revision,
    mutationId: randomUUID(), sourceMessageId: reply.sourceMessageId, sourceManagerReplyId: reply.id });
  expect(() => proposal(developer.credential)).toThrow('Planning source reply is unavailable');
  const { request } = proposal(f.owner.credential);
  const source = (credential: string) => teamCardPlanningSource(f.store.db, { credential, projectId: f.project.id,
    cardId: card.id, requestId: request.id });
  expect(source(f.owner.credential).managerReply?.body).toBe('Es sind sechs Bohlen eingeplant.');
  expect(JSON.stringify(source(developer.credential))).not.toContain('sechs');
});

it('adds the protected field to an existing database and keeps older answers readable for the team', async () => {
  const f = fixture();
  const { reply } = await f.ask('Was kommt als Nächstes?', () => ({ answer: 'Zuerst die Reihenfolge klären.' }), { includeDescriptions: undefined });
  f.store.db.exec('ALTER TABLE team_manager_replies DROP COLUMN protected_json');
  installTeamManagerReplies(f.store.db);
  installTeamManagerReplies(f.store.db);
  expect(f.list(f.join('viewer', 'Guest').credential)).toEqual([reply]);
});

it('carries the choice and the protected answer between host and members over HTTP', async () => {
  const f = fixture();
  const card = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const developer = f.join('developer', 'Colleague');
  const source = f.say('Wie viele Bohlen braucht der Steg?');
  const host = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, async call => {
    writeFileSync(call.outputPath, JSON.stringify({ answer: 'Es sind sechs Bohlen eingeplant.', citedMessageIds: [source.id],
      citedCards: [{ id: card.id, quote: 'sechs Bohlen' }] }));
  });
  onTestFinished(() => host.close());
  const coordinatorUrl = await host.start();
  const client = async (member: { id: string; displayName: string; role: TeamRole }, credential: string) => {
    const root = mkdtempSync(join(f.root, 'client-'));
    const secure = { isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value: string) => Buffer.from(value),
      decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }) };
    const connections = new TeamConnectionStore(root, secure);
    await connections.save({ workspaceId: f.owner.workspaceId, memberId: member.id, displayName: member.displayName,
      role: member.role, credential, coordinatorUrl });
    return new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure));
  };
  const scope = { workspaceId: f.owner.workspaceId, projectId: f.project.id };
  const owner = await client(f.owner.owner, f.owner.credential);
  const colleague = await client(developer.member, developer.credential);
  expect(await owner.teamManagerSettings(scope.workspaceId)).toMatchObject({ repliesSupported: true, descriptionsSupported: true });
  const request = { ...scope, expectedMemberId: f.owner.owner.id, sourceMessageId: source.id, question: source.body,
    mutationId: randomUUID(), includeDescriptions: true };
  const { reply } = await owner.requestTeamManagerReply(request);
  expect(reply).toMatchObject({ body: 'Es sind sechs Bohlen eingeplant.', usesDescriptions: true,
    citedCards: [{ id: card.id, quote: 'sechs Bohlen' }] });
  const read = { ...scope, expectedMemberId: developer.member.id, topicCardId: null };
  expect(JSON.stringify(await colleague.listTeamManagerReplies(read))).not.toMatch(/sechs/);
  expect(await colleague.listTeamManagerReplies(read)).toMatchObject([{ id: reply.id, restricted: true, citedCards: [] }]);
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, developer.member.id, 'start_agent', true);
  expect(await colleague.listTeamManagerReplies(read)).toEqual([reply]);
  // A damaged or foreign answer never reaches the window as a proven one.
  const answered = vi.spyOn(owner as unknown as { authenticated: (...args: unknown[]) => Promise<unknown> }, 'authenticated');
  for (const damaged of [{ usesDescriptions: 'yes' }, { restricted: true }, { restricted: 1, citedCards: [] },
    { citedCards: [{ ...reply.citedCards![0], quote: '' }] }, { citedCards: [{ ...reply.citedCards![0], quote: 'x'.repeat(241) }] },
    // An older host ignores the choice. Its answer must not pass as one made from descriptions.
    { usesDescriptions: undefined }]) {
    answered.mockResolvedValueOnce({ reply: { ...reply, ...damaged }, repeated: false });
    await expect(owner.requestTeamManagerReply(request)).rejects.toThrow('Coordinator returned an');
  }
  expect(() => checkedTeamManagerSettings({ ...f.settings, workspaceId: scope.workspaceId, agentName: 'Synthetic Codex', revision: 1,
    updatedAt: null, descriptionsSupported: 'yes' }, scope.workspaceId)).toThrow('invalid team manager settings');
});
