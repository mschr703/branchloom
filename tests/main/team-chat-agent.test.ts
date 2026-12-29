import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished, vi } from 'vitest';
import { POINTS_GONE } from '../../src/main/design-automation';
import { noticeSources } from '../../src/main/event-notice-source';
import type { RunSign } from '../../src/main/open-commands';
import { StudioStore } from '../../src/main/store';
import { TeamChatAgent, type ChatRunEnd } from '../../src/main/team-chat-agent';
import type { MemberRunNote } from '../../src/main/team-member-run-notes';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { MemberRework } from '../../src/main/team-rework';
import { agentAnswer, readAgentPost, RUN_CUT_OFF } from '../../src/shared/agent-post';
import { managerPost, withCards } from '../../src/shared/manager-post';
import { chatAgentErrors as errors } from '../../src/shared/team-chat-agent';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';

const question = 'In Münzen oder in Robux?', result = 'Am Automaten steht jetzt der Preis.';

function fixture() {
  let now = Date.parse('2026-12-24T10:00:00.000Z');
  const store = new StudioStore(':memory:');
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID() }, mara = randomUUID(), cardId = randomUUID();
  const card = { id: cardId, title: 'Preis anzeigen' }, agent = store.agents().find(item => item.kind === 'claude')!;
  const messages: TeamProjectMessage[] = [], server = { protects: false, online: true, refuses: false };
  const members = [{ id: scope.memberId, canStartAgent: true }, { id: mara, canStartAgent: true }];
  const say = (authorId: string, body: string, more: Partial<TeamProjectMessage> = {}) => {
    now += 1_000;
    const message: TeamProjectMessage = { id: randomUUID(), projectId: scope.projectId, mutationId: randomUUID(), authorId, authorName: authorId === mara ? 'Mara' : 'Nino', body, topicCardId: null, createdAt: new Date(now).toISOString(), ...more };
    messages.push(message);
    return message;
  };
  const online = () => { if (!server.online) throw Error('Coordinator is not reachable.'); };
  const remote = {
    discussionPage: vi.fn(async () => { online(); return { messages: structuredClone(messages), supportsProtectedMessages: server.protects }; }),
    projectMembers: vi.fn(async () => { online(); return structuredClone(members); }),
    postProjectMessage: vi.fn(async (input: { body?: string; protectedBody?: string; mutationId: string }) => {
      online();
      if (server.refuses) throw Error('Coordinator request failed (HTTP 422).');
      return { message: say(scope.memberId, input.body ?? '', { mutationId: input.mutationId, ...(input.protectedBody && { protectedBody: input.protectedBody, usesDescriptions: true }) }) };
    }),
  };
  const handover = vi.fn(async (_scope: unknown, _runId: string) => ({ revision: 7, from: { folder: '/arbeit', base: 'a'.repeat(40), ownBase: false }, now: undefined as string | undefined }));
  const launch = vi.fn(async (_start: unknown, rework: MemberRework) => { rework.claimed?.('lauf-2'); });
  const start = () => { const service = new TeamChatAgent(store, remote as unknown as TeamRemoteClient, handover, launch, () => now); return service; };
  let service = start();
  onTestFinished(() => { service.stop(); store.close(); });
  const end = async (more: Partial<ChatRunEnd> = {}) => {
    const kind = service.ended({ ...scope, cardId, title: card.title, agent, profile: { agentId: agent.id, effort: 'high' }, result: { runId: 'lauf-1', state: 'succeeded' }, report: { result, question: null }, repository: false, ...more });
    // The run itself does not wait for the message.
    await vi.waitFor(() => expect((service as unknown as { posting: Set<string> }).posting.size).toBe(0));
    return kind;
  };
  /** A run that goes on. The test says what it printed and when it was heard last. */
  const works = (runId = 'lauf-1') => {
    const seen: { output: string; sign: RunSign | null } = { output: '', sign: { at: now, command: null } };
    const stop = service.watch({ ...scope, runId, cardId, title: card.title, agent: agent.name }, () => seen);
    return { seen, stop, speaks: (output = '') => { seen.output += output; seen.sign = { at: now, command: null }; }, runs: (command: string) => { seen.sign = { at: now, command: { command, at: now } }; } };
  };
  /** Like the clock of the app, which looks every few seconds. */
  const pass = async (minutes: number) => { for (let left = minutes * 60_000; left > 0; left -= 60_000) { now += Math.min(left, 60_000); await service.tick(); await vi.waitFor(() => expect((service as unknown as { noticing: boolean }).noticing).toBe(false)); } };
  return { store, scope, mara, card, cardId, agent, messages, server, members, say, remote, handover, launch, end, works, pass, view: () => service.handle({ ...scope, action: 'list' }),
    bell: () => noticeSources(store, 'silent', new Date(0).toISOString(), new Date(now), new Set(), []), cutOff: (note: MemberRunNote) => service.cutOff(note), wait: (ms: number) => { now += ms; }, tick: () => service.tick(),
    restart: () => { service.stop(); service = start(); }, concerns: (id = cardId) => service.concerns(scope, id), posts: () => messages.flatMap(message => readAgentPost(message.protectedBody ?? message.body) ?? []),
    list: async () => (await service.handle({ ...scope, action: 'list' })).runs, goOn: (messageId: string, id = cardId) => service.handle({ ...scope, action: 'continue', cardId: id, messageId }) };
}
const asks = { report: { result: 'Platz für den Preis ist da.', question } };

