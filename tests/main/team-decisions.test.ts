import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { decideForTeam, readTeamDecisions, suggestTeamDecisions, teamDecisionsFor, teamDecisionScope } from '../../src/main/team-decisions';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, changeTeamMemberRole, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } from '../../src/main/team-workspace';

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
  const state = { older, down: false };
  const asked = (async (url: string, init: RequestInit) => {
    if (state.down) throw new TypeError('fetch failed');
    return fetch(state.older ? String(url).replace('&decisions=1', '') : url, init);
  }) as typeof fetch;
  const device = (name: string, memberId: string, credential: string) => {
    const db = new StudioStore(join(root, `${name}.sqlite`));
    closing.push(() => db.close());
    const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base, credential, memberId }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, asked);
    const scope = { workspaceId: owner.workspaceId, projectId: project.id, memberId };
    return { db: db.db, remote, scope, memberId, credential, read: () => readTeamDecisions(db.db, remote, scope),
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
