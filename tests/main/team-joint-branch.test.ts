import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { fixture } from './team-joint-fixture';
import { setProjectRunPause } from '../../src/main/project-pause';

async function pair() {
  const f = await fixture();
  const root = await f.checkout();
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();
  const build = await f.both();
  const result = await f.owner.local.build(build);
  const target = { ...build, commit: result.commit };
  const branch = 'branchloom/review-' + result.commit.slice(0, 12);
  const overview = await f.owner.local.publish(target);
  const consent = (item: typeof f.shop, grant = true, expectedRevision = 0) => ({
    ...item.input, grant, expectedRevision, selection: overview.selection, fingerprint: build.fingerprint,
    commit: result.commit, confirmed: true as const,
  });
  async function allow() {
    await f.owner.local.branchConsent(consent(f.shop));
    await f.guest.local.branchConsent(consent(f.inventory));
    const { approval } = await f.owner.local.prepareBranch(target);
    return { ...target, approval };
  }
  return { ...f, git, root, result, target, branch, overview, consent, allow };
}

it('reconstructs the exact two-parent approval in a new branch, without using the opened preview repository or touching HEAD, index or files', async () => {
  const f = await pair();
  const owner = f.owner.local;
  const dir = join(f.owner.home, 'joint-previews');
  const review = join(dir, readdirSync(dir).find(n => n.startsWith('result-'))!);
  writeFileSync(join(review, '.git', 'config'), 'invalid syntax');
  const userFile = join(f.root, 'note.txt');
  writeFileSync(userFile, 'existing staged change');
  f.git('add','--','note.txt');
  writeFileSync(userFile, 'unsaved in Git');
  const before = f.git('status','--porcelain');
  await owner.branchConsent(f.consent(f.shop));
  await f.guest.local.branchConsent(f.consent(f.inventory));
  const preview = await owner.prepareBranch(f.target);
  expect(preview).toMatchObject({ directory: f.root, branch: f.branch, commit: f.result.commit });
  expect(preview.files.sort()).toEqual(['inventory.json', 'shop.json']);
  expect(f.git('branch','--list',f.branch)).toBe('');
  const create = { ...f.target, approval: preview.approval };
  expect(await owner.createBranch(create)).toEqual({ branch: f.branch, commit: f.result.commit, alreadyPresent: false });
  expect(f.git('rev-parse',f.branch)).toBe(f.result.commit);
  expect(f.git('rev-parse',f.branch + '^1')).toBe(f.result.contributions[0]!.commit);
  expect(f.git('rev-parse',f.branch + '^2')).toBe(f.result.contributions[1]!.commit);
  expect(f.git('rev-parse','HEAD')).toBe(f.result.baseCommit);
  expect(f.git('branch','--show-current')).toBe('main');
  expect(f.git('remote')).toBe('');
  expect(f.git('status','--porcelain')).toEqual(before);
  expect(f.git('show',':note.txt')).toBe('existing staged change');
  expect(readFileSync(userFile,'utf8')).toBe('unsaved in Git');
  expect(existsSync(join(f.root,'shop.json'))).toBe(false);
  await expect(owner.createBranch(create)).rejects.toThrow();
  const again = await owner.prepareBranch(f.target);
  expect((await owner.createBranch({ ...create, approval: again.approval })).alreadyPresent).toBe(true);
}, 60_000);

it('does not turn a report, a stale consent, another member, or a stale approval into integration rights', async () => {
  const f = await pair();
  const owner = f.owner.local;
  const guest = f.guest.local;
  await expect(owner.prepareBranch(f.target)).rejects.toThrow();
  const first = f.consent(f.inventory);
  await expect(owner.branchConsent({ ...first, memberId: f.ownerId })).rejects.toThrow();
  await expect(guest.branchConsent({ ...first, commit: 'a'.repeat(40) })).rejects.toThrow();
  await owner.branchConsent(f.consent(f.shop));
  await expect(owner.prepareBranch(f.target)).rejects.toThrow();
  await guest.branchConsent(first);
  await expect(guest.prepareBranch({ ...f.target, memberId: f.guestId })).rejects.toThrow();
  const preview = await owner.prepareBranch(f.target);
  await guest.branchConsent(f.consent(f.inventory,false,1));
  await expect(guest.branchConsent(first)).rejects.toThrow();
  await guest.branchConsent(f.consent(f.inventory,true,2));
  await expect(owner.createBranch({ ...f.target, approval: preview.approval })).rejects.toThrow();
  expect(f.git('branch','--list',f.branch)).toBe('');
}, 45_000);

