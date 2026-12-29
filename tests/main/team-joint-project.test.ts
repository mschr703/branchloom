import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamJointService } from '../../src/main/team-joint-service';
import { jointDigest, jointFiles, jointHash } from '../../src/main/team-joint-files';
import { jointMessage } from '../../src/shared/team-joint-messages';
import type { JointReceipt } from '../../src/main/team-joint-checkout';
import type { JointOverview } from '../../src/shared/team-joint-result';
import { JointProjectSnapshot } from '../../src/main/team-joint-project';
import * as capture from '../../src/main/team-joint-project-capture';
import { projectDiff, projectDiffBudget } from '../../src/main/team-joint-project-diff';
import { hasJointTextChange } from '../../src/shared/team-joint-project';

const empty = process.platform === 'win32' ? 'NUL' : '/dev/null';
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.hooksPath=' + empty, '-c', 'core.autocrlf=false',
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd, windowsHide: true, timeout: 15_000, encoding: 'utf8',
    env: { ...env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
      GIT_ATTR_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

function fixture() {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'bl-joint-project-'));
  const db = new Database(':memory:');
  onTestFinished(() => { db.close(); vi.restoreAllMocks(); rmSync(root, { force: true, recursive: true, maxRetries: 5 }); });
  const checkout = join(root, 'owner'), home = join(root, 'profile');
  mkdirSync(checkout); mkdirSync(home);
  git(checkout, 'init', '-q', '--template=', '--initial-branch=main', '--object-format=sha1');
  const sensitive = 'token' + ' = "synthetic-old-value"';
  writeFileSync(join(checkout, 'index.html'), '<h1>Shop</h1>\n<p>old</p>\n');
  writeFileSync(join(checkout, 'retired.html'), '<p>Sale</p>\r\n');
  writeFileSync(join(checkout, 'old.txt'), sensitive);
  writeFileSync(join(checkout, 'other.html'), sensitive);
  writeFileSync(join(checkout, 'style.css'), 'body { color: green }');
  writeFileSync(join(checkout, 'server.js'), 'throw Error()');
  writeFileSync(join(checkout, 'invalid.png'), 'Not a picture');
  git(checkout, 'add', '.'); git(checkout, 'commit', '-qm', 'Initial', '--no-gpg-sign');
  const baseCommit = git(checkout, 'rev-parse', 'HEAD');
  writeFileSync(join(checkout, 'index.html'), 'uncommitted owner file');
  writeFileSync(join(checkout, 'local.html'), 'private local file');
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID(), groupId: randomUUID(), revision: 1 };
  const file = (path: string, text: string) => ({ path, data: Buffer.from(text).toString('base64') });
  const contributions = [
    { runId: randomUUID(), files: jointFiles([file('index.html', '<h1>Shop</h1>\n<p>new</p>\n'), { path: 'retired.html', data: null }]) },
    { runId: randomUUID(), files: jointFiles([file('items.html', '<p>Seven</p>'), file('old.txt', 'replaced')]) },
  ];
  const parts = contributions.map(({ runId, files }) => {
    const actorId = randomUUID(), cardId = randomUUID();
    return { runId, cardId, actorId, generation: 1, canShare: true, fileCount: files.length,
      digest: jointDigest(scope, baseCommit, cardId, runId, actorId, files), sharedAt: new Date().toISOString() };
  });
  const selection = jointHash([scope, baseCommit, parts.map(p => p.runId)]);
  const fingerprint = jointHash([selection, parts.map(p => [p.generation, p.digest])]);
  const overview: JointOverview = { ...scope, selection, owner: true, baseCommit, parts, fingerprint };
  let live = overview;
  const actor = { memberId: scope.memberId, fingerprint: jointHash([scope.memberId]) };
  const remote = {
    workspace: vi.fn(async () => ({ member: { role: 'owner', id: scope.memberId }, projects: [{ id: scope.projectId }] })),
    checkoutSession: vi.fn(async () => actor),
    jointResult: vi.fn(async (_scope: unknown, { action }: { action: string }) =>
      action === 'collect' ? { overview: live, contributions } : live),
  };
  const open = vi.fn(async () => '');
  const service = () => new TeamJointService(db, remote as unknown as ConstructorParameters<typeof TeamJointService>[1],
    { deviceId: () => 'synthetic', checkout: () => checkout }, root, home, open);
  const input = { ...scope, fingerprint, confirmed: true as const };
  const withdraw = () => { live = { ...overview, fingerprint: null,
    parts: parts.map(p => ({ ...p, digest: null, sharedAt: null, generation: 2 })) }; };
  return { service, input, db, home, remote, checkout, open, withdraw, sensitive };
}

