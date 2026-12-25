import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished, vi } from 'vitest';
import { DeviceManagerService } from '../../src/main/device-manager';
import { StudioStore } from '../../src/main/store';
import { checkedChatTurn, type ChatTurn } from '../../src/main/team-chat-prompt';
import type { TeamConnectionSecret } from '../../src/main/team-connection-store';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import { goalAgreement, readGoalDraft, readGoalStep, type PostedGoal } from '../../src/shared/goal-post';
import { readCards, readManagerPost } from '../../src/shared/manager-post';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';

type Raw = Record<string, unknown>;
const raw = (reply: string, more: Raw = {}): Raw => ({ reply, basis: 'talk', citedCards: [], newCards: [], suggestedRules: [], goalAction: 'none', goalFrom: '', goalTitle: '', goalId: '', goalSigns: [], goalParts: [], goalWithout: [], ...more });
const part = (title: string, more: Raw = {}): Raw => ({ card: null, title, description: `${title} im Spiel. Mehr nicht.`, points: [`${title} klappt.`], after: [], signs: [1], ...more });
const signs = ['Am Bahnhof liegt Fracht.', 'Der Zug zeigt, was er geladen hat.'];
const trains = (more: Raw = {}) => raw('Ich fange mit der Fracht an.', { goalAction: 'propose', goalTitle: 'Züge beladen', goalSigns: signs, goalParts: [part('Fracht am Bahnhof'), part('Verladen', { after: [1] }), part('Ladung anzeigen', { after: [2], signs: [2] })], ...more });
const wish = 'Spieler sollen Züge beladen können.';

