import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished, vi } from 'vitest';
import { DeviceManagerService } from '../../src/main/device-manager';
import { MANUAL_CARD_UNSUPPORTED, MANUAL_COLUMN_REQUIRED } from '../../src/main/manual-card-column';
import { StudioStore } from '../../src/main/store';
import { restingColumn } from '../../src/main/team-chat-manager';
import { checkedChatTurn, type ChatTurn } from '../../src/main/team-chat-prompt';
import type { TeamConnectionSecret } from '../../src/main/team-connection-store';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import { deviceManagerErrors as errors } from '../../src/shared/device-manager';
import { agentAnswer, agentPost, troubleText, withProof } from '../../src/shared/agent-post';
import { managerPost, readCards, readManagerPost, withCards } from '../../src/shared/manager-post';
import { AGENT_RULES, AGENT_RULES_CHANGED, type AgentRules, type AgentRulesChange } from '../../src/shared/team-agent-context';
import { decisionPost } from '../../src/shared/team-decision';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';

const says = (reply: string, more: Partial<ChatTurn> = {}): ChatTurn => ({ reply, basis: 'talk', citedCards: [], newCards: [], ...more });
const wish = 'Der Automat soll den Preis anzeigen.';
const price = { from: 'N1', title: 'Preis am Automaten anzeigen', description: 'Am Automaten steht der Preis.\n\nFertig, wenn:\n- Der Preis ist lesbar.' };

function fixture() {
  let now = Date.parse('2026-12-24T10:00:00.000Z');
  const store = new StudioStore(':memory:');
  const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID() }, colleague = randomUUID(), viewer = randomUUID();
  const { workspaceId, memberId, projectId } = scope;
  const agentId = store.agents().find(agent => agent.kind === 'claude')!.id;
  const secret: TeamConnectionSecret = { workspaceId, memberId, role: 'owner', displayName: 'Mara', coordinatorUrl: 'https://synthetic.example/cloud', credential: 'x'.repeat(43) };
  const project = { id: projectId, name: 'Synthetic', archived: false, canEditDraft: true, canManageTask: true, canStartAgent: true, canShareResult: true, canAcceptPlan: true, canProposePlan: true };
  const names: Record<string, string> = { [memberId]: 'Mara', [colleague]: 'Nino', [viewer]: 'Vera' };
  const columns = [{ id: randomUUID(), name: 'To Do', startsAgent: false }, { id: randomUUID(), name: 'Executing', startsAgent: true }, { id: randomUUID(), name: 'Done', startsAgent: false }];
  const board = { projectPauseState: 'active', queueState: 'off', truncated: false, observedAt: new Date(now).toISOString(), columns, recentMemberRuns: [], cards: [] as { id: string; title: string; columnId: string; revision: number }[] };
  const messages: TeamProjectMessage[] = [], activity = { people: [] as { id: string; name: string; visibleForMs: number }[], manager: false };
  const rules: AgentRules = { revision: 3, rules: [{ body: 'Preise in Cent.', enabled: true }, { body: 'Alt.', enabled: false }] };
  const commands = new Map<string, { body: string; answer: unknown }>();
  /** Like the real service: one command counts once, and a different one with the same number is refused. */
  const once = <T>(mutationId: string, body: unknown, work: () => T): T => {
    const known = commands.get(mutationId);
    if (known && known.body !== JSON.stringify(body)) throw Error('Coordinator request failed (HTTP 409).');
    if (!known) commands.set(mutationId, { body: JSON.stringify(body), answer: work() });
    return commands.get(mutationId)!.answer as T;
  };
  const say = (authorId: string, body: string, more: Partial<TeamProjectMessage> = {}) => {
    now += 1_000;
    const message: TeamProjectMessage = { id: randomUUID(), projectId, mutationId: randomUUID(), authorId, authorName: names[authorId]!, body, topicCardId: null, createdAt: new Date(now).toISOString(),
      ...(/^@Manager\s/.test(body) && { managerAnswerId: null }), ...more };
    messages.push(message);
    return message;
  };
  const remote = {
    workspace: vi.fn(async () => ({ workspaceName: 'Synthetic', member: { workspaceId, id: memberId, role: secret.role, revokedAt: null, displayName: 'Mara' }, projects: [structuredClone(project)] })),
    board: vi.fn(async () => structuredClone(board)),
    memberRunEvents: vi.fn(async () => ({ events: [] as { kind: string; runId: string; cardId: string; actorId: string; actorName: string; occurredAt: string }[], hasMore: false })),
    projectMembers: vi.fn(async () => [[memberId, 'owner', true], [colleague, 'admin', true], [viewer, 'viewer', false]].map(([id, role, may]) => ({ id, role, displayName: names[id as string], projectAccess: may ? 'edit' : 'read', canManageTask: may, canStartAgent: may }))),
    discussionPage: vi.fn(async () => ({ messages: structuredClone(messages), activity: structuredClone(activity), supportsManagerQuestions: true })),
    createCard: vi.fn(async (input: { title: string; columnId: string; mutationId: string; details: unknown }, _keep?: boolean) => once(input.mutationId, [input.title, input.columnId, input.details], () => {
      const card = { id: randomUUID(), title: input.title, columnId: input.columnId, revision: 1 };
      board.cards.push(card);
      return { cardId: card.id, repeated: false };
    })),
    agentRules: vi.fn(async (): Promise<AgentRules> => structuredClone(rules)),
    setAgentRules: vi.fn(async (input: AgentRulesChange) => {
      if (input.expectedRevision !== rules.revision) throw Error(AGENT_RULES_CHANGED);
      return structuredClone(Object.assign(rules, { revision: rules.revision + 1, rules: input.rules }));
    }),
    postProjectMessage: vi.fn(async (input: { body: string; mutationId: string }, _keep?: boolean) => once(input.mutationId, input.body, () => ({ message: say(memberId, input.body, { mutationId: input.mutationId }), repeated: false }))),
    listManagerQuestions: vi.fn(async ({ source }: { source: string }) => ({ items: messages.filter(message => message.id === source).map(message => ({ source: message, sourceDigest: 'd'.repeat(64), topicTitle: null, answer: messages.find(item => item.managerQuestionId === source) ?? null })) })),
    answerManagerQuestion: vi.fn(async (input: { body: string; mutationId: string; sourceMessageId: string }) => once(input.mutationId, input.body, () => ({ message: say(memberId, input.body, { mutationId: input.mutationId, managerQuestionId: input.sourceMessageId }), repeated: false }))),
  };
  const model = vi.fn<(agent: unknown, signal: AbortSignal, prompt: string) => Promise<ChatTurn>>().mockResolvedValue(says('Mache ich.'));
  const start = () => {
    const service = new DeviceManagerService(store, { get: async () => ({ ...secret }) }, remote as unknown as TeamRemoteClient, 'https://synthetic.example', undefined, 'win32', undefined, undefined, () => undefined, model);
    (service.teamChat as unknown as { now: () => number }).now = () => now;
    return service;
  };
  let service = start();
  onTestFinished(() => { service.dispose(); store.close(); });
  store.db.prepare('INSERT INTO device_manager_profiles(scope, agent_id, revision) VALUES (?, ?, 1)').run((service as unknown as { key(scope: unknown): string }).key(scope), agentId);
  const look = async (times = 2, ms = 2_500) => { for (let i = 0; i < times; i++) { await service.teamChat.tick(); now += ms; } };
  const posts = () => messages.flatMap(message => { const post = readManagerPost(message.body); return post ? [{ ...readCards(post.text), agent: post.agent, reading: post.reading, message }] : []; });
  return { scope, colleague, viewer, store, columns, board, messages, activity, rules, remote, model, secret, project, say, look, posts, agentId,
    on: () => service.teamChat.handle({ ...scope, action: 'on', agentId, language: 'de' }), off: () => service.teamChat.handle({ ...scope, action: 'off' }),
    status: () => service.teamChat.handle({ ...scope, action: 'status' }),
    suggested: () => service.teamChat.ruleSuggestions(scope), decide: (choice: { id: string; accept: true; body?: string } | { id: string; accept: false }) => service.teamChat.decideRule({ ...scope, ...choice }),
    decided: () => service.teamChat.decisions(scope), settle: (choice: { id: string; keep: true; what?: string } | { id: string; keep: false }) => service.teamChat.decide({ ...scope, action: 'draft', ...choice }),
    greet: (greeting: string) => service.teamChat.handle({ ...scope, action: 'on', agentId, language: 'de', greeting }),
    pause: () => { store.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)').run(projectId, 'Synthetic', 'synthetic', new Date(now).toISOString());
      store.db.prepare('INSERT INTO project_run_pauses(project_id, requested_at) VALUES (?, ?)').run(projectId, new Date(now).toISOString()); }, wait: (ms: number) => { now += ms; }, restart: () => { service.dispose(); service = start(); } };
}

