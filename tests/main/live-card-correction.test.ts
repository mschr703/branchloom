import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { SessionRunner, resolveExecutable } from '../../src/main/cli';
import { cardConversation, sendCardMessage } from '../../src/main/card-conversation';
import { sessionRunEvidence } from '../../src/main/session-evidence';

it.skipIf(process.env.BRANCHLOOM_LIVE_CARD_CORRECTION !== '1')(
  'keeps a correction pending until explicit continuation and checks the actual button in the same checkout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'branchloom-live-correction-'));
    const repo = join(dir, 'fixture');
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
    const store = new StudioStore(join(dir, 'fixture.sqlite'));
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const color = (path: string) => {
      const { window } = new JSDOM(readFileSync(join(path, 'index.html'), 'utf8'));
      try { return window.getComputedStyle(window.document.querySelector('button#probe')!).backgroundColor; }
      finally { window.close(); }
    };
    try {
      const command = resolveExecutable('codex');
      if (!command) throw new Error('This manual acceptance needs an authenticated Codex CLI.');
      mkdirSync(repo);
      git(repo, 'init', '-q');
      writeFileSync(join(repo, 'index.html'), '<!doctype html><button id="probe" style="background-color:#0000ff">Check</button>\n');
      git(repo, 'add', 'index.html');
      git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Fixture');
      const projectId = store.createProject({ name: 'Button fixture', path: repo }).id;
      const agentId = store.saveAgent({ name: 'Local fixture', kind: 'codex', command,
        args: ['--ignore-user-config'], model: null, enabled: true }).id;
      const columnId = store.createColumn({ projectId, name: 'Manual', agentId }).id;
      const cardId = store.createCard({ projectId, columnId, title: 'Review a button',
        description: 'This isolated fixture contains a single button in index.html. No network, commits or extra files.' }).id;
      const key = { projectId, agentId, cardId };
      const read = () => cardConversation(store, runner, key);
      const send = (view: ReturnType<typeof read>, text: string) => sendCardMessage(store, runner,
        { ...key, token: view.token, route: view.route, text, useWorktree: true });
      const wait = async (id: string) => {
        await vi.waitFor(() => {
          expect(store.session(id).state).not.toBe('running');
          expect(runner.hasPendingSessionCapture(id)).toBe(false);
        }, { interval: 250, timeout: 160_000 });
        expect(store.session(id)).toMatchObject({ state: 'exited', exitCode: 0 });
      };
      const first = read();
      expect(first).toMatchObject({ route: 'start', access: 'workspace' });
      const a = send(first, 'For this first turn only, inspect the button in index.html and report the current background color. Do not edit yet.');
      expect(a).toMatchObject({ route: 'prepare', checkout: 'worktree' });
      const change = send(a, 'On the next turn change only the background color of button #probe to #008000 in index.html. No other edits.');
      expect(change.turns.at(-1)).toMatchObject({ delivery: 'prepared', sessionId: null });
      await wait(a.sessionId!);
      const folder = store.cardWorktree(cardId)!.path;
      expect(color(folder)).toBe('rgb(0, 0, 255)');
      expect(store.snapshot(projectId).sessions).toHaveLength(1);
      const next = read();
      expect(next).toMatchObject({ route: 'continue', pendingRevisionId: change.pendingRevisionId });
      const b = send(next, 'Apply the pending change now. Edit only index.html. Do not commit.');
      expect(b.sessionId).not.toBe(a.sessionId);
      expect(b.turns.some(turn => turn.delivery === 'included' && turn.sessionId === b.sessionId)).toBe(true);
      await wait(b.sessionId!);
      expect(sessionRunEvidence(store, { projectId, sessionId: b.sessionId! }).launch?.sources).toContain('task-revision');
      expect(store.session(b.sessionId!).worktreePath).toBe(folder);
      expect(color(folder)).toBe('rgb(0, 128, 0)');
      expect(git(folder, 'status', '--porcelain')).toBe('M index.html');
      expect(color(repo)).toBe('rgb(0, 0, 255)');
      expect(git(repo, 'status', '--porcelain')).toBe('');
    } finally {
      runner.dispose();
      store.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 360_000);
