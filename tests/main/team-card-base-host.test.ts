import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { cardWorkspace } from '../../src/main/card-workspace';
import { cardWorkspaceView, setCardWorkspace } from '../../src/main/card-workspace-view';
import { SessionRunner } from '../../src/main/cli';
import { cardBase, cardBases, startsInOwnFolder } from '../../src/main/git-defaults';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { TEAM_BASE_REPOSITORIES } from '../../src/shared/team-card-base';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamRemoteClient } from '../../src/main/team-remote-client';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

/** The owner's app with a running coordinator. The project folder is on main, release/2 exists next to it. */
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-base-'));
  const guestRoot = join(root, 'guest'), path = join(root, 'project');
  for (const folder of [guestRoot, path]) mkdirSync(folder);
  git(path, 'init', '-q', '-b', 'main');
  const commit = (name: string) => {
    writeFileSync(join(path, name), name);
    git(path, 'add', name);
    git(path, 'commit', '-q', '-m', name);
    return git(path, 'rev-parse', 'HEAD');
  };
  const main = commit('start.txt');
  git(path, 'checkout', '-q', '-b', 'release/2');
  const release = commit('release.txt');
  git(path, 'checkout', '-q', 'main');
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  onTestFinished(async () => { await host.close(); store.close(); await removeFolder(root); });
  const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure), new TeamJoinAttemptStore(guestRoot, secure));
  const project = store.createProject({ name: 'Beispielprojekt', path });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = store.createCard({ projectId: project.id, columnId, title: 'Karte' });
  // Chosen on this device before anybody else could see the card.
  setCardWorkspace(store, { projectId: project.id, cardId: card.id, choice: { folder: 'project', baseRef: 'refs/heads/release/2' } });
  const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
  const invite = await host.invite(project.id, 'editor');
  const member = await guest.beginJoin({ coordinatorUrl: invite.coordinatorUrl, inviteSecret: invite.inviteSecret, displayName: 'Mitglied' });
  await host.setCapabilityGrant(project.id, member.memberId, 'manage_task', true);
  const scope = { projectId: project.id, workspaceId: workspace.workspaceId };
  const board = () => guest.board(scope);
  const read = async () => (await board()).cards.find(item => item.id === card.id)!;
  const view = () => cardWorkspaceView(store, card.id);
  const choose = (ref: string | null, seenAt = view().choice.team?.at ?? null) =>
    host.setCardWorkspace({ projectId: project.id, cardId: card.id, choice: { folder: null, baseRef: null }, base: { ref, seenAt } });
  const fix = async (base: { branch: string; commit: string } | null) => guest.setCardBase({ ...scope, expectedMemberId: member.memberId, cardId: card.id,
    expectedRevision: (await read()).revision, mutationId: randomUUID(), base });
  return { store, host, project, path, card, main, release, commit, board, read, view, choose, fix };
}

it('lets the owner fix the base for everybody and shows a choice of a member with its author', async () => {
  const f = await fixture();
  // A base from before the project was shared applies to nobody. It is only offered.
  expect(f.view()).toMatchObject({ inTeam: true, earlierBase: 'refs/heads/release/2', base: { name: 'main', commit: f.main } });
  const saved = await f.choose('refs/heads/release/2');
  expect(saved).toMatchObject({ own: true, earlierBase: null, moved: null, base: { name: 'release/2', commit: f.release },
    choice: { folder: 'own', baseRef: null, team: { branch: 'release/2', commit: f.release, byName: 'Owner' } } });
  expect(await f.read()).toMatchObject({ base: { branch: 'release/2', commit: f.release } });
  await f.fix({ branch: 'main', commit: f.main });
  expect(f.view().choice.team).toMatchObject({ branch: 'main', byName: 'Mitglied' });
  expect(f.store.snapshot(f.project.id).cardWorkspaces?.[f.card.id]?.team).toMatchObject({ branch: 'main', commit: f.main });
  // The owner looked at an earlier choice. Nothing is overwritten unseen.
  await expect(f.choose(null, null)).rejects.toThrow('Card changed');
  expect(await f.choose(null)).toMatchObject({ base: { name: 'main', commit: f.main } });
  expect((await f.read()).base).toBeUndefined();
});

