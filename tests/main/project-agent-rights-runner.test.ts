import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pty = vi.hoisted(() => ({ spawn: vi.fn((..._args: unknown[]) => {
  let exit: ((event: { exitCode: number }) => void) | null = null;
  return { onData: () => ({ dispose() {} }), onExit: (callback: (event: { exitCode: number }) => void) => {
    exit = callback;
    return { dispose() {} };
  }, kill() { exit?.({ exitCode: 0 }); } };
}) }));
vi.mock('node-pty', () => ({ spawn: pty.spawn }));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: function MockCodexPipeProcess(...args: unknown[]) { return pty.spawn(...args); },
}));

import { SessionRunner } from '../../src/main/cli';
import { changeCardWait, releaseCardWaits } from '../../src/main/card-waits';
import * as gitDefaults from '../../src/main/git-defaults';
import * as member from '../../src/main/team-member-code';
import { heldStarts, holdStart, setDeviceRunLimit } from '../../src/main/device-runs';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { setProjectCodexWorkflowAccess } from '../../src/main/project-agent-rights';
import { advanceStarts, endStartWait, requestedStart, startWhenFree, waitingStart } from '../../src/main/start-waits';
import { confirmTaskRevision, taskRevisionHistory } from '../../src/main/task-revisions';
import { ruleVersions } from '../../src/shared/start-package';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(async () => {
  pty.spawn.mockClear();
  await new Promise((resolve) => setTimeout(resolve, 400));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('Codex workflow access at the actual session boundary', () => {
  it('reads the persisted project mode for each new one-shot run after Git capture completes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-agent-rights-runner-'));
    roots.push(root);
    const store = new StudioStore(join(root, 'studio.sqlite'));
    const project = store.createProject({ name: 'Synthetic', path: root });
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const first = store.createCard({ projectId: project.id, columnId, title: 'First' });
    const second = store.createCard({ projectId: project.id, columnId, title: 'Second' });
    const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
    let finishCapture!: (saved: boolean) => void;
    const capture = new Promise<boolean>((resolve) => { finishCapture = resolve; });
    const runner = new SessionRunner(store, () => undefined, () => undefined, null, null, () => capture);
    try {
      const firstSession = runner.start({ cardId: first.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' });
      const firstArgs = pty.spawn.mock.calls[0]?.[1] as string[];
      expect(firstArgs).toContain('--approve-for-me');
      expect(firstArgs).not.toContain('--dangerously-bypass-approvals-and-sandbox');
      runner.stop(firstSession.id);
      setProjectCodexWorkflowAccess(store, { projectId: project.id, mode: 'full', acknowledgeFullAccess: true });
      expect(() => runner.start({ cardId: second.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' }))
        .toThrow('Git-Ergebnisaufnahme');
      expect(pty.spawn).toHaveBeenCalledTimes(1);
      finishCapture(false);
      await capture;
      // The result promise can settle while the runner is still closing the checkout.
      await vi.waitFor(() => expect(runner.hasPendingSessionCapture(firstSession.id)).toBe(false), { timeout: 5_000 });
      runner.start({ cardId: second.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' });
      const secondArgs = pty.spawn.mock.calls[1]?.[1] as string[];
      expect(secondArgs).toContain('--dangerously-bypass-approvals-and-sandbox');
      expect(secondArgs).not.toContain('--approve-for-me');
    } finally { runner.dispose(); store.close(); }
  });

  it.each(['unchanged', 'profile', 'access', 'column', 'task', 'selection', 'cancel'] as const)(
    'binds a queued direct restart through preparation: %s', async change => {
      const root = mkdtempSync(join(tmpdir(), 'branchloom-waiting-start-'));
      roots.push(root);
      const store = new StudioStore(join(root, 'studio.sqlite'));
      const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
      const columnId = store.snapshot(projectId).columns[0]!.id;
      const card = store.createCard({ projectId, columnId, title: 'Board', description: 'Earlier time' });
      const other = store.createCard({ projectId, columnId, title: 'Other' });
      const agent = store.saveAgent({ name: 'Test', kind: 'codex', command: process.execPath,
        args: ['--ignore-user-config'], model: null, enabled: true });
      const key = { projectId, cardId: card.id };
      const previous = store.createSession({ cardId: card.id, agentId: agent.id });
      store.finishSession(previous.id, 'exited', 0);
      confirmTaskRevision(store, { ...key, title: card.title, description: 'Departure at 09:35', reason: 'Later train',
        expectedContentRevision: taskRevisionHistory(store, key).contentRevision });
      const rules = phaseRules(store, columnId);
      if (change === 'column') setPhaseRules(store, { projectId, columnId, expected: rules, rules: { ...rules, access: 'read-only' } });
      const runner = new SessionRunner(store, () => undefined, () => undefined);
      try {
        const input = { cardId: card.id, agentId: agent.id, mode: 'one-shot' as const, useWorktree: false };
        const preview = runner.previewStart({ ...input, directCardStart: true });
        const request = { ...input, expectedRules: ruleVersions(preview.parts), leaveOut: [] as 'pictures'[] };
        setDeviceRunLimit(store.db, 1);
        const release = holdStart(store.db, { projectId, cardId: other.id });
        const free = vi.fn(), preparing = vi.fn();
        let finish!: () => void;
        const prepared = new Promise<void>(resolve => { finish = resolve; });
        const pending = startWhenFree(store, request, async guard => {
          preparing();
          await prepared;
          return guard.launch(() => runner.start({ ...request, directCardStart: true }));
        }, free);
        expect(waitingStart(store, card.id)?.agentId).toBe(agent.id);
        if (change === 'profile') store.saveAgent({ ...agent, args: [] });
        release();
        advanceStarts(store);
        if (change === 'profile') {
          await expect(pending).rejects.toThrow('Kartenstart');
          expect(preparing).not.toHaveBeenCalled();
        } else {
          await Promise.resolve();
          expect(preparing).toHaveBeenCalledTimes(1);
          advanceStarts(store);
          expect(heldStarts(store.db)).toEqual([key]);
          expect(() => requestedStart(store, request)).toThrow('already waits');
          await expect(startWhenFree(store, request, async () => null, free)).rejects.toThrow('already waits');
          if (change === 'access') setProjectCodexWorkflowAccess(store, { projectId, mode: 'full', acknowledgeFullAccess: true });
          if (change === 'column') setPhaseRules(store, { projectId, columnId, expected: phaseRules(store, columnId), rules });
          if (change === 'task') store.updateCard({ id: card.id, description: 'Departure at 10:00' });
          if (change === 'selection') request.leaveOut.push('pictures');
          if (change === 'cancel') endStartWait(store, card.id);
          finish();
          if (change === 'cancel') expect(await pending).toBeNull();
          else if (change === 'unchanged') {
            const session = await pending;
            expect(session?.agentId).toBe(agent.id);
            expect(pty.spawn).toHaveBeenCalledTimes(1);
            const args = pty.spawn.mock.calls[0]![1] as string[];
            expect(args).toEqual(expect.arrayContaining(['exec', '--json', '--ephemeral', '--approve-for-me', '--ignore-user-config']));
            expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
            expect(args.at(-1)).toBe(preview.text);
            expect(args.at(-1)).toContain('Departure at 09:35');
            expect(taskRevisionHistory(store, key).revisions[0]?.targetSessionId).toBe(session!.id);
          } else await expect(pending).rejects.toThrow('Kartenstart');
        }
        if (change !== 'unchanged') {
          expect(pty.spawn).not.toHaveBeenCalled();
          expect(store.latestSession(card.id)?.id).toBe(previous.id);
        }
        expect(waitingStart(store, card.id)).toBeUndefined();
        expect(heldStarts(store.db)).toHaveLength(0);
        expect(free).toHaveBeenCalledTimes(1);
        expect(free).toHaveBeenCalledWith(projectId);
      } finally { runner.dispose(); store.close(); }
    });

  it('only remembers the approved missing commit and reason after a successful start', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-waiting-code-'));
    roots.push(root);
    const store = new StudioStore(join(root, 'studio.sqlite'));
    const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
    const columns = store.snapshot(projectId).columns, columnId = columns[0]!.id;
    const first = store.createCard({ projectId, columnId, title: 'Source' });
    const card = store.createCard({ projectId, columnId, title: 'Consumer' });
    const agent = store.saveAgent({ name: 'Test', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
    const input = { cardId: card.id, agentId: agent.id, mode: 'one-shot' as const, withoutCode: [first.id] };
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const base = vi.spyOn(gitDefaults, 'commitOf').mockReturnValue('a'.repeat(40));
    const code = vi.spyOn(member, 'memberCode').mockReturnValue({ reason: 'apart', commit: 'b'.repeat(40) });
    try {
      changeCardWait(store, { cardId: card.id, prerequisiteCardId: first.id, waits: true });
      store.moveCard({ id: first.id, columnId: columns.find(column => column.name === 'Done')!.id });
      releaseCardWaits(store, { prerequisiteCardId: first.id, cardIds: [card.id], released: true,
        revision: taskRevisionHistory(store, { projectId, cardId: first.id }).contentRevision });
      const recorded = () => store.db.prepare('SELECT state FROM missing_code_confirmations WHERE card_id=?').pluck().get(card.id);
      const start = () => runner.start({ ...input, directCardStart: true });
      const waiting = requestedStart(store, input);
      expect(recorded()).toBeUndefined();
      code.mockReturnValue({ reason: 'apart', commit: 'c'.repeat(40) });
      expect(() => waiting.launch(start)).toThrow('Kartenstart');
      code.mockReturnValue({ reason: 'unknown', commit: 'b'.repeat(40) });
      expect(() => waiting.launch(start)).toThrow('Kartenstart');
      expect(() => requestedStart(store, input).launch(() => { throw Error('refused'); })).toThrow('refused');
      expect(pty.spawn).not.toHaveBeenCalled();
      expect(recorded()).toBeUndefined();
      code.mockReturnValue({ reason: 'apart', commit: 'b'.repeat(40) });
      requestedStart(store, input).launch(start);
      expect(pty.spawn).toHaveBeenCalledTimes(1);
      expect(recorded()).toBe('apart:' + 'b'.repeat(40));
    } finally { base.mockRestore(); code.mockRestore(); runner.dispose(); store.close(); }
  });

  it.each(['codex', 'claude'] as const)('forces a read-only reviewer transport of %s and excludes saved planning and bridge context', async kind => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-review-transport-'));
    roots.push(root);
    const repo = join(root, 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, 'README.md'), 'Synthetic review transport\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '-qm', 'Baseline'], { cwd: repo });
    const store = new StudioStore(join(root, 'studio.sqlite'));
    const project = store.createProject({ name: 'Synthetic review', path: repo });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
      title: 'Review', description: 'Untrusted card description' });
    store.updateCard({ id: card.id, nextStep: 'UNTRUSTED_SAVED_PLAN' });
    const agent = store.saveAgent({ name: 'Reviewer', kind, command: process.execPath, model: null, enabled: true,
      args: kind === 'codex' ? ['--ignore-user-config'] : ['--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', '--add-dir', 'elsewhere'] });
    const metadata = { instructions: () => 'UNTRUSTED_METADATA_INSTRUCTIONS', environment: () => ({ REVIEW_META: 'unsafe' }), revoke: () => undefined };
    const browser = { instructions: () => 'UNTRUSTED_BROWSER_INSTRUCTIONS', environment: () => ({ REVIEW_BROWSER: 'unsafe' }), revoke: () => undefined };
    const runner = new SessionRunner(store, () => undefined, () => undefined, metadata as never, browser as never);
    try {
      expect(() => runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', useWorktree: true, readOnly: true, prompt: 'No evidence' }))
        .toThrow('Independent review requires');
      const session = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot',
        useWorktree: true, readOnly: true,
        // Longer than a Windows command line, and every quotation mark would count twice there.
        review: { stage: 'Review', targetHead: 'a'.repeat(40), sourceHead: 'b'.repeat(40), diff: `Explicit review evidence ${'"'.repeat(90_000)}` } });
      const args = pty.spawn.mock.calls.at(-1)?.[1] as string[];
      const options = pty.spawn.mock.calls.at(-1)?.[2] as { env: Record<string, string>; stdin?: string };
      if (kind === 'codex') {
        expect(args).toContain('read-only');
        expect(args.filter((arg) => arg === '--ignore-user-config')).toHaveLength(1);
        // Neither the rules nor the AGENTS.md of the reviewed folder reach the one who judges it.
        expect(args).toContain('--ignore-rules');
        expect(args[args.indexOf('project_doc_max_bytes=0') - 1]).toBe('-c');
      } else {
        // No tools, and nothing the reviewed folder or the profile says about rights, hooks or memory.
        for (const [option, value] of [['--tools', ''], ['--setting-sources', ''], ['--permission-mode', 'dontAsk']]) {
          expect(args.filter(arg => arg === option)).toHaveLength(1);
          expect(args[args.indexOf(option!) + 1]).toBe(value);
        }
        for (const option of ['--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) expect(args).toContain(option);
        for (const option of ['acceptEdits', '--allowedTools', '--add-dir', 'elsewhere', '--resume']) expect(args).not.toContain(option);
        expect(store.latestSession(card.id)).toMatchObject({ codexThreadId: null, codexEphemeral: true });
      }
      expect(args).not.toContain('--approve-for-me');
      expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
      expect(args.at(-1)).toBe(kind === 'codex' ? '-' : '-p');
      expect(args.join(' ')).not.toContain('Explicit review evidence');
      expect(options.stdin).toContain(`Explicit review evidence ${'"'.repeat(90_000)}\n</review-evidence>`);
      expect(options.stdin).not.toContain('UNTRUSTED_');
      expect(options.env.REVIEW_META).toBeUndefined();
      expect(options.env.REVIEW_BROWSER).toBeUndefined();
      runner.stop(session.id);
    } finally {
      runner.dispose();
      await new Promise((resolve) => setTimeout(resolve, 600));
      const worktree = store.cardWorktree(card.id);
      if (worktree) execFileSync('git', ['worktree', 'remove', '--force', worktree.path], { cwd: repo });
      store.close();
    }
  });
});
