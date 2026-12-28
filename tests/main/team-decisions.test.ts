import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { decideForTeam, lastTeamDecisions, noteTeamDecisions, readTeamDecisions, suggestTeamDecisions, teamDecisionsFor, teamDecisionScope } from '../../src/main/team-decisions';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, changeTeamMemberRole, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamProjectAccess, teamMemberHasProjectCapability } from '../../src/main/team-workspace';
import type { DecisionTopicChange, DecisionTopics } from '../../src/shared/team-decision-topics';
import type { TeamDiscussionPage, TeamProjectMessage } from '../../src/shared/team-project-discussion';
import { decisionPost, withdrawalPost } from '../../src/shared/team-decision';
import { changeDecisionTopic } from '../../src/main/team-decision-topics';

const closing: (() => unknown)[] = [];
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); });

/** A real team server, and people with their own devices. `older`: it does not know what a decision is. */
async function team({ older = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-decisions-')), server = new StudioStore(join(root, 'server.sqlite'));
  closing.push(() => removeFolder(root), () => server.close());
  const project = server.createProject({ name: 'Garden', path: root }), columnId = server.snapshot(project.id).columns[0]!.id;
  const owner = createTeamWorkspace(server.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Mara' });
  const host = new TeamCoordinatorHttp(server), base = await host.start();
  closing.push(() => host.close());
  type DecisionsPage = TeamDiscussionPage & { decisions: TeamProjectMessage[]; decisionTopics: DecisionTopics };
  const state = { older, down: false, alter: undefined as ((page: DecisionsPage) => void) | undefined };
  const asked = (async (url: string, init: RequestInit) => {
    if (state.down) throw new TypeError('fetch failed');
    const response = await fetch(state.older ? String(url).replace('&decisions=1', '') : url, init);
    if (!state.alter || !String(url).includes('decisions=1')) return response;
    const page = await response.json() as DecisionsPage;
    state.alter(page);
    return Response.json(page, { headers: response.headers });
  }) as typeof fetch;
  const device = (name: string, memberId: string, credential: string) => {
    const db = new StudioStore(join(root, `${name}.sqlite`));
    closing.push(() => db.close());
    const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base, credential, memberId }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, asked);
    const scope = { workspaceId: owner.workspaceId, projectId: project.id, memberId };
    return { db: db.db, remote, scope, memberId, credential, read: () => readTeamDecisions(db.db, remote, scope),
      topic: (change: DecisionTopicChange) => decideForTeam(db.db, remote, { ...scope, action: 'topic', change }),
      say: (body: string) => postTeamProjectMessage(server, { credential, projectId: project.id, mutationId: randomUUID(), body, topicCardId: null }).message,
      keep: (what: string, more: { why?: string; replaces?: string[] } = {}) => decideForTeam(db.db, remote, { ...scope, action: 'keep', what, why: more.why ?? '', replaces: more.replaces ?? [] }) };
  };
  const joined = (name: string, role: 'admin' | 'developer' | 'viewer') => {
    const { credential, member } = acceptTeamMemberInvite(server.db, createTeamMemberInvite(server.db, owner.credential, owner.workspaceId, role).secret, name);
    return device(name, member.id, credential);
  };
  return { server, project, owner, state, joined, device, mara: device('Mara', owner.owner.id, owner.credential),
    card: (title: string, description = '') => server.createCard({ projectId: project.id, columnId, title, description }),
    chatter: (count: number) => server.db.transaction(() => { for (let at = 0; at < count; at++) postTeamProjectMessage(server, { credential: owner.credential, projectId: project.id, mutationId: randomUUID(), body: 'Hallo', topicCardId: null }); })() };
}
const words = (items: readonly { what: string }[]) => items.map(item => item.what);

