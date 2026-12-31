import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { boardReviewData, otherReviewed, pendingReview, requireMemberResultReviews } from '../../src/main/board-reviews';
import { integrationQueue } from '../../src/main/integration-queue';
import { setProjectRunPause } from '../../src/main/project-pause';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { lookAtTakeBack, takeBack } from '../../src/main/take-back';
import { prepareTeamMemberBundle } from '../../src/main/team-member-bundle';
import { globalInboxItems } from '../../src/main/global-inbox';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamMemberDevice } from '../../src/main/team-member-device';
import { lastCardResults } from '../../src/main/team-member-results';
import { TeamMemberTransferStore } from '../../src/main/team-member-transfer-store';
import { checkedBoard } from '../../src/main/team-remote-client';
import { TeamResults } from '../../src/main/team-results';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, type TeamMemberRun } from '../../src/main/team-workspace';
import type { TeamResultTarget } from '../../src/shared/team-result-adoption';

const open: Array<{ root: string; store: StudioStore }> = [];
afterEach(() => { for (const { root, store } of open.splice(0)) { store.close(); removeFolder(root); } });

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr));
  return result.stdout.trim();
}
type Files = Record<string, string>;
function commit(cwd: string, files: Files, message = 'work') {
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(cwd, path, '..'), { recursive: true }); writeFileSync(join(cwd, path), text); }
  git(cwd, 'add', '-A'); git(cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', message);
  return git(cwd, 'rev-parse', 'HEAD');
}
const lines = (change: Record<number, string> = {}) => Array.from({ length: 30 }, (_, index) => change[index] ?? `line ${index}`).join('\n') + '\n';
const packageJson = (scripts: Record<string, string>) => JSON.stringify({ name: 'example', scripts });
const passes = 'node -e "process.exit(0)"', fails = 'node -e "console.log(\'too slow\');process.exit(1)"';