it('turns a wish in the chat into a card and says so, without anybody clicking', async () => {
  const f = fixture();
  f.say(f.colleague, 'Das war vorher.');
  expect(await f.on()).toMatchObject({ state: 'reading', agentId: f.agentId });
  f.model.mockResolvedValue(says('Die Preisanzeige liegt jetzt auf dem Board.', { newCards: [price] }));
  f.say(f.colleague, wish);
  await f.look();
  expect(f.board.cards).toMatchObject([{ title: price.title, columnId: f.columns[0]!.id }]);
  expect(f.remote.createCard.mock.calls[0]).toMatchObject([{ manualOnly: true, details: { description: price.description, priority: 'none' } }, false]);
  expect(f.posts()).toMatchObject([{ agent: 'Claude Code', text: 'Die Preisanzeige liegt jetzt auf dem Board.', cards: [{ id: f.board.cards[0]!.id.slice(0, 8), title: price.title }] }]);
  const [, , prompt] = f.model.mock.calls[0]!;
  expect(prompt).toContain(`"id":"N1","author":"Nino","text":"${wish}","mayAddCards":true`);
  expect(prompt.slice(prompt.indexOf('New messages, oldest first'))).not.toContain('Das war vorher.');
  // Its own message is no reason to speak again.
  await f.look(4);
  expect(f.model).toHaveBeenCalledOnce();
  expect(await f.status()).toMatchObject({ state: 'reading', agentId: f.agentId });
});

it('does nothing before the owner switches it on, and nothing more after it was switched off', async () => {
  const f = fixture();
  f.say(f.colleague, wish);
  await f.look();
  await f.on();
  await f.off();
  f.say(f.colleague, wish);
  await f.look();
  expect(f.model).not.toHaveBeenCalled();
  expect(await f.status()).toEqual({ state: 'off', agentId: f.agentId });
});

it('stays silent when people talk with each other, and does not read the same messages twice', async () => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(says(''));
  f.say(f.colleague, 'Bin kurz essen.');
  await f.look(4);
  expect(f.model).toHaveBeenCalledOnce();
  expect(f.posts()).toEqual([]);
});

it('waits until a thought is complete and answers several messages at once', async () => {
  const f = fixture();
  await f.on();
  f.say(f.colleague, 'Der Automat …');
  await f.look(1);
  f.activity.people.push({ id: f.colleague, name: 'Nino', visibleForMs: 5_000 });
  await f.look(2);
  f.say(f.colleague, '… soll den Preis anzeigen.');
  await f.look(1);
  expect(f.model).not.toHaveBeenCalled();
  f.activity.people.length = 0;
  await f.look(2);
  expect(f.model).toHaveBeenCalledOnce();
  expect(f.model.mock.calls[0]![2]).toMatch(/"id":"N1".*"id":"N2"/);
});

it('does not wait for ever for somebody who keeps typing', async () => {
  const f = fixture();
  await f.on();
  f.activity.people.push({ id: f.colleague, name: 'Nino', visibleForMs: 5_000 });
  f.say(f.colleague, wish);
  await f.look(12);
  expect(f.model).toHaveBeenCalledOnce();
});

it('adds no card for somebody who could not add one', async () => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(says('Ist angelegt.', { newCards: [price] }));
  f.say(f.viewer, wish);
  await f.look(2);
  expect(f.model.mock.calls[0]![2]).toContain('"mayAddCards":false');
  expect(f.board.cards).toEqual([]);
  expect(f.posts()).toEqual([]);
  expect((await f.status()).failure).toBe(errors.invalidAnswer);
});