it('records distinct manual and static checks only on the confirmed combined checkout, reopens and rejects withdrawal', async () => {
  const f = fixture();
  const service = f.service();
  const built = await service.build(f.input);
  const target = { ...f.input, commit: built.commit };
  const page = vi.spyOn(capture, 'captureJointPage').mockImplementation(async (_files, path, viewport) => {
    const visible = path === 'index.html' && viewport === 'desktop';
    return { kind: 'image', image: 'pixels', width: 1280, height: 800, incomplete: false, clipped: false,
      links: visible ? [{ page: 'items.html', x: 0, y: 0, width: 100, height: 20 }] : [],
      linkCheck: { limited: false, present: visible ? ['items.html'] : [], missing: [] } };
  });
  const list = { ...target, action: 'list' as const };
  expect(await service.check(list)).toMatchObject({ pages: ['index.html', 'items.html', 'retired.html'], history: [] });
  const manual = { ...target, action: 'manual' as const, witnessed: true as const,
    steps: [{ expected: 'Der Shop zeigt den neuen Bestand', observed: 'Der alte Bestand blieb sichtbar', state: 'failed' as const }] };
  await expect(service.check({ ...manual, witnessed: false } as unknown as typeof manual)).rejects.toThrow(jointMessage.checkInput);
  await expect(service.check({ ...manual, steps: [{ ...manual.steps[0]!, observed: 'passwort=synthetic' }] }))
    .rejects.toThrow(jointMessage.checkInput);
  await expect(service.check({ ...manual, steps: [{ ...manual.steps[0]!, state: 'open' }] })).rejects.toThrow(jointMessage.checkInput);
  const saved = await service.check(manual);
  expect(saved.history).toMatchObject([{ source: 'manual', steps: manual.steps, commit: built.commit,
    baseCommit: built.baseCommit, contributions: built.contributions }]);
  const probe = { ...target, action: 'route' as const, pages: ['index.html', 'items.html'] };
  for (const path of ['local.html', 'other.html', '../owner/index.html', 'https://example.invalid']) {
    await expect(service.check({ ...probe, pages: ['index.html', path] })).rejects.toThrow(jointMessage.checkInput);
  }
  expect(page).not.toHaveBeenCalled();
  const checked = await service.check(probe);
  expect(checked.history).toMatchObject([
    { source: 'route', pages: probe.pages, desktop: ['visible', 'visible'], mobile: ['missing-link', 'skipped'] },
    { source: 'manual', id: saved.history[0]!.id },
  ]);
  expect(JSON.stringify(checked.history)).not.toContain('pixels');
  expect(f.open).not.toHaveBeenCalled();
  expect(await f.service().check(list)).toEqual(checked);
  page.mockImplementationOnce(async () => { f.withdraw(); return { kind: 'failed' }; });
  await expect(service.check(probe)).rejects.toThrow();
  expect(f.db.prepare('SELECT count(*) FROM local_joint_checks').pluck().get()).toBe(2);
  await expect(service.check(list)).rejects.toThrow();
}, 120_000);