/** Mara holds the project and the team on this device. Nino worked on another one. The folders, commits and records are real. */
async function team(start: Files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-own-team-')), project = join(root, 'mara'), ninoData = join(root, 'nino-data');
  for (const folder of [project, ninoData, join(root, 'mara-data')]) mkdirSync(folder);
  git(project, 'init', '-q', '--initial-branch=main'); git(project, 'config', 'core.autocrlf', 'false');
  git(project, 'config', 'user.name', 'Mara'); git(project, 'config', 'user.email', 'mara@example.invalid');
  const base = commit(project, { 'game.txt': lines(), ...start }, 'Start'), clone = join(root, 'nino');
  git(root, 'clone', '-q', '-c', 'core.autocrlf=false', project, clone);

  const store = new StudioStore(join(root, 'mara-data', 'studio.sqlite')); open.push({ root, store });
  const { id: projectId } = store.createProject({ name: 'Example', path: project }), columns = store.snapshot(projectId).columns;
  const doing = columns.find(column => column.name === 'In progress') ?? columns[1]!, card = store.createCard({ projectId, columnId: doing.id, title: 'Jump' });
  const { workspaceId, owner, credential } = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Mara' });
  const nino = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, credential, workspaceId, 'developer').secret, 'Nino').member;
  const transfers = new TeamMemberTransferStore(store.db, store.appDataDirectory), state = { memberId: owner.id, owner: true };
  const changed = vi.fn(), moved = vi.fn(), elsewhere = () => { throw new Error('Nobody asks a team server about an own project.'); };
  const results = new TeamResults({ store, transfers, device: new TeamMemberDevice(store.db),
    remote: { checkoutSession: async () => ({ memberId: state.memberId, fingerprint: 'a' }), workspace: elsewhere, memberResults: elsewhere } as never,
    hostedOwner: async id => id === projectId && state.owner ? { workspaceId } : null, changed, adopted: moved });

  /** Nino hands over what the agent made. */
  async function handOver(files: Files, { from = base, cardId = card.id, again = false, runId = randomUUID() as string } = {}) {
    if (from !== base) git(clone, 'fetch', '-q', 'origin');
    const at = new Date().toISOString(), run = { id: runId, workspaceId, projectId, cardId, actorId: nino.id, deviceId: randomUUID(), mutationId: randomUUID(), cardRevision: 0, baseCommit: from, cardTitle: 'Jump', cardBrief: '',
      state: 'succeeded', createdAt: at, expiresAt: at, updatedAt: at, exitCode: 0, changedPaths: [] } as TeamMemberRun;
    const folder = join(ninoData, 'worktrees', projectId, run.id);
    mkdirSync(join(folder, '..'), { recursive: true });
    git(clone, 'worktree', 'add', '-q', '-b', `branchloom/member-${run.id}`, folder, from);
    const head = commit(folder, files, again ? 'Nino again' : 'Nino');
    const send = async (confirmedHeadCommit: string) => {
      const { manifest, bundlePath } = await prepareTeamMemberBundle({ run, worktreeBase: join(ninoData, 'worktrees'), appDataDirectory: ninoData, confirmedHeadCommit });
      transfers.receive(manifest, readFileSync(bundlePath));
      return { workspaceId, projectId, cardId, expectedMemberId: owner.id, transferId: manifest.transferId };
    };
    return { head, runId: run.id, target: await send(head), /** The same run once more, after Nino changed something by hand. */ more: (next: Files) => send(commit(folder, next, 'By hand')) };
  }
  const adopt = async (target: TeamResultTarget, untested = true) => results.adopt({ ...target, token: (await results.look(target)).token, confirm: true, ...(untested && { untested }) });
  /** The bell and the page about all projects name what still waits, whatever happened to it in between. */
  const waits = () => globalInboxItems(store).items.filter(item => item.kind === 'teamResult');
  const agree = () => expect(waits().map(item => item.id)).toEqual(Object.values(store.snapshot(projectId).teamResults ?? {}).flatMap(result => result.decision === null ? ['result:' + result.transferId] : []));
  const decision = async (transferId: string) => (agree(), await results.list({ workspaceId, projectId })).find(({ manifest }) => manifest.transferId === transferId)?.decision;
  /** An agent is at work on the card, on the device of Nino. */
  const running = () => store.db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'Jump', '', 'running', ?, ?, ?)`).run(randomUUID(), workspaceId, projectId, card.id, nino.id, randomUUID(), randomUUID(), base, ...Array.from({ length: 3 }, () => new Date().toISOString()));
  return { root, project, store, base, card, credential, waits, projectId, workspaceId, owner, nino, transfers, results, state, changed, moved, handOver, adopt, decision, running,
    head: () => git(project, 'rev-parse', 'HEAD'), text: (path: string) => readFileSync(join(project, path), 'utf8'), column: () => store.column(store.card(card.id).columnId).name,
    item: () => integrationQueue(store, projectId).find(entry => entry.cardId === card.id) };
}

it('shows the owner of an own team what a colleague changed, and puts it into the project with one step', async () => {
  const f = await team(), { target, head } = await f.handOver({ 'game.txt': lines({ 3: 'jump' }), 'new.txt': 'new\n' });
  expect(await f.decision(target.transferId)).toBeNull();
  const look = await f.results.look(target);
  expect(look).toMatchObject({ adopted: false, joined: false, conflicts: [], blocker: null, branch: 'main', test: null });
  expect(look.files.map(file => file.path)).toEqual(['game.txt', 'new.txt']);
  expect(f.head()).toBe(f.base);

  const done = await f.results.adopt({ ...target, token: look.token, confirm: true, untested: true });
  expect(done).toEqual({ branch: 'main', commit: head, told: true, column: f.column() });
  expect(f.head()).toBe(head); expect(f.text('new.txt')).toBe('new\n'); expect(git(f.project, 'status', '--porcelain')).toBe('');
  expect(await f.decision(target.transferId)).toBe('adopted');
  expect(f.column()).toBe(f.store.snapshot(f.projectId).columns.at(-1)!.name);
  // Everything else in the app reads the line of cards. A second note about the same would only have to be kept in step.
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_result_decisions').pluck().get()).toBe(0);
  expect(f.item()).toMatchObject({ sourceKind: 'member-transfer', transferId: target.transferId, state: 'integrated', targetBranch: 'main', targetHead: f.base, sourceHead: head, integratedHead: head, approvalMode: 'manual', reviewMode: 'human' });
  expect(f.moved).toHaveBeenCalledExactlyOnceWith(realpathSync.native(f.project), f.base, head);
  expect(f.changed).toHaveBeenCalledExactlyOnceWith(f.projectId, f.card.id);
  expect(await f.results.look(target)).toMatchObject({ adopted: true });
});

it('joins a second result although the project went on since the run began', async () => {
  const f = await team(), first = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) }), other = f.store.createCard({ projectId: f.projectId, columnId: f.card.columnId, title: 'Run' });
  const second = await f.handOver({ 'game.txt': lines({ 25: 'run' }) }, { cardId: other.id });
  await f.adopt(first.target);
  expect(await f.results.look(second.target)).toMatchObject({ joined: true, conflicts: [], blocker: null });
  const { commit: now } = await f.adopt(second.target);
  expect(git(f.project, 'show', '--no-patch', '--format=%P', now)).toBe(`${first.head} ${second.head}`);
  expect(f.text('game.txt')).toBe(lines({ 3: 'jump', 25: 'run' }));
  expect(integrationQueue(f.store, f.projectId).find(entry => entry.cardId === other.id)).toMatchObject({ state: 'integrated', targetHead: first.head, sourceHead: now, integratedHead: now });
});

it('lets nobody get past a red test and keeps the green one with the result', async () => {
  const f = await team({ 'package.json': packageJson({ test: fails }) }), { target } = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) }), { token } = await f.results.look(target);
  await expect(f.results.adopt({ ...target, token, confirm: true, untested: true })).rejects.toThrow('has to pass for exactly this state first');
  expect(await f.results.test({ ...target, token })).toMatchObject({ state: 'failed', output: expect.stringContaining('too slow') });
  await expect(f.results.adopt({ ...target, token, confirm: true, untested: true })).rejects.toThrow('has to pass for exactly this state first');
  expect(f.head()).toBe(f.base); expect(f.item()).toBeUndefined(); expect(await f.decision(target.transferId)).toBeNull();

  const fixed = await f.handOver({ 'package.json': packageJson({ test: passes }) }), look = await f.results.look(fixed.target);
  expect(look.test).toMatchObject({ script: 'test', state: 'open', changed: passes });
  expect(await f.results.test({ ...fixed.target, token: look.token })).toMatchObject({ state: 'passed' });
  await f.results.adopt({ ...fixed.target, token: look.token, confirm: true });
  const [test] = f.store.db.prepare('SELECT * FROM integration_test_runs WHERE card_id = ?').all(f.card.id) as Record<string, unknown>[], item = f.item()!;
  expect(test).toMatchObject({ item_id: item.id, source_head: item.sourceHead, target_head: f.base, script_name: 'test', state: 'passed', exit_code: 0, transfer_id: fixed.target.transferId, manifest_sha256: item.manifestSha256, card_fingerprint: item.cardFingerprint });
  expect(String(test!.started_at) <= String(test!.ended_at)).toBe(true);
  expect(f.store.db.prepare('SELECT source_head, card_fingerprint FROM integration_reviews WHERE item_id = ?').get(item.id)).toEqual({ source_head: item.sourceHead, card_fingerprint: item.cardFingerprint });
});

it('asks for a clear yes where the project has no test', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' }), { token } = await f.results.look(target);
  await expect(f.results.adopt({ ...target, token, confirm: true })).rejects.toThrow('needs an explicit confirmation');
  await expect(f.results.adopt({ ...target, token } as never)).rejects.toThrow('changed since it was shown');
  expect(f.head()).toBe(f.base);
});

it('takes nobody at their word where a role of the project demands a passed test', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' });
  f.store.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('device.roles/' + JSON.stringify([f.projectId]), JSON.stringify({ revision: 1, roles: [{ id: randomUUID(), name: 'Tester', mission: '', mode: 'required', advisor: null, agentId: null, tools: [], skills: [] }] }));
  await expect(f.adopt(target)).rejects.toThrow('Required role check');
  expect(f.head()).toBe(f.base); expect(f.item()).toBeUndefined(); expect(await f.decision(target.transferId)).toBeNull();
});

/** The owner plans a required review on the board and approves what is there, like in the window of the reviewers. */
function reviewers(f: Awaited<ReturnType<typeof team>>, role = 'design') {
  const { db } = f.store, change = (input: Parameters<typeof boardReviewData>[2]) => boardReviewData(db, f.projectId, input, true, f.owner.id);
  change({ action: 'assign', role, cardIds: [f.card.id], required: true, revision: change({ action: 'list' }).revision });
  const now = () => change({ action: 'list' }).reviews.find(review => review.role === role)!;
  return { now, approve: () => { const { id, version } = now(); change({ action: 'sign', id, version, confirmed: true, revision: change({ action: 'list' }).revision }); },
    /** The team server knows the run of Nino. */
    ran: (runId: string, state = 'succeeded') => { const at = new Date().toISOString(); db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at, exit_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'Jump', '', ?, ?, ?, ?, ?)`).run(runId, f.workspaceId, f.projectId, f.card.id, f.nino.id, randomUUID(), randomUUID(), f.base, state, at, at, at, state === 'succeeded' ? 0 : 1); } };
}