it.each(['@Manager Stand bitte', '@manager Stand bitte', '@Manager: Stand bitte', 'Was blockiert uns?', '进度如何？'])('never turns a read-only question into a card even from an admin: %s', async question => {
  const f = fixture();
  await f.on();
  f.say(f.colleague, question);
  f.model.mockResolvedValueOnce(says('Angelegt.', { newCards: [price] })).mockResolvedValue(says('Ich sehe keine Aufgabe.'));
  await f.look();
  expect(f.remote.createCard).not.toHaveBeenCalled();
  expect(f.model.mock.calls[0]![2]).toContain('"mayAddCards":false');
  expect(f.posts()).toMatchObject([{ text: 'Ich sehe keine Aufgabe.', cards: [] }]);
});

it('does not present a cached decision as current after losing access to its source', async () => {
  const f = fixture();
  const earlier = f.say(f.scope.memberId, decisionPost({ what: 'Farbe ist Korallenrot.', why: '', replaces: [], cards: [] }));
  expect((await f.decided()).current[0]?.what).toBe('Farbe ist Korallenrot.');
  f.messages.splice(f.messages.indexOf(earlier), 1);
  await f.on();
  const page = f.remote.discussionPage.getMockImplementation()!;
  f.remote.discussionPage.mockImplementation(async (request?: { decisions?: boolean }) => {
    if (request?.decisions) throw Error('Disconnected');
    return page();
  });
  f.say(f.colleague, 'Welche Farbe gilt?');
  await f.look();
  expect(f.model).toHaveBeenCalledOnce();
  expect(f.model.mock.calls[0]![2]).not.toContain('Korallenrot');
  expect(f.model.mock.calls[0]![2]).toContain('could not be verified');
});

it.each(['model', 'restart'])('withholds an answer when the cited team decision changes during %s', async timing => {
  const f = fixture();
  const old = f.say(f.scope.memberId, decisionPost({ what: 'Farbe ist Korallenrot.', why: '', replaces: [], cards: [] }));
  const supersede = () => f.say(f.scope.memberId, decisionPost({ what: 'Jetzt blau.', why: '', replaces: [{ id: old.id, what: 'Farbe ist Korallenrot.' }], cards: [] }));
  await f.on();
  f.say(f.colleague, 'Welche Farbe gilt?');
  f.model.mockImplementationOnce(async () => {
    if (timing === 'model') supersede();
    return says('Korallenrot gilt. (D1)', { basis: 'project', citedCards: ['D1'] });
  });
  if (timing === 'restart') f.remote.postProjectMessage.mockRejectedValueOnce(Error('Disconnected'));
  await f.look();
  expect(f.model.mock.calls[0]![2]).toContain('"id":"D1","decision":"Farbe ist Korallenrot."');
  expect(f.posts()).toEqual([]);
  if (timing === 'restart') {
    expect(f.remote.postProjectMessage).toHaveBeenCalledOnce();
    supersede(); f.restart(); f.wait(60_000); await f.look(2);
    expect(f.posts()).toEqual([]);
  }
});

it('knows the appointments it was brought into, and looks again when one moves meanwhile', async () => {
  const f = fixture(), at = (day: number) => new Date(Date.parse('2026-12-24T14:00:00.000Z') + day * 86_400_000).toISOString();
  const meeting = { id: randomUUID(), kind: 'meeting', title: 'Preise besprechen', startsAt: at(1), endsAt: at(1.1), agenda: 'Was kostet eine Dose?', participantIds: [f.colleague], managerLeadMinutes: 15, cardId: null, cancelledAt: null, revision: 1 };
  const events = [meeting, { ...meeting, id: randomUUID(), title: 'Mittagessen', managerLeadMinutes: undefined }];
  const calendarEvents = vi.fn(async () => structuredClone({ projectId: f.scope.projectId, supportsManagerLead: true, observedAt: at(0), truncated: false, events }));
  Object.assign(f.remote, { calendarEvents });
  const cited = says('Morgen besprechen wir die Preise.', { basis: 'project', citedCards: ['calendar'] });
  f.model.mockResolvedValue(cited);
  await f.on();
  f.say(f.colleague, 'Was steht morgen an?');
  await f.look();
  expect(f.posts()).toMatchObject([{ text: 'Morgen besprechen wir die Preise.' }]);
  const prompt = f.model.mock.calls[0]![2];
  expect(JSON.parse(/^Appointments: (.*)$/mu.exec(prompt)![1]!).coming).toMatchObject([{ title: 'Preise besprechen', people: ['Nino'], agenda: 'Was kostet eine Dose?' }]);
  expect(prompt).not.toContain('Mittagessen');
  f.model.mockImplementationOnce(async () => { events[0] = { ...meeting, startsAt: at(3), endsAt: at(3.1), revision: 2 }; return cited; });
  f.say(f.colleague, 'Und wann genau?');
  await f.look();
  // What rests on the old time is not said.
  expect(f.posts()).toHaveLength(1);
  await f.look();
  expect(f.posts()).toHaveLength(2);
  expect(f.model.mock.calls.slice(1).map(call => JSON.parse(/^Appointments: (.*)$/mu.exec(call[2])![1]!).coming[0].from.slice(-16, -6))).toEqual(['2026-12-25', '2026-12-27']);
  // A server that is silent for a moment changed nothing. Neither the reply nor the plan for it gets lost, and nobody pays twice.
  const silence = new Error('Coordinator is unavailable.'), same = async () => structuredClone({ projectId: f.scope.projectId, supportsManagerLead: true, observedAt: at(0), truncated: false, events });
  f.model.mockImplementationOnce(async () => { calendarEvents.mockRejectedValueOnce(silence); return cited; });
  f.say(f.colleague, 'Bleibt es dabei?');
  await f.look();
  expect([f.posts().length, f.model.mock.calls.length]).toEqual([3, 4]);
  f.model.mockImplementationOnce(async () => { calendarEvents.mockImplementationOnce(same).mockRejectedValueOnce(silence); return cited; });
  f.say(f.colleague, 'Ganz sicher?');
  await f.look();
  f.wait(120_000);
  await f.look(3);
  expect([f.posts().length, f.model.mock.calls.length]).toEqual([4, 5]);
  // A calendar that does not answer costs nobody the reply.
  calendarEvents.mockRejectedValue(new TypeError('fetch failed'));
  f.model.mockResolvedValue(says('Mache ich.'));
  f.say(f.colleague, 'Schreibst du bitte eine kurze Antwort?');
  f.wait(120_000);
  await f.look(4);
  expect(f.posts().at(-1)).toMatchObject({ text: 'Mache ich.' });
  expect(f.model.mock.lastCall![2]).not.toMatch(/coming appointment/u);
}, 30_000);