describe('assigned team decisions', () => {
  const assign = (members: string[], topic = '', previous: string | null = null): DecisionTopicChange =>
    ({ kind: 'assign', topic, previous, members: members.map(id => ({ id, roleRevision: 0 })) });
  const ask = (rule: string): Extract<DecisionTopicChange, { kind: 'ask' }> =>
    ({ kind: 'ask', topic: 'Laden', question: 'Womit zahlen wir?', options: ['Coins', 'Sterne'], rule, previous: null });
  const answer = (id: string, option: 0 | 1): DecisionTopicChange => ({ kind: 'answer', id, option });

  it('rejects altered replies with duplicate identities, unrelated decisions or explicitly unauthorized messages before caching', async () => {
    const t = await team(), { mara } = t;
    const rule = (await mara.topic(assign([mara.memberId]))).topics!.rules[0]!;
    const first = (await mara.topic(ask(rule.id))).topics!.questions[0]!;
    await mara.topic(answer(first.id, 0));
    const extra = (await mara.topic({ ...ask(rule.id), question: 'Welche Punkte?' })).topics!.questions[0]!;
    const good = await mara.topic(answer(extra.id, 1));
    const local = () => lastTeamDecisions(mara.db, mara.scope).current;
    const mutations: NonNullable<typeof t.state.alter>[] = [
      ({ decisionTopics: data }) => data.rules.push({ ...data.rules[0]!, topic: 'Anderes' }),
      ({ decisionTopics: data }) => { data.questions[0]!.id = data.questions[1]!.id; },
      ({ decisionTopics: data }) => { data.questions[0]!.decision = randomUUID(); },
      ({ decisionTopics: data }) => { data.bound.pop(); },
      ({ decisionTopics: { questions: [a, b] } }) => { [a!.decision, b!.decision] = [b!.decision, a!.decision]; },
      ({ decisions }) => { decisions[0]!.decides = false; },
      ({ messages }) => { messages[0]!.decides = false; },
    ];
    for (const mutate of mutations) {
      t.state.alter = mutate;
      await expect(mara.read()).rejects.toThrow(/Invalid team decision topics|unrelated team project messages/);
      expect(local()).toEqual(good.current);
    }
    t.state.alter = undefined;
    const fake = { ...mara.say('Entschieden: So nicht.'), decides: false };
    expect(() => noteTeamDecisions(mara.db, teamDecisionScope(mara.scope), { messages: [], decisions: [fake] }, [])).toThrow('Invalid team decision list');
    expect(local()).toEqual(good.current);
  });

  it('lets the first of two named people decide once through HTTP and gives both devices the same winner', async () => {
    const t = await team(), ada = t.joined('Ada', 'admin'), nino = t.joined('Nino', 'developer'), reader = t.joined('Lee', 'viewer');
    const rule = (await t.mara.topic(assign([ada.memberId, nino.memberId]))).topics!.rules[0]!;
    const question = (await ada.topic(ask(rule.id))).topics!.questions[0]!;
    await expect(t.mara.topic(answer(question.id, 0))).rejects.toThrow();
    await expect(reader.topic(answer(question.id, 1))).rejects.toThrow();
    const [first, second] = await Promise.all([ada.topic(answer(question.id, 0)), nino.topic(answer(question.id, 1))]);
    expect(first.outcome).toEqual(second.outcome);
    expect(first.outcome).toMatchObject(first.outcome?.by === 'Ada'
      ? { what: 'Laden · Womit zahlen wir? — Coins', by: 'Ada' }
      : { what: 'Laden · Womit zahlen wir? — Sterne', by: 'Nino' });
    expect((await nino.topic(answer(question.id, 0))).outcome).toEqual(first.outcome);
    expect((await reader.read()).current).toMatchObject([first.outcome!]);
    expect(t.server.db.prepare('SELECT count(*) FROM team_project_messages').pluck().get()).toBe(1);
    expect(t.server.db.prepare('SELECT count(*) FROM cards').pluck().get()).toBe(0);
  });

  it('checks topic exceptions and current rights without ever granting plan acceptance or agent start', async () => {
    const t = await team(), nino = t.joined('Nino', 'developer'), reader = t.joined('Lee', 'viewer');
    const [rule] = (await t.mara.topic(assign([t.mara.memberId]))).topics!.rules;
    await expect(nino.topic(assign([nino.memberId], 'Laden'))).rejects.toThrow();
    await expect(t.mara.topic(assign([reader.memberId], 'Laden'))).rejects.toThrow();
    await expect(t.mara.topic(assign([randomUUID()], 'Laden'))).rejects.toThrow();
    const original = (await t.mara.topic(ask(rule!.id))).topics!.questions[0]!;
    const exception = (await t.mara.topic(assign([nino.memberId], 'laden'))).topics!.rules.find(r => r.topic)!;
    await expect(t.mara.topic(answer(original.id, 1))).rejects.toThrow();
    await expect(nino.topic(answer(original.id, 1))).rejects.toThrow();
    await expect(t.mara.topic(assign([t.mara.memberId], 'Laden'))).rejects.toThrow();
    await expect(t.mara.topic(ask(exception.id))).rejects.toThrow();
    const revised = (await t.mara.topic({ ...ask(exception.id), previous: { id: original.id, decision: null } })).topics!.questions[0]!;
    await expect(t.mara.topic(answer(revised.id, 0))).rejects.toThrow();
    setTeamProjectAccess(t.server.db, t.owner.credential, t.project.id, nino.memberId, 'read');
    await expect(nino.topic(answer(revised.id, 0))).rejects.toThrow();
    expect((await t.mara.read()).topics!.rules.find(r => r.topic)?.members).toEqual([]);
    setTeamProjectAccess(t.server.db, t.owner.credential, t.project.id, nino.memberId, 'edit');
    const chosen = await nino.topic(answer(revised.id, 1));
    expect(chosen.current).toMatchObject([{ by: 'Nino', what: 'Laden · Womit zahlen wir? — Sterne' }]);
    expect((await t.mara.read()).current).toEqual(chosen.current);
    for (const right of ['accept_plan', 'start_agent'] as const)
      expect(teamMemberHasProjectCapability(t.server.db, nino.memberId, t.project.id, right)).toBe(false);
    await expect(nino.keep('Eine andere Entscheidung.')).rejects.toThrow();
    const shop = t.card('Laden bauen');
    expect((await teamDecisionsFor(t.mara.db, t.mara.remote, t.mara.scope))(shop)?.text).toContain('Sterne');
  });

  it('requires fresh assignment after a role change, even after changing back, and does not wait on a revoked member', async () => {
    const t = await team(), ada = t.joined('Ada', 'admin');
    const rule = (await t.mara.topic(assign([t.mara.memberId, ada.memberId]))).topics!.rules[0]!;
    const q = (await t.mara.topic(ask(rule.id))).topics!.questions[0]!;
    for (const [expectedRevision, role] of (['developer', 'admin'] as const).entries()) {
      changeTeamMemberRole(t.server.db, { credential: t.owner.credential, memberId: ada.memberId, role, expectedRevision, mutationId: randomUUID() });
      await expect(ada.topic(answer(q.id, 0))).rejects.toThrow();
    }
    await expect(t.mara.topic(assign([ada.memberId], '', rule.id))).rejects.toThrow();
    revokeTeamMember(t.server.db, t.owner.credential, ada.memberId);
    await expect(ada.topic(answer(q.id, 0))).rejects.toThrow();
    expect((await t.mara.topic(answer(q.id, 1))).outcome).toMatchObject({ by: 'Mara' });
  });

  it('keeps the previous answer until an explicit new version wins and rejects stale or free-form replacements', async () => {
    const t = await team(), rule = (await t.mara.topic(assign([t.mara.memberId]))).topics!.rules[0]!;
    const q = (await t.mara.topic(ask(rule.id))).topics!.questions[0]!;
    const winner = (await t.mara.topic(answer(q.id, 0))).current[0]!;
    expect(() => t.mara.say('Entschieden: Laden · Womit zahlen wir? — Sterne')).toThrow('Team decision changed');
    expect(() => t.mara.say(withdrawalPost(winner))).toThrow('Team decision changed');
    expect(() => t.mara.say(decisionPost({ what: 'Frei', why: '', cards: [], replaces: [winner] }))).toThrow('Team decision changed');
    await expect(t.mara.topic({ ...ask(rule.id), previous: { id: q.id, decision: null } })).rejects.toThrow();
    const next = await t.mara.topic({ ...ask(rule.id), options: ['Kiesel', 'Sterne'], previous: { id: q.id, decision: winner.id } });
    expect(next.current).toEqual([winner]);
    await expect(t.mara.topic(answer(q.id, 1))).rejects.toThrow();
    const final = await t.mara.topic(answer(next.topics!.questions[0]!.id, 0));
    expect(final.current).toMatchObject([{ what: 'Laden · Womit zahlen wir? — Kiesel' }]);
    expect(final.replaced).toMatchObject([{ id: winner.id, replaced: { now: { id: final.current[0]!.id } } }]);
    expect(final.topics!.bound).toEqual([winner.id, final.current[0]!.id]);
    await expect(decideForTeam(t.mara.db, t.mara.remote, { ...t.mara.scope, action: 'restore', id: winner.id })).rejects.toThrow();
  });

  it('can revisit an older decision after 64 more questions and never loses an open one', async () => {
    const t = await team(), scope = { credential: t.owner.credential, projectId: t.project.id };
    const change = (input: DecisionTopicChange) => changeDecisionTopic(t.server.db, scope, input);
    const rule = change(assign([t.mara.memberId])), first = change(ask(rule.id));
    change(answer(first.id, 0));
    const pending = change({ ...ask(rule.id), question: 'Welche Farbe?' });
    t.server.db.transaction(() => {
      for (let i = 0; i < 64; i++) {
        const q = change({ ...ask(rule.id), question: 'Noch eine Frage ' + i });
        change(answer(q.id, 0));
      }
    }).immediate();
    const { topics } = await t.mara.read();
    expect(topics!.questions).toHaveLength(66);
    const old = topics!.questions.find(q => q.id === first.id)!;
    expect(old.decision).toBeTruthy();
    expect(change({ ...ask(rule.id), previous: { id: first.id, decision: old.decision } }).id).not.toBe(first.id);
    expect(change(answer(pending.id, 1))).toMatchObject({ winner: { authorName: 'Mara' } });
  });

  it('refuses private words before posting and rejects malformed, mixed or duplicate choices on the server', async () => {
    const t = await team(), scope = { projectId: t.project.id, credential: t.owner.credential };
    const rule = changeDecisionTopic(t.server.db, scope, assign([t.mara.memberId]));
    const unsafe = { ...ask(rule.id), question: 'Das Passwort ist hunter2hunter2' };
    await expect(t.mara.topic(unsafe)).rejects.toThrow('Zugangsdaten');
    for (const command of [unsafe, { ...ask(rule.id), options: ['Coin', 'COIN'] }, { ...ask(rule.id), approvePlan: true },
      { ...assign([t.mara.memberId]), members: [null] }, { kind: 'answer', id: randomUUID(), option: 2 }]) {
      expect(() => changeDecisionTopic(t.server.db, scope, command)).toThrow('Invalid team project message');
    }
    expect(t.server.db.prepare('SELECT count(*) FROM team_decision_questions').pluck().get()).toBe(0);
    expect(t.server.db.prepare('SELECT count(*) FROM team_project_messages').pluck().get()).toBe(0);
  });
});