it('takes a result with a required review once a person has approved exactly this result', async () => {
  const f = await team(), review = reviewers(f), { target, runId, head } = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) });
  review.ran(runId);
  const refused = await f.results.look(target);
  expect(refused.blocker).toEqual({ reason: pendingReview, files: [] });
  await expect(f.results.adopt({ ...target, token: refused.token, confirm: true, untested: true })).rejects.toThrow(pendingReview);
  expect(f.head()).toBe(f.base); expect(f.item()).toBeUndefined();

  expect(review.now()).toMatchObject({ status: 'ready', canSign: true });
  review.approve();
  expect((await f.results.look(target)).blocker).toBeNull();
  await f.adopt(target);
  expect(f.head()).toBe(head); expect(await f.decision(target.transferId)).toBe('adopted');
  // The card may go to the finished work as well, because the approval still counts there.
  expect(f.column()).toBe(f.store.snapshot(f.projectId).columns.at(-1)!.name); expect(review.now()).toMatchObject({ status: 'approved' });
});

it('asks for the review again when the member hands over something else', async () => {
  const f = await team(), review = reviewers(f), first = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) });
  review.ran(first.runId); review.approve();
  const token = (await f.results.look(first.target)).token, second = await first.more({ 'game.txt': lines({ 3: 'jump', 9: 'slipped in' }) });
  expect(review.now()).toMatchObject({ status: 'stale', canSign: true });
  for (const target of [first.target, second]) expect((await f.results.look(target)).blocker?.reason).toBe(pendingReview);
  await expect(f.results.adopt({ ...first.target, token, confirm: true, untested: true })).rejects.toThrow(pendingReview);

  // The approval is for what came last, so the package from before does not get in with it.
  review.approve();
  expect((await f.results.look(first.target)).blocker?.reason).toMatch(/^Eine Pflichtprüfung ist noch offen\. .*neuere Arbeit/);
  await expect(f.adopt(first.target)).rejects.toThrow('neuere Arbeit');
  expect(f.head()).toBe(f.base);
  await f.adopt(second);
  expect(f.text('game.txt')).toBe(lines({ 3: 'jump', 9: 'slipped in' }));
});

