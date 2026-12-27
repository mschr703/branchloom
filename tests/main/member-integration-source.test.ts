import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamMemberTransferStore } from '../../src/main/team-member-transfer-store';
import { importTeamMemberResultForReview } from '../../src/main/team-member-review-import';
import { advanceAutomaticIntegrations, approveIntegration, enqueueMemberIntegration,
  integrationQueue, prepareIntegration, reconcileIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { memberIntegrationSource } from '../../src/main/member-integration-source';
import { attestIntegrationReview, integrationEvidence, previewIntegrationTestScript, runIntegrationTest,
  setIntegrationTestScript } from '../../src/main/integration-evidence';
import { openWork } from './open-work';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

function commit(cwd: string, message: string): string {
  git(cwd, 'add', '-A');
  git(cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', message);
  return git(cwd, 'rev-parse', 'HEAD');
}

function fixture(options: { attributes?: string; ignoredFeature?: boolean; reviewDependencies?: boolean;
  rogueNpm?: boolean; scripts?: { host: Record<string, string>; member: Record<string, string> } } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-integration-'));
  roots.push(root);
  const host = join(root, 'host');
  const member = join(root, 'member');
  const appData = join(root, 'app-data');
  mkdirSync(host); mkdirSync(appData);
  git(host, 'init', '-q');
  writeFileSync(join(host, 'package.json'), JSON.stringify({ name: 'synthetic-review', version: '1.0.0',
    scripts: { 'test:review': options.reviewDependencies
      ? `node -e "const fs=require('node:fs'), path='node_modules/sentinel.txt'; if(fs.readFileSync(path,'utf8')!=='review') process.exit(1); fs.writeFileSync(path,'tested'); if(fs.readFileSync(path,'utf8')!=='tested') process.exit(2)"`
      : 'node -e "process.exit(0)"' },
    ...(options.reviewDependencies ? { dependencies: { 'fixture-package': '1.0.0' } } : {}) }));
  if (options.reviewDependencies) {
    writeFileSync(join(host, '.gitignore'), 'node_modules/\n');
    writeFileSync(join(host, 'package-lock.json'), JSON.stringify({ name: 'synthetic-review', version: '1.0.0',
      lockfileVersion: 3, packages: { '': { name: 'synthetic-review', version: '1.0.0',
        dependencies: { 'fixture-package': '1.0.0' } },
      'node_modules/fixture-package': { version: '1.0.0', resolved: 'https://example.invalid/fixture.tgz',
        integrity: 'sha512-synthetic' } } }));
  }
  const packageJson = (scripts: Record<string, string>) => JSON.stringify({ name: 'synthetic-review', version: '1.0.0', scripts });
  if (options.scripts) writeFileSync(join(host, 'package.json'), packageJson(options.scripts.host));
  writeFileSync(join(host, 'base.txt'), 'base\n');
  if (options.attributes) writeFileSync(join(host, '.gitattributes'), options.attributes);
  if (options.ignoredFeature) writeFileSync(join(host, '.gitignore'),
    options.reviewDependencies ? 'node_modules/\nfeature.txt\n' : 'feature.txt\n');
  const baseCommit = commit(host, 'base');
  git(root, 'clone', '-q', host, member);
  const store = new StudioStore(join(appData, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic team project', path: host });
  const card = store.createCard({ projectId: project.id,
    columnId: store.snapshot(project.id).columns[0]!.id, title: 'Review member result' });
  const runId = randomUUID();
  const transferId = randomUUID();
  const branch = `branchloom/member-${runId}`;
  git(member, 'checkout', '-q', '-b', branch);
  writeFileSync(join(member, 'feature.txt'), 'member result\n');
  const newScripts = JSON.stringify(options.scripts?.member) !== JSON.stringify(options.scripts?.host);
  if (newScripts) writeFileSync(join(member, 'package.json'), packageJson(options.scripts!.member));
  if (options.rogueNpm) writeFileSync(join(member, 'npm.cmd'),
    `@echo off\r\necho rogue>"${join(root, 'rogue-marker.txt')}"\r\nexit /b 23\r\n`);
  if (options.ignoredFeature) git(member, 'add', '-f', 'feature.txt');
  const headCommit = commit(member, 'member feature');
  const bundlePath = join(root, 'result.bundle');
  git(member, 'bundle', 'create', bundlePath, `refs/heads/${branch}`, `^${baseCommit}`);
  const bundle = readFileSync(bundlePath);
  const transferStore = new TeamMemberTransferStore(store.db, appData);
  const receipt = transferStore.receive({ protocolVersion: 1, transferId,
    workspaceId: randomUUID(), projectId: project.id, cardId: card.id, runId,
    memberId: randomUUID(), deviceId: randomUUID(), baseCommit, headCommit,
    bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex'),
    changedPaths: ['feature.txt', ...(options.rogueNpm ? ['npm.cmd'] : []), ...(newScripts ? ['package.json'] : [])],
    createdAt: new Date().toISOString() }, bundle);
  const imported = importTeamMemberResultForReview({ transferStore, transferId,
    hostCheckoutPath: host, appDataDirectory: appData });
  return { root, host, member, appData, store, project, card, runId, transferId, baseCommit,
    headCommit, receipt, imported, transferStore };
}

it('re-queues an identical member transfer after its integrated commit is lost from the target', () => {
  const f = fixture();
  try {
    const old = enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    f.store.db.prepare(`UPDATE integration_items SET state = 'integrated',
      integrated_head = ?, approval_mode = 'manual' WHERE id = ?`).run(f.headCommit, old.id);
    git(f.host, 'fetch', f.member, 'HEAD');
    git(f.host, 'merge', '--ff-only', f.headCommit);
    expect(() => enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId }))
      .toThrow('advanced or diverged');
    expect(f.store.db.prepare('SELECT count(*) AS n FROM integration_result_history').get()).toEqual({ n: 0 });
    git(f.host, 'reset', '--hard', f.baseCommit);
    const next = enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    expect(next).toMatchObject({ state: 'queued', transferId: f.transferId, sourceHead: f.headCommit,
      targetHead: f.baseCommit });
    expect(next.id).not.toBe(old.id);
    const archived = f.store.db.prepare('SELECT snapshot_json FROM integration_result_history WHERE item_id = ?')
      .get(old.id) as { snapshot_json: string };
    expect(JSON.parse(archived.snapshot_json).item).toMatchObject({
      id: old.id, sourceHead: f.headCommit, targetHead: f.baseCommit, state: 'integrated',
    });
  } finally { f.store.close(); }
}, 240_000);

it('requires exact review and explicit passing npm test before a member fast-forward', async () => {
  const f = fixture({ attributes: '* text=auto\n' });
  try {
    const queued = enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    expect(queued).toMatchObject({ sourceKind: 'member-transfer', transferId: f.transferId,
      state: 'queued', sourceHead: f.headCommit });
    const ready = prepareIntegration(f.store, f.card.id);
    const expectedMember = { transferId: f.transferId, previewToken: ready.previewToken!,
      sourceHead: f.headCommit };
    expect(ready.state).toBe('ready');
    expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
    expect(() => attestIntegrationReview(f.store, { cardId: f.card.id, confirm: true,
      expectedMember: { ...expectedMember, previewToken: 'stale' } })).toThrow('member result changed');
    expect(() => approveIntegration(f.store, { cardId: f.card.id, confirm: true,
      expectedMember: { ...expectedMember, transferId: randomUUID() } })).toThrow('member result changed');
    expect(() => approveIntegration(f.store, { cardId: f.card.id, confirm: true, expectedMember })).toThrow('Review');
    attestIntegrationReview(f.store, { cardId: f.card.id, confirm: true, expectedMember });
    expect(() => approveIntegration(f.store, { cardId: f.card.id, confirm: true, expectedMember })).toThrow('Configure');
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'test:review' });
    const script = previewIntegrationTestScript(f.store, f.card.id);
    expect(script).toMatchObject({ scriptName: 'test:review', transferId: f.transferId,
      sourceHead: f.headCommit, targetHead: f.baseCommit });
    await expect(runIntegrationTest(f.store, f.card.id, undefined, undefined, undefined, expectedMember)).rejects.toThrow('Preview');
    await expect(runIntegrationTest(f.store, f.card.id, undefined, script.scriptHash, undefined,
      { ...expectedMember, sourceHead: f.baseCommit })).rejects.toThrow('member result changed');
    const test = await runIntegrationTest(f.store, f.card.id, undefined, script.scriptHash, undefined, expectedMember);
    expect(test).toMatchObject({ state: 'passed', current: true });
    f.store.db.prepare('UPDATE integration_reviews SET transfer_id = ? WHERE item_id = ?')
      .run(randomUUID(), ready.id);
    expect(() => approveIntegration(f.store, { cardId: f.card.id, confirm: true, expectedMember })).toThrow('Review');
    f.store.db.prepare('UPDATE integration_reviews SET transfer_id = ? WHERE item_id = ?')
      .run(f.transferId, ready.id);
    f.store.db.prepare('UPDATE integration_test_runs SET manifest_sha256 = ? WHERE item_id = ?')
      .run('0'.repeat(64), ready.id);
    expect(() => approveIntegration(f.store, { cardId: f.card.id, confirm: true, expectedMember })).toThrow('configured test');
    f.store.db.prepare('UPDATE integration_test_runs SET manifest_sha256 = ? WHERE item_id = ?')
      .run(ready.manifestSha256, ready.id);
    setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
    expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
    expect(git(f.host, 'rev-parse', 'HEAD')).toBe(f.baseCommit);
    expect(approveIntegration(f.store, { cardId: f.card.id, confirm: true, expectedMember })).toMatchObject({
      state: 'integrated', sourceKind: 'member-transfer', integratedHead: f.headCommit,
      approvalMode: 'manual' });
    expect(git(f.host, 'rev-parse', 'HEAD')).toBe(f.headCommit);
    expect(readFileSync(join(f.host, 'feature.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('member result\n');
    expect(integrationQueue(f.store, f.project.id)[0]?.transferId).toBe(f.transferId);
  } finally { f.store.close(); }
}, 240_000);

describe('a member result in a project without a test', () => {
  const placeholder = 'echo "Error: no test specified" && exit 1', test = 'node -e "process.exit(0)"';
  /** The result is looked at, and only the test is missing. */
  function reviewed(host: Record<string, string>, member = host) {
    const f = fixture({ scripts: { host, member } });
    enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    const ready = prepareIntegration(f.store, f.card.id);
    const input = { cardId: f.card.id, confirm: true as const, expectedMember: { transferId: f.transferId, previewToken: ready.previewToken!, sourceHead: f.headCommit } };
    // The window goes on with this answer and does not ask again.
    const seen = attestIntegrationReview(f.store, input).untested;
    return { ...f, input, seen };
  }

  it.each([['no script', {}, false], ['the note of npm init', { test: placeholder }, false], ['only other scripts', { build: test }, true]])(
    'is adopted with %s after a confirmation of its own', (_name, scripts, others) => {
      const f = reviewed(scripts as Record<string, string>);
      try {
        expect(integrationEvidence(f.store, f.card.id).untested).toEqual({ script: null, others });
        expect(f.seen).toEqual({ script: null, others });
        expect(() => approveIntegration(f.store, f.input)).toThrow('Configure and pass');
        expect(() => approveIntegration(f.store, { ...f.input, withoutTest: true, expectedMember: { ...f.input.expectedMember, previewToken: 'stale' } })).toThrow('member result changed');
        expect(git(f.host, 'rev-parse', 'HEAD')).toBe(f.baseCommit);
        expect(approveIntegration(f.store, { ...f.input, withoutTest: true })).toMatchObject({ state: 'integrated', approvalMode: 'manual' });
        expect(git(f.host, 'rev-parse', 'HEAD')).toBe(f.headCommit);
      } finally { f.store.close(); }
    }, 240_000);

  it.each([['the project has one', { test }, { test }], ['the member took it away', { test }, {}], ['the member brings one', {}, { test }]])(
    'needs its test when %s', (_name, host, member) => {
      const f = reviewed(host as Record<string, string>, member as Record<string, string>);
      try {
        expect(integrationEvidence(f.store, f.card.id).untested).toMatchObject({ script: 'test' });
        expect(() => approveIntegration(f.store, { ...f.input, withoutTest: true })).toThrow('Configure and pass');
        // A chosen test counts even more. Nobody ran it yet.
        setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'test' });
        expect(() => approveIntegration(f.store, { ...f.input, withoutTest: true })).toThrow('Run the configured test');
        expect(git(f.host, 'rev-parse', 'HEAD')).toBe(f.baseCommit);
      } finally { f.store.close(); }
    }, 240_000);
});

it('tests in a disposable copy of review dependencies and leaves both original module trees untouched', async () => {
  const f = fixture({ reviewDependencies: true });
  try {
    const hostModules = join(f.host, 'node_modules');
    mkdirSync(hostModules);
    writeFileSync(join(hostModules, 'sentinel.txt'), 'host');
    enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    const ready = prepareIntegration(f.store, f.card.id);
    const expectedMember = { transferId: f.transferId, previewToken: ready.previewToken!,
      sourceHead: f.headCommit };
    attestIntegrationReview(f.store, { cardId: f.card.id, confirm: true, expectedMember });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'test:review' });
    const script = previewIntegrationTestScript(f.store, f.card.id);
    await expect(runIntegrationTest(f.store, f.card.id, undefined, script.scriptHash, undefined, expectedMember))
      .rejects.toThrow('Install the reviewed npm dependencies');
    const reviewModules = join(f.imported.reviewPath, 'node_modules');
    mkdirSync(reviewModules);
    writeFileSync(join(reviewModules, 'sentinel.txt'), 'review');
    writeFileSync(join(reviewModules, '.package-lock.json'), JSON.stringify({ packages: {
      'node_modules/fixture-package': { version: '1.0.0',
        resolved: 'https://example.invalid/fixture.tgz', integrity: 'sha512-synthetic' },
    } }));
    const result = await runIntegrationTest(f.store, f.card.id, undefined, script.scriptHash, undefined, expectedMember);
    expect(result.state, result.outputTail).toBe('passed');
    expect(result.current).toBe(true);
    expect(readFileSync(join(hostModules, 'sentinel.txt'), 'utf8')).toBe('host');
    expect(readFileSync(join(reviewModules, 'sentinel.txt'), 'utf8')).toBe('review');
  } finally { f.store.close(); }
});