it('says when the branch moved on and keeps the fixed commit until somebody decides', async () => {
  const f = await fixture();
  await f.choose('refs/heads/release/2');
  git(f.path, 'checkout', '-q', 'release/2');
  const next = f.commit('next.txt');
  git(f.path, 'checkout', '-q', 'main');
  expect(f.view()).toMatchObject({ moved: { ref: 'refs/heads/release/2', commit: next }, base: { commit: f.release } });
  expect(cardBase(f.store, f.project.id, f.card.id)?.commit).toBe(f.release);
  expect(cardBases(f.store, f.project.id)(f.card.id)?.commit).toBe(f.release);
  expect(await f.choose('refs/heads/release/2')).toMatchObject({ moved: null, base: { commit: next } });
  // Somebody set the branch back. What the card has is newer.
  git(f.path, 'branch', '-f', 'release/2', f.release);
  expect(f.view().moved).toBeNull();
});

it('works in an own folder that starts at the fixed commit, never in the project folder', async () => {
  const f = await fixture();
  // The folder of this device would be the project folder, and that one is on main.
  expect(startsInOwnFolder(f.store, f.card.id)).toBe(false);
  await f.fix({ branch: 'release/2', commit: f.release });
  expect(startsInOwnFolder(f.store, f.card.id)).toBe(true);
  expect(() => setCardWorkspace(f.store, { projectId: f.project.id, cardId: f.card.id, choice: { folder: 'project', baseRef: null } })).toThrow('eigene Basis');
  const agent = f.store.saveAgent({ name: 'Beispiel', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true } as never);
  const runner = new SessionRunner(f.store, () => undefined, () => undefined);
  expect(() => runner.start({ cardId: f.card.id, agentId: agent.id, useWorktree: false })).toThrow('eigene Basis');
  const folder = ensureCardWorktree(f.store, f.card.id);
  expect(git(folder.path, 'rev-parse', 'HEAD')).toBe(f.release);
  expect(existsSync(join(folder.path, 'release.txt'))).toBe(true);
  expect(f.view()).toMatchObject({ existing: true, base: { name: 'release/2' } });
  await expect(f.choose(null)).rejects.toThrow('already has a work folder');
  // The folder choice of this device returns with the base of the project.
  f.store.db.prepare('DELETE FROM card_worktrees').run();
  await f.choose(null);
  expect(cardWorkspace(f.store.db, f.card.id)?.folder).toBe('project');
});

it('keeps the base of a folder that existed before the project was shared', async () => {
  const f = await fixture();
  f.store.db.prepare('INSERT INTO card_worktrees (card_id, project_id, source_root, path, branch, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(f.card.id, f.project.id, f.path, join(f.path, 'card'), 'jarvis/card', new Date().toISOString());
  expect(cardBase(f.store, f.project.id, f.card.id)).toMatchObject({ name: 'release/2', commit: f.release });
  expect(f.view().earlierBase).toBeNull();
});

it('leaves the base to connected repositories and still lets an earlier choice go', async () => {
  const f = await fixture();
  await f.fix({ branch: 'release/2', commit: f.release });
  expect(await f.board()).not.toHaveProperty('repositoryBases');
  // Only whether one is connected matters here.
  f.store.db.exec('CREATE TABLE IF NOT EXISTS project_repositories (project_id TEXT NOT NULL, repository_id TEXT NOT NULL, data TEXT NOT NULL)');
  f.store.db.prepare("INSERT INTO project_repositories VALUES (?, '1', '{}')").run(f.project.id);
  expect((await f.board()).repositoryBases).toBe(true);
  expect(f.view().repositoryBases).toBe(true);
  await expect(f.fix({ branch: 'main', commit: f.main })).rejects.toThrow(TEAM_BASE_REPOSITORIES);
  await f.fix(null);
  expect((await f.read()).base).toBeUndefined();
});