it('says in the chat what came out, with the card below', async () => {
  const f = fixture();
  expect(await f.end()).toBe('done');
  expect(f.posts()).toEqual([{ agent: 'Claude Code', kind: 'done', text: result, card: { id: f.cardId.slice(0, 8), title: f.card.title } }]);
  expect(await f.list()).toEqual([{ cardId: f.cardId, kind: 'done', text: result, shared: true, waits: false }]);
  await f.tick();
  expect(f.remote.postProjectMessage).toHaveBeenCalledOnce();
});

it('says which points of the card were found, to the same people as the words of the agent', async () => {
  const points = [{ criterionId: null, text: 'Der Preis steht da.', state: 'shown' as const, source: 'file' as const, where: 'src/preis.ts', words: 'price' }, { criterionId: null, text: 'Es geht auf dem Handy.', state: 'open' as const, source: null, where: '', words: 'Kein Handy hier.' }];
  const f = fixture();
  await f.end({ report: { result, question: null, points } });
  expect(f.posts()).toMatchObject([{ kind: 'done', text: result, proof: { shown: 1, of: 2, points: [{ state: 'open', text: 'Es geht auf dem Handy.', words: 'Kein Handy hier.' }, { state: 'shown', text: 'Der Preis steht da.' }] } }]);
  // Where something is stands only on the device.
  expect(JSON.stringify(f.messages)).not.toContain('preis.ts');
  const g = fixture();
  g.members[1]!.canStartAgent = false;
  await g.end({ report: { result, question: null, points } });
  expect(JSON.stringify(g.messages)).not.toMatch(/Nachgesehen|Handy/);
  expect((await g.list())[0]).toMatchObject({ shared: false, text: expect.stringContaining('Fundstellen für 1 von 2') });
});

it('says that a run has failed without repeating what the program wrote', async () => {
  const f = fixture();
  expect(await f.end({ result: { runId: 'lauf-1', state: 'failed' }, report: { result: 'Halb fertig', question } })).toBe('failed');
  expect(f.posts()).toMatchObject([{ kind: 'failed', text: '' }]);
});

it('tells everybody that Branchloom was closed in the middle of the run, once', async () => {
  const f = fixture();
  // Not everybody here may start agents. The sentence says nothing about the card, so it needs no protection.
  f.members[1]!.canStartAgent = false; f.server.protects = true;
  const note = { runId: 'lauf-1', workspaceId: f.scope.workspaceId, projectId: f.scope.projectId, actorId: f.scope.memberId, cardId: f.cardId, chat: { title: f.card.title, agent: 'Claude Code', agentId: f.agent.id, repository: true } } as MemberRunNote;
  f.cutOff({ ...note, chat: null });
  f.cutOff(note); f.cutOff(note);
  await vi.waitFor(() => expect(f.messages).toHaveLength(1));
  await f.tick();
  expect(f.messages).toHaveLength(1);
  expect(f.messages[0]!.body).toBe(`Agent (Claude Code) hat abgebrochen:\n${RUN_CUT_OFF}\n\n#${f.cardId.slice(0, 8)} ${f.card.title}`);
  expect(f.messages[0]!.protectedBody).toBeUndefined();
  expect(await f.list()).toEqual([{ cardId: f.cardId, kind: 'failed', text: RUN_CUT_OFF, shared: true, waits: false }]);
});

it('keeps the words of an agent from members who may not read card descriptions', async () => {
  const f = fixture();
  f.members[1]!.canStartAgent = false;
  await f.end(asks);
  expect(f.posts()).toMatchObject([{ kind: 'question', text: '' }]);
  expect(JSON.stringify(f.messages)).not.toContain(question);
  // The person at this device still sees the question and can answer it.
  expect(await f.list()).toMatchObject([{ text: question, shared: false, waits: true }]);
});

it('uses a protected message where the team server knows one', async () => {
  const f = fixture();
  f.members[1]!.canStartAgent = false; f.server.protects = true;
  await f.end();
  expect(f.messages).toMatchObject([{ body: '', usesDescriptions: true, protectedBody: expect.stringContaining(result) }]);
  expect(await f.list()).toMatchObject([{ shared: true }]);
});