it('uses npm from an absolute PATH entry instead of a member-controlled npm.cmd', async () => {
  const f = fixture({ rogueNpm: true });
  try {
    enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    const ready = prepareIntegration(f.store, f.card.id);
    const expectedMember = { transferId: f.transferId, previewToken: ready.previewToken!,
      sourceHead: f.headCommit };
    attestIntegrationReview(f.store, { cardId: f.card.id, confirm: true, expectedMember });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'test:review' });
    const script = previewIntegrationTestScript(f.store, f.card.id);
    const result = await runIntegrationTest(f.store, f.card.id, undefined, script.scriptHash, undefined, expectedMember);
    expect(result.state, result.outputTail).toBe('passed');
    expect(existsSync(join(f.root, 'rogue-marker.txt'))).toBe(false);
  } finally { f.store.close(); }
});

it('leaves open files of the owner alone and names the ones that the result would overwrite', () => {
  const f = fixture();
  try {
    const work = openWork(f.host, 'base.txt'), before = work();
    enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    const expectedMember = { transferId: f.transferId, previewToken: prepareIntegration(f.store, f.card.id).previewToken!, sourceHead: f.headCommit };
    attestIntegrationReview(f.store, { cardId: f.card.id, confirm: true, expectedMember });
    expect(integrationEvidence(f.store, f.card.id)).toMatchObject({ openFiles: true });
    const approve = () => approveIntegration(f.store, { cardId: f.card.id, confirm: true, withoutTest: true, expectedMember });
    writeFileSync(join(f.host, 'Feature.txt'), 'mine\n');
    expect(approve).toThrow('Das Ergebnis würde eigene Änderungen im Projektordner überschreiben: Feature.txt.');
    expect([git(f.host, 'rev-parse', 'HEAD'), readFileSync(join(f.host, 'Feature.txt'), 'utf8')]).toEqual([f.baseCommit, 'mine\n']);
    rmSync(join(f.host, 'Feature.txt'));
    expect(prepareIntegration(f.store, f.card.id)).toMatchObject({ state: 'ready', reason: null });
    expect(approve()).toMatchObject({ state: 'integrated', integratedHead: f.headCommit });
    expect(readFileSync(join(f.host, 'feature.txt'), 'utf8')).toBe('member result\n');
    expect(work()).toEqual(before);
  } finally { f.store.close(); }
}, 240_000);