it('does not post private guidance after the audience loses access', async () => {
  const f = fixture();
  await f.on();
  const members = await f.remote.projectMembers();
  f.remote.projectMembers.mockResolvedValue(members.map(item => ({ ...item, canStartAgent: true })));
  f.say(f.colleague, 'Wie sollen Preise angegeben werden?');
  f.model.mockImplementation(async () => {
    f.remote.projectMembers.mockResolvedValue(members);
    return says('Preise in Cent.');
  });
  await f.look();
  expect(f.model.mock.calls[0]![2]).toContain('Preise in Cent.');
  expect(f.posts()).toEqual([]);
});

it('stops between two cards when a rule used by the manager is withdrawn', async () => {
  const f = fixture();
  await f.on();
  const members = await f.remote.projectMembers();
  f.remote.projectMembers.mockResolvedValue(members.map(item => ({ ...item, canStartAgent: true })));
  f.say(f.colleague, wish);
  f.model.mockResolvedValue(says('Beide angelegt.', { newCards: [price, { ...price, title: 'Neue Preistafel' }] }));
  const create = f.remote.createCard.getMockImplementation()!;
  f.remote.createCard.mockImplementationOnce(async (input, keep) => {
    const result = await create(input, keep);
    f.rules.revision++;
    f.rules.rules = [];
    return result;
  });
  await f.look();
  f.restart(); f.wait(60_000); await f.look(3);
  expect(f.board.cards.map(card => card.title)).toEqual([price.title]);
  expect(f.posts()).toEqual([]);
});

it('cancels the command when the requesting admin loses edit rights during a manager answer', async () => {
  const f = fixture();
  await f.on();
  const members = await f.remote.projectMembers();
  f.say(f.colleague, wish);
  f.model.mockImplementation(async () => {
    f.remote.projectMembers.mockResolvedValue(members.map(person => person.id === f.colleague ? { ...person, projectAccess: 'read' } : person));
    return says('Angelegt.', { newCards: [price] });
  });
  await f.look();
  expect(f.remote.createCard).not.toHaveBeenCalled();
  expect(f.posts()).toEqual([]);
  f.remote.projectMembers.mockResolvedValue(members);
  f.restart(); f.wait(60_000); await f.look(3);
  expect(f.remote.createCard).not.toHaveBeenCalled();
});

it('rechecks the original requester on recovery and drops the remaining writes after a revocation', async () => {
  const f = fixture();
  await f.on();
  const requested = f.say(f.colleague, wish);
  f.model.mockResolvedValue(says('Angelegt.', { newCards: [price] }));
  f.remote.createCard.mockRejectedValueOnce(Error('Disconnected'));
  await f.look();
  expect(f.remote.createCard.mock.calls[0]![0]).toMatchObject({ onBehalfOf: { memberId: f.colleague, messageId: requested.id } });
  const members = await f.remote.projectMembers();
  f.remote.projectMembers.mockResolvedValue(members.filter(person => person.id !== f.colleague));
  f.restart(); f.wait(60_000); await f.look(3);
  expect(f.remote.createCard).toHaveBeenCalledTimes(1);
  expect(f.posts()).toEqual([]);
  expect(f.board.cards).toEqual([]);
});

it('links the answer to the question of a colleague, so nothing keeps waiting for the owner', async () => {
  const f = fixture();
  await f.on();
  const question = f.say(f.colleague, '@Manager Wie sieht es aus?');
  await f.look();
  expect(f.posts()).toMatchObject([{ text: 'Mache ich.', message: { managerQuestionId: question.id } }]);
  expect(f.remote.postProjectMessage).not.toHaveBeenCalled();
});

it.each([MANUAL_CARD_UNSUPPORTED, MANUAL_COLUMN_REQUIRED])('keeps the manual command and withholds the success message on %s', async failure => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(says('Die Karte liegt auf dem Board.', { newCards: [price] }));
  f.say(f.colleague, wish);
  f.remote.createCard.mockRejectedValueOnce(Error(failure));
  await f.look();
  expect(await f.status()).toMatchObject({ state: 'failed', failure });
  expect(f.board.cards).toEqual([]);
  expect(f.posts()).toEqual([]);
  f.restart();
  f.wait(20_000);
  await f.look(1);
  expect(f.remote.createCard.mock.calls[1]).toEqual(f.remote.createCard.mock.calls[0]);
  expect(f.remote.createCard.mock.calls[1]).toMatchObject([{ manualOnly: true }, false]);
  expect(f.board.cards).toHaveLength(1);
  expect(f.posts()).toHaveLength(1);
  expect(f.model).toHaveBeenCalledOnce();
});

it('finishes after a restart what it had begun, without a second card, message or question to the model', async () => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(says('Beides liegt auf dem Board.', { newCards: [price, { ...price, title: 'Münze abziehen' }] }));
  f.say(f.colleague, wish);
  // The answer to the first card is lost, and the app closes.
  const create = f.remote.createCard.getMockImplementation()!;
  f.remote.createCard.mockImplementationOnce(async (input, keep) => { await create(input, keep); throw Error('Network connection lost.'); });
  await f.look();
  expect([f.board.cards.length, f.posts().length]).toEqual([1, 0]);
  expect((await f.status()).state).toBe('waiting');
  f.restart();
  f.wait(20_000);
  await f.look(1);
  expect(f.board.cards.map(card => card.title)).toEqual([price.title, 'Münze abziehen']);
  expect(f.posts()).toMatchObject([{ cards: [{ title: price.title }, { title: 'Münze abziehen' }] }]);
  await f.look(3);
  expect(f.model).toHaveBeenCalledOnce();
  expect((await f.status()).state).toBe('reading');
});

it('asks a silent server only once at a time and answers soon after it is back', async () => {
  const f = fixture();
  await f.on(); f.say(f.colleague, wish);
  const before = f.remote.discussionPage.mock.calls.length;
  let lost!: (reason: Error) => void;
  f.remote.discussionPage.mockImplementationOnce(() => new Promise((_, reject) => { lost = reject; }));
  const first = f.look(1); await f.look(6);
  expect(f.remote.discussionPage.mock.calls.length).toBe(before + 1);
  lost(new TypeError('fetch failed')); await first;
  expect(await f.status()).toMatchObject({ state: 'waiting', failure: errors.unavailable });
  await f.look(5);
  expect(f.posts().map(post => post.text)).toEqual(['Mache ich.']);
  expect(await f.status()).toMatchObject({ state: 'reading' });
});