describe('what the team decided', () => {
  it('is there for everyone, with the person, the time and the reason, also after a long chat', async () => {
    const t = await team(), nino = t.joined('Nino', 'viewer');
    await t.mara.keep('Im Laden zahlt man nur mit Coins.', { why: 'Kinder sollen kein Geld ausgeben.' });
    t.chatter(120);
    const known = await nino.read();
    expect(known).toMatchObject({ replaced: [], drafts: [], current: [{ what: 'Im Laden zahlt man nur mit Coins.', why: 'Kinder sollen kein Geld ausgeben.', by: 'Mara', byId: t.mara.memberId }] });
    expect(Date.parse(known.current[0]!.at)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('lets a newer one replace an old one and takes one back', async () => {
    const t = await team(), ada = t.joined('Ada', 'admin');
    const [old] = (await t.mara.keep('Im Laden zahlt man mit Robux.')).current;
    expect(await ada.keep('Im Laden zahlt man nur mit Coins.', { replaces: [old!.id] })).toMatchObject({ current: [{ by: 'Ada' }], replaced: [{ id: old!.id, replaced: { by: 'Ada', now: { what: 'Im Laden zahlt man nur mit Coins.' } } }] });
    // Mara still looks at the old list.
    await expect(t.mara.keep('Im Laden zahlt man mit Sternen.', { replaces: [old!.id] })).rejects.toThrow('Diese Entscheidung gilt nicht mehr.');
    const [now] = (await t.mara.read()).current;
    expect(await decideForTeam(t.mara.db, t.mara.remote, { ...t.mara.scope, action: 'withdraw', id: now!.id })).toMatchObject({ current: [], replaced: { length: 2 } });
    expect(words((await decideForTeam(t.mara.db, t.mara.remote, { ...t.mara.scope, action: 'restore', id: old!.id })).current)).toEqual(['Im Laden zahlt man mit Robux.']);
    await expect(decideForTeam(t.mara.db, t.mara.remote, { ...t.mara.scope, action: 'withdraw', id: now!.id })).rejects.toThrow('Diese Entscheidung gilt nicht mehr.');
  });

  it('is said once, also when the answer of the server got lost', async () => {
    const t = await team();
    await t.mara.keep('Der Teich ist rund.');
    expect(words((await t.mara.keep('Der Teich  ist rund.')).current)).toEqual(['Der Teich ist rund.']);
    expect(t.server.db.prepare('SELECT count(*) FROM team_project_messages').pluck().get()).toBe(1);
  });

  it('comes only from the owner and admins, also when somebody writes the same words by hand', async () => {
    const t = await team(), nino = t.joined('Nino', 'developer');
    await expect(nino.keep('Wir nehmen Robux.')).rejects.toThrow('Nur Owner und Admins');
    nino.say('Entschieden: Wir nehmen Robux.');
    expect((await t.mara.read()).current).toEqual([]);
    // Neither does it count later, when they may decide.
    changeTeamMemberRole(t.server.db, { credential: t.owner.credential, memberId: nino.memberId, role: 'admin', expectedRevision: 0, mutationId: randomUUID() });
    expect((await t.mara.read()).current).toEqual([]);
    expect(words((await nino.keep('Wir nehmen Coins.')).current)).toEqual(['Wir nehmen Coins.']);
  });

  it('still holds after the person who decided has left', async () => {
    const t = await team(), ada = t.joined('Ada', 'admin');
    await ada.keep('Der Teich ist rund.');
    revokeTeamMember(t.server.db, t.owner.credential, ada.memberId);
    expect((await t.mara.read()).current).toMatchObject([{ what: 'Der Teich ist rund.', by: 'Ada' }]);
  });

  it('keeps nothing that looks like credentials', async () => {
    const t = await team();
    await expect(t.mara.keep('Das Passwort: hunter2hunter2')).rejects.toThrow('Zugangsdaten');
    await expect(t.mara.keep('   ')).rejects.toThrow('Eine Entscheidung braucht 1 bis 200 Zeichen');
    expect(t.server.db.prepare('SELECT count(*) FROM team_project_messages').pluck().get()).toBe(0);
  });
});

describe('an older team server', () => {
  it('shows only its newest messages, so the device keeps what it saw', async () => {
    const t = await team({ older: true }), nino = t.joined('Nino', 'developer');
    nino.say('Entschieden: Wir nehmen Robux.');
    await t.mara.keep('Im Laden zahlt man nur mit Coins.');
    expect(words((await nino.read()).current)).toEqual(['Im Laden zahlt man nur mit Coins.']);
    t.chatter(120);
    expect(words((await nino.read()).current)).toEqual(['Im Laden zahlt man nur mit Coins.']);
    expect(words((await t.joined('Ada', 'admin').read()).current)).toEqual([]);
    // With the next version of the server everybody sees all of them.
    t.state.older = false;
    expect(words((await t.joined('Tom', 'viewer').read()).current)).toEqual(['Im Laden zahlt man nur mit Coins.']);
  });

  it('may have gone back to an older state', async () => {
    const t = await team({ older: true });
    await t.mara.keep('Der Teich ist rund.');
    t.server.db.prepare('DELETE FROM team_project_messages').run();
    expect((await t.mara.read()).current).toEqual([]);
  });
});

describe('the start of a card', () => {
  it('gets only what concerns it, without the names of people', async () => {
    const t = await team(), shop = t.card('Laden bauen', 'Ein Laden mit drei Regalen.'), pond = t.card('Teich anlegen');
    await t.mara.keep('Im Laden zahlt man nur mit Coins.', { why: 'Kinder sollen kein Geld ausgeben.' });
    await t.mara.keep('Nachts leuchten die Laternen blau.');
    const decided = await teamDecisionsFor(t.mara.db, t.mara.remote, t.mara.scope), part = decided(shop);
    expect(part).toMatchObject({ id: 'decisions', count: 1 });
    expect(part!.text).toContain('Im Laden zahlt man nur mit Coins. Reason: Kinder sollen kein Geld ausgeben.');
    expect(part!.text).not.toMatch(/Laternen|Mara/);
    expect(decided(pond)).toBeNull();
  });

  it('uses what this device saw last while the server gives no answer', async () => {
    const t = await team(), shop = t.card('Laden bauen');
    await t.mara.keep('Im Laden zahlt man nur mit Coins.');
    t.state.down = true;
    expect((await teamDecisionsFor(t.mara.db, t.mara.remote, t.mara.scope))(shop)!.text).toContain('nur mit Coins');
    // Another person at this device saw nothing yet.
    expect((await teamDecisionsFor(t.mara.db, t.mara.remote, { ...t.mara.scope, memberId: randomUUID() }))(shop)).toBeNull();
  });
});

describe('a draft of the manager', () => {
  const found = { decision: 'Im Laden zahlt man nur mit Coins.', reason: 'Kinder sollen kein Geld ausgeben.', words: 'nehmt nur Coins', replaces: [] as string[], cards: [] as { id: string; title: string }[] };
  const said = [{ text: 'Ich sage, nehmt nur Coins, Kinder sollen kein Geld ausgeben.', author: 'Nino' }];

  it('waits on this device until somebody keeps it, and then says who had said it', async () => {
    const t = await team(), shop = t.card('Laden bauen'), scope = teamDecisionScope(t.mara.scope), known = await t.mara.keep('Im Laden zahlt man mit Robux.');
    suggestTeamDecisions(t.mara.db, { scope, answer: 'answer', now: Date.now() }, [{ ...found, replaces: [known.current[0]!.id], cards: [{ id: shop.id, title: shop.title }] }], said, known);
    const { drafts, current } = await t.mara.read();
    expect(drafts).toMatchObject([{ what: found.decision, why: found.reason, words: 'nehmt nur Coins', author: 'Nino', answer: 'answer', replaces: [{ what: 'Im Laden zahlt man mit Robux.' }], cards: [{ title: 'Laden bauen' }] }]);
    expect(words(current)).toEqual(['Im Laden zahlt man mit Robux.']);
    const kept = await decideForTeam(t.mara.db, t.mara.remote, { ...t.mara.scope, action: 'draft', id: drafts[0]!.id, keep: true });
    expect(kept).toMatchObject({ drafts: [], current: [{ what: found.decision, by: 'Mara', said: { by: 'Nino', words: 'nehmt nur Coins' }, cards: [{ title: 'Laden bauen' }] }], replaced: [{ what: 'Im Laden zahlt man mit Robux.' }] });
    await expect(decideForTeam(t.mara.db, t.mara.remote, { ...t.mara.scope, action: 'draft', id: drafts[0]!.id, keep: true })).rejects.toThrow('nicht mehr offen');
  });

  it('stays open when the server does not take it', async () => {
    const t = await team();
    suggestTeamDecisions(t.mara.db, { scope: teamDecisionScope(t.mara.scope), answer: 'answer', now: Date.now() }, [found], said, await t.mara.read());
    const [draft] = (await t.mara.read()).drafts;
    t.state.down = true;
    await expect(decideForTeam(t.mara.db, t.mara.remote, { ...t.mara.scope, action: 'draft', id: draft!.id, keep: true })).rejects.toThrow();
    t.state.down = false;
    expect((await t.mara.read()).drafts).toHaveLength(1);
  });

  it('rests on words from the chat, is new and does not come back', async () => {
    const t = await team(), at = { scope: teamDecisionScope(t.mara.scope), answer: 'answer', now: Date.now() }, known = await t.mara.keep('Der Teich ist rund.');
    const suggest = (item: Partial<typeof found>, corrections = said) => suggestTeamDecisions(t.mara.db, at, [{ ...found, ...item }], corrections, known);
    suggest({ words: 'nehmt nur Robux' });
    suggest({ decision: 'Der Teich ist rund.' });
    suggest({ words: 'ja' }, [{ text: 'ja, mal sehen', author: 'Nino' }]);
    expect((await t.mara.read()).drafts).toEqual([]);
    suggest({});
    suggest({});
    const { drafts } = await t.mara.read();
    expect(drafts).toHaveLength(1);
    await decideForTeam(t.mara.db, t.mara.remote, { ...t.mara.scope, action: 'draft', id: drafts[0]!.id, keep: false });
    suggest({});
    expect((await t.mara.read()).drafts).toEqual([]);
  });
});
