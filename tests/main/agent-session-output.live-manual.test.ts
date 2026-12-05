import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expect, it } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import type { SessionEvent } from '../../src/shared/types';

/** Opt-in field check: calls the user's signed-in Codex CLI, never a fixture. */
it.skipIf(process.env.BRANCHLOOM_RUN_LIVE_SESSION !== '1')('streams and saves a real Codex CLI answer for a disposable card', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-session-'));
  const projectPath = join(root, 'project');
  mkdirSync(projectPath);
  execFileSync('git', ['init', '-q', projectPath]);
  writeFileSync(join(projectPath, 'README.md'), 'Synthetic Branchloom session field check.\n');
  execFileSync('git', ['-C', projectPath, 'add', 'README.md']);
  execFileSync('git', ['-C', projectPath, '-c', 'user.name=Branchloom Fixture',
    '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Synthetic baseline']);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Disposable CLI session', path: projectPath });
  const card = store.createCard({ projectId: project.id,
    columnId: store.snapshot(project.id).columns[0]!.id, title: 'Explain synthetic result',
    description: 'Answer in plain text without changing files.' });
  const agent = store.saveAgent({ name: 'Real Codex CLI field check', kind: 'codex',
    command: 'codex', args: [], model: null, enabled: true });
  const events: SessionEvent[] = [];
  const expectedAnswer = 'BRANCHLOOM_SYNTHETIC_SESSION_OK_1205';
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => { resolveFinished = resolve; });
  const runner = new SessionRunner(store, (event) => events.push(event), () => resolveFinished());
  try {
    const session = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot',
      prompt: `Synthetic Branchloom session check. Do not edit files. Reply with only ${expectedAnswer}.` });
    await Promise.race([finished, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Codex CLI timed out')), 140_000))]);
    const saved = store.session(session.id);
    expect(saved.state).toBe('exited');
    expect(saved.exitCode).toBe(0);
    expect(saved.output.trim().length).toBeGreaterThan(0);
    expect(saved.output).toContain(expectedAnswer);
    expect(saved.lastOutputAt).not.toBeNull();
    expect(events.some((event) => event.type === 'output' && event.data.trim().length > 0)).toBe(true);
    expect(events.some((event) => event.type === 'state' && event.state === 'exited')).toBe(true);
    const raw = store.sessionRawLogForProject(project.id, card.id, session.id);
    expect(raw?.format).toBe('codex-jsonl');
    expect(raw?.text).toContain('"type":');
    expect(saved.output).not.toBe(raw?.text);
    expect(saved.output).not.toContain('"type":"thread.started"');
    expect(execFileSync('git', ['-C', projectPath, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
  } finally {
    runner.dispose();
    store.close();
    if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Synthetic session root escaped the temp folder.');
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
}, 150_000);
