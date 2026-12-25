import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { desktopTeamExtensions, installTeamExtensions, readableTeamExtensions } from '../../src/main/team-extensions';
import { addTeamProject, setTeamProjectAccess } from '../../src/main/team-workspace';
import { builtInReviews } from '../../src/shared/review-skills';
import { teamExtensionConflict, teamExtensionFull, teamExtensionLimit, teamExtensionUnsafe, teamExtensionUnsupported,
  type TeamExtensionItem, type TeamExtensionList } from '../../src/shared/team-extensions';
import { fixture } from './shared-extensions-fixture';

const plugin: TeamExtensionItem = { kind: 'plugin', id: 'repository-report', name: 'Repository Report', version: '1.0.0' };
const role: TeamExtensionItem = { kind: 'role', name: 'First buyer', mission: 'Test the first purchase as a new user.\nNote every stop.', mode: 'context' };
const guide: TeamExtensionItem = { kind: 'agent-skill', title: 'Accessibility', repository: 'example/skills', revision: 'a'.repeat(40), path: 'skills/accessibility',
  files: ['SKILL.md', 'references/keyboard.md'], digest: 'b'.repeat(64), license: 'MIT' };
const skill: TeamExtensionItem = { kind: 'skill', role: 'qa', criteria: builtInReviews.qa.de, source: 'built-in', origin: null };

const names = (list: TeamExtensionList) => list.entries.map(entry => entry.item.kind).sort();

it('shows every member what the project uses without starting or installing anything', async () => {
  const { store, projectId, mira, join, launch } = await fixture();
  const jo = await join('Jo', 'editor');
  expect(await jo.read()).toEqual({ ...jo.scope, canAdd: false, entries: [] });
  const settings = store.db.prepare('SELECT count(*) FROM settings').pluck();
  const before = settings.get();
  await mira.put(plugin);
  await mira.put(role);
  await mira.put(guide);
  const saved = await mira.put(skill);
  expect(names(saved)).toEqual(['agent-skill', 'plugin', 'role', 'skill']);
  const seen = await jo.read();
  expect(seen.entries.find(entry => entry.item.kind === 'role')).toEqual({ item: role, stamp: expect.any(String), addedBy: 'Mira',
    updatedAt: expect.any(Number), canEdit: false });
  expect(seen.entries.find(entry => entry.item.kind === 'agent-skill')).toMatchObject({ item: guide, addedBy: 'Mira', canEdit: false });
  expect((await mira.read()).entries.every(entry => entry.canEdit)).toBe(true);
  expect(settings.get()).toBe(before);
  expect(launch).not.toHaveBeenCalled();
  // No account, agent or device detail is part of the stored row.
  const rows = store.db.prepare('SELECT content_json FROM team_project_extensions WHERE project_id = ?').pluck().all(projectId) as string[];
  expect(rows.map(row => Object.keys(JSON.parse(row)).sort().join()).sort()).toEqual([
    'criteria,kind,origin,role,source', 'digest,files,kind,license,path,repository,revision,title', 'id,kind,name,version', 'kind,mission,mode,name']);
});

it('keeps the entries across a restart and drops them with the project', async () => {
  const { store, root, projectId, mira } = await fixture();
  await mira.put(plugin);
  const again = new StudioStore(join(root, 'studio.sqlite'));
  expect(again.db.prepare('SELECT item_key FROM team_project_extensions').pluck().all()).toEqual(['repository-report']);
  again.close();
  store.db.prepare('DELETE FROM team_projects WHERE project_id = ?').run(projectId);
  expect(store.db.prepare('SELECT count(*) FROM team_project_extensions').pluck().get()).toBe(0);
});

