import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { resolveExecutable, SessionRunner } from '../../src/main/cli';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { ProjectStaticPreviewManager } from '../../src/main/project-static-preview';
import { integrateResultBatch, previewResultBatch, resultBatchCandidates, resultBatchHistory } from '../../src/main/result-batch';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { unpackPixels } from '../../src/main/team-live-pixels';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { LIVE_DENIED, LIVE_FRAME_MS } from '../../src/shared/team-live-preview';

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 30_000 }).trim();
}

function captureSite(root: string, markup: string, style: string) {
  const load = createRequire(import.meta.url);
  const out = join(root, 'capture');
  // Compile the hidden Electron helper and its imports from this checkout, without touching dist-main.
  execFileSync(process.execPath, [load.resolve('typescript/bin/tsc'), '--noCheck', '--target', 'es2022',
    '--module', 'node16', '--rootDir', '.', '--outDir', out, 'tests/main/result-batch-live-capture.ts'],
  { windowsHide: true, timeout: 90_000 });
  writeFileSync(join(root, 'index.html'), markup, { flag: 'wx' });
  writeFileSync(join(root, 'style.css'), style, { flag: 'wx' });
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_PATH: resolve('node_modules') };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(load('electron'), [join(out, 'tests/main/result-batch-live-capture.js'),
    '--user-data-dir=' + join(root, 'preview-profile'), '--disable-background-networking', '--no-proxy-server'],
  { env, windowsHide: true, timeout: 60_000 });
  return JSON.parse(readFileSync(join(root, 'frames.json'), 'utf8')) as { desktop: string; mobile: string };
}

async function checkTeamPreview(store: StudioStore, projectId: string, commit: string, pictures: ReturnType<typeof captureSite>) {
  const host = createTeamWorkspace(store.db, { projectId, workspaceName: 'Hafenwerkstatt', ownerName: 'Owner' });
  const { workspaceId } = host;
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, host.credential, workspaceId, 'viewer', projectId).secret, 'Viewer');
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const coordinatorUrl = await coordinator.start();
    expect(new URL(coordinatorUrl).hostname).toBe('127.0.0.1');
    // Keep both disposable credentials in memory. All frame traffic uses the real HTTP client and server.
    const profile = (memberId: string, credential: string) => {
      const connections = { get: async () => ({ workspaceId, memberId, credential, coordinatorUrl }) };
      const client = new TeamRemoteClient(connections as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
      return client.livePreview.bind(client, { workspaceId, projectId, expectedMemberId: memberId });
    };
    const send = profile(host.owner.id, host.credential);
    const read = profile(viewer.member.id, viewer.credential);
    const start = { action: 'start', confirmed: true, commit, picture: pictures.desktop } as const;
    await expect(read(start)).rejects.toThrow(LIVE_DENIED);
    const first = (await send(start)).stream!;
    const { frameId, streamId } = first;
    const desktop = (await read()).stream!;
    expect(desktop.commit).toBe(commit);
    expect(desktop.frameId).toBe(frameId);
    expect(desktop.picture === pictures.desktop).toBe(true);
    expect(unpackPixels(desktop.picture).width).toBe(1024);
    expect((await read(undefined, undefined, frameId)).stream?.picture).toBeUndefined();
    await new Promise(resolve => setTimeout(resolve, LIVE_FRAME_MS + 50));
    await send({ action: 'update', streamId, commit, picture: pictures.mobile });
    const mobile = (await read(undefined, undefined, frameId)).stream!;
    expect(mobile.frameId).not.toBe(frameId);
    expect(mobile.streamId).toBe(streamId);
    expect(mobile.commit).toBe(commit);
    expect(mobile.picture === pictures.mobile).toBe(true);
    expect(unpackPixels(mobile.picture).width).toBe(390);
    await send({ action: 'stop', streamId });
    expect((await read()).stream).toBeNull();
  } finally { await coordinator.close(); }
}

const tasks = [
  { file: 'index.html', title: 'Öffnungszeiten der Hafenwerkstatt',
    brief: 'Create a German HTML5 page with <link rel="stylesheet" href="style.css">, <main class="werkstatt">, '
      + '<h1>Werkstatt am Hafen</h1> and the exact text "Samstags ab neun Uhr". No JS, inline CSS or external resources.' },
  { file: 'style.css', title: 'Lesbare Öffnungszeiten',
    brief: 'Create the standalone stylesheet for a German workshop timetable. Give .werkstatt a warm paper background '
      + 'and a direct color declaration using #284c43, and style the h1. No imports, URLs or external resources.' },
];