it('keeps the answer of the model while the team server restarts, and pays for no second one', async () => {
  const f = fixture();
  await f.on(); f.say(f.colleague, wish);
  await f.look(1);
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  onTestFinished(() => { vi.useRealTimers(); });
  const asked = Promise.withResolvers<{ signal: AbortSignal; answer: (turn: ChatTurn) => void }>();
  f.model.mockImplementationOnce((_agent, signal) => new Promise((answer, reject) => {
    signal.addEventListener('abort', () => reject(Error('stopped')), { once: true });
    asked.resolve({ signal, answer });
  }));
  const looking = f.look(1), { signal, answer } = await asked.promise;
  const answers = f.remote.workspace.getMockImplementation()!;
  f.remote.workspace.mockImplementation(async () => { throw Error('Coordinator request failed (HTTP 502).'); });
  await vi.advanceTimersByTimeAsync(40_000);
  expect(signal.aborted).toBe(false);
  answer(says('Mache ich.'));
  await vi.advanceTimersByTimeAsync(20_000);
  // Nothing goes to the team before its server has confirmed again who speaks for it.
  expect(f.posts()).toEqual([]);
  f.remote.workspace.mockImplementation(answers);
  await vi.advanceTimersByTimeAsync(5_000);
  await looking;
  expect(f.posts().map(post => post.text)).toEqual(['Mache ich.']);
  expect(f.model).toHaveBeenCalledOnce();
});

it.each(['', ' after a restart'])('takes back that the server is silent once it answers again, also when nobody wrote anything%s', async restart => {
  const f = fixture();
  await f.on();
  f.remote.discussionPage.mockRejectedValueOnce(new TypeError('fetch failed'));
  await f.look(1);
  expect(await f.status()).toMatchObject({ state: 'waiting', failure: errors.unavailable });
  if (restart) f.restart();
  await f.look(5);
  const now = await f.status();
  expect(now.state).toBe('reading'); expect(now).not.toHaveProperty('failure');
  expect(f.model).not.toHaveBeenCalled(); expect(f.posts()).toEqual([]);
});

it('gives way to a second device of the same person', async () => {
  const f = fixture();
  await f.on();
  f.say(f.colleague, wish);
  f.remote.postProjectMessage.mockImplementationOnce(async input => { f.say(f.scope.memberId, managerPost('Codex', 'Schon erledigt.'), { mutationId: input.mutationId }); throw Error('Coordinator request failed (HTTP 409).'); });
  await f.look(4);
  expect(f.posts().map(post => post.text)).toEqual(['Schon erledigt.']);
  expect((await f.status()).state).toBe('reading');
});

it('lets messages go after three unusable answers and takes the next ones', async () => {
  const f = fixture();
  await f.on();
  f.model.mockRejectedValue(Error(errors.invalidAnswer));
  f.say(f.colleague, wish);
  for (let i = 0; i < 8; i++) { await f.look(2); f.wait(300_000); }
  expect(f.model).toHaveBeenCalledTimes(3);
  expect(f.posts()).toEqual([]);
  f.model.mockResolvedValue(says('Bin wieder da.'));
  f.say(f.colleague, 'Und jetzt?');
  await f.look(2);
  expect(f.posts().map(post => post.text)).toEqual(['Bin wieder da.']);
});

it.each(['revoked', 'paused', 'switched off'] as const)('says nothing when the project was %s during the answer', async change => {
  const f = fixture();
  await f.on();
  f.model.mockImplementation(async () => {
    if (change === 'revoked') f.project.canManageTask = false;
    if (change === 'paused') f.pause();
    if (change === 'switched off') await f.off();
    return says('Zu spät.', { newCards: [price] });
  });
  f.say(f.colleague, wish);
  await f.look(4);
  expect([f.board.cards, f.posts()]).toEqual([[], []]);
  expect((await f.status()).state).toBe({ revoked: 'failed', paused: 'paused', 'switched off': 'off' }[change]);
});

it('keeps a message with a secret and the text behind a protected one on this device', async () => {
  const f = fixture();
  await f.on();
  f.say(f.colleague, 'Der Schlüssel ist ghp_' + 'a1B2'.repeat(9));
  f.say(f.colleague, 'Hinweis', { usesDescriptions: true, protectedBody: 'Vertraulicher Text' });
  await f.look(3);
  expect(f.model).not.toHaveBeenCalled();
  f.say(f.colleague, wish);
  await f.look(3);
  expect(f.model.mock.calls[0]![2]).not.toMatch(/ghp_|Vertraulicher Text/);
});

it('tells everybody once that it reads along', async () => {
  const f = fixture();
  await f.greet('Ich lese hier mit.');
  await f.greet('Ich lese hier mit.');
  await f.look(3);
  expect(f.posts()).toMatchObject([{ reading: true, text: 'Ich lese hier mit.', cards: [] }]);
  expect(f.model).not.toHaveBeenCalled();
});

it('knows which result waits for a look, but not whose', async () => {
  const f = fixture(), [todo, , done] = f.columns;
  const card = (title: string, columnId = todo!.id) => { const id = randomUUID(); f.board.cards.push({ id, title, columnId, revision: 1 }); return id; };
  const run = (cardId: string, state: string, minute: number) => f.board.recentMemberRuns.push({ runId: randomUUID(), cardId, actorId: f.colleague, actorName: 'Nino', state, updatedAt: `2026-12-24T09:0${minute}:00.000Z`, exitCode: 0 } as never);
  const looked = card('Preis'), again = card('Münzen'), finished = card('Schild', done!.id);
  run(looked, 'failed', 1); run(looked, 'succeeded', 2); run(again, 'succeeded', 1); run(again, 'failed', 2); run(finished, 'succeeded', 3);
  await f.on();
  f.say(f.scope.memberId, 'Wie sieht es aus?');
  await f.look(2);
  const prompt = f.model.mock.calls[0]![2];
  expect(prompt).toContain('no person has marked them as finished: ["C1"]');
  expect(prompt).toContain('a person has to look at them: ["C2"]');
  expect(prompt).not.toContain('Nino');
});