it('compares only a confirmed owner copy with its Git base, even after reopening, without collecting again', async () => {
  const f = fixture();
  const built = await f.service().build(f.input);
  const service = f.service();
  const request = { ...f.input, commit: built.commit };
  const folder = join(f.home, 'joint-previews', readdirSync(join(f.home, 'joint-previews'))[0]!);
  // Only the fresh checkout runs Git. Reopening must not parse this configuration.
  writeFileSync(join(folder, '.git', 'config'), 'broken config [');
  f.remote.jointResult.mockClear();
  const captures = vi.spyOn(capture, 'captureJointPage').mockResolvedValue({ kind: 'failed' });
  const preview = await service.projectPreview(request);
  expect(preview).toMatchObject({ commit: built.commit, fingerprint: request.fingerprint, baseCommit: built.baseCommit,
    pages: ['index.html', 'items.html', 'retired.html'], page: 'index.html', viewport: 'desktop' });
  expect(captures).toHaveBeenCalledTimes(2);
  const current = captures.mock.calls[0]![0], base = captures.mock.calls[1]![0];
  expect([...current.keys()].sort()).toEqual(['index.html', 'items.html', 'style.css']);
  expect([...base.keys()].sort()).toEqual(['index.html', 'retired.html', 'style.css']);
  expect(current.get('index.html')?.bytes.toString()).toBe('<h1>Shop</h1>\n<p>new</p>\n');
  expect(base.get('index.html')?.bytes.toString()).toBe('<h1>Shop</h1>\n<p>old</p>\n');
  expect(base.get('retired.html')?.bytes.toString()).toBe('<p>Sale</p>\r\n');
  expect(preview.changes[0]).toMatchObject({ change: 'modified', cardId: built.contributions[0]!.cardId, lines: [
    { oldLine: 1, newLine: 1, kind: 'context', text: '<h1>Shop</h1>' },
    { oldLine: 2, newLine: null, kind: 'removed', text: '<p>old</p>' },
    { oldLine: null, newLine: 2, kind: 'added', text: '<p>new</p>' },
  ] });
  expect(preview.changes[1]).toMatchObject({ change: 'deleted', lines: [{ kind: 'removed' }] });
  expect(preview.changes[2]).toMatchObject({ change: 'added', lines: [{ kind: 'added' }] });
  expect(preview.changes[3]).toMatchObject({ state: 'unavailable', lines: [] });
  expect(JSON.stringify(preview)).not.toContain(f.sensitive);
  const row = f.db.prepare('SELECT receipt FROM local_joint_previews').get() as { receipt: string };
  expect(row.receipt).not.toContain('Shop');
  expect(row.receipt).not.toContain(f.sensitive);
  const receipt = JSON.parse(row.receipt) as JointReceipt;
  const cache = join(folder, '.git', 'branchloom-before');
  expect(readdirSync(cache)).toHaveLength(2);
  writeFileSync(join(cache, new Map(receipt.comparison!.before).get('index.html')!), 'tampered snapshot');
  const edited = await service.projectPreview({ ...request, viewport: 'mobile', page: 'index.html' });
  expect(edited.base.kind).toBe('unavailable');
  expect(edited.changes[0]?.state).toBe('unavailable');
  expect(JSON.stringify(edited)).not.toContain('tampered');
  expect(captures.mock.calls.at(-1)?.[2]).toBe('mobile');
  delete receipt.comparison;
  f.db.prepare('UPDATE local_joint_previews SET receipt = ?').run(JSON.stringify(receipt));
  const legacy = await service.projectPreview(request);
  expect(legacy.base.kind).toBe('legacy');
  expect(legacy.changes.every(c => c.state === 'legacy')).toBe(true);
  expect(f.open).not.toHaveBeenCalled();
  expect(f.remote.jointResult.mock.calls.every(([, action]) => action.action === 'verify')).toBe(true);
  expect(readFileSync(join(f.checkout, 'index.html'), 'utf8')).toBe('uncommitted owner file');
});