function fixture(language: 'de' | 'en' = 'de') {
  let now = Date.parse('2026-12-24T10:00:00.000Z');
  const store = new StudioStore(':memory:'), scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID() }, admin = randomUUID(), member = randomUUID();
  const { workspaceId, memberId, projectId } = scope, agentId = store.agents().find(agent => agent.kind === 'claude')!.id;
  const secret: TeamConnectionSecret = { workspaceId, memberId, role: 'owner', displayName: 'Mara', coordinatorUrl: 'https://synthetic.example/cloud', credential: 'x'.repeat(43) };
  const project = { id: projectId, name: 'Synthetic', archived: false, canEditDraft: true, canManageTask: true, canStartAgent: true, canShareResult: true, canAcceptPlan: true, canProposePlan: true };
  const names: Record<string, string> = { [memberId]: 'Mara', [admin]: 'Nino', [member]: 'Vera' };
  const columns = [{ id: randomUUID(), name: 'To Do', startsAgent: false }, { id: randomUUID(), name: 'Done', startsAgent: false }];
  type Card = { id: string; title: string; columnId: string; revision: number; description?: string; completedAt?: string; runGate?: { cardId: string; canStart: boolean; dependencies: { prerequisiteCardId: string }[] } };
  const board = { projectPauseState: 'active', queueState: 'off', truncated: false, observedAt: new Date(now).toISOString(), columns, recentMemberRuns: [] as unknown[], cards: [] as Card[] };
  const messages: TeamProjectMessage[] = [], commands = new Map<string, { body: string; answer: unknown }>();
  const once = <T>(id: string, body: unknown, work: () => T): T => {
    const known = commands.get(id);
    if (known && known.body !== JSON.stringify(body)) throw Error('Coordinator request failed (HTTP 409).');
    if (!known) commands.set(id, { body: JSON.stringify(body), answer: work() });
    return commands.get(id)!.answer as T;
  };
  const say = (authorId: string, body: string, more: Partial<TeamProjectMessage> = {}) => {
    now += 1_000;
    const message: TeamProjectMessage = { id: randomUUID(), projectId, mutationId: randomUUID(), authorId, authorName: names[authorId]!, body, topicCardId: null, createdAt: new Date(now).toISOString(), ...more };
    messages.push(message);
    return message;
  };
  const remote = {
    workspace: vi.fn(async () => ({ workspaceName: 'Synthetic', member: { workspaceId, id: memberId, role: secret.role, revokedAt: null, displayName: 'Mara' }, projects: [structuredClone(project)] })),
    board: vi.fn(async () => structuredClone(board)), memberRunEvents: vi.fn(async () => ({ events: [], hasMore: false })),
    projectMembers: vi.fn(async () => [[memberId, 'owner', true], [admin, 'admin', true], [member, 'member', false]].map(([id, role, may]) => ({ id, role, displayName: names[id as string], projectAccess: 'edit', canManageTask: may, canStartAgent: true, canEditDraft: true, roleRevision: 0 }))),
    discussionPage: vi.fn(async () => ({ messages: structuredClone(messages.slice(-100)), activity: { people: [], manager: false }, supportsManagerQuestions: true })),
    createCard: vi.fn(async (input: { title: string; columnId: string; mutationId: string; details: { description: string } }) => once(input.mutationId, [input.title, input.columnId, input.details], () => {
      const card: Card = { id: randomUUID(), title: input.title, columnId: input.columnId, revision: 1, description: input.details.description };
      board.cards.push(card);
      return { cardId: card.id, repeated: false };
    })),
    changeTeamRunOrder: vi.fn(async (input: { childCardId: string; prerequisiteCardId: string; expectedChildRevision: number; expectedPrerequisiteRevision: number }) => {
      const child = board.cards.find(card => card.id === input.childCardId)!, first = board.cards.find(card => card.id === input.prerequisiteCardId)!;
      if (child.revision !== input.expectedChildRevision || first.revision !== input.expectedPrerequisiteRevision || child.runGate?.dependencies.some(item => item.prerequisiteCardId === first.id)) throw Error('Coordinator request failed (HTTP 409).');
      child.runGate = { cardId: child.id, canStart: false, dependencies: [...child.runGate?.dependencies ?? [], { prerequisiteCardId: first.id }] };
      return { childCardId: child.id, prerequisiteCardId: first.id, action: 'add', revision: ++child.revision, repeated: false };
    }),
    agentRules: vi.fn(async () => ({ revision: 0, rules: [] })), setAgentRules: vi.fn(),
    postProjectMessage: vi.fn(async (input: { body: string; mutationId: string }) => once(input.mutationId, input.body, () => ({ message: say(memberId, input.body, { mutationId: input.mutationId }), repeated: false }))),
    listManagerQuestions: vi.fn(async () => ({ items: [] })), answerManagerQuestion: vi.fn(),
  };
  const model = vi.fn<(agent: unknown, signal: AbortSignal, prompt: string) => Promise<ChatTurn>>().mockResolvedValue(checkedChatTurn(raw('')));
  const start = () => {
    const service = new DeviceManagerService(store, { get: async () => ({ ...secret }) }, remote as unknown as TeamRemoteClient, 'https://synthetic.example', undefined, 'win32', undefined, undefined, () => undefined, model);
    (service.teamChat as unknown as { now: () => number }).now = () => now;
    return service;
  };
  let service = start();
  onTestFinished(() => { service.dispose(); store.close(); });
  store.db.prepare('INSERT INTO device_manager_profiles(scope, agent_id, revision) VALUES (?, ?, 1)').run((service as unknown as { key(scope: unknown): string }).key(scope), agentId);
  const look = async (times = 3) => { for (let i = 0; i < times; i++) { await service.teamChat.tick(); now += 2_500; } };
  const posts = () => messages.flatMap(message => {
    const post = readManagerPost(message.body);
    if (!post) return [];
    const { text, cards } = readCards(post.text), step = readGoalStep(text), draft = step.goal ? undefined : readGoalDraft(text);
    return [{ text: (draft ?? step).text, goal: draft?.goal, step: step.goal, cards }];
  });
  const answers = (...turns: Raw[]) => { for (const turn of turns) model.mockImplementationOnce(async () => checkedChatTurn(turn)); };
  return { scope, admin, member, owner: memberId, store, columns, board, messages, remote, model, project, say, look, posts, answers, wait: (ms: number) => { now += ms; },
    on: () => service.teamChat.handle({ ...scope, action: 'on', agentId, language }), off: () => service.teamChat.handle({ ...scope, action: 'off' }), drafts: () => service.teamChat.goalDrafts(scope), restart: () => { service.dispose(); service = start(); },
    status: () => service.teamChat.handle({ ...scope, action: 'status' }),
    waits: () => Object.fromEntries(board.cards.map(card => [card.title, (card.runGate?.dependencies ?? []).map(item => board.cards.find(other => other.id === item.prerequisiteCardId)!.title)])),
    /** A goal that somebody named and that now stands in the chat. */
    async propose(turn: Raw = trains(), author = admin): Promise<PostedGoal> {
      await this.on(); say(author, wish); answers(turn); await look();
      return posts().at(-1)!.goal!;
    } };
}

