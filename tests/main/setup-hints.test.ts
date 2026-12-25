import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { setClaudeCommands } from '../../src/main/claude-commands';
import { removeFolder } from '../../src/main/remove-folder';
import { setProjectStudio } from '../../src/main/roblox-studio';
import { noteClaudeRun, settleSetupHint, SetupHints, teamSetupFacts, type TeamSetupFacts } from '../../src/main/setup-hints';
import { StudioStore } from '../../src/main/store';
import type { SetupHintKind } from '../../src/shared/setup-hints';

const team = { projectId: 'cloud-project', workspaceId: 'w', memberId: 'm' };

function fixture({ name = 'Garden', installed = true, facts = null }: { name?: string; installed?: boolean; facts?: TeamSetupFacts | null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-setup-hints-'));
  onTestFinished(() => removeFolder(root));
  const path = join(root, 'garden');
  mkdirSync(path);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => store.close());
  const project = store.createProject({ name, path }), column = store.snapshot(project.id).columns[0]!;
  const signedIn = vi.fn(async () => false);
  const services = { studioInstalled: () => installed, signedIn, team: async () => facts };
  const hints = new SetupHints(store, services);
  const card = (title: string, description = '') => store.createCard({ projectId: project.id, columnId: column.id, title, description });
  const share = () => {
    store.db.pragma('foreign_keys = OFF');
    store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(project.id);
  };
  const own = { projectId: project.id };
  return { root, path, store, project, hints, services, signedIn, card, share, own, read: async () => (await hints.open(own))[0] ?? null,
    settle: (kind: SetupHintKind, how: 'announced' | 'dismissed' = 'dismissed') => settleSetupHint(store.db, { projectId: project.id, kind, how }) };
}
const run = (f: ReturnType<typeof fixture>, more: Partial<Parameters<typeof noteClaudeRun>[1]> = {}) =>
  noteClaudeRun(f.store.db, { projectId: f.project.id, signIn: 'works', filesOnly: false, ...more });

it('says nothing about Roblox Studio without a proof that the project is a Roblox game', async () => {
  const f = fixture();
  expect(await f.read()).toBeNull();
  f.card('Roblox Shop'); f.card('Lobby in Roblox bauen');
  // Two cards can also compare games. A word that only contains it is another word.
  f.card('Robloxartige Figuren'); f.card('Lua lernen');
  expect(await f.read()).toBeNull();
});

it.each<[string, (f: ReturnType<typeof fixture>) => void, unknown]>([
  ['three open cards name it', f => { f.card('Roblox Shop'); f.card('Lobby', 'Im Roblox-Spiel bauen'); f.card('Luau prüfen'); }, { source: 'cards', count: 3 }],
  ['a game file lies in the folder', f => writeFileSync(join(f.path, 'Garden.rbxlx'), ''), { source: 'folder' }],
  ['a Rojo project lies in the folder', f => writeFileSync(join(f.path, 'default.project.json'), '{"name":"garden","tree":{"$className":"DataModel"}}'), { source: 'folder' }],
])('offers Roblox Studio when %s', async (_case, prepare, proof) => {
  const f = fixture();
  prepare(f);
  expect(await f.read()).toEqual({ kind: 'studio', proof, announced: false });
});

it('takes the name of the project as a proof, but no other project file and no archived card', async () => {
  expect(await fixture({ name: 'Mein Roblox-Spiel' }).read()).toEqual({ kind: 'studio', proof: { source: 'name' }, announced: false });
  const f = fixture();
  writeFileSync(join(f.path, 'tool.project.json'), '{"name":"garden","tree":{"$path":"src"}}');
  writeFileSync(join(f.path, 'broken.project.json'), '{');
  for (const title of ['Roblox 1', 'Roblox 2', 'Roblox 3']) f.store.setCardArchived({ id: f.card(title).id, archived: true });
  expect(await f.read()).toBeNull();
});