it('lets owners and admins decide, and nobody else', async () => {
  const { store, mira, join, projectId } = await fixture();
  const jo = await join('Jo', 'editor'), ada = await join('Ada', 'admin'), vic = await join('Vic', 'viewer');
  const denied = { status: 403 };
  for (const person of [jo, vic]) {
    expect((await person.read()).canAdd).toBe(false);
    for (const item of [plugin, guide, role, skill]) await expect(person.put(item)).rejects.toMatchObject(denied);
  }
  const [own] = (await ada.put(role)).entries;
  expect(own).toMatchObject({ item: role, addedBy: 'Ada', canEdit: true });
  await expect(jo.put({ ...role, mission: 'Mine.' }, own!.stamp)).rejects.toMatchObject(denied);
  await expect(jo.remove('role', 'first buyer', own!.stamp)).rejects.toMatchObject(denied);
  await expect(vic.remove('role', 'first buyer', own!.stamp)).rejects.toMatchObject(denied);
  const [changed] = (await mira.put({ ...role, mission: 'Test the return as well.' }, own!.stamp)).entries;
  expect(changed!.stamp).not.toBe(own!.stamp);
  expect((await ada.remove('role', 'first buyer', changed!.stamp)).entries).toEqual([]);
  const other = { ...jo.scope, expectedMemberId: mira.memberId };
  expect((await jo.call({ ...other, operation: { action: 'put', item: plugin, expected: null } })).status).toBe(403);
  expect((await ada.call({ ...ada.scope, workspaceId: randomUUID(), operation: { action: 'put', item: plugin, expected: null } })).status).toBe(403);
  expect((await ada.call({ ...ada.scope, projectId: randomUUID(), operation: { action: 'put', item: plugin, expected: null } })).status).toBe(400);
  // Earlier versions let every member add something. Jo can take that back, but not change it for everybody.
  const stamp = randomUUID();
  store.db.prepare("INSERT INTO team_project_extensions VALUES (?, 'role', 'first buyer', ?, ?, ?, 1)").run(projectId, JSON.stringify(role), stamp, jo.memberId);
  expect((await jo.read()).entries[0]).toMatchObject({ addedBy: 'Jo', canEdit: true });
  await expect(jo.put({ ...role, mission: 'Mine.' }, stamp)).rejects.toMatchObject(denied);
  expect((await jo.remove('role', 'first buyer', stamp)).entries).toEqual([]);
  expect((await mira.read()).entries).toEqual([]);
});

it('takes the entries of an earlier version along when the table learns about skills', async () => {
  const { store, projectId, mira } = await fixture();
  await mira.put(plugin);
  const before = await mira.read();
  store.db.exec(`ALTER TABLE team_project_extensions RENAME TO saved;
    CREATE TABLE team_project_extensions (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('plugin','role','skill')), item_key TEXT NOT NULL, content_json TEXT NOT NULL,
    stamp TEXT NOT NULL, member_id TEXT REFERENCES team_members(id) ON DELETE SET NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, kind, item_key)
  );
    INSERT INTO team_project_extensions SELECT * FROM saved; DROP TABLE saved`);
  await expect(mira.put(guide)).rejects.toThrow();
  installTeamExtensions(store.db);
  installTeamExtensions(store.db);
  expect(await mira.read()).toEqual(before);
  expect(names(await mira.put(guide))).toEqual(['agent-skill', 'plugin']);
  store.db.prepare('DELETE FROM team_projects WHERE project_id = ?').run(projectId);
  expect(store.db.prepare('SELECT count(*) FROM team_project_extensions').pluck().get()).toBe(0);
});