it('answers a goal with a draft that everybody sees, and creates nothing yet', async () => {
  const f = fixture(), goal = await f.propose(trains(), f.member);
  expect(goal).toMatchObject({ draft: 1, title: 'Züge beladen', signs, parts: [{ title: 'Fracht am Bahnhof', what: 'Fracht am Bahnhof im Spiel.', after: [] }, { title: 'Verladen', after: [1] }, { title: 'Ladung anzeigen', after: [2] }] });
  expect(f.posts()).toMatchObject([{ text: 'Ich fange mit der Fracht an.', cards: [] }]);
  expect(f.remote.createCard).not.toHaveBeenCalled();
  // The rest of the text is there for the person at this device.
  expect(f.drafts()).toMatchObject([{ id: goal.id, draft: 1, parts: [{ description: 'Fracht am Bahnhof im Spiel. Mehr nicht.', points: ['Fracht am Bahnhof klappt.'] }, {}, {}] }]);
});

it('creates the cards in their order after a click, without asking the agent again', async () => {
  const f = fixture(), goal = await f.propose();
  f.model.mockClear();
  f.say(f.admin, goalAgreement(goal));
  await f.look();
  expect(f.board.cards.map(card => [card.title, card.columnId])).toEqual([['Fracht am Bahnhof', f.columns[0]!.id], ['Verladen', f.columns[0]!.id], ['Ladung anzeigen', f.columns[0]!.id]]);
  expect(f.board.cards[0]!.description).toBe('Fracht am Bahnhof im Spiel. Mehr nicht.\n\nFertig, wenn:\n- Fracht am Bahnhof klappt.');
  expect(f.waits()).toEqual({ 'Fracht am Bahnhof': [], Verladen: ['Fracht am Bahnhof'], 'Ladung anzeigen': ['Verladen'] });
  expect(f.posts().at(-1)).toMatchObject({ text: '3 neue Karten stehen auf dem Board. Die Reihenfolge ist eingetragen. Es hat noch kein Agent angefangen.', step: { id: goal.id, draft: 1, step: 'made' }, cards: f.board.cards.map(card => ({ id: card.id.slice(0, 8), title: card.title })) });
  expect(f.model).not.toHaveBeenCalled();
  expect(f.drafts()).toEqual([]);
  // Two people clicked at the same time.
  f.say(f.owner, goalAgreement(goal));
  await f.look();
  expect(f.board.cards).toHaveLength(3);
  expect(f.posts().at(-1)).toMatchObject({ text: 'Die Karten für dieses Ziel stehen schon auf dem Board.', step: { step: 'failed' } });
});

it('leaves out a card in the middle and keeps the others in their order', async () => {
  const f = fixture('en'), goal = await f.propose();
  f.say(f.owner, goalAgreement(goal, [2]));
  await f.look();
  expect(f.waits()).toEqual({ 'Fracht am Bahnhof': [], 'Ladung anzeigen': ['Fracht am Bahnhof'] });
  expect(f.board.cards[0]!.description).toContain('Done when:\n- ');
  expect(f.posts().at(-1)!.text).toBe('2 new cards are on the board. Their order is saved. No agent has started yet.');
});