it('tells a result that waits for the owner from a decided one, and a stopped run from a failed one', async () => {
  const f = fixture(), at = '2026-12-24T09:00:00.000Z';
  const add = (title: string, state: string, more: object = {}, run: object = {}) => {
    const id = randomUUID(), runId = randomUUID();
    f.board.cards.push({ id, title, columnId: f.columns[0]!.id, revision: 1, ...('decision' in more && { lastResult: { transferId: randomUUID(), runId, memberId: f.colleague, receivedAt: at, ...more } }) } as never);
    f.board.recentMemberRuns.push({ runId, cardId: id, actorId: f.colleague, actorName: 'Nino', state, updatedAt: at, exitCode: 0, ...run } as never);
  };
  add('Preis', 'succeeded', { decision: null }); add('Schild', 'succeeded', { decision: 'declined' }); add('Ton', 'failed', {}, { stopRequestedAt: at }); add('Kasse', 'failed');
  await f.on();
  f.say(f.scope.memberId, 'Wie sieht es aus?');
  await f.look(2);
  const prompt = f.model.mock.calls[0]![2];
  expect(prompt).toContain('no person has marked them as finished: ["C1"]');
  expect(prompt).toContain('a person has to look at them: ["C4"]');
  expect(prompt).toMatch(/waits for the project owner to adopt it[^]*not adopted[^]*"run":"stopped"/);
});

it('still knows a result that the board no longer lists', async () => {
  const f = fixture(), cards = Array.from({ length: 6 }, (_, index) => ({ id: randomUUID(), title: `Karte ${index}`, columnId: f.columns[0]!.id, revision: 1 }));
  f.board.cards.push(...cards);
  for (const card of cards.slice(1)) f.board.recentMemberRuns.push({ runId: randomUUID(), cardId: card.id, actorId: f.colleague, actorName: 'Nino', state: 'succeeded', updatedAt: '2026-12-24T09:00:00.000Z', exitCode: 0 } as never);
  f.remote.memberRunEvents.mockResolvedValue({ events: [{ kind: 'succeeded', runId: randomUUID(), cardId: cards[0]!.id, actorId: f.colleague, actorName: 'Nino', occurredAt: '2026-12-24T08:00:00.000Z' }], hasMore: false });
  await f.on();
  f.say(f.scope.memberId, 'Wie sieht es aus?');
  await f.look(2);
  expect(f.model.mock.calls[0]![2]).toContain('no person has marked them as finished: ["C1","C2","C3","C4","C5","C6"]');
});

it('leaves a question of an agent to the people, but says that it is open', async () => {
  const f = fixture(), card = { id: randomUUID(), title: 'Preis anzeigen' };
  f.board.cards.push({ ...card, columnId: f.columns[0]!.id, revision: 1 });
  f.board.recentMemberRuns.push({ runId: randomUUID(), cardId: card.id, actorId: f.colleague, actorName: 'Nino', state: 'succeeded', updatedAt: '2026-12-24T09:00:00.000Z', exitCode: 0 } as never);
  await f.on();
  f.say(f.colleague, withCards(agentPost('Claude Code', 'question', 'Münzen oder Robux?'), [card]));
  await f.look(3);
  expect(f.model).not.toHaveBeenCalled();
  f.say(f.scope.memberId, 'Wie sieht es aus?');
  await f.look(2);
  const [, , open] = f.model.mock.calls[0]!;
  expect(open).toContain('waits for the people: ["C1"]');
  expect(open).toContain('"author":"Agent","text":"On the card “Preis anzeigen” the agent asks the team: Münzen oder Robux?"');
  expect(open).not.toContain('marked them as finished');
  expect(open).not.toContain('Nino');
  f.say(f.scope.memberId, withCards(agentAnswer('In Münzen.'), [card]));
  await f.look(3);
  expect(f.model).toHaveBeenCalledOnce();
  f.say(f.scope.memberId, 'Und jetzt?');
  await f.look(2);
  expect(f.model.mock.calls[1]![2]).not.toContain('waits for the people');
  expect(f.model.mock.calls[1]![2]).toContain('Answer to the agent on the card “Preis anzeigen”: In Münzen.');
});

it('knows what shows that an agent may not get on, but not whose agent it is, and does not answer it by itself', async () => {
  const f = fixture(), card = { id: randomUUID(), title: 'Preis anzeigen' };
  f.board.cards.push({ ...card, columnId: f.columns[0]!.id, revision: 1 });
  await f.on();
  f.say(f.colleague, withCards(agentPost('Claude Code', 'stuck', troubleText({ kind: 'repeat', count: 4 })), [card]));
  await f.look(3);
  expect(f.model).not.toHaveBeenCalled();
  f.say(f.scope.memberId, 'Wie sieht es aus?');
  await f.look(2);
  expect(f.model.mock.calls[0]![2]).toContain('"author":"Agent","text":"On the card “Preis anzeigen” the agent is still running but may not get on: the same error came 4 times in a row"');
  expect(f.model.mock.calls[0]![2]).not.toContain('Nino');
  f.say(f.colleague, withCards(agentPost('Claude Code', 'moves', ''), [card]));
  f.say(f.scope.memberId, 'Und jetzt?');
  await f.look(2);
  expect(f.model.mock.calls[1]![2]).toContain('On the card “Preis anzeigen” the agent goes on again');
});

it('hears from Branchloom which points of a card were not found', async () => {
  const f = fixture(), card = { id: randomUUID(), title: 'Preis anzeigen' };
  f.board.cards.push({ ...card, columnId: f.columns[0]!.id, revision: 1 });
  await f.on();
  f.say(f.colleague, withCards(agentPost('Claude Code', 'done', withProof('Der Preis steht da.', [{ state: 'shown', text: 'Der Preis steht da.', words: '' }, { state: 'unproven', text: 'Die Tests laufen.', words: '' }])), [card]));
  f.say(f.scope.memberId, 'Ist der Preis fertig?');
  await f.look(2);
  expect(f.model.mock.calls[0]![2]).toContain('Branchloom found 1 of 2 points of the card in its work. “Die Tests laufen.”: claimed by the agent, but not found in its work; “Der Preis steht da.”: found in its work.');
});

it('puts new cards where no agent takes them by itself', () => {
  const column = (id: string, name: string, startsAgent = false) => ({ id, name, startsAgent });
  const columns = [column('i', 'Ideen'), column('t', 'To Do'), column('p', 'Planning'), column('d', 'Done')] as never;
  expect(restingColumn({ columns, queueState: 'off' })).toBe('t');
  expect(restingColumn({ columns, queueState: 'running' })).toBe('i');
  expect(restingColumn({ columns: [column('t', 'To Do', true), column('d', 'Fertig')] as never, queueState: 'off' })).toBeUndefined();
});