it('wants a look at the package itself when the approval came before it', async () => {
  const f = await team(), review = reviewers(f), runId = randomUUID();
  review.ran(runId); review.approve();
  expect(review.now()).toMatchObject({ status: 'approved' });
  // What another card gets does not matter here.
  const other = f.store.createCard({ projectId: f.projectId, columnId: f.card.columnId, title: 'Run' });
  await f.handOver({ 'run.txt': 'run\n' }, { cardId: other.id });
  expect(review.now()).toMatchObject({ status: 'approved' });
  const { target } = await f.handOver({ 'new.txt': 'new\n' }, { runId });
  expect(review.now()).toMatchObject({ status: 'stale' });
  expect((await f.results.look(target)).blocker?.reason).toBe(pendingReview);
  // Older versions of the app did not note the package. What somebody approved after it had arrived stays approved.
  f.store.db.prepare('UPDATE board_reviews SET signed_at = ?').run(new Date(Date.now() + 60_000).toISOString());
  expect(review.now()).toMatchObject({ status: 'approved' });
  expect((await f.results.look(target)).blocker).toBeNull();
});

it('never lets an approval of other work on the card count for this result', async () => {
  const f = await team(), review = reviewers(f), { target, runId } = await f.handOver({ 'new.txt': 'new\n' });
  review.ran(runId); review.approve();
  const asked = (run: string) => () => requireMemberResultReviews(f.store.db, f.projectId, f.card.id, run);
  expect(asked(runId)).not.toThrow(); expect(asked(randomUUID())).toThrow(otherReviewed);
  // The owner let the own agent work on the card afterwards and approved that.
  await new Promise(resolve => setTimeout(resolve, 5));
  const agentId = f.store.saveAgent({ kind: 'codex', enabled: true, name: 'Own', command: 'codex', args: [], model: null }).id, session = f.store.createSession({ cardId: f.card.id, agentId });
  f.store.finishSession(session.id, 'exited', 0);
  review.approve();
  expect((await f.results.look(target)).blocker?.reason).toContain('neuere Arbeit');
  await expect(f.adopt(target)).rejects.toThrow('neuere Arbeit');
  expect(f.head()).toBe(f.base);
});