it('never tells what happened in an own repository', async () => {
  const f = fixture();
  await f.end({ repository: true });
  expect(f.posts()).toMatchObject([{ kind: 'done', text: '' }]);
});

it('sends the message later when the team server is away, once and also after a restart', async () => {
  const f = fixture();
  f.server.online = false;
  await f.end();
  expect(f.messages).toEqual([]);
  const [first] = f.remote.postProjectMessage.mock.calls;
  f.restart();
  f.server.online = true;
  await f.tick(); await f.tick();
  expect(f.posts()).toMatchObject([{ kind: 'done', text: result }]);
  expect(f.remote.postProjectMessage.mock.calls.every(([input]) => input.mutationId === (first ?? f.remote.postProjectMessage.mock.calls[0]!)[0].mutationId)).toBe(true);
});

it('gives up on a message that the server refuses or that is too old', async () => {
  const f = fixture();
  f.server.refuses = true;
  await f.end(); await f.tick();
  expect(f.remote.postProjectMessage).toHaveBeenCalledOnce();
  f.server.refuses = false; f.server.online = false;
  await f.end({ result: { runId: 'lauf-2', state: 'succeeded' } });
  f.server.online = true; f.wait(25 * 3_600_000);
  await f.tick();
  expect(f.messages).toEqual([]);
});

it('goes on with the answer of a colleague, exactly once', async () => {
  const f = fixture();
  expect(await f.end(asks)).toBe('question');
  const answer = f.say(f.mara, withCards(agentAnswer('In Münzen.'), [f.card]));
  f.restart();
  expect(await f.list()).toMatchObject([{ waits: true }]);
  expect((await f.goOn(answer.id)).runs).toMatchObject([{ waits: false }]);
  expect(f.launch).toHaveBeenCalledWith(expect.objectContaining({ cardId: f.cardId, expectedRevision: 7, expectedMemberId: f.scope.memberId, agentId: f.agent.id, effort: 'high' }),
    expect.objectContaining({ runId: 'lauf-1', points: [], answer: { question, text: 'In Münzen.' } }));
  await expect(f.goOn(answer.id)).rejects.toThrow(errors.over);
  expect(f.launch).toHaveBeenCalledOnce();
});

it('does not acknowledge an answer when the worker was claimed but no program started', async () => {
  const f = fixture();
  await f.end(asks);
  const answer = f.say(f.mara, withCards(agentAnswer('In Münzen.'), [f.card]));
  f.launch.mockResolvedValueOnce(undefined);
  await expect(f.goOn(answer.id)).rejects.toThrow('Agent nicht gestartet');
  expect(f.launch).toHaveBeenCalledOnce();
  f.restart();
  expect(await f.list()).toMatchObject([{ waits: true }]);
});

it('takes only a real answer to this very question', async () => {
  const f = fixture();
  const early = f.say(f.mara, withCards(agentAnswer('Zu früh.'), [f.card]));
  await f.end(asks);
  const plain = f.say(f.mara, 'In Münzen.'), other = f.say(f.mara, withCards(agentAnswer('In Münzen.'), [{ id: randomUUID(), title: 'Andere Karte' }]));
  for (const { id } of [early, plain, other]) await expect(f.goOn(id)).rejects.toThrow(errors.answer);
  await expect(f.goOn(randomUUID())).rejects.toThrow(errors.answer);
  await expect(f.goOn(early.id, randomUUID())).rejects.toThrow(errors.over);
  expect(f.launch).not.toHaveBeenCalled();
});

it('says why the agent cannot go on, and lets the person try again', async () => {
  const f = fixture();
  await f.end(asks);
  const { id } = f.say(f.mara, withCards(agentAnswer('In Münzen.'), [f.card]));
  f.handover.mockRejectedValueOnce(Error(POINTS_GONE));
  await expect(f.goOn(id)).rejects.toThrow(errors.over);
  f.launch.mockRejectedValueOnce(Error('Der Codeordner fehlt.'));
  await expect(f.goOn(id)).rejects.toThrow('Der Codeordner fehlt.');
  expect(await f.list()).toMatchObject([{ waits: true }]);
  f.store.db.prepare('UPDATE agents SET enabled = 0 WHERE id = ?').run(f.agent.id);
  await expect(f.goOn(id)).rejects.toThrow(errors.profile);
  f.store.db.prepare('UPDATE agents SET enabled = 1 WHERE id = ?').run(f.agent.id);
  await f.goOn(id);
  expect(await f.list()).toMatchObject([{ waits: false }]);
});