it('stays quiet about Roblox Studio where it is not installed, already used, or no agent could work in it', async () => {
  expect(await fixture({ name: 'Roblox', installed: false }).read()).toBeNull();
  const f = fixture({ name: 'Roblox' });
  setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place: { key: 'place:4711', name: 'Synthetic Garden' } });
  expect(await f.read()).toBeNull();
  setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place: null });
  expect(await f.read()).toMatchObject({ kind: 'studio' });
  // Somebody turned commands off here on purpose. Studio needs them.
  setClaudeCommands(f.store.db, { projectId: f.project.id, shared: false, allowed: false });
  expect(await f.read()).toBeNull();
  const g = fixture({ name: 'Roblox' });
  for (const agent of g.store.agents()) if (agent.kind === 'claude') g.store.db.prepare('UPDATE agents SET enabled = 0 WHERE id = ?').run(agent.id);
  expect(await g.read()).toBeNull();
});

it('announces a case once and keeps it dismissed, also after a restart', async () => {
  const f = fixture({ name: 'Roblox' });
  f.settle('studio', 'announced');
  expect(await f.read()).toEqual({ kind: 'studio', proof: { source: 'name' }, announced: true });
  f.settle('studio');
  expect(await f.read()).toBeNull();
  const again = new StudioStore(join(f.root, 'studio.sqlite'));
  onTestFinished(() => again.close());
  expect(await new SetupHints(again, f.services).open(f.own)).toEqual([]);
  // The manager may still be asked about it.
  expect(await f.hints.missing(f.own)).toEqual([{ kind: 'studio', proof: { source: 'name' } }]);
  expect(await f.hints.missing({ projectId: f.store.createProject({ name: 'Other', path: f.root }).id })).toEqual([]);
});

it('reports a missing sign-in after a run that failed because of it, until the next one works', async () => {
  const f = fixture();
  run(f, { signIn: null });
  expect(await f.read()).toBeNull();
  expect(f.signedIn).not.toHaveBeenCalled();
  run(f, { signIn: 'missing' });
  expect(await f.read()).toEqual({ kind: 'signin', announced: false });
  f.settle('signin');
  run(f, { signIn: 'missing' });
  expect(await f.read()).toBeNull();
  run(f);
  // The next loss is a new case.
  run(f, { signIn: 'missing' });
  expect(await f.read()).toEqual({ kind: 'signin', announced: false });
});

it('takes the sign-in hint back once Claude Code itself says that it is signed in', async () => {
  const f = fixture();
  run(f, { signIn: 'missing' });
  f.signedIn.mockResolvedValue(true);
  expect(await f.read()).toBeNull();
  f.signedIn.mockResolvedValue(false);
  expect(await f.read()).toBeNull();
  run(f, { signIn: 'missing' });
  f.signedIn.mockRejectedValue(new Error('synthetic'));
  expect(await f.read()).toMatchObject({ kind: 'signin' });
});

it('names missing commands in a team only after a run without them and only until this person decided', async () => {
  const f = fixture();
  run(f, { filesOnly: true });
  // In an own project files only is always a choice.
  expect(await f.read()).toBeNull();
  f.share();
  expect(await f.read()).toEqual({ kind: 'commands', announced: false });
  setClaudeCommands(f.store.db, { projectId: f.project.id, shared: true, allowed: false });
  expect(await f.read()).toBeNull();
  const g = fixture();
  g.share();
  expect(await g.read()).toBeNull();
});

it('names the missing sign-in before everything else', async () => {
  const f = fixture({ name: 'Roblox' });
  f.share();
  run(f, { signIn: 'missing', filesOnly: true });
  expect((await f.hints.missing(f.own)).map(({ kind }) => kind)).toEqual(['signin', 'studio', 'commands']);
  f.settle('signin');
  expect(await f.read()).toMatchObject({ kind: 'studio' });
});

it('reads a cloud project from the team, and only for somebody who may start agents there', async () => {
  const facts = { name: 'Garden', folder: null, cards: vi.fn(async () => ['Roblox Shop', 'Roblox Lobby', 'Roblox Karte'].map(title => ({ title }))), noRepository: false };
  const f = fixture({ facts });
  expect(await f.hints.open(team)).toEqual([{ kind: 'studio', proof: { source: 'cards', count: 3 }, announced: false }]);
  await f.hints.open(team);
  expect(facts.cards).toHaveBeenCalledTimes(1);
  const hidden = fixture({ facts: null });
  run(hidden, { signIn: 'missing' });
  expect(await hidden.hints.open(team)).toEqual([]);
  // A project that this device does not hold and that names no team tells nothing.
  expect(await f.hints.open({ projectId: 'unknown' })).toEqual([]);
});