it('does not render unselected files or return captures after withdrawal, role loss or a change to the checked tree', async () => {
  const f = fixture(), service = f.service();
  const built = await service.build(f.input);
  const request = { ...f.input, commit: built.commit };
  const capturePage = vi.spyOn(capture, 'captureJointPage').mockResolvedValue({ kind: 'failed' });
  for (const page of ['../other.html', '/other.html', 'https://other.invalid/', '.git/config', 'other.html', 'local.html', 'server.js'])
    await expect(service.projectPreview({ ...request, page })).rejects.toThrow();
  await expect(service.projectPreview({ ...request, commit: built.baseCommit })).rejects.toThrow();
  await expect(service.projectPreview({ ...request, memberId: randomUUID() })).rejects.toThrow();
  await expect(service.projectPreview({ ...request, confirmed: false as true })).rejects.toThrow();
  f.remote.workspace.mockResolvedValueOnce({ member: { role: 'developer', id: request.memberId }, projects: [{ id: request.projectId }] });
  await expect(service.projectPreview(request)).rejects.toThrow();
  expect(capturePage).not.toHaveBeenCalled();
  const file = join(f.home, 'joint-previews', readdirSync(join(f.home, 'joint-previews'))[0]!, 'items.html');
  const original = readFileSync(file);
  capturePage.mockImplementationOnce(async () => { writeFileSync(file, 'changed'); return { kind: 'failed' }; });
  await expect(service.projectPreview(request)).rejects.toThrow(jointMessage.modified);
  writeFileSync(file, original);
  capturePage.mockImplementationOnce(async () => { f.withdraw(); return { kind: 'failed' }; });
  await expect(service.projectPreview(request)).rejects.toThrow(jointMessage.setup);
  capturePage.mockClear();
  await expect(service.projectPreview(request)).rejects.toThrow(jointMessage.setup);
  expect(capturePage).not.toHaveBeenCalled();
});

it('offers a bounded plain-text diff without a website or a script entry point', async () => {
  const fixture = { fingerprint: 'b'.repeat(64), commit: 'a'.repeat(40), baseCommit: 'c'.repeat(40),
    contributions: [{ cardId: randomUUID(), runId: randomUUID(), commit: 'e'.repeat(40) }],
    comparison: { before: [['main.js', null]] as [string, null][], unchanged: [], limited: false }, directory: '', builtAt: '', checkoutHash: '',
    paths: [['main.js']] };
  const snapshot = new JointProjectSnapshot(fixture);
  snapshot.collect('main.js', Buffer.from('throw Error()\n'.repeat(2_000)));
  const view = await snapshot.preview('', { ...fixture, projectId: '', memberId: '', workspaceId: '', revision: 1, groupId: '', confirmed: true });
  expect(view).toMatchObject({ pages: [], page: null, current: { kind: 'missing' }, base: { kind: 'missing' } });
  expect(view.changes[0]?.lines).toHaveLength(400);
  expect(view.changes[0]?.state).toBe('truncated');
});

it('requires a complete visible text change for a comparison note', () => {
  const diff = (before: Buffer | null | undefined, after: Buffer | null, legacy = false) =>
    projectDiff('Stock.luau', 'a', before, after, projectDiffBudget(), legacy);
  const source = Buffer.from('return 7\n');
  expect(hasJointTextChange(diff(null, source))).toBe(true);
  expect(hasJointTextChange(diff(source, null))).toBe(true);
  expect(hasJointTextChange(diff(source, source))).toBe(false);
  expect(hasJointTextChange(diff(null, Buffer.alloc(0)))).toBe(false);
  expect(hasJointTextChange(diff(null, Buffer.from('return 7\n'.repeat(401))))).toBe(false);
  expect(hasJointTextChange(diff(undefined, source, true))).toBe(false);
  expect(() => jointFiles([{ path: 'Stock.luau', data: Buffer.from([0, 255]).toString('base64') }])).toThrow();
  expect(hasJointTextChange(diff(undefined, source))).toBe(false);
});