// Neither card can pass this test on its own. Only run this fixed script after checking both Git diffs.
const combinedTest = String.raw`const assert = require('node:assert/strict');
const read = file => require('node:fs').readFileSync(file, 'utf8');
const html = read('index.html');
assert.ok(html.includes('<link rel="stylesheet" href="style.css">'));
assert.ok(html.includes('<main class="werkstatt">'));
assert.ok(html.includes('<h1>Werkstatt am Hafen</h1>'));
assert.ok(html.includes('Samstags ab neun Uhr'));
assert.match(read('style.css'), /\.werkstatt\s*\{[^}]*(?<![\w-])color\s*:\s*#284c43\b/i);
`;

/** Explicit opt-in only. Uses two real, signed-in Codex CLI processes and a disposable local repository. */
it.skipIf(process.env.BRANCHLOOM_RUN_RESULT_BATCH_REAL_CODEX !== '1')(
  'integrates two parallel Codex cards after one approval and previews their combined commit', async () => {
    const command = resolveExecutable('codex');
    if (!command) throw new Error('Codex CLI required for the opt-in parallel acceptance.');
    const parent = realpathSync.native(tmpdir());
    const root = mkdtempSync(join(parent, 'bl-live-batch-'));
    const repo = join(root, 'project');
    const database = join(root, 'studio.sqlite');
    let activeStore: StudioStore | undefined;
    let activeRunner: SessionRunner | undefined;
    let pages: ProjectStaticPreviewManager | undefined;
    try {
      // Discard inherited Git repository paths, credential helpers, hooks and author settings.
      for (const name of Object.keys(process.env)) if (/^GIT_/i.test(name)) vi.stubEnv(name, undefined);
      vi.stubEnv('GIT_CONFIG_GLOBAL', process.platform === 'win32' ? 'NUL' : '/dev/null');
      vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
      vi.stubEnv('GIT_TERMINAL_PROMPT', '0');
      mkdirSync(repo);
      git(repo, 'init', '-q', '-b', 'main');
      writeFileSync(join(repo, 'package.json'), JSON.stringify({ private: true, scripts: { test: 'node verify.cjs' } }) + '\n');
      writeFileSync(join(repo, 'verify.cjs'), combinedTest);
      git(repo, 'add', '--', 'package.json', 'verify.cjs');
      git(repo, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid',
        'commit', '-qm', 'Synthetic site verification');
      const target = git(repo, 'rev-parse', 'HEAD');
      const store = activeStore = new StudioStore(database);
      const { id: projectId } = store.createProject({ name: 'Hafenwerkstatt', path: repo });
      setIntegrationTestScript(store, { projectId, scriptName: 'test' });
      const columnId = store.snapshot(projectId).columns[0]!.id;
      const finished = new Set<string>();
      const runner = activeRunner = new SessionRunner(store, () => undefined, session => finished.add(session.id));
      const runs = tasks.map(({ file, title, brief }) => {
        const { id: agentId } = store.saveAgent({ name: 'Codex ' + file, kind: 'codex', command,
          args: ['--ignore-user-config'], model: null, enabled: true });
        const { id: cardId } = store.createCard({ projectId, columnId, title, description: [
          'This disposable repository is one of two parallel local Git worktrees. Create ONLY ' + file + ' in the current directory.',
          brief, 'The other agent writes the matching file separately. The combined test will run later.',
          'Commit only your file locally with git -c user.name="Branchloom Fixture" -c user.email="fixture@example.invalid" commit.',
          'Stay in this worktree. No push, network, install, branch change or other file edits.',
        ].join(' ') });
        const session = runner.start({ cardId, agentId, mode: 'one-shot', useWorktree: true, directCardStart: true });
        return { file, cardId, sessionId: session.id, worktree: store.cardWorktree(cardId)! };
      });
      expect(new Set(runs.map(run => run.worktree.path)).size).toBe(2);
      expect(runs.every(run => runner.hasLiveProcess(run.sessionId))).toBe(true);
      // The callback fires after the asynchronous Git result capture has settled.
      await vi.waitFor(() => expect(finished.size).toBe(2), { interval: 500, timeout: 8 * 60_000 });
      const sessions = runs.map(run => store.session(run.sessionId));
      expect(Math.max(...sessions.map(s => Date.parse(s.startedAt)))).toBeLessThan(
        Math.min(...sessions.map(s => Date.parse(s.endedAt!))));
      const sources = runs.map(({ file, cardId, sessionId, worktree }) => {
        const { state, exitCode } = store.session(sessionId);
        expect({ file, state, exitCode }).toEqual({ file, state: 'exited', exitCode: 0 });
        const sourceHead = git(worktree.path, 'rev-parse', 'HEAD');
        expect(git(worktree.path, 'branch', '--show-current')).toBe(worktree.branch);
        expect(git(worktree.path, 'rev-parse', 'HEAD^')).toBe(target);
        expect(git(worktree.path, 'diff', '--name-only', target, sourceHead)).toBe(file);
        expect(git(worktree.path, 'status', '--porcelain')).toBe('');
        expect(sessionRunEvidence(store, { projectId, sessionId })).toMatchObject({
          launch: { agentKind: 'codex', mode: 'one-shot', git: { head: target, scope: 'card-worktree', dirty: false } },
          gitResult: { git: { head: sourceHead, dirty: false }, files: [file], preexistingChanges: false },
        });
        return { cardId, sourceHead };
      });
      const selection = { projectId, cardIds: sources.map(s => s.cardId) };
      expect(resultBatchCandidates(store, projectId)).toEqual(expect.arrayContaining(sources.map(s => expect.objectContaining(s))));
      const preview = previewResultBatch(store, selection);
      expect(preview).toMatchObject({ targetHead: target, targetBranch: 'main', script: { name: 'test',
        body: 'node verify.cjs', pre: null, post: null } });
      expect(preview.cards).toEqual(expect.arrayContaining(sources.map(s => expect.objectContaining(s))));
      expect(preview.diff).toContain('Werkstatt am Hafen');
      expect(preview.diff.toLowerCase()).toContain('#284c43');
      expect(git(repo, 'rev-parse', 'HEAD')).toBe(target);
      expect(git(repo, 'status', '--porcelain')).toBe('');
      const receipt = await integrateResultBatch(store, { ...selection, previewToken: preview.previewToken, confirm: true });
      expect(receipt).toMatchObject({ targetHead: target, targetBranch: 'main', integratedHead: preview.resultHead, scriptName: 'test' });
      expect(git(repo, 'rev-parse', 'HEAD')).toBe(receipt.integratedHead);
      expect(git(repo, 'branch', '--show-current')).toBe('main');
      expect(git(repo, 'diff', '--name-only', target, 'HEAD')).toBe('index.html\nstyle.css');
      for (const { cardId, sourceHead } of sources) {
        const { worktree, file } = runs.find(r => r.cardId === cardId)!;
        expect(git(repo, 'merge-base', 'HEAD', sourceHead)).toBe(sourceHead);
        expect(git(repo, 'rev-parse', 'HEAD:' + file)).toBe(git(repo, 'rev-parse', sourceHead + ':' + file));
        expect(git(worktree.path, 'rev-parse', 'HEAD')).toBe(sourceHead);
        expect(git(worktree.path, 'status', '--porcelain')).toBe('');
      }
      runner.dispose();
      activeRunner = undefined;
      store.close();
      activeStore = undefined;
      const reopened = activeStore = new StudioStore(database);
      expect(resultBatchHistory(reopened, projectId)).toEqual([receipt]);
      pages = new ProjectStaticPreviewManager(reopened);
      const page = await pages.start(projectId);
      expect(page).toMatchObject({ state: 'live', fileCount: 2, head: receipt.integratedHead });
      const url = pages.url(projectId, page.id)!;
      const [html, css] = await Promise.all([fetch(url), fetch(new URL('style.css', url))]);
      expect([html.status, css.status]).toEqual([200, 200]);
      expect(css.headers.get('content-type')).toContain('text/css');
      const [markup, style] = await Promise.all([html.text(), css.text()]);
      expect(markup.trim()).toBe(git(repo, 'show', 'HEAD:index.html'));
      expect(style.trim()).toBe(git(repo, 'show', 'HEAD:style.css'));
      expect(markup).toContain('Samstags ab neun Uhr');
      expect(style.toLowerCase()).toContain('#284c43');
      expect((await pages.stop(projectId))?.state).toBe('stopped');
      if (process.env.BRANCHLOOM_RUN_RESULT_BATCH_TEAM === '1') {
        await checkTeamPreview(reopened, projectId, receipt.integratedHead, captureSite(root, markup, style));
      }
      expect(git(repo, 'status', '--porcelain')).toBe('');
      expect(git(repo, 'remote')).toBe('');
    } finally {
      vi.unstubAllEnvs();
      pages?.dispose();
      activeRunner?.dispose();
      activeStore?.close();
      const path = realpathSync.native(root);
      if (path !== root || dirname(path) !== parent || !/^bl-live-batch-[a-zA-Z0-9]{6}$/.test(basename(path)))
        throw new Error('Unexpected temporary acceptance folder.');
      rmSync(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    }
  }, 13 * 60_000,
);