it('speaks only about cards that the manager named in the chat', async () => {
  const f = fixture();
  f.say(f.mara, withCards('Schaut mal', [f.card]));
  expect(await f.concerns()).toBeNull();
  f.say(f.mara, managerPost('Claude Code', withCards('Liegt auf dem Board.', [f.card])));
  expect(await f.concerns()).toBe(f.card.title);
  expect(await f.concerns(randomUUID())).toBeNull();
  f.server.online = false;
  // Without the chat the run goes its usual way.
  expect(await f.concerns()).toBeNull();
});

const failing = '> npm test\r\nError: Cannot find module "left-pad"\r\nBefehl beendet (Exit 1).\r\n';

it('tells the chat once that nothing comes from an agent any more, and once that it goes on', async () => {
  const f = fixture(), run = f.works();
  await f.pass(14);
  expect(f.posts()).toEqual([]);
  await f.pass(6);
  expect(f.posts()).toEqual([{ agent: 'Claude Code', kind: 'stuck', text: '', trouble: { kind: 'silent', count: 15 }, card: { id: f.cardId.slice(0, 8), title: f.card.title } }]);
  expect((await f.view()).stuck).toMatchObject([{ cardId: f.cardId, kind: 'silent', text: '' }]);
  // The person at this device gets a notification, the others see a new message.
  expect(f.bell()).toMatchObject([{ projectId: f.scope.projectId, title: 'Preis anzeigen', open: { kind: 'manager', team: { workspaceId: f.scope.workspaceId, expectedMemberId: f.scope.memberId } } }]);
  run.speaks('Weiter.');
  await f.pass(1);
  expect(f.posts().map(post => post.kind)).toEqual(['stuck', 'moves']);
  expect((await f.view()).stuck).toEqual([]);
  expect(f.bell()).toEqual([]);
  // The second time it takes twice as long.
  await f.pass(27);
  expect(f.posts()).toHaveLength(2);
  await f.pass(3);
  expect(f.posts().at(-1)).toMatchObject({ kind: 'stuck', trouble: { kind: 'silent', count: 30 } });
  // Nothing of it stops the agent or goes on after its end.
  run.stop();
  await f.pass(60);
  expect(f.posts()).toHaveLength(3);
  expect(f.bell()).toEqual([]);
  expect(f.launch).not.toHaveBeenCalled();
});

it('keeps the command and the error on this device', async () => {
  const f = fixture(), run = f.works();
  run.runs('npm run dev -- --token-file /srv/privat/geheim');
  await f.pass(29);
  expect(f.posts()).toEqual([]);
  await f.pass(2);
  expect(f.posts()).toMatchObject([{ kind: 'stuck', trouble: { kind: 'command', count: 30 } }]);
  expect((await f.view()).stuck).toMatchObject([{ kind: 'command', text: expect.stringContaining('npm run dev') }]);
  run.speaks(failing.repeat(4));
  await f.pass(1);
  // One message is enough when it does not get on for another reason.
  expect(f.posts().map(post => post.trouble)).toEqual([{ kind: 'command', count: 30 }, { kind: 'repeat', count: 4 }]);
  expect((await f.view()).stuck).toMatchObject([{ kind: 'repeat', text: 'Error: Cannot find module "left-pad"', times: 4 }]);
  run.speaks(failing);
  await f.pass(2);
  expect(f.posts()).toHaveLength(2);
  run.speaks('> npm test\r\n12 passed\r\nBefehl beendet (Exit 0).\r\n');
  await f.pass(1);
  expect(f.posts().at(-1)!.kind).toBe('moves');
  expect(JSON.stringify(f.messages)).not.toMatch(/left-pad|npm run dev|geheim/);
});

it('does not take a sleeping computer, a program without events or a lost connection for more than it is', async () => {
  const f = fixture(), run = f.works();
  await f.pass(5);
  f.wait(8 * 3_600_000);
  await f.pass(14);
  expect(f.posts()).toEqual([]);
  f.server.online = false;
  await f.pass(3);
  expect(f.posts()).toEqual([]);
  expect(f.bell()).toEqual([]);
  f.server.online = true;
  await f.pass(1);
  expect(f.posts()).toHaveLength(1);
  // It ends while the chat still thinks that it hangs. Its own last word follows.
  run.stop();
  await f.end();
  expect(f.posts().map(post => post.kind)).toEqual(['stuck', 'done']);
  const quiet = fixture(), mute = quiet.works();
  mute.seen.sign = null;
  await quiet.pass(120);
  expect(quiet.posts()).toEqual([]);
});

it('forgets after a restart what hung before', async () => {
  const f = fixture();
  f.works();
  await f.pass(16);
  expect(f.bell()).toHaveLength(1);
  f.restart();
  expect(f.bell()).toEqual([]);
  expect((await f.view()).stuck).toEqual([]);
});
