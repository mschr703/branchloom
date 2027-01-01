import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { prepareTeamMemberBundle } from '../../src/main/team-member-bundle';
import { memberWorktreeDestination, TeamMemberDevice } from '../../src/main/team-member-device';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TeamResults } from '../../src/main/team-results';
import { teamRunGate } from '../../src/main/team-run-gate';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { setHostCardBase } from '../../src/main/team-card-base';
import { teamWorkflowPlans } from '../../src/main/team-workflow-plan';
import { selectedWorkerStep } from '../../src/main/team-workflow-worker';
import { acceptTeamMemberInvite, claimTeamMemberRun, createTeamMemberInvite, createTeamWorkspace,
  reportTeamMemberRun, reserveTeamMemberRun } from '../../src/main/team-workspace';
import { workflowStepDigest } from '../../src/main/workflow-step-digest';
import { disabledHooks, localGitEnvironment } from '../../src/main/worktree-inspection';
import { TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';
import type { TeamPlanOperation } from '../../src/shared/team-workflow-plan';

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', disabledHooks, '-c', 'commit.gpgSign=false', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...localGitEnvironment(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' },
  }).trim();
}
function commit(cwd: string, file: string, text: string) {
  writeFileSync(join(cwd, file), text + '\n');
  git(cwd, 'add', '--', file);
  git(cwd, 'commit', '-qm', file);
  return git(cwd, 'rev-parse', 'HEAD');
}

