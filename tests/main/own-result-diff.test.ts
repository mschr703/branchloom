import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { expandOwnResultDiff, previewOwnResultDiff } from '../../src/main/own-result-diff';
import { removeFolder } from '../../src/main/remove-folder';
import type { TeamMemberRunSummary } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) removeFolder(root); });
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-own-result-')); roots.push(root);
  const checkout = join(root, 'checkout'), worktreeBase = join(root, 'worktrees'), projectId = randomUUID(), runId = randomUUID(), path = join(worktreeBase, projectId, runId);
  mkdirSync(checkout); mkdirSync(join(worktreeBase, projectId), { recursive: true });
  git(checkout, 'init', '-q', '-b', 'main');
  for (const [name, value] of [['core.autocrlf', 'false'], ['user.name', 'Synthetic Person'], ['user.email', 'person@example.invalid']]) git(checkout, 'config', name!, value!);
  writeFileSync(join(checkout, 'page.css'), 'one\ntwo\nthree\nfour\nfive\nsix\n');
  git(checkout, 'add', '-A'); git(checkout, 'commit', '-qm', 'base');
  const baseCommit = git(checkout, 'rev-parse', 'HEAD');
  git(checkout, 'worktree', 'add', '-q', '-b', `branchloom/member-${runId}`, path, baseCommit);
  const run = { id: runId, workspaceId: randomUUID(), projectId, cardId: randomUUID(), actorId: randomUUID(), deviceId: randomUUID(), baseCommit, state: 'succeeded', exitCode: 0 } as TeamMemberRunSummary;
  const remote = { checkoutSession: vi.fn(async () => ({ memberId: run.actorId, fingerprint: 'synthetic' })), memberRunForCard: vi.fn(async () => run) };
  const target = { workspaceId: run.workspaceId, projectId, cardId: run.cardId, runId };
  const view = { scope: 'base' as const, ignoreWhitespace: false };
  const read = (more = {}) => previewOwnResultDiff(remote as never, run.deviceId, worktreeBase, { ...target, view, ...more });
  const expand = (more: { fingerprint: string; paths: string[] }) => expandOwnResultDiff(remote as never, run.deviceId, worktreeBase, { ...target, ...view, ...more });
  return { path, baseCommit, run, remote, read, expand };
}

it('shows saved and unsaved work of an own run together and writes nothing', async () => {
  const f = fixture();
  writeFileSync(join(f.path, 'page.css'), 'one\ntwo\nthree\nfour\nfive\n6\n');
  git(f.path, 'commit', '-qam', 'Number the last line');
  const head = git(f.path, 'rev-parse', 'HEAD');
  expect(await f.read()).toMatchObject({ runId: f.run.id, baseCommit: f.baseCommit, headCommit: head, open: null, head: { commit: head, subject: 'Number the last line' }, files: [{ path: 'page.css' }] });

  writeFileSync(join(f.path, 'new.ts'), 'export const ready = true;\n');
  const before = git(f.path, 'status', '--porcelain'), shown = await f.read();
  expect(shown.files.map(file => [file.path, file.added, file.removed])).toEqual([['new.ts', 1, 0], ['page.css', 1, 1]]);
  // What the person saw is named by its content, so nothing else can be sent afterwards.
  expect(shown.open).toMatch(/^[0-9a-f]{40}$/);
  expect(git(f.path, 'status', '--porcelain')).toBe(before);

  const lines = (await f.expand({ fingerprint: shown.fingerprint, paths: ['page.css'] })).files[0]!.lines.map(line => line.text);
  expect(lines).toEqual(expect.arrayContaining(['one', '6']));
  writeFileSync(join(f.path, 'new.ts'), 'export const ready = false;\n');
  await expect(f.expand({ fingerprint: shown.fingerprint, paths: ['page.css'] })).rejects.toThrow('hat sich seit der Vorschau geändert');
  expect((await f.read()).fingerprint).not.toBe(shown.fingerprint);
});

it('names the size of a file without lines, so the member knows what is about to be sent', async () => {
  const f = fixture();
  writeFileSync(join(f.path, 'bell.ogg'), Buffer.concat([Buffer.from('OggS'), Buffer.alloc(2_000)]));
  expect((await f.read()).files).toMatchObject([{ path: 'bell.ogg', binary: true, size: { before: null, after: 2_004 } }]);
});

it('names an own run without any change instead of failing', async () => {
  expect(await fixture().read()).toMatchObject({ open: null, files: [] });
});

it('belongs to the member and the device of the run', async () => {
  const f = fixture();
  await expect(f.read({ expectedMemberId: randomUUID() })).rejects.toThrow('account changed');
  f.remote.memberRunForCard.mockResolvedValue({ ...f.run, deviceId: randomUUID() });
  await expect(f.read()).rejects.toThrow('unavailable on this device');
  f.remote.memberRunForCard.mockResolvedValue({ ...f.run, state: 'failed', exitCode: 1 });
  await expect(f.read()).rejects.toThrow('successful member run');
  f.remote.memberRunForCard.mockResolvedValue({ ...f.run, baseCommit: 'c'.repeat(40) });
  await expect(f.read()).rejects.toThrow('Git base is unavailable');
});