it('does not take the approval for a required test', async () => {
  const f = await team({ 'package.json': packageJson({ test: fails }) }), review = reviewers(f), { target, runId } = await f.handOver({ 'new.txt': 'new\n' });
  review.ran(runId);
  await expect(f.results.test({ ...target, token: (await f.results.look(target)).token })).rejects.toThrow(pendingReview);
  review.approve();
  const { token } = await f.results.look(target);
  expect(await f.results.test({ ...target, token })).toMatchObject({ state: 'failed' });
  await expect(f.results.adopt({ ...target, token, confirm: true, untested: true })).rejects.toThrow('has to pass for exactly this state first');
  expect(f.head()).toBe(f.base);
});

it('takes the test that the project already uses, and keeps another choice for the whole project', async () => {
  const f = await team({ 'package.json': packageJson({ test: fails, check: passes, other: passes }) }), { target } = await f.handOver({ 'new.txt': 'new\n' });
  f.store.db.prepare('INSERT INTO integration_test_config (project_id, script_name) VALUES (?, ?)').run(f.projectId, 'check');
  expect((await f.results.look(target)).test).toMatchObject({ script: 'check' });
  await f.results.setScript(target, 'other');
  expect((await f.results.look(target)).test).toMatchObject({ script: 'other' });
  expect(f.store.db.prepare('SELECT script_name FROM integration_test_config WHERE project_id = ?').pluck().get(f.projectId)).toBe('other');
});

it('says what keeps a result out, and holds on to that in the moment of the click', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' }), free = await f.results.look(target), look = async () => (await f.results.look(target)).blocker?.reason;
  const refused = async (reason: string) => {
    expect(await look()).toContain(reason);
    await expect(f.results.adopt({ ...target, token: (await f.results.look(target)).token, confirm: true, untested: true })).rejects.toThrow(reason);
    expect(f.head()).toBe(f.base); expect(f.item()).toBeUndefined();
  };
  setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
  await refused('Projekt ist sicher angehalten');
  setProjectRunPause(f.store, { projectId: f.projectId, paused: false });
  f.running();
  await refused('Another member run is active on this card.');
  f.store.db.prepare('DELETE FROM team_member_runs').run();
  f.store.db.prepare("INSERT INTO team_agent_launches (workspace_id, mutation_id, project_id, card_id, agent_id, state, created_at) VALUES (?, ?, ?, ?, 'codex', 'pending', ?)").run(f.workspaceId, randomUUID(), f.projectId, f.card.id, new Date().toISOString());
  await refused('A host agent launch is pending on this card.');
  f.store.db.prepare('DELETE FROM team_agent_launches').run();
  // What the owner's own agent made on this card waits in the line of cards and keeps its place there.
  f.store.db.prepare(`INSERT INTO integration_items (project_id, card_id, repository_key, target_branch, source_head, target_head, card_fingerprint, state, created_at, updated_at)
    VALUES (?, ?, 'key', 'main', ?, ?, 'x', 'ready', 'now', 'now')`).run(f.projectId, f.card.id, f.base, f.base);
  expect(await look()).toBe('This card is already in the integration queue.');
  await expect(f.adopt(target)).rejects.toThrow('already in the integration queue');
  expect(f.head()).toBe(f.base); expect(f.item()).toMatchObject({ sourceKind: 'local-run', state: 'ready' });
  f.store.db.prepare('DELETE FROM integration_items').run();
  f.store.db.prepare("INSERT INTO board_reviews (id, project_id, card_id, role, required, instruction) VALUES (?, ?, ?, 'code', 1, '')").run(randomUUID(), f.projectId, f.card.id);
  await refused('Eine Pflichtprüfung ist noch offen');
  f.store.db.prepare('DELETE FROM board_reviews').run();
  expect(await look()).toBeUndefined();
  // The card says something else now than when somebody looked at the result.
  f.store.updateCard({ id: f.card.id, title: 'Fly' });
  await expect(f.results.adopt({ ...target, token: free.token, confirm: true, untested: true })).rejects.toThrow('changed since it was shown');
  f.store.setCardArchived({ id: f.card.id, archived: true });
  await refused('The member result card is unavailable for integration.');
});

