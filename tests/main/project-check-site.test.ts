import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { attestIntegrationReview } from '../../src/main/integration-evidence';
import { createSiteChecks, traceSite } from '../../src/main/project-check-site';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import * as capture from '../../src/main/team-joint-project-capture';
import { gitEnvironment, gitOptions } from '../../src/main/worktree-inspection';
import { validSiteRoute } from '../../src/shared/project-check-site';
import type { JointProjectFrame } from '../../src/shared/team-joint-project';

const page = (target: string) => ({ action: 'page' as const, target, expected: '' });
const start = page('index.html'), next = page('menu/index.html');
const route = [start, next];
it('allows a bounded static route without accepting manual results, scripts, URLs or unsafe names', () => {
  expect(validSiteRoute([start])).toBe(true);
  expect(validSiteRoute([...route, start, page('Küche.html')])).toBe(true);
  for (const invalid of [[], [next], [start, start], [...route, ...route, start],
    [start, { ...next, expected: 'ok' }], [{ ...start, manual: { status: 'pass' as const, detail: 'done' } }]])
    expect(validSiteRoute(invalid)).toBe(false);
  for (const name of ['../menu.html', 'menu//x.html', 'demo/a.js', '/x.html', 'file:///site.html', 'https://x/site.html',
    'x%2Fname.html', 'a?b.html', 'a#b.html', 'a\\b.html', 'private-key.html', '.git/example.html', 'nul.html'])
    expect(validSiteRoute([start, page(name)])).toBe(false);
});

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', [...gitOptions, '-c', 'core.autocrlf=false', '-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', ...args], { cwd, windowsHide: true, timeout: 15000, encoding: 'utf8',
    env: { ...gitEnvironment(), GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }).trim();
}

function fixture() {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'bl-site-check-'));
  const repo = join(root, 'site'), store = new StudioStore(join(root, 'device.sqlite'));
  onTestFinished(() => {
    vi.restoreAllMocks();
    store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 5 });
  });
  mkdirSync(repo);
  git(repo, 'init', '-q', '--template=', '--initial-branch=main');
  writeFileSync(join(repo, start.target), '<h1>Original</h1>');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'Initial');
  const scope = { projectId: store.createProject({ name: 'Cafe', path: repo }).id };
  const { id: cardId } = store.createCard({ ...scope, title: 'Menu', columnId: store.snapshot(scope.projectId).columns[0]!.id });
  const { path } = ensureCardWorktree(store, cardId);
  const session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: path });
  const html = '<h1>Cafe</h1><a href="menu/index.html">Menu</a>';
  mkdirSync(join(path, 'menu'));
  writeFileSync(join(path, start.target), html);
  writeFileSync(join(path, next.target), '<p>Tea</p>');
  writeFileSync(join(path, 'unused.js'), 'throw Error()');
  writeFileSync(join(path, 'favicon.ico'), 'not part of the static capture');
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'Offer a menu');
  store.finishSession(session.id, 'exited', 0);
  enqueueIntegration(store, cardId);
  prepareIntegration(store, cardId);
  attestIntegrationReview(store, { cardId, confirm: true });
  return { store, scope, repo, cardId, html };
}

const image = (): Extract<JointProjectFrame, { kind: 'image' }> => ({
  kind: 'image', image: 'private pixels', width: 400, height: 600, clipped: false, incomplete: false,
  links: [{ page: next.target, x: 10, y: 10, width: 30, height: 20 }],
  linkCheck: { present: [next.target], missing: [], limited: false }
});

it.each([
  ['missing link', { ...image(), links: [], linkCheck: { missing: [], present: [], limited: false } }, 'fail'],
  ['missing target', { ...image(), links: [], linkCheck: { missing: [next.target], present: [], limited: false } }, 'fail'],
  ['script-only content', { kind: 'script-shell' }, 'untested'],
  ['clipped page', { ...image(), clipped: true }, 'untested'],
  ['unbounded links', { ...image(), linkCheck: { missing: [], present: [], limited: true } }, 'untested'],
  ['unconfirmed link location', { ...image(), links: [] }, 'untested'],
] satisfies [string, JointProjectFrame, string][])('does not continue the route on mobile with %s', async (_title, problem, status) => {
  const capture = vi.fn(async (_page: string, viewport: 'mobile' | 'desktop'): Promise<JointProjectFrame> =>
    viewport === 'mobile' ? problem : image());
  const broken = await traceSite(route.map(step => step.target), capture);
  expect(broken.map(r => r.status)).toEqual([status, 'untested']);
  expect(broken[0]!.detail).toContain('Mobil');
  expect(capture).toHaveBeenCalledTimes(2);
});

it('binds both widths to the approved commit and discards measurements on pause or branch switch', async () => {
  const { store, scope, repo, cardId, html } = fixture();
  const checks = createSiteChecks(store), signal = new AbortController().signal;
  expect(await checks.targets(scope, signal)).toEqual([]);
  expect(approveIntegration(store, { cardId, confirm: true, withoutTest: true }).state).toBe('integrated');
  const head = git(repo, 'rev-parse', 'HEAD');
  const targets = await checks.targets(scope, signal);
  expect(targets).toEqual([{ kind: 'site', id: expect.stringMatching(/^[a-f0-9]{64}$/), name: 'Statische Website · ' + head.slice(0, 12) }]);
  const target = targets[0]!;
  expect(await checks.targets({ ...scope, workspaceId: 'team' }, signal)).toEqual([]);
  const teamBinding = { ...scope, binding: 'team' };
  expect(await checks.targets(teamBinding, signal)).toEqual([]);
  writeFileSync(join(repo, start.target), 'private local changes');
  writeFileSync(join(repo, 'extra.html'), 'uncommitted');
  const frames = vi.spyOn(capture, 'captureJointPage').mockResolvedValue(image());
  const run = () => checks.run(scope, target, route, signal);
  const results = await run();
  expect(results.map(r => r.status)).toEqual(['pass', 'pass']);
  expect(JSON.stringify(results)).not.toContain('private');
  expect(frames.mock.calls.map(([, p, width]) => [p, width])).toEqual([
    [start.target, 'desktop'], [start.target, 'mobile'], [next.target, 'desktop'], [next.target, 'mobile']
  ]);
  const files = frames.mock.calls[0]![0];
  expect([...files.keys()].sort()).toEqual([start.target, next.target]);
  expect(files.get(start.target)?.bytes.toString()).toBe(html);

  frames.mockClear().mockImplementationOnce(async () => {
    setProjectRunPause(store, { ...scope, paused: true });
    return image();
  });
  expect((await run()).map(r => r.status)).toEqual(['untested', 'untested']);
  expect(frames).toHaveBeenCalledTimes(1);
  setProjectRunPause(store, { ...scope, paused: false });
  frames.mockClear().mockImplementationOnce(async () => {
    git(repo, 'switch', '-qc', 'unrelated');
    return image();
  });
  expect((await run()).map(r => r.status)).toEqual(['untested', 'untested']);
  expect(await checks.targets(scope, signal)).toEqual([]);
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
}, 60000);