const correction = 'Nein, schreib Karten immer auf Deutsch.', german = { rule: 'Karten sind immer auf Deutsch.', words: 'schreib Karten immer auf Deutsch' };
const suggesting = (suggestedRules = [german]) => says('Mache ich.', { suggestedRules });

it('takes a correction in the chat as a draft of a rule that only the owner sees, with the answer it gives anyway', async () => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(suggesting());
  f.say(f.colleague, correction);
  await f.look();
  expect(f.model).toHaveBeenCalledOnce();
  expect(f.model.mock.calls[0]![2]).toContain('put it into suggestedRules');
  const [post] = f.posts();
  expect(post!.message.body).not.toContain(german.rule);
  expect(f.suggested()).toMatchObject([{ body: german.rule, words: german.words, source: 'manager', author: 'Nino', answer: post!.message.mutationId, projectId: f.scope.projectId, cardId: null }]);
  expect(f.remote.setAgentRules).not.toHaveBeenCalled();
  f.restart();
  expect(f.suggested()).toHaveLength(1);
});

it('makes a rule for the whole team only of what the owner accepts, and shows nothing twice', async () => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(suggesting([german, { rule: 'Preise in Cent.', words: 'schreib Karten immer auf Deutsch' }]));
  f.say(f.scope.memberId, correction);
  await f.look();
  const [draft, ...more] = f.suggested();
  // The team has the other one already.
  expect(more).toEqual([]);
  expect(draft).not.toHaveProperty('author');
  await f.decide({ id: draft!.id, accept: true, body: ' Karten immer auf Deutsch. ' });
  expect(f.remote.setAgentRules).toHaveBeenCalledExactlyOnceWith({ workspaceId: f.scope.workspaceId, projectId: f.scope.projectId, expectedMemberId: f.scope.memberId, expectedRevision: 3,
    rules: [{ body: 'Karten immer auf Deutsch.', enabled: true }, { body: 'Preise in Cent.', enabled: true }, { body: 'Alt.', enabled: false }] });
  expect(f.suggested()).toEqual([]);
  await expect(f.decide({ id: draft!.id, accept: true })).rejects.toThrow('Dieser Vorschlag ist nicht mehr offen.');
  f.model.mockResolvedValue(suggesting([{ rule: 'Bilder nur als PNG.', words: 'Bilder bitte nur als PNG' }]));
  for (const _ of [1, 2]) {
    f.say(f.colleague, 'Bilder bitte nur als PNG.');
    await f.look();
    for (const { id } of f.suggested()) await f.decide({ id, accept: false });
  }
  expect(f.posts()).toHaveLength(3);
  expect(f.store.db.prepare("SELECT body, state FROM team_rule_suggestions ORDER BY rowid").all()).toEqual([{ body: german.rule, state: 'accepted' }, { body: 'Bilder nur als PNG.', state: 'dismissed' }]);
  expect(f.remote.setAgentRules).toHaveBeenCalledOnce();
});

it('keeps the draft when the team server does not take the rule, and switches a rule on that was only switched off', async () => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(suggesting());
  f.say(f.colleague, correction);
  await f.look();
  const [draft] = f.suggested();
  f.remote.setAgentRules.mockRejectedValueOnce(Error(AGENT_RULES_CHANGED));
  await expect(f.decide({ id: draft!.id, accept: true })).rejects.toThrow(AGENT_RULES_CHANGED);
  const kept = [...f.rules.rules];
  f.rules.rules = Array.from({ length: AGENT_RULES }, (_, index) => ({ body: `Regel ${index}`, enabled: true }));
  await expect(f.decide({ id: draft!.id, accept: true })).rejects.toThrow('Maximal 30 Projektregeln.');
  expect(f.suggested()).toHaveLength(1);
  f.rules.rules = kept;
  await f.decide({ id: draft!.id, accept: true, body: 'Alt.' });
  expect(f.rules.rules).toEqual([{ body: 'Preise in Cent.', enabled: true }, { body: 'Alt.', enabled: true }]);
  expect(f.suggested()).toEqual([]);
});

it('does not lose an answer over a broken rule, and reads at most two', () => {
  const answer = { reply: 'Mache ich.', basis: 'talk', citedCards: [], newCards: [] };
  for (const suggestedRules of [undefined, null, 'x', [], [null], [{ rule: 3, words: 4 }], [{ rule: 'Ohne Beleg.' }]]) expect(checkedChatTurn({ ...answer, suggestedRules })).toEqual(answer);
  expect(checkedChatTurn({ ...answer, suggestedRules: [null, german, { ...german, rule: 'Noch eine.' }] })).toEqual({ ...answer, suggestedRules: [german] });
});

it('suggests nothing that rests on words nobody wrote just now, holds a secret or belongs to no answer', async () => {
  const f = fixture();
  await f.on();
  f.say(f.colleague, 'Der Entwurf ist auf Englisch.');
  await f.look();
  const wrong = [{ rule: 'Alles auf Englisch.', words: 'Der Entwurf ist auf Englisch' }, { rule: 'Immer ghp_' + 'a'.repeat(36), words: 'Welche Karte ist' }];
  for (const rules of wrong.map(rule => [rule])) {
    f.model.mockResolvedValue(suggesting(rules));
    f.say(f.colleague, 'Welche Karte ist die nächste?');
    await f.look();
  }
  expect(f.posts()).toHaveLength(1 + wrong.length);
  f.model.mockResolvedValue(says('', { suggestedRules: [german] }));
  f.say(f.colleague, correction);
  await f.look();
  expect(f.suggested()).toEqual([]);
});

it('suggests nothing where the owner could not make a rule of it', async () => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(suggesting());
  f.remote.agentRules.mockRejectedValue(Error('Dieser Teamserver kann das noch nicht.'));
  f.say(f.colleague, correction);
  await f.look();
  expect(f.posts()).toHaveLength(1);
  expect(f.model.mock.calls[0]![2]).toContain('Leave suggestedRules empty.');
  f.remote.agentRules.mockResolvedValue(structuredClone(f.rules));
  // The deputy answers for the owner, but only the owner changes the rules.
  const members = await f.remote.projectMembers();
  f.remote.projectMembers.mockResolvedValue(members.map(member => member.id === f.scope.memberId ? { ...member, role: 'admin' } : member));
  f.say(f.colleague, correction);
  await f.look();
  expect(f.posts()).toHaveLength(2);
  expect(f.model.mock.calls[1]![2]).toContain('Leave suggestedRules empty.');
  expect(f.suggested()).toEqual([]);
});

