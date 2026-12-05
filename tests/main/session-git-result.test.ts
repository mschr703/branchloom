import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { recordSessionGitResult, sessionRunEvidence } from '../../src/main/session-evidence';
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
    recordSessionGitResult(store, run.id, tmpdir());
    recordSessionGitResult(store, run.id, root);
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
