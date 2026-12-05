import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { recordSessionGitResult, recordSessionLaunch, sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import type { SessionEvent } from '../../src/shared/types';

it('records only bounded Git paths from the exact checkout after a real local CLI exits', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let store: StudioStore | null = null;
  let runner: SessionRunner | null = null;
  try {
    git('init', '-q');
    writeFileSync(join(root, '.gitignore'), 'studio.sqlite*\n');
    writeFileSync(join(root, 'baseline.txt'), 'initial\n');
    git('add', '.gitignore', 'baseline.txt');
    git('-c', 'user.name=Acceptance Test', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Baseline');
    store = new StudioStore(join(root, 'studio.sqlite'));
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Review output' });
    const agent = store.saveAgent({ name: 'Synthetic writer', kind: 'custom', command: process.execPath,
      args: ['-e', "require('fs').writeFileSync('result.txt', 'PRIVATE_FILE_CONTENT'); console.log('saved synthetic result')"],
      model: null, enabled: true });
    const events: SessionEvent[] = [];
    runner = new SessionRunner(store, (event) => events.push(event), () => undefined);
    const run = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    let evidence = sessionRunEvidence(store, { projectId: project.id, sessionId: run.id });
    for (let attempt = 0; attempt < 100 && !evidence.gitResult; attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      evidence = sessionRunEvidence(store, { projectId: project.id, sessionId: run.id });
    }
    expect(store.session(run.id).state).toBe('exited');
    expect(evidence.launch?.git).toMatchObject({ scope: 'project', dirty: false });
    expect(evidence.gitResult).toMatchObject({ fileCount: 1, files: ['result.txt'], truncated: false, preexistingChanges: false,
      git: { scope: 'project', dirty: true } });
    expect(JSON.stringify(evidence.gitResult)).not.toContain('PRIVATE_FILE_CONTENT');
    expect(() => sessionRunEvidence(store!, { projectId: 'other-project', sessionId: run.id })).toThrow();

    writeFileSync(join(root, 'later.txt'), 'different later work');
    await recordSessionGitResult(store, run.id, tmpdir());
    await recordSessionGitResult(store, run.id, root);
    expect(sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).gitResult?.files).toEqual(['result.txt']);
    const second = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    let secondEvidence = sessionRunEvidence(store, { projectId: project.id, sessionId: second.id });
    for (let attempt = 0; attempt < 100 && !secondEvidence.gitResult; attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      secondEvidence = sessionRunEvidence(store, { projectId: project.id, sessionId: second.id });
    }
    expect(secondEvidence.gitResult).toMatchObject({ preexistingChanges: true, fileCount: 2,
      files: ['later.txt', 'result.txt'] });
    expect(sessionRunEvidence(store, { projectId: project.id, sessionId: run.id }).gitResult?.files).toEqual(['result.txt']);
    const idle = store.saveAgent({ name: 'Synthetic idle process', kind: 'custom', command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const stopped = runner.start({ cardId: card.id, agentId: idle.id, prompt: '', mode: 'interactive', useWorktree: false });
    writeFileSync(join(root, 'stopped.txt'), 'saved before stop');
    runner.stop(stopped.id);
    let stoppedEvidence = sessionRunEvidence(store, { projectId: project.id, sessionId: stopped.id });
    for (let attempt = 0; attempt < 100 && !stoppedEvidence.gitResult; attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      stoppedEvidence = sessionRunEvidence(store, { projectId: project.id, sessionId: stopped.id });
    }
    expect(store.session(stopped.id).state).toBe('stopped');
    expect(stoppedEvidence.gitResult?.files).toContain('stopped.txt');
    expect(events.some((event) => event.type === 'evidence' && event.sessionId === stopped.id)).toBe(true);
    runner.dispose(); runner = null;
    store.close(); store = null;
    const reopened = new StudioStore(join(root, 'studio.sqlite'));
    try { expect(sessionRunEvidence(reopened, { projectId: project.id, sessionId: run.id }).gitResult?.files).toEqual(['result.txt']); }
    finally { reopened.close(); }
  } finally {
    runner?.dispose();
    if (store?.db.open) store.close();
    if (resolve(root).startsWith(resolve(tmpdir()) + '\\') || resolve(root).startsWith(resolve(tmpdir()) + '/'))
      rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}, 20_000);

it('bounds all Git result commands by one deadline without blocking the event loop', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-timeout-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'No Git response' });
    const agent = store.agents()[0]!;
    const session = store.createSession({ cardId: card.id, agentId: agent.id });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind,
      mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      sources: ['card-text'], promptDelivery: 'argv',
      git: { scope: 'project', head: 'a'.repeat(40), dirty: false, checkedAt: new Date().toISOString() } });
    let ticked = false;
    const pending = recordSessionGitResult(store, session.id, root, { deadlineMs: 30,
      command: async () => new Promise<string | null>(() => undefined) });
    await new Promise<void>((resolveTick) => setImmediate(() => { ticked = true; resolveTick(); }));
    expect(ticked).toBe(true);
    expect(await pending).toBe(false);
    expect(sessionRunEvidence(store, { projectId: project.id, sessionId: session.id }).gitResult).toBeNull();
  } finally { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
});