it('keeps an existing branch intact and refuses a changed base or withdrawn result', async () => {
  const f = await pair();
  const create = await f.allow();
  f.git('branch', f.branch, 'HEAD');
  await expect(f.owner.local.createBranch(create)).rejects.toThrow();
  expect(f.git('rev-parse', f.branch)).toBe(f.result.baseCommit);
  const last = await f.owner.local.prepareBranch(f.target);
  const mine = f.overview.parts.find(part => part.actorId === f.guestId)!;
  await f.guest.local.withdraw({ ...f.inventory.input, selection: f.overview.selection, digest: mine.digest!,
    generation: mine.generation, confirmed: true });
  await expect(f.owner.local.createBranch({ ...create, approval: last.approval })).rejects.toThrow();
  expect(f.git('rev-parse',f.branch)).toBe(f.result.baseCommit);
}, 45_000);

it('refuses creation after a project pause and still lets the contributor withdraw consent', async () => {
  const f = await pair();
  const input = await f.allow();
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: true });
  await expect(f.owner.local.createBranch(input)).rejects.toThrow();
  const status = await f.guest.local.branchConsent(f.consent(f.inventory,false,1));
  expect(status.parts.find(p => p.actorId === f.guestId)?.branchConsent?.granted).toBe(false);
  expect(f.git('branch','--list',f.branch)).toBe('');
}, 45_000);

it('honours withdrawal even on the last permission refresh immediately before creating the reference', async () => {
  const f = await pair();
  const input = await f.allow();
  const query = f.owner.remote.jointResult.bind(f.owner.remote);
  let verifies = 0;
  const spy = vi.spyOn(f.owner.remote,'jointResult').mockImplementation(async (scope, request, actor) => {
    if (request.action === 'verify' && ++verifies === 4) {
      await f.guest.local.branchConsent(f.consent(f.inventory,false,1));
    }
    return query(scope, request, actor);
  });
  try {
    await expect(f.owner.local.createBranch(input)).rejects.toThrow();
    expect(verifies).toBe(4);
    expect(f.git('rev-parse', '--verify', '--quiet', 'HEAD')).not.toBe(f.result.commit);
    expect(f.git('cat-file','--batch-all-objects','--batch-check=%(objectname)')).not.toContain(f.result.commit);
    expect(f.git('branch','--list',f.branch)).toBe('');
    expect(f.git('rev-parse','HEAD')).toBe(f.result.baseCommit);
  } finally { spy.mockRestore(); }
}, 60_000);

it('refuses a symbolic review reference even when its destination is missing', async () => {
  const f = await pair();
  const input = await f.allow();
  const ref = 'refs/heads/' + f.branch;
  const destination = 'refs/heads/not-created';
  f.git('symbolic-ref',ref,destination);
  await expect(f.owner.local.createBranch(input)).rejects.toThrow();
  expect(f.git('symbolic-ref',ref)).toBe(destination);
  expect(f.git('branch','--list','not-created')).toBe('');
}, 45_000);

it('checks the already-created reference again after a second permission check', async () => {
  const f = await pair();
  const input = await f.allow();
  await f.owner.local.createBranch(input);
  const next = await f.owner.local.prepareBranch(f.target);
  const query = f.owner.remote.jointResult.bind(f.owner.remote);
  let verifies = 0;
  const spy = vi.spyOn(f.owner.remote,'jointResult').mockImplementation(async (scope, request, actor) => {
    if (request.action === 'verify' && ++verifies === 4) {
      f.git('update-ref','refs/heads/' + f.branch,f.result.baseCommit);
    }
    return query(scope, request, actor);
  });
  try {
    await expect(f.owner.local.createBranch({ ...input, approval: next.approval })).rejects.toThrow();
    expect(f.git('rev-parse',f.branch)).toBe(f.result.baseCommit);
  } finally { spy.mockRestore(); }
}, 60_000);