it('follows the rules of the team itself, but only where everybody who reads the chat may read them', async () => {
  const f = fixture();
  await f.on();
  f.say(f.colleague, wish);
  await f.look();
  // Vera reads the chat, but may not start agents and therefore not read the rules.
  expect(f.model.mock.calls[0]![2]).not.toContain('Preise in Cent.');
  const members = await f.remote.projectMembers();
  f.remote.projectMembers.mockResolvedValue(members.map(member => ({ ...member, canStartAgent: true })));
  f.say(f.colleague, wish);
  await f.look();
  expect(f.model.mock.calls[1]![2]).toContain('Project rules of the team:\n- Preise in Cent.');
  expect(f.model.mock.calls[1]![2]).not.toContain('- Alt.');
});

const coins = { decision: 'Im Laden zahlt man nur mit Coins.', reason: 'Kinder sollen kein Geld ausgeben.', words: 'nehmt nur Coins', replaces: [] as string[], cards: [] as string[] };
const settled = 'Für den Laden: nehmt nur Coins, Kinder sollen kein Geld ausgeben.';

it('takes what somebody settled in the chat as a draft, which counts for the team once the owner keeps it', async () => {
  const f = fixture();
  await f.on();
  f.board.cards.push({ id: randomUUID(), title: 'Laden bauen', columnId: f.columns[0]!.id, revision: 1 });
  f.model.mockResolvedValue(says('Gut, dann nur Coins.', { newDecisions: [{ ...coins, cards: ['C1', 'C9'] }] }));
  f.say(f.colleague, settled);
  await f.look();
  expect(f.model).toHaveBeenCalledOnce();
  expect(f.model.mock.calls[0]![2]).toContain('put it into newDecisions');
  const [post] = f.posts();
  f.restart();
  const { drafts: [draft], current } = await f.decided();
  expect(current).toEqual([]);
  expect(draft).toMatchObject({ what: coins.decision, why: coins.reason, words: coins.words, author: 'Nino', answer: post!.message.mutationId, cards: [{ title: 'Laden bauen' }] });
  expect(await f.settle({ id: draft!.id, keep: true })).toMatchObject({ drafts: [], current: [{ what: coins.decision, by: 'Mara', said: { by: 'Nino', words: coins.words } }] });
  expect(f.messages.at(-1)!.body).toMatch(/^Entschieden: Im Laden zahlt man nur mit Coins\.\nGrund: Kinder sollen kein Geld ausgeben\.\nIm Chat von Nino: „nehmt nur Coins“\n\n#/);
  // It is no message for the manager.
  await f.look(4);
  expect(f.model).toHaveBeenCalledOnce();
});

it('knows what the team decided and what still waits, and may rest its answer on it', async () => {
  const f = fixture();
  await f.on();
  const old = f.say(f.colleague, decisionPost({ what: 'Im Laden zahlt man mit Robux.', why: '', replaces: [], cards: [] }));
  f.say(f.scope.memberId, decisionPost({ what: coins.decision, why: coins.reason, replaces: [{ id: old.id, what: 'Im Laden zahlt man mit Robux.' }], cards: [] }));
  // Vera may not decide for the team.
  f.say(f.viewer, decisionPost({ what: 'Alles kostet nichts.', why: '', replaces: [], cards: [] }), { decides: false });
  f.model.mockResolvedValue(says('Mit Coins, das steht fest (D1).', { basis: 'project', citedCards: ['D1'], newDecisions: [{ ...coins, decision: 'Der Teich ist rund.', words: 'der Teich ist rund' }] }));
  f.say(f.colleague, 'Womit zahlt man im Laden? Und der Teich ist rund.');
  await f.look();
  expect(f.model).toHaveBeenCalledOnce();
  const prompt = f.model.mock.calls[0]![2];
  expect(prompt).toContain('Never ask again about something it settles');
  expect(prompt).toMatch(/Decisions: \{"current":\[\{"id":"D1","decision":"Im Laden zahlt man nur mit Coins\.","reason":"Kinder sollen kein Geld ausgeben\.","at":"2026-12-24","by":"Mara"\}\],"before":\[\{"decision":"Im Laden zahlt man mit Robux\.","replacedBy":"Im Laden zahlt man nur mit Coins\."\}\]\}/);
  expect(prompt).not.toContain('Alles kostet nichts');
  expect(f.posts()).toMatchObject([{ text: 'Mit Coins, das steht fest („Im Laden zahlt man nur mit Coins.“).', cards: [] }]);
  f.say(f.colleague, 'Wie groß ist der Teich?');
  await f.look();
  expect(f.model.mock.calls[1]![2]).toContain('"waiting":[{"decision":"Der Teich ist rund."');
});

it('drafts no decision where nobody could keep it, and none that it already drafts as a rule', async () => {
  const f = fixture();
  await f.on();
  f.model.mockResolvedValue(says('Gut.', { newDecisions: [{ ...coins, words: german.words }], suggestedRules: [german] }));
  f.say(f.colleague, correction);
  await f.look();
  expect((await f.decided()).drafts).toEqual([]);
  const members = await f.remote.projectMembers();
  f.remote.projectMembers.mockResolvedValue(members.map(member => member.id === f.scope.memberId ? { ...member, role: 'admin' } : member));
  f.model.mockResolvedValue(says('Gut.', { newDecisions: [coins] }));
  f.say(f.colleague, settled);
  await f.look();
  expect(f.model.mock.calls[1]![2]).toContain('Leave newDecisions empty.');
  expect((await f.decided()).drafts).toEqual([]);
});

it('does not lose an answer over a broken decision', () => {
  const answer = { reply: 'Mache ich.', basis: 'talk', citedCards: [], newCards: [] };
  for (const newDecisions of [undefined, null, 'x', [], [null], [{ decision: 'Ohne Beleg.' }]]) expect(checkedChatTurn({ ...answer, newDecisions })).toEqual(answer);
  expect(checkedChatTurn({ ...answer, newDecisions: [null, coins] })).toEqual({ ...answer, newDecisions: [coins] });
});