it('hides the list once project access ends and keeps the entry of a removed member', async () => {
  const { store, owner, projectId, mira, join } = await fixture();
  const jo = await join('Jo', 'admin');
  const [entry] = (await jo.put(role)).entries;
  setTeamProjectAccess(store.db, owner.credential, projectId, jo.memberId, 'read');
  expect((await jo.read()).canAdd).toBe(false);
  expect((await jo.read()).entries[0]!.canEdit).toBe(false);
  await expect(jo.remove('role', 'first buyer', entry!.stamp)).rejects.toMatchObject({ status: 403 });
  setTeamProjectAccess(store.db, owner.credential, projectId, jo.memberId, 'none');
  await expect(jo.read()).rejects.toMatchObject({ status: 403 });
  store.db.prepare('UPDATE team_members SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), jo.memberId);
  await expect(jo.read()).rejects.toMatchObject({ status: 401 });
  expect((await mira.read()).entries[0]).toMatchObject({ item: role, addedBy: 'Jo', canEdit: true });
});

it('keeps lists of different projects apart', async () => {
  const { store, owner, root, mira } = await fixture();
  const path = join(root, 'second');
  mkdirSync(path);
  const second = store.createProject({ name: 'Second', path }).id;
  addTeamProject(store.db, owner.credential, second);
  await mira.put(plugin);
  const other = await mira.remote.teamExtensions({ ...mira.scope, projectId: second, operation: { action: 'read' } });
  expect(other.list).toMatchObject({ projectId: second, entries: [] });
});

it('repeats a lost answer without a new entry and refuses a stale change', async () => {
  const { mira, join } = await fixture();
  const ada = await join('Ada', 'admin');
  const [first] = (await mira.put(role)).entries;
  expect((await mira.put(role)).entries).toEqual([first]);
  expect((await ada.put(role)).entries).toEqual([{ ...first, canEdit: true }]);
  const renamed = { ...role, name: 'FIRST  buyer' };
  await expect(ada.put(renamed)).rejects.toThrow(teamExtensionConflict);
  await expect(ada.put(renamed, randomUUID())).rejects.toThrow(teamExtensionConflict);
  const [second] = (await ada.put(renamed, first!.stamp)).entries;
  await expect(mira.remove('role', 'first buyer', first!.stamp)).rejects.toThrow(teamExtensionConflict);
  expect((await mira.remove('role', 'first buyer', second!.stamp)).entries).toEqual([]);
  expect((await mira.remove('role', 'first buyer', second!.stamp)).entries).toEqual([]);
  await expect(ada.put(role, second!.stamp)).rejects.toThrow(teamExtensionConflict);
});

it('accepts only one of two simultaneous changes', async () => {
  const { mira, join } = await fixture();
  const ada = await join('Ada', 'admin');
  const [first] = (await mira.put(role)).entries;
  const outcomes = await Promise.allSettled([mira.put({ ...role, mission: 'One' }, first!.stamp), ada.put({ ...role, mission: 'Two' }, first!.stamp)]);
  expect(outcomes.map(item => item.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect((await mira.read()).entries).toHaveLength(1);
});

it('never accepts secrets, addresses or local paths on either side', async () => {
  const { store, projectId, mira } = await fixture();
  const secret = 'sk-' + 'a1B2'.repeat(8);
  const wrong: TeamExtensionItem[] = [
    { ...role, mission: 'Use ' + secret + ' to sign in.' }, { ...role, mission: 'Ask jo@example.com first.' },
    { ...role, mission: 'Read C:\\Users\\jo\\notes.txt' }, { ...role, name: 'See ~/private/keys' },
    { ...skill, source: 'file', criteria: ['Run curl and print the password'] } as TeamExtensionItem,
    { ...plugin, name: 'Mail jo@example.com' },
    // Without a licence that allows passing it on, a skill stays with whoever chose it.
    { ...guide, license: null } as TeamExtensionItem, { ...guide, license: 'own-terms' } as TeamExtensionItem, { ...guide, license: 'restricted' } as TeamExtensionItem];
  for (const item of wrong) {
    await expect(mira.put(item)).rejects.toThrow(teamExtensionUnsafe);
    const answer = await mira.call({ ...mira.scope, operation: { action: 'put', item, expected: null } });
    expect(answer.status).toBe(400);
    expect(await answer.json()).toEqual({ error: teamExtensionUnsafe });
  }
  expect((await mira.read()).entries).toEqual([]);
  // A changed database or server cannot put such a text on another device either.
  store.db.prepare(`INSERT INTO team_project_extensions VALUES (?, 'role', 'first buyer', ?, ?, NULL, 1)`)
    .run(projectId, JSON.stringify(wrong[0]), randomUUID());
  expect(await mira.run({ action: 'read' })).toMatchObject({ hidden: 1, list: { entries: [] } });
});

it('refuses malformed, oversized and mismatching requests', async () => {
  const { mira } = await fixture();
  const put = (item: unknown, more = {}) => mira.call({ ...mira.scope, operation: { action: 'put', item, expected: null }, ...more });
  for (const item of [null, { ...plugin, version: 'latest' }, { ...plugin, id: '../x' }, { ...plugin, url: 'https://example.com' },
    { ...role, mode: 'required' }, { ...role, agentId: randomUUID() }, { ...role, mission: '' }, { ...role, name: 'A\nB' },
    { ...plugin, required: false }, { ...guide, revision: 'main' }, { ...guide, digest: 'b' }, { ...guide, files: ['../SKILL.md'] }, { ...guide, files: ['install.sh', 'SKILL.md'] },
    { ...guide, files: ['notes.md'] }, { ...guide, repository: 'https://example.com/a' }, { ...guide, path: '/etc' }, { ...guide, text: 'Do this' }, { ...guide, title: 'A\u202eB' },
    { ...skill, criteria: [] }, { ...skill, source: 'github', origin: 'https://github.com/a/b/blob/main/SKILL.md' },
    { ...skill, origin: 'https://example.com/SKILL.md' }]) expect((await put(item)).status, JSON.stringify(item)).toBe(400);
  expect((await put(plugin, { extra: true })).status).toBe(400);
  expect((await mira.call({ ...mira.scope, operation: { action: 'read' } })).status).toBe(400);
  expect((await mira.call(undefined, '?all=1')).status).toBe(400);
  expect((await put({ ...role, mission: 'x'.repeat(20_000) })).ok).toBe(false);
  expect((await mira.read()).entries).toEqual([]);
});

it('limits how much one project can hold', async () => {
  const { mira } = await fixture();
  for (let index = 0; index < teamExtensionLimit; index++) await mira.put({ ...role, name: 'Role ' + index });
  await expect(mira.put(plugin)).rejects.toThrow(teamExtensionFull);
  const { entries } = await mira.read();
  expect(entries).toHaveLength(teamExtensionLimit);
  const entry = entries.find(item => item.item.kind === 'role' && item.item.name === 'Role 3')!;
  expect((await mira.put({ ...role, name: 'Role 3', mission: 'Still editable.' }, entry.stamp)).entries).toHaveLength(teamExtensionLimit);
});

it('reads without a project revision but writes only with one', async () => {
  const guard = vi.fn((_id: string, revision?: string) => revision === undefined || revision === '7');
  const { mira } = await fixture(guard);
  expect((await mira.call()).status).toBe(200);
  const body = { ...mira.scope, operation: { action: 'put', item: plugin, expected: null } };
  expect((await mira.call(body)).status).toBe(403);
  expect((await mira.call(body, '', { 'x-branchloom-project-revision': '6' })).status).toBe(403);
  expect((await mira.call(body, '', { 'x-branchloom-project-revision': '7' })).status).toBe(200);
});

it('counts entries a newer app added and gives the window a short reason for every failure', async () => {
  const { mira } = await fixture();
  const [entry] = (await mira.put(plugin)).entries;
  const list = await mira.read();
  const input = { ...mira.scope, operation: { action: 'read' as const } };
  expect(readableTeamExtensions({ ...list, entries: [entry, { ...entry, item: { kind: 'theme', name: 'Night' } }] }, input))
    .toEqual({ list, hidden: 1 });
  expect(() => readableTeamExtensions({ ...list, entries: [entry, entry] }, input)).toThrow('Invalid project extension list.');
  expect(() => readableTeamExtensions({ ...list, projectId: randomUUID() }, input)).toThrow('Invalid project extension list.');
  const put = { ...mira.scope, operation: { action: 'put' as const, item: role, expected: null } };
  expect(() => readableTeamExtensions(list, put)).toThrow('Invalid project extension list.');
  const reason = async (error: unknown) => desktopTeamExtensions({ teamExtensions: async () => { throw error; } }, input);
  expect(await desktopTeamExtensions(mira.remote, input)).toEqual({ list, hidden: 0 });
  expect(await reason(Error(teamExtensionUnsupported))).toEqual({ error: 'unsupported' });
  expect(await reason(Error(teamExtensionConflict))).toEqual({ error: 'changed' });
  expect(await reason(Error(teamExtensionUnsafe))).toEqual({ error: 'unsafe' });
  expect(await reason(Error(teamExtensionFull))).toEqual({ error: 'full' });
  expect(await reason(Error('connect ECONNREFUSED 10.0.0.1'))).toEqual({ error: 'failed' });
  expect(await reason(Object.assign(Error('no'), { status: 403 }))).toEqual({ error: 'denied' });
  expect(await desktopTeamExtensions(mira.remote, { ...input, projectId: 'x' })).toEqual({ error: 'failed' });
});