it('says that a team gets nothing while the folder of the owner has no repository', async () => {
  const facts: TeamSetupFacts = { name: 'Garden', folder: null, cards: async () => [], noRepository: true };
  const f = fixture({ facts });
  expect(await f.hints.open(team)).toEqual([{ kind: 'repository', announced: false }]);
  settleSetupHint(f.store.db, { projectId: team.projectId, kind: 'repository', how: 'dismissed' });
  expect(await f.hints.open(team)).toEqual([]);
});

it('names every open case, so that one that stays open hides no other', async () => {
  const f = fixture({ facts: { name: 'Garden', folder: null, cards: async () => ['Roblox', 'Luau', 'Rojo'].map(title => ({ title })), noRepository: true } });
  settleSetupHint(f.store.db, { projectId: team.projectId, kind: 'repository', how: 'announced' });
  expect((await f.hints.open(team)).map(hint => [hint.kind, hint.announced])).toEqual([['repository', true], ['studio', false]]);
});

it.each<[string, Parameters<typeof teamFacts>[0], boolean | null]>([
  ['the owner shares a folder without a repository', {}, true],
  ['the folder has a repository, uploaded or not', { setup: { uploaded: false } }, false],
  ['the team works from a connected repository', { setup: { repositoryName: 'synthetic/garden' } }, false],
  ['the team works without code', { setup: { kind: 'empty' } }, false],
  ['no folder is chosen yet', { setup: { checkoutPath: null, localCommit: null } }, false],
  ['nobody else may start agents', { others: [{ id: 'other', canStartAgent: false }] }, false],
  ['this person is not the owner', { role: 'member' }, false],
  ['this person may not start agents', { canStartAgent: false }, null],
])('reads the repository of a team: %s', async (_case, change, expected) => {
  const facts = await teamFacts(change);
  expect(facts && facts.noRepository).toBe(expected);
  if (facts) expect(facts).toMatchObject({ name: 'Garden' });
});

async function teamFacts({ setup = {}, others = [{ id: 'other', canStartAgent: true }], role = 'owner', canStartAgent = true }: {
  setup?: object; others?: { id: string; canStartAgent: boolean }[]; role?: string; canStartAgent?: boolean }) {
  return teamSetupFacts({ workspaceId: 'w', projectId: 'p', memberId: 'm' }, {
    workspace: async () => ({ member: { id: 'm', role }, projects: [{ id: 'p', name: 'Garden', canStartAgent }] }),
    projectMembers: async () => [{ id: 'm', canStartAgent }, ...others],
    board: async () => ({ cards: [{ title: 'Beet' }] }),
  } as never, async () => ({ kind: 'commit', commit: 'a'.repeat(40), localCommit: 'a'.repeat(40), checkoutPath: '/synthetic/garden', ready: true, revision: 1, canManage: true, ...setup }) as never);
}

it('refuses a choice it cannot read', () => {
  const f = fixture();
  for (const wrong of [null, {}, { projectId: '', kind: 'studio', how: 'dismissed' }, { projectId: 'p', kind: 'other', how: 'dismissed' }, { projectId: 'p', kind: 'studio', how: 'later' }])
    expect(() => settleSetupHint(f.store.db, wrong as never)).toThrow('Invalid');
});

it('knows a Roblox project by the chosen game or by what proves one, also after the hint was dismissed', async () => {
  const f = fixture({ installed: false });
  expect(await f.hints.robloxProject(f.project.id)).toBe(false);
  expect(await f.hints.robloxProject('unknown')).toBe(false);
  f.settle('studio');
  writeFileSync(join(f.path, 'Garden.rbxl'), '');
  expect(await f.hints.robloxProject(f.project.id)).toBe(true);

  const chosen = fixture();
  setProjectStudio(chosen.store.db, { projectId: chosen.project.id, shared: false, place: { key: 'id:1', name: 'Garten' } });
  expect(await chosen.hints.robloxProject(chosen.project.id)).toBe(true);
  const named = fixture({ name: 'Mein Roblox-Spiel' });
  expect(await named.hints.robloxProject(named.project.id)).toBe(true);
});