it('leaves everything as it was when Git cannot move the project', async () => {
  const f = await team(), first = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) });
  await f.adopt(first.target);
  const before = f.item()!, second = await f.handOver({ 'game.txt': lines({ 4: 'higher' }) }, { from: first.head, again: true }), { token } = await f.results.look(second.target);
  writeFileSync(join(f.project, '.git', 'refs', 'heads', 'main.lock'), '');
  await expect(f.results.adopt({ ...second.target, token, confirm: true, untested: true })).rejects.toThrow();
  expect(f.head()).toBe(first.head); expect(f.item()).toEqual(before);
  expect([await f.decision(first.target.transferId), await f.decision(second.target.transferId)]).toEqual(['adopted', null]);
});

it('keeps an earlier result of the card in the records when a newer one comes in', async () => {
  const f = await team(), first = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) });
  await f.adopt(first.target);
  const second = await f.handOver({ 'game.txt': lines({ 3: 'jump', 4: 'higher' }) }, { from: first.head, again: true });
  expect(lastCardResults(f.store.db, f.projectId, new Set([f.card.id]), true).get(f.card.id)).toMatchObject({ transferId: second.target.transferId, runId: second.runId, memberId: f.nino.id, decision: null });
  await f.adopt(second.target);
  expect(f.item()).toMatchObject({ transferId: second.target.transferId, targetHead: first.head });
  expect(f.store.db.prepare('SELECT count(*) FROM integration_result_history WHERE card_id = ?').pluck().get(f.card.id)).toBe(1);
  expect([await f.decision(first.target.transferId), await f.decision(second.target.transferId)]).toEqual(['adopted', 'adopted']);
});

it('takes it out of the project again on the way that all cards of this device use, and brings it back', async () => {
  const f = await team(), { target, head } = await f.handOver({ 'new.txt': 'new\n' }), column = f.column();
  await f.adopt(target);
  const look = (await f.results.lookAtTakeBack(target))!;
  expect(look).toMatchObject({ way: 'back', branch: 'main', stop: null });
  // The page of results sees the same without the team.
  expect(lookAtTakeBack(f.store, { projectId: f.projectId, cardId: f.card.id })?.token).toBe(look.token);
  f.changed.mockClear();
  expect(await f.results.takeBack({ ...target, token: look.token, confirm: true, untested: true })).toMatchObject({ way: 'back', told: true, column });
  expect(existsSync(join(f.project, 'new.txt'))).toBe(false); expect(f.changed).toHaveBeenCalledExactlyOnceWith(f.projectId, f.card.id);
  expect(await f.decision(target.transferId)).toBe('declined');
  expect(await f.results.lookAtTakeBack(target)).toBeNull();

  const again = await f.results.look(target);
  expect(again).toMatchObject({ adopted: false, conflicts: [], files: [{ path: 'new.txt', status: 'added' }] });
  await f.results.adopt({ ...target, token: again.token, confirm: true, untested: true });
  expect(f.text('new.txt')).toBe('new\n'); expect(await f.decision(target.transferId)).toBe('adopted');
  expect(f.item()).toMatchObject({ state: 'integrated', transferId: target.transferId, sourceHead: f.head() }); expect(f.head()).not.toBe(head);
  // And out once more.
  const last = lookAtTakeBack(f.store, { projectId: f.projectId, cardId: f.card.id })!;
  takeBack(f.store, { projectId: f.projectId, cardId: f.card.id, token: last.token, confirm: true, untested: true } as never);
  expect(existsSync(join(f.project, 'new.txt'))).toBe(false); expect(await f.decision(target.transferId)).toBe('declined');
});