it('takes a yes in their own words, but only from somebody who may add cards', async () => {
  const f = fixture(); await f.propose();
  f.say(f.member, 'Ja, mach das.');
  f.answers(raw('Die Karten stehen auf dem Board.', { goalAction: 'create', goalId: 'G1', goalFrom: 'N1' }), raw('Zustimmen kann ein Admin oder Mara.'));
  await f.look();
  expect(f.model.mock.lastCall![2]).toContain('although goalFrom is no new message of a person with mayAddCards');
  expect(f.board.cards).toEqual([]);
  expect(f.posts().at(-1)!.text).toBe('Zustimmen kann ein Admin oder Mara.');
  f.say(f.owner, 'Ja, aber ohne die Anzeige.');
  f.answers(raw('Die zwei Karten stehen auf dem Board.', { goalAction: 'create', goalId: 'G1', goalFrom: 'N1', goalWithout: [3] }));
  await f.look();
  expect(f.waits()).toEqual({ 'Fracht am Bahnhof': [], Verladen: ['Fracht am Bahnhof'] });
  expect(f.posts().at(-1)).toMatchObject({ text: 'Die zwei Karten stehen auf dem Board.', step: { step: 'made' }, cards: [{ title: 'Fracht am Bahnhof' }, { title: 'Verladen' }] });
});

it('refuses a click without the right to add cards', async () => {
  const f = fixture(), goal = await f.propose();
  f.say(f.member, goalAgreement(goal));
  await f.look();
  expect(f.board.cards).toEqual([]);
  expect(f.posts().at(-1)).toMatchObject({ text: 'Karten für ein Ziel dürfen nur Owner und Admins anlegen.', step: { step: 'failed' } });
});

it('changes the open draft, and the earlier one can no longer be created', async () => {
  const f = fixture(), first = await f.propose();
  f.say(f.member, 'Ohne die Anzeige, bitte.');
  f.answers(trains({ reply: 'Die Anzeige ist raus.', goalId: 'G1', goalSigns: signs.slice(0, 1), goalParts: [part('Fracht am Bahnhof'), part('Verladen', { after: [1] })] }));
  await f.look();
  const prompt = f.model.mock.lastCall![2];
  expect(prompt).toContain('G1 has the newest draft');
  expect(prompt).toContain('Ladung anzeigen im Spiel. Mehr nicht.');
  expect(prompt).toContain('Ich fange mit der Fracht an. (Below it stands the draft of the goal “Züge beladen”.)');
  const second = f.posts().at(-1)!.goal!;
  expect(second).toMatchObject({ id: first.id, draft: 2, parts: [{}, {}] });
  f.say(f.owner, goalAgreement(first));
  await f.look();
  expect(f.posts().at(-1)).toMatchObject({ text: 'Dieser Entwurf gilt nicht mehr. Nehmt den neuesten oder nennt mir das Ziel noch einmal.', step: { step: 'failed' } });
  f.say(f.owner, goalAgreement(second));
  await f.look();
  expect(f.board.cards).toHaveLength(2);
});

it('does not take a yes for a draft that was posted only after it', async () => {
  const f = fixture(); await f.propose();
  f.say(f.member, 'Ohne die Anzeige, bitte.');
  f.model.mockImplementationOnce(async () => {
    f.say(f.owner, 'Ja, passt so.');
    return checkedChatTurn(trains({ reply: 'Die Anzeige ist raus.', goalId: 'G1', goalSigns: signs.slice(0, 1), goalParts: [part('Fracht am Bahnhof'), part('Verladen', { after: [1] })] }));
  });
  const create = raw('Die Karten stehen auf dem Board.', { goalAction: 'create', goalId: 'G1', goalFrom: 'N1' });
  f.answers(create);
  await f.look(4);
  expect(f.model).toHaveBeenCalledTimes(3);
  expect(f.board.cards).toEqual([]);
  expect(f.posts().at(-1)).toMatchObject({ text: 'Dieser Entwurf gilt nicht mehr. Nehmt den neuesten oder nennt mir das Ziel noch einmal.', step: { step: 'failed' } });
  f.say(f.owner, 'Ja, den neuen.');
  f.answers(create);
  await f.look();
  expect(f.board.cards).toHaveLength(2);
});