it('blocks a swapped manifest identity, advanced host and ignored local collision', () => {
  const f = fixture();
  try {
    enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    const ready = prepareIntegration(f.store, f.card.id);
    const expectedMember = { transferId: f.transferId, previewToken: ready.previewToken!,
      sourceHead: f.headCommit };
    attestIntegrationReview(f.store, { cardId: f.card.id, confirm: true, expectedMember });
    f.store.db.prepare('UPDATE integration_items SET manifest_sha256 = ? WHERE card_id = ?')
      .run('0'.repeat(64), f.card.id);
    expect(() => approveIntegration(f.store, { cardId: f.card.id, confirm: true, expectedMember })).toThrow('member result changed');
    expect(git(f.host, 'rev-parse', 'HEAD')).toBe(f.baseCommit);
  } finally { f.store.close(); }
  const advanced = fixture();
  try {
    writeFileSync(join(advanced.host, 'unrelated.txt'), 'host change\n');
    commit(advanced.host, 'host advanced');
    expect(() => enqueueMemberIntegration(advanced.store,
      { projectId: advanced.project.id, transferId: advanced.transferId })).toThrow('advanced or diverged');
  } finally { advanced.store.close(); }
  const ignored = fixture({ ignoredFeature: true });
  try {
    writeFileSync(join(ignored.host, 'feature.txt'), 'local ignored content\n');
    expect(() => enqueueMemberIntegration(ignored.store,
      { projectId: ignored.project.id, transferId: ignored.transferId })).toThrow('überschreiben: feature.txt.');
    expect(readFileSync(join(ignored.host, 'feature.txt'), 'utf8')).toBe('local ignored content\n');
  } finally { ignored.store.close(); }
}, 240_000); // Three independent Git repositories and bundles on Windows.