it('aligns separated edits, final newline and CRLF, and limits oversized lines', () => {
  const diff = (from: string, to: string) => projectDiff('page.html', 'a', Buffer.from(from), Buffer.from(to), projectDiffBudget(), false);
  expect(diff('a\nb\nc\n', 'x\nb\ny\n').lines.map(l => [l.kind, l.text])).toEqual([
    ['removed', 'a'], ['added', 'x'], ['context', 'b'], ['removed', 'c'], ['added', 'y'],
  ]);
  expect(diff('a\r\n', 'a').lines.map(l => l.text)).toEqual(['a␍', 'a  ⟨ohne Zeilenumbruch⟩']);
  expect(diff('old', 'x'.repeat(90_000)).state).toBe('truncated');
});

function inspectLinks(hrefs: string[]) {
  const strings: string[] = [];
  const key = (value: string) => strings.push(value) - 1;
  const nodes = { nodeName: [] as number[], attributes: [] as number[][], parentIndex: [] as number[] };
  const layout = { nodeIndex: [] as number[], bounds: [] as number[][], text: [] as number[], styles: [] as number[][] };
  const style = ['visible', 'auto', '1', 'visible', 'none', 'auto', 'none', 'none', 'visible', 'visible',
    'rgb(0, 0, 0)', '14px'].map(key);
  for (const href of hrefs) {
    const node = nodes.nodeName.length;
    nodes.nodeName.push(key('A'), key('#text'));
    nodes.attributes.push([key('href'), key(href)], []);
    nodes.parentIndex.push(-1, node);
    layout.nodeIndex.push(node, node + 1);
    layout.bounds.push([5, 12, 100, 20], [5, 12, 100, 20]);
    layout.styles.push(style, style);
    layout.text.push(-1, key('Visible'));
  }
  const files = new Map(['docs/current.html', 'docs/item one.html', 'index.html'].map(path =>
    [path, { mime: 'text/html', bytes: Buffer.alloc(0) }]));
  const check = { present: [], missing: [], limited: false };
  const links = capture.localPageLinks({ strings, documents: [{ nodes, layout }] },
    'https://fixture.invalid/docs/current.html', files, 1280, 800, check);
  return { ...check, buttons: links.map(link => link.page) };
}

it('resolves against the selected page, deduplicates targets and keeps only existing destinations clickable', () => {
  expect(inspectLinks(['item%20one.html', './item one.html', '/', 'current.html', 'lost.htm', './lost.htm', 'other/']))
    .toEqual({ present: ['docs/item one.html', 'index.html', 'docs/current.html'], missing: ['docs/lost.htm'],
      limited: false, buttons: ['docs/item one.html', 'docs/item one.html', 'index.html'] });
});

it('rejects unsafe literal references before URL normalization for the report and the clickable areas alike', () => {
  expect(inspectLinks(['//fixture.invalid/index.html', 'https://fixture.invalid/index.html',
    'https://elsewhere.invalid/index.html', 'https://example:example@fixture.invalid/index.html',
    'file:///index.html', 'javascript:void(0)', '/index.html?', '/index.html#', 'item%20one.html?x=1',
    'item%20one.html#section', 'a%23b.html', 'a%3Fb.html', 'a%2540b.html', 'a%2fb.html', '%2e%2e/index.html',
    '../../index.html', 'a/../lost.html', '\\index.html', '/.git/index.html', 'users/other.html', 'credentials.html',
    'secret.html', 'token.html', 'BLC1.' + 'K'.repeat(20) + '.html', 'api-key.html', 'bad%XX.html', 'item-:id.html',
    '{{path}}.html', 'asset.svg', 'file.zip', 'a'.repeat(300) + '.html']))
    .toEqual({ present: [], missing: [], limited: false, buttons: [] });
});

it('bounds checked links independently of the existing navigation limit', () => {
  const paths = Array.from({ length: 64 }, (_, i) => 'lost-' + i + '.html');
  expect(inspectLinks(paths).limited).toBe(false);
  expect(inspectLinks([...paths, 'later.htm', '/index.html'])).toEqual({
    present: [], missing: paths.map(path => 'docs/' + path), limited: true, buttons: ['index.html'],
  });
  expect(inspectLinks(Array(70).fill('/index.html')).buttons).toHaveLength(64);
});