// The host owns the Git folder. Each author has a separate checkout and member identity.
// Only the CLI's activity is simulated. The run, bundle, review and adoption use the local routes.
async function localOrder(twoAuthors = false, sharedFile = false) {
  const root = mkdtempSync(join(tmpdir(), 'bl-order-'));
  const repo = join(root, 'host'), data = join(root, 'data'), dbFile = join(data, 'studio.sqlite');
  mkdirSync(repo);
  mkdirSync(data);
  let store = new StudioStore(dbFile);
  onTestFinished(() => { store.close(); removeFolder(root); });
  git(repo, 'init', '-q', '--initial-branch=main', '--template=', '--object-format=sha1');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.invalid');
  git(repo, 'config', 'core.autocrlf', 'false');
  const route = Array.from({ length: 32 }, (_, i) => 'Station ' + i);
  const base = commit(repo, 'route.txt', sharedFile ? route.join('\n') : 'Main line');
  const head = () => git(repo, 'rev-parse', 'HEAD');
  const { id: projectId } = store.createProject({ name: 'Route', path: repo });
  const { workspaceId, owner, credential } = createTeamWorkspace(store.db,
    { projectId, workspaceName: 'Team', ownerName: 'Host' });
  const invite = (name: string) => {
    const { secret } = createTeamMemberInvite(store.db, credential, workspaceId, 'admin', projectId);
    const author = acceptTeamMemberInvite(store.db, secret, name);
    const profile = join(root, name), checkout = join(root, name + '-repo');
    mkdirSync(profile);
    cpSync(repo, checkout, { recursive: true });
    return { profile, checkout, id: author.member.id, actor: { projectId, credential: author.credential, deviceId: randomUUID() } };
  };
  const first = invite('North'), authors = twoAuthors ? [first, invite('South')] : [first];

  // Keep the synthetic connection in memory. The owner check still authenticates it against the actual store.
  let saved = '';
  const secure = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => { saved = value; return Buffer.from('fixture'); },
    decryptStringAsync: async () => ({ result: saved, shouldReEncrypt: false }),
  };
  const connections = new TeamConnectionStore(data, secure);
  await connections.save({ workspaceId, memberId: owner.id, displayName: owner.displayName, role: owner.role,
    coordinatorUrl: 'http://127.0.0.1:32123', credential });
  const local = new TeamLocalService(store, connections);
  const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(data, secure),
    async () => { throw Error('A local adoption must not request a remote service'); });
  const coordinator = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null);
  const transfers = coordinator['memberTransfers'];
  const results = new TeamResults({ store, remote, transfers, device: new TeamMemberDevice(store.db),
    hostedOwner: id => local.hostedProjectOwner(id), changed() {}, adopted() {} });

  const columns = store.snapshot(projectId).columns.filter(c => !c.autoStart);
  const task = (title: string, after: string[] = []) => ({ id: randomUUID(), title, description: title, after,
    steps: [{ columnId: columns[2]!.id, role: 'coding' as const, requireApproval: true, instruction: title }] });
  const parents = authors.map((_, i) => task(i ? 'Add signs' : 'Add station'));
  const plan = { name: 'Route', tasks: [...parents, task('Check route', parents.map(t => t.id))] };
  const mutation = () => ({ mutationId: randomUUID(), confirmed: true as const });
  const run = (operation: TeamPlanOperation) => teamWorkflowPlans(store, first.actor.credential,
    { workspaceId, projectId, expectedMemberId: first.id, operation }).selected!;
  const source = run({ action: 'save', previous: null, plan, ...mutation() });
  const active = run({ action: 'apply', source, columnId: columns[0]!.id, bindings: plan.tasks.map(() => null), ...mutation() });
  const child = active.cards.at(-1)!.cardId;
  const revision = (cardId: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
  const step = (cardId: string, action: 'advance' | 'confirm') => {
    const current = run({ action: 'read', select: active.id });
    const item = current.cards.find(row => row.cardId === cardId)!;
    return run({ ...mutation(), action, source: { id: current.id, revision: current.revision },
      card: { cardId, revision: revision(cardId) }, step: item.step, stepRevision: item.progress!.revision });
  };
  const reserve = (cardId: string, author = first) => {
    const expectedRevision = revision(cardId);
    const selected = selectedWorkerStep(store.db, workspaceId, projectId, author.id, cardId, expectedRevision)!;
    return reserveTeamMemberRun(store, { ...author.actor, cardId, expectedRevision, mutationId: randomUUID(),
      coordinationVersion: 1, stepDigest: workflowStepDigest(selected) }).run;
  };

  async function contribute(index = 0, confirmFirst = true) {
    const author = authors[index]!, cardId = active.cards[index]!.cardId;
    const file = sharedFile ? 'route.txt' : index ? 'signs.txt' : 'station.txt';
    const value = index ? 'Platform 3' : 'North station';
    const contents = sharedFile ? route.map((text, i) => i === (index ? 25 : 3) ? value : text).join('\n') : value;
    step(cardId, 'advance');
    const reserved = reserve(cardId, author);
    expect(reserved.baseCommit).toBe(base);
    const input = { ...author.actor, runId: reserved.id };
    expect(claimTeamMemberRun(store, input).claimed).toBe(true);
    reportTeamMemberRun(store, { ...input, state: 'running' });
    const worktreeBase = join(author.profile, 'worktrees');
    const tree = memberWorktreeDestination(worktreeBase, projectId, reserved.id);
    mkdirSync(dirname(tree), { recursive: true });
    git(author.checkout, 'worktree', 'add', '-q', '-b', 'branchloom/member-' + reserved.id, tree, base);
    const commitId = commit(tree, file, contents);
    const done = reportTeamMemberRun(store, { ...input, state: 'succeeded', exitCode: 0, changedPaths: [file] });
    const confirm = () => expect(step(cardId, 'confirm').cards[index]!.progress?.state).toBe('confirmed');
    if (confirmFirst) confirm();
    const { manifest, bundlePath } = await prepareTeamMemberBundle({
      run: done, worktreeBase, appDataDirectory: author.profile, confirmedHeadCommit: commitId,
    });
    const target = { workspaceId, projectId, cardId, expectedMemberId: owner.id, transferId: manifest.transferId };
    function send() {
      // The local coordinator's actual upload guard and receipt store, without a listener.
      coordinator['assertMemberTransfer'](author.actor.credential, projectId, manifest.transferId, manifest);
      transfers.receive(manifest, readFileSync(bundlePath));
    }
    async function adopt() {
      const look = await results.look(target);
      const adopted = await results.adopt({ ...target, token: look.token, confirm: true, untested: true });
      expect(adopted.commit).toBe(head());
      expect((await results.list({ workspaceId, projectId })).find(r => r.manifest.transferId === target.transferId)?.decision).toBe('adopted');
      return adopted.commit;
    }
    return { send, adopt, confirm, file, contents, target, bundlePath, commitId };
  }
  const gate = () => teamRunGate(store, projectId, child);
  const select = () => step(child, 'advance');
  const reserveChild = () => reserve(child);
  const claim = (runId: string) => claimTeamMemberRun(store, { ...first.actor, runId });
  function blocked() {
    expect(gate().canStart).toBe(false);
    expect(select).toThrow(TEAM_ORDER_LOCKED);
  }
  function start(expectedHead: string) {
    expect(gate().canStart).toBe(true);
    select();
    const reserved = reserveChild();
    expect(reserved.baseCommit).toBe(expectedHead);
    expect(claim(reserved.id)).toMatchObject({ claimed: true, run: { baseCommit: expectedHead } });
    expect(hasSupersededInput(store.db, reserved.id)).toBe(false);
    return reserved.id;
  }
  function restart() { store.close(); store = new StudioStore(dbFile); }
  const fixChild = () => setHostCardBase(store, { credential, workspaceId, memberId: owner.id },
    { projectId, cardId: child, ref: 'refs/heads/main', seenAt: null });
  function previousSchema(id: string) {
    // Pre-upgrade: the consumer was sent the original base without a recorded transfer.
    store.db.prepare('UPDATE team_member_runs SET base_commit=? WHERE id=?').run(base, id);
    store.db.exec('ALTER TABLE team_member_prerequisites DROP COLUMN local_transfer_id');
    restart();
  }
  return { fixChild, previousSchema, stale: (id: string) => hasSupersededInput(store.db, id), repo, base, head, gate, blocked, start, select, reserveChild, claim, results, contribute, restart };
}