it('does not mistake a Git replacement ref for a completed interrupted merge', () => {
  const f = fixture();
  try {
    enqueueMemberIntegration(f.store, { projectId: f.project.id, transferId: f.transferId });
    prepareIntegration(f.store, f.card.id);
    git(f.host, 'fetch', '--no-tags', join(f.root, 'result.bundle'), f.headCommit);
    git(f.host, 'replace', f.headCommit, f.baseCommit);
    f.store.db.prepare("UPDATE integration_items SET state = 'integrating', owner_pid = NULL WHERE card_id = ?")
      .run(f.card.id);
    expect(reconcileIntegration(f.store, f.card.id)).toMatchObject({ state: 'blocked', integratedHead: null });
    expect(git(f.host, 'rev-parse', 'HEAD')).toBe(f.baseCommit);
  } finally { f.store.close(); }
});

it('permits benign attributes before queueing', () => {
  const safe = fixture({ attributes: '* text=auto\n' });
  try { expect(memberIntegrationSource(safe.store, safe.transferId).sourceHead).toBe(safe.headCommit); }
  finally { safe.store.close(); }
});

it('blocks a Git filter driver in transferred attributes before queueing', () => {
  const filter = fixture({ attributes: '*.txt filter=synthetic\n' });
  try {
    expect(() => memberIntegrationSource(filter.store, filter.transferId)).toThrow('filter or merge drivers');
  } finally { filter.store.close(); }
});

it('blocks a Git filter driver in ignored local attributes before queueing', () => {
  const ignoredLocal = fixture({ ignoredFeature: true });
  try {
    writeFileSync(join(ignoredLocal.host, '.git', 'info', 'exclude'), '.gitattributes\n');
    writeFileSync(join(ignoredLocal.host, '.gitattributes'), '*.txt filter=synthetic\n');
    expect(() => memberIntegrationSource(ignoredLocal.store, ignoredLocal.transferId))
      .toThrow('filter or merge driver');
  } finally { ignoredLocal.store.close(); }
});