it('knows later what is missing and proposes only that', async () => {
  const f = fixture(), goal = await f.propose();
  f.say(f.owner, goalAgreement(goal, [3]));
  await f.look();
  f.board.cards[0]!.completedAt = new Date().toISOString();
  f.say(f.member, 'Was fehlt noch zum Beladen?');
  f.answers(trains({ reply: 'Die Fracht ist fertig. Für die Anzeige gibt es noch keine Karte.', goalId: 'G1', goalParts: [part('Verladen'), part('Ladung anzeigen', { after: [1], signs: [2] })] }));
  await f.look();
  const goals = JSON.parse(f.model.mock.lastCall![2].split('Goals: ')[1]!.split('\n\n')[0]!) as unknown;
  expect(goals).toMatchObject([{ id: 'G1', title: 'Züge beladen', signs, cards: [{ signs: [1], state: 'finished' }, { signs: [1], state: 'open' }] }]);
  const next = f.posts().at(-1)!.goal!;
  // Of what the goal has already, only the card stands there that the new one waits for. The sign is the one that is still open.
  expect(next).toMatchObject({ id: goal.id, draft: 2, signs: [signs[1]], parts: [{ title: 'Verladen', known: true }, { title: 'Ladung anzeigen', after: [1] }] });
  f.say(f.owner, goalAgreement(next));
  await f.look();
  expect(f.waits()).toEqual({ 'Fracht am Bahnhof': [], Verladen: ['Fracht am Bahnhof'], 'Ladung anzeigen': ['Verladen'] });
  expect(f.posts().at(-1)!.cards.map(card => card.title)).toEqual(['Verladen', 'Ladung anzeigen']);
  expect(f.posts().at(-1)!.text).toBe('Die Karte steht auf dem Board. Die Reihenfolge ist eingetragen. Es hat noch kein Agent angefangen.');
});

it('uses a card that stands on the board, and does not wait for one that a person has finished', async () => {
  const f = fixture();
  f.board.cards.push({ id: randomUUID(), title: 'Fracht am Bahnhof', columnId: f.columns[1]!.id, revision: 4 }, { id: randomUUID(), title: 'Waggon', columnId: f.columns[0]!.id, revision: 2 });
  const goal = await f.propose(trains({ goalParts: [part('Fracht am Bahnhof'), part('Waggon'), part('Ladung anzeigen', { after: [1, 2], signs: [2] })] }));
  expect(goal.parts).toMatchObject([{ known: true }, { known: true }, { known: false, after: [1, 2] }]);
  f.say(f.owner, goalAgreement(goal));
  await f.look();
  expect(f.waits()).toEqual({ 'Fracht am Bahnhof': [], Waggon: [], 'Ladung anzeigen': ['Waggon'] });
  expect(f.posts().at(-1)!.cards.map(card => card.title)).toEqual(['Fracht am Bahnhof', 'Waggon', 'Ladung anzeigen']);
});

it('goes on after a lost connection and a restart without a second card, link or message', async () => {
  const f = fixture(), goal = await f.propose();
  f.say(f.owner, goalAgreement(goal));
  const create = f.remote.createCard.getMockImplementation()!, link = f.remote.changeTeamRunOrder.getMockImplementation()!;
  let calls = 0;
  f.remote.createCard.mockImplementation(async input => { if (++calls === 2) { await create(input); throw new TypeError('fetch failed'); } return create(input); });
  await f.look();
  expect(await f.status()).toMatchObject({ state: 'waiting' });
  expect(f.posts()).toHaveLength(1);
  f.restart();
  let links = 0;
  f.remote.changeTeamRunOrder.mockImplementation(async input => { if (++links === 1) { await link(input); throw new TypeError('fetch failed'); } return link(input); });
  f.wait(60_000); await f.look(1);
  expect(f.posts()).toHaveLength(1);
  f.wait(60_000); await f.look(1);
  expect(f.board.cards).toHaveLength(3);
  expect(f.waits()).toEqual({ 'Fracht am Bahnhof': [], Verladen: ['Fracht am Bahnhof'], 'Ladung anzeigen': ['Verladen'] });
  expect(f.posts()).toHaveLength(2);
  expect(f.posts().at(-1)).toMatchObject({ step: { step: 'made' }, cards: [{}, {}, {}] });
  expect(await f.status()).toMatchObject({ state: 'reading' });
});