it('never takes back other work of the card in place of this result', async () => {
  const f = await team(), first = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) });
  await f.adopt(first.target);
  const second = await f.handOver({ 'new.txt': 'new\n' }, { from: first.head, again: true });
  await f.adopt(second.target);
  expect(await f.results.lookAtTakeBack(first.target)).toBeNull();
  await expect(f.results.takeBack({ ...first.target, token: 'x', confirm: true } as never)).rejects.toThrow();
  expect(f.text('new.txt')).toBe('new\n');
});

it('remembers a refusal, and the owner may still change their mind', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' });
  await f.results.decline(target);
  expect(await f.decision(target.transferId)).toBe('declined'); expect(f.head()).toBe(f.base); expect(f.column()).toBe(f.store.column(f.card.columnId).name);
  await f.adopt(target);
  expect(await f.decision(target.transferId)).toBe('adopted');
  await expect(f.results.decline(target)).rejects.toThrow('already in the project');
});

it('notes down what somebody merged by hand, but never in place of newer work', async () => {
  const f = await team(), first = await f.handOver({ 'new.txt': 'new\n' });
  git(f.project, 'fetch', '-q', join(f.root, 'nino'), first.head); git(f.project, 'merge', '-q', '--no-ff', '-m', 'By hand', first.head);
  expect(await f.results.look(first.target)).toMatchObject({ adopted: true });
  expect(f.item()).toMatchObject({ state: 'integrated', transferId: first.target.transferId, targetHead: f.base, sourceHead: f.head() });
  expect(await f.decision(first.target.transferId)).toBe('adopted'); expect(f.changed).toHaveBeenCalledOnce();

  const [older, newer] = [await f.handOver({ 'old.txt': 'old\n' }), await f.handOver({ 'newer.txt': 'newer\n' }, { again: true })];
  await f.adopt(newer.target);
  git(f.project, 'fetch', '-q', join(f.root, 'nino'), older.head); git(f.project, 'merge', '-q', '--no-ff', '-m', 'By hand', older.head);
  expect(await f.results.look(older.target)).toMatchObject({ adopted: true });
  expect(f.item()).toMatchObject({ transferId: newer.target.transferId }); expect(await f.decision(older.target.transferId)).toBe('adopted');
});

it('is for the owner on this device alone', async () => {
  const f = await team(), { target } = await f.handOver({ 'new.txt': 'new\n' });
  for (const ask of [f.results.look, (seen: TeamResultTarget) => f.results.lookAtTakeBack(seen)]) await expect(ask({ ...target, expectedMemberId: f.nino.id })).rejects.toThrow('Only the owner of the project decides about results.');
  f.state.owner = false;
  for (const ask of [() => f.results.list(target), () => f.results.look(target), () => f.results.decline(target), () => f.results.setScript(target, 'test'), () => f.results.lookAtTakeBack(target)])
    await expect(ask()).rejects.toThrow('Only the owner of the project decides about results.');
  expect(f.head()).toBe(f.base);
});

it('tells everybody in the team at the card what waits for the owner and what the owner decided', async () => {
  const f = await team(), server = new TeamCoordinatorHttp(f.store); onTestFinished(() => server.close());
  const url = `${await server.start()}/v1/projects/${f.projectId}`, ask = (path: string) => fetch(url + path, { headers: { Authorization: `Bearer ${f.credential}` } });
  const seen = async () => checkedBoard(await (await ask('/board')).json()).cards.find(card => card.id === f.card.id)?.lastResult, own = () => f.store.snapshot(f.projectId).teamResults?.[f.card.id];
  expect([await seen(), own()]).toEqual([undefined, undefined]);
  const { target, runId } = await f.handOver({ 'new.txt': 'new\n' }), waits = { transferId: target.transferId, runId, memberId: f.nino.id, receivedAt: expect.any(String), decision: null };
  expect(await seen()).toEqual(waits); expect(own()).toEqual({ ...waits, memberName: 'Nino' });
  await f.adopt(target);
  expect(await seen()).toEqual({ ...waits, decision: 'adopted' }); expect(own()).toEqual({ ...waits, memberName: 'Nino', decision: 'adopted' });
  // The package itself never leaves this device again.
  expect((await ask('/member-results')).status).toBe(404); expect((await ask(`/member-results/${target.transferId}/package`)).status).toBe(404);
});