it('does not release C on the original project after step confirmation, delivery or preview alone', async () => {
  const f = await localOrder(), a = await f.contribute();
  f.blocked();
  a.send();
  await f.results.look(a.target);
  expect(f.head()).toBe(f.base);
  f.blocked();
});

it('reserves and claims C on the exact result the local owner adopted for A', async () => {
  const f = await localOrder(), a = await f.contribute();
  a.send();
  const after = await a.adopt();
  expect(after).not.toBe(f.base);
  expect(git(f.repo, 'show', after + ':' + a.file)).toBe(a.contents);
  f.start(after);
});

it('requires both independent authors and starts C on their joined content after reopening the host', async () => {
  const f = await localOrder(true), a = await f.contribute(), b = await f.contribute(1);
  a.send();
  b.send();
  const first = await a.adopt();
  f.blocked();
  const joined = await b.adopt();
  expect(joined).not.toBe(first);
  expect(joined).not.toBe(b.commitId);
  for (const part of [a, b]) expect(git(f.repo, 'show', joined + ':' + part.file)).toBe(part.contents);
  expect(git(f.repo, 'status', '--porcelain')).toBe('');
  expect(f.gate().canStart).toBe(true);
  f.restart();
  const id = f.start(joined);
  f.restart();
  expect(f.stale(id)).toBe(false);
});

it('can confirm the exact selected step after the owner has already adopted it, with no automatic release', async () => {
  const f = await localOrder(), a = await f.contribute(0, false);
  a.send();
  const after = await a.adopt();
  f.restart();
  f.blocked();
  a.confirm();
  f.start(after);
});

it('does not confirm a replaced result after the owner already adopted the original', async () => {
  const f = await localOrder(), a = await f.contribute(0, false);
  a.send();
  await a.adopt();
  commit(f.repo, a.file, 'Another station');
  expect(a.confirm).toThrow();
  f.blocked();
});

it('does not start a child pinned to the original branch tip before receiving the input', async () => {
  const f = await localOrder();
  f.fixChild();
  const a = await f.contribute();
  f.blocked();
  a.send();
  await a.adopt();
  f.blocked();
});

it('does not revive an old claim that used the original base without receiving the files', async () => {
  const f = await localOrder(), a = await f.contribute();
  a.send();
  const id = f.start(await a.adopt());
  f.previousSchema(id);
  expect(f.stale(id)).toBe(true);
});

it('uses a reviewed clean merge of two independent edits to one shared file', async () => {
  const f = await localOrder(true, true), a = await f.contribute(), b = await f.contribute(1);
  a.send();
  b.send();
  await a.adopt();
  const joined = await b.adopt();
  const lines = git(f.repo, 'show', joined + ':' + a.file).split(/\r?\n/);
  expect([lines[3], lines[25]]).toEqual(['North station', 'Platform 3']);
  f.restart();
  f.start(joined);
});

it('does not treat the identical Git commit as a reviewed adoption without the owner receipt', async () => {
  const f = await localOrder(), a = await f.contribute();
  a.send();
  // Deliberately reproduce an out-of-app fast-forward without any owner decision.
  git(f.repo, 'bundle', 'unbundle', a.bundlePath);
  git(f.repo, 'merge', '--ff-only', a.commitId);
  expect(f.head()).toBe(a.commitId);
  f.restart();
  f.blocked();
});

it('rechecks the host after reservation if an unrelated file was committed before claim', async () => {
  const f = await localOrder(), a = await f.contribute();
  a.send();
  const after = await a.adopt();
  f.select();
  const reserved = f.reserveChild();
  expect(reserved.baseCommit).toBe(after);
  expect(commit(f.repo, 'other.txt', 'Unreviewed change')).not.toBe(after);
  expect(f.gate().canStart).toBe(false);
  expect(() => f.claim(reserved.id)).toThrow();
});

it('does not carry a release through an explicit take-back even if Git retains the old commit', async () => {
  const f = await localOrder(), a = await f.contribute();
  a.send();
  const adopted = await a.adopt();
  expect(f.gate().canStart).toBe(true);
  const look = (await f.results.lookAtTakeBack(a.target))!;
  expect(look).toMatchObject({ way: 'back', stop: null });
  await f.results.takeBack({ ...a.target, token: look.token, confirm: true, untested: true });
  expect(git(f.repo, 'rev-parse', 'HEAD^{tree}')).toBe(git(f.repo, 'rev-parse', f.base + '^{tree}'));
  expect(git(f.repo, 'merge-base', '--is-ancestor', adopted, 'HEAD')).toBe('');
  f.restart();
  f.blocked();
});
