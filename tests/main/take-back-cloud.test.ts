import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, onTestFinished, vi } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { prepareTeamMemberBundle } from '../../src/main/team-member-bundle';
import { TeamMemberDevice } from '../../src/main/team-member-device';
import { TeamResultAdoption } from '../../src/main/team-result-adoption';
import { claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';

function git(cwd: string, ...args: string[]) {
  const done = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(done.stderr);
  return done.stdout.trim();
}

it('takes a result out for everybody: on the team server, on the board and in the folder of the colleague', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-take-back-cloud-')), db = new Database(':memory:');
  onTestFinished(async () => { db.close(); await removeFolder(root); });
  // Two folders and one repository that both use, like on GitHub.
  const [shared, mine, theirs, data, theirData] = ['shared.git', 'owner', 'colleague', 'owner-data', 'colleague-data'].map(name => join(root, name)) as [string, string, string, string, string];
  for (const folder of [mine, data, theirData]) mkdirSync(folder);
  git(root, 'init', '-q', '--bare', '--initial-branch=main', shared); git(mine, 'init', '-q', '--initial-branch=main');
  for (const [key, value] of [['core.autocrlf', 'false'], ['user.name', 'Owner'], ['user.email', 'owner@example.invalid']] as const) git(mine, 'config', key, value);
  writeFileSync(join(mine, 'garden.txt'), 'path\n'); git(mine, 'add', '-A'); git(mine, 'commit', '-qm', 'Start');
  git(mine, 'remote', 'add', 'origin', shared); git(mine, 'push', '-q', 'origin', 'main');
  git(root, 'clone', '-q', '-c', 'core.autocrlf=false', '-c', 'user.name=Colleague', '-c', 'user.email=colleague@example.invalid', shared, theirs);
  const base = git(mine, 'rev-parse', 'HEAD');

  const f = await hostedProject(base), { workspaceId, projectId, card, developer, owner } = f;
  setTeamCapabilityGrant(f.store.db, owner.credential, projectId, developer.id, 'share_result', true);
  const at = { credential: developer.credential, projectId, deviceId: randomUUID() };
  const run = reserveTeamMemberRun(f.store, { ...at, cardId: card, expectedRevision: f.revision(card), mutationId: randomUUID() }, new Date(), true).run;
  claimTeamMemberRun(f.store, { ...at, runId: run.id }, true);
  const folder = join(theirData, 'worktrees', projectId, run.id); mkdirSync(join(folder, '..'), { recursive: true });
  git(theirs, 'worktree', 'add', '-q', '-b', `branchloom/member-${run.id}`, folder, base);
  writeFileSync(join(folder, 'pond.txt'), 'water\n'); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'Pond');
  const done = reportTeamMemberRun(f.store, { ...at, runId: run.id, state: 'succeeded', exitCode: 0, changedPaths: ['pond.txt'] });
  const { manifest, bundlePath } = await prepareTeamMemberBundle({ run: done, worktreeBase: join(theirData, 'worktrees'), appDataDirectory: theirData, confirmedHeadCommit: git(folder, 'rev-parse', 'HEAD') });
  await f.client(developer).uploadMemberResult({ workspaceId, manifest, bundle: readFileSync(bundlePath) });

  const device = new TeamMemberDevice(db); device.setCheckout(workspaceId, projectId, owner.id, mine);
  const adoption = new TeamResultAdoption({ remote: f.client(), device, appDataDirectory: data, worktreeBase: join(root, 'owner-worktrees'), db, busy: () => false, occupied: () => false, adopted: vi.fn() });
  const target = { workspaceId, projectId, cardId: card, expectedMemberId: owner.id, transferId: manifest.transferId };
  /** What the colleague reads at the card, and what lies in the folder after fetching. */
  const colleague = async () => {
    git(mine, 'push', '-q', 'origin', 'main'); git(theirs, 'pull', '-q', '--ff-only');
    const board = await f.client(developer).board(f.scope(developer)), found = board.cards.find(entry => entry.id === card)!;
    return { decision: found.lastResult?.decision, column: board.columns.find(column => column.id === found.columnId)!.name, pond: existsSync(join(theirs, 'pond.txt')) };
  };
  const adopt = async () => adoption.adopt({ ...target, token: (await adoption.look(target)).token, confirm: true, untested: true });
  const take = async () => { const look = (await adoption.lookAtTakeBack(target))!; expect(look).toMatchObject({ way: 'back', stop: null }); return adoption.takeBack({ ...target, token: look.token, confirm: true }); };

  await adopt();
  expect(await colleague()).toEqual({ decision: 'adopted', column: 'Done', pond: true });
  expect(await take()).toMatchObject({ way: 'back', told: true, column: 'Executing' });
  expect(await colleague()).toEqual({ decision: 'declined', column: 'Executing', pond: false });
  // Another restart of the server later it goes in again, and out once more.
  await f.restart();
  await adopt();
  expect(await colleague()).toEqual({ decision: 'adopted', column: 'Done', pond: true });
  await take();
  expect(await colleague()).toEqual({ decision: 'declined', column: 'Executing', pond: false });
});