it('emits terminal state before Git evidence and advances a same-checkout follow-on once after the bounded result', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-order-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let runner: SessionRunner | null = null;
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Follow-on' });
    const otherCard = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Another card, same checkout' });
    const agent = store.saveAgent({ name: 'Quick process', kind: 'custom', command: process.execPath,
      args: ['-e', "console.log('done')"], model: null, enabled: true });
    const events: SessionEvent[] = [];
    let releaseFirst: ((saved: boolean) => void) | null = null;
    let completionCount = 0;
    let secondId: string | null = null;
    const recorder = vi.fn((_store: StudioStore, _id: string, _cwd: string) => {
      if (recorder.mock.calls.length === 1) return new Promise<boolean>((resolveResult) => { releaseFirst = resolveResult; });
      return Promise.resolve(false);
    });
    runner = new SessionRunner(store, (event) => events.push(event), () => {
      completionCount += 1;
      if (!secondId) secondId = runner!.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }).id;
    }, null, null, recorder);
    const first = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    for (let attempt = 0; attempt < 120 && !releaseFirst; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(releaseFirst).not.toBeNull();
    expect(store.session(first.id).state).toBe('exited');
    expect(events.some((event) => event.sessionId === first.id && event.type === 'state')).toBe(true);
    expect(completionCount).toBe(0);
    expect(secondId).toBeNull();
    expect(() => runner!.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }))
      .toThrow('Git-Ergebnisaufnahme');
    expect(() => runner!.start({ cardId: otherCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }))
      .toThrow('Git-Ergebnisaufnahme');
    releaseFirst!(true);
    for (let attempt = 0; attempt < 120 && completionCount < 2; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(completionCount).toBe(2);
    expect(secondId).not.toBeNull();
    const firstEvents = events.filter((event) => event.sessionId === first.id).map((event) => event.type);
    expect(firstEvents.indexOf('state')).toBeLessThan(firstEvents.indexOf('evidence'));
    expect(recorder).toHaveBeenCalledTimes(2);
    const independentCardRun = runner.start({ cardId: otherCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    for (let attempt = 0; attempt < 120 && store.session(independentCardRun.id).state === 'running'; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(store.session(independentCardRun.id).state).toBe('exited');
  } finally { runner?.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
}, 15_000);

it('shares a pending capture gate across Git root and nested project paths, then releases both', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-root-gate-'));
  const nested = join(root, 'packages', 'web');
  mkdirSync(nested, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let store: StudioStore | null = null;
  let runner: SessionRunner | null = null;
  try {
    git('init', '-q');
    writeFileSync(join(root, '.gitignore'), 'studio.sqlite*\n');
    writeFileSync(join(nested, 'index.txt'), 'synthetic');
    git('add', '.');
    git('-c', 'user.name=Acceptance Test', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Baseline');
    store = new StudioStore(join(root, 'studio.sqlite'));
    const rootProject = store.createProject({ name: 'Root', path: root });
    const nestedProject = store.createProject({ name: 'Nested', path: nested });
    const rootCard = store.createCard({ projectId: rootProject.id,
      columnId: store.snapshot(rootProject.id).columns[0]!.id, title: 'Root run' });
    const nestedCard = store.createCard({ projectId: nestedProject.id,
      columnId: store.snapshot(nestedProject.id).columns[0]!.id, title: 'Nested run' });
    const agent = store.saveAgent({ name: 'Quick process', kind: 'custom', command: process.execPath,
      args: ['-e', "console.log('done')"], model: null, enabled: true });
    let releaseRoot: ((saved: boolean) => void) | null = null;
    const completed: string[] = [];
    const recorder = vi.fn((_store: StudioStore, _id: string, _cwd: string) => {
      if (recorder.mock.calls.length === 1) return new Promise<boolean>((resolveResult) => { releaseRoot = resolveResult; });
      return Promise.resolve(false);
    });
    runner = new SessionRunner(store, () => undefined, (session) => completed.push(session.id), null, null, recorder);
    const rootRun = runner.start({ cardId: rootCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    for (let attempt = 0; attempt < 120 && !releaseRoot; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(releaseRoot).not.toBeNull();
    expect(store.session(rootRun.id).state).toBe('exited');
    expect(() => runner!.start({ cardId: nestedCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }))
      .toThrow('Git-Ergebnisaufnahme');
    expect(completed).toHaveLength(0);
    releaseRoot!(false);
    for (let attempt = 0; attempt < 120 && completed.length === 0; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(completed).toEqual([rootRun.id]);
    const nestedRun = runner.start({ cardId: nestedCard.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false });
    for (let attempt = 0; attempt < 120 && store.session(nestedRun.id).state === 'running'; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(store.session(nestedRun.id).state).toBe('exited');
  } finally {
    runner?.dispose(); if (store?.db.open) store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}, 15_000);

it('keeps a manual stop immediate and emits no late evidence after runner disposal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-git-stop-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let runner: SessionRunner | null = null;
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Stop' });
    const agent = store.saveAgent({ name: 'Idle process', kind: 'custom', command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const events: SessionEvent[] = [];
    const onFinished = vi.fn();
    let releaseResult: ((saved: boolean) => void) | null = null;
    runner = new SessionRunner(store, (event) => events.push(event), onFinished, null, null,
      () => new Promise<boolean>((resolveResult) => { releaseResult = resolveResult; }));
    const run = runner.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'interactive', useWorktree: false });
    runner.stop(run.id);
    expect(store.session(run.id).state).toBe('stopped');
    expect(events.some((event) => event.sessionId === run.id && event.type === 'state' && event.state === 'stopped')).toBe(true);
    expect(() => runner!.start({ cardId: card.id, agentId: agent.id, prompt: '', mode: 'one-shot', useWorktree: false }))
      .toThrow('Git-Ergebnisaufnahme');
    for (let attempt = 0; attempt < 120 && !releaseResult; attempt += 1)
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(releaseResult).not.toBeNull();
    expect(onFinished).not.toHaveBeenCalled();
    runner.dispose();
    releaseResult!(true);
    await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    expect(events.some((event) => event.sessionId === run.id && event.type === 'evidence')).toBe(false);
    expect(onFinished).not.toHaveBeenCalled();
  } finally { runner?.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
}, 10_000);