it('says it when the server refuses a card or their order', async () => {
  const f = fixture(), goal = await f.propose(), create = f.remote.createCard.getMockImplementation()!;
  f.remote.createCard.mockImplementation(async input => { if (input.title === 'Verladen') throw Error('Coordinator request failed (HTTP 422).'); return create(input); });
  f.remote.changeTeamRunOrder.mockRejectedValue(Error('Coordinator request failed (HTTP 409).'));
  f.say(f.owner, goalAgreement(goal));
  await f.look();
  expect(f.posts().at(-1)).toMatchObject({ text: '2 neue Karten stehen auf dem Board. Der Teamserver hat „Verladen“ nicht angenommen. Es hat noch kein Agent angefangen.', step: { step: 'made' }, cards: [{ title: 'Fracht am Bahnhof' }, { title: 'Ladung anzeigen' }] });

  const g = fixture(), other = await g.propose();
  g.remote.changeTeamRunOrder.mockRejectedValue(Error('Coordinator request failed (HTTP 409).'));
  g.say(g.owner, goalAgreement(other));
  await g.look();
  expect(g.posts().at(-1)!.text).toBe('3 neue Karten stehen auf dem Board. Die Reihenfolge konnte ich nicht eintragen. Wähle auf der Karte unter „Wartet auf“, was zuerst fertig sein muss. Es hat noch kein Agent angefangen.');
});

it('waits with a yes while the project is paused, and leaves a draft of another device to that device', async () => {
  const f = fixture(), goal = await f.propose();
  f.board.projectPauseState = 'requested';
  f.say(f.owner, goalAgreement(goal));
  await f.look();
  expect(f.board.cards).toEqual([]);
  f.board.projectPauseState = 'active';
  await f.look();
  expect(f.board.cards).toHaveLength(3);

  const g = fixture(); await g.on();
  g.say(g.owner, goalAgreement(goal));
  await g.look(5);
  expect(g.posts()).toEqual([]);
  // Nobody else has answered. Silence would look as if the click had worked.
  g.wait(60_000); await g.look();
  expect(g.posts()).toMatchObject([{ text: 'Dieser Entwurf gilt nicht mehr. Nehmt den neuesten oder nennt mir das Ziel noch einmal.', step: { step: 'failed' } }]);
  expect(g.model).not.toHaveBeenCalled();
});

it('drops a draft and notes a goal as reached when an admin says so', async () => {
  const f = fixture(), goal = await f.propose();
  f.say(f.owner, goalAgreement(goal));
  await f.look();
  f.say(f.admin, 'Das klappt jetzt alles, Ziel erreicht!');
  f.answers(raw('Schön, das Ziel ist erreicht.', { goalAction: 'reached', goalId: 'G1', goalFrom: 'N1' }));
  await f.look();
  expect(f.posts().at(-1)).toMatchObject({ text: 'Schön, das Ziel ist erreicht.', step: { step: 'reached' } });
  f.say(f.admin, 'Spieler sollen Züge lackieren können.');
  f.answers(trains({ goalTitle: 'Züge lackieren', goalSigns: signs.slice(0, 1), goalParts: [part('Farben wählen'), part('Zug färben', { after: [1] })] }));
  await f.look();
  f.say(f.admin, 'Ach, lass das mit dem Lackieren.');
  f.answers(raw('Gut, der Entwurf ist weg.', { goalAction: 'drop', goalId: 'G2', goalFrom: 'N1' }));
  await f.look();
  expect(f.model.mock.lastCall![2]).toMatch(/"id":"G1","title":"Züge beladen","reached":"\d{4}-/);
  expect(f.posts().at(-1)).toMatchObject({ text: 'Gut, der Entwurf ist weg.', step: { step: 'dropped', title: 'Züge lackieren' } });
  expect(f.drafts()).toEqual([]);
});

it('asks once more when a goal does not hold together, and says nothing wrong if it stays that way', async () => {
  const f = fixture(); await f.on();
  f.say(f.owner, wish);
  f.answers(trains({ newCards: [{ from: 'N1', title: 'Züge beladen', description: 'Alles auf einmal.' }] }), trains());
  await f.look();
  expect(f.model.mock.lastCall![2]).toContain('used newCards and goalAction together');
  expect(f.posts()).toMatchObject([{ goal: { title: 'Züge beladen' } }]);

  const g = fixture(); await g.on();
  g.say(g.owner, wish);
  const many = trains({ goalParts: Array.from({ length: 7 }, (_, index) => part(`Karte ${index}`, { signs: [1, 2] })) });
  g.answers(many, many);
  await g.look();
  expect(g.posts()).toEqual([]);
  expect(await g.status()).toMatchObject({ state: 'failed' });
});