it('tells a check of the whole project what came in and which card is settled, however the owner sorts the cards', async () => {
  const f = await team(), server = new TeamCoordinatorHttp(f.store); onTestFinished(() => server.close());
  const url = `${await server.start()}/v1/projects/${f.projectId}/board?cards=all`, { id } = f.card;
  const seen = async (query = `&results=all&focusCardId=${id}`) => {
    const { adoptedResults, cards } = checkedBoard(await (await fetch(url + query, { headers: { Authorization: `Bearer ${f.credential}` } })).json());
    return { adoptedResults, settled: cards.find(card => card.id === id)?.settled };
  };
  expect(await seen('')).toEqual({ adoptedResults: undefined, settled: undefined });
  const { target, runId } = await f.handOver({ 'new.txt': 'new\n' });
  expect(await seen()).toEqual({ adoptedResults: [], settled: false });
  await f.adopt(target);
  const adoptedResults = [{ cardId: id, transferId: target.transferId, runId }];
  expect(await seen()).toEqual({ adoptedResults, settled: true });
  f.store.updateCard({ id, labels: ['checked'], priority: 'high' });
  expect(await seen()).toEqual({ adoptedResults, settled: true });
  f.store.updateCard({ id, title: 'Jump twice' });
  expect(await seen()).toEqual({ adoptedResults, settled: false });
  f.store.setCardArchived({ id, archived: true });
  expect(await seen()).toEqual({ adoptedResults, settled: undefined });
  f.store.setCardArchived({ id, archived: false });
  // What waits takes nothing out of the project, and what left the project is out of it.
  await f.handOver({ 'new.txt': 'newer\n' });
  expect(await seen()).toEqual({ adoptedResults, settled: false });
  takeBack(f.store, { projectId: f.projectId, cardId: id, token: lookAtTakeBack(f.store, { projectId: f.projectId, cardId: id })!.token, confirm: true });
  expect(await seen()).toEqual({ adoptedResults: [], settled: false });
});

it('names in the bell what still waits for the owner, and only the newest result of a card', async () => {
  const f = await team(); expect(f.waits()).toEqual([]);
  const first = await f.handOver({ 'game.txt': lines({ 3: 'jump' }) }), entry = (transferId: string) => expect.objectContaining({ id: 'result:' + transferId, kind: 'teamResult', category: 'approval',
    projectId: f.projectId, sourceId: f.card.id, title: f.card.title, detail: 'Nino ist fertig. Sieh dir das Ergebnis an und übernimm es.', recordedAt: expect.any(String) });
  expect(f.waits()).toEqual([entry(first.target.transferId)]);
  const second = await f.handOver({ 'new.txt': 'new\n' }); expect(f.waits()).toEqual([entry(second.target.transferId)]);
  await f.results.decline(second.target); expect(f.waits()).toEqual([]);
  const third = await f.handOver({ 'new.txt': 'third\n' }); expect(f.waits()).toEqual([entry(third.target.transferId)]);
  f.store.setCardArchived({ id: f.card.id, archived: true }); expect(f.waits()).toEqual([]);
  f.store.setCardArchived({ id: f.card.id, archived: false }); expect(f.waits()).toHaveLength(1);
  await f.adopt(third.target); expect(f.waits()).toEqual([]);
});

it('asks the team server about every project that does not lie on this device', async () => {
  const f = await team(), elsewhere = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(), transferId: randomUUID() };
  expect(() => f.results.list(elsewhere)).toThrow('Nobody asks a team server about an own project.');
  await expect(f.results.look(elsewhere)).rejects.toThrow('Nobody asks a team server about an own project.');
});
