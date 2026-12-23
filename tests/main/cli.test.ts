import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionEvent } from '../../src/shared/types';
import { resolveAgentLauncher, savedCardPlanningContext, SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import { sessionRunEvidence } from '../../src/main/session-evidence';

const roots: string[] = [];
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 300));
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
    catch (error) {
      // ConPTY can briefly retain handles after child.kill() on Windows.
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code ?? '')) throw error;
    }
  }
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-studio-pty-'));
  roots.push(root);
  const dbPath = join(root, 'store.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'PTY fixture', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Run a real process' });
  return { store, card, dbPath };
}

describe('real CLI process transports', () => {
  it('delivers saved card planning to an actual one-shot agent and records its source', async () => {
    const { store, card } = fixture();
    const root = roots[roots.length - 1]!;
    const script = join(root, 'capture-plan.cjs');
    const captured = join(root, 'captured-plan.txt');
    writeFileSync(script, 'require("node:fs").writeFileSync(process.argv[3], process.argv[2]);');
    store.updateCard({ id: card.id, planningArea: 'Onboarding',
      nextStep: 'Check the setup path in the running app', plannedDueDate: '2026-12-09' });
    const agent = store.saveAgent({ name: 'Plan fixture', kind: 'custom', command: process.execPath,
      args: [script, '{prompt}', captured], model: null, enabled: true });
    let finish!: (id: string) => void;
    const ended = new Promise<string>((resolve) => { finish = resolve; });
    const runner = new SessionRunner(store, () => undefined, (session) => finish(session.id));
    try {
      const session = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' });
      await Promise.race([ended, new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Plan fixture did not exit')), 10_000))]);
      const delivered = readFileSync(captured, 'utf8');
      expect(delivered).toContain('Synthetic task');
      expect(delivered).toContain('Task: Run a real process\nArea: Onboarding');
      expect(delivered).toContain('Next planned step for this card: Check the setup path in the running app');
      // A date helps to plan the board. It says nothing about the work.
      expect(delivered).not.toContain('2026-12-09');
      expect(sessionRunEvidence(store, { projectId: card.projectId, sessionId: session.id }).launch?.sources).toContain('saved-card-plan');
    } finally { runner.dispose(); store.close(); }
  }, 15_000);

  it('does not invent a planning section for empty saved fields', () => {
    expect(savedCardPlanningContext({ planningArea: null, nextStep: null, plannedDueDate: null })).toBe('');
  });

  it('keeps synthetic Codex JSONL events separately from the readable transcript', async () => {
    const { store, card } = fixture();
    const script = join(roots[roots.length - 1]!, 'codex-fixture.cjs');
    const shim = join(roots[roots.length - 1]!, 'codex.cmd');
    writeFileSync(script, 'console.log(JSON.stringify({type:"turn.started",private_prompt:"synthetic secret"})); console.log(JSON.stringify({type:"item.completed",item:{type:"command_execution",command:"synthetic command",exit_code:0,aggregated_output:""}})); console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Visible result"}})); process.stdout.write(JSON.stringify({type:"turn.completed",usage:{input_tokens:500,cached_input_tokens:400,output_tokens:15}}));');
    writeFileSync(shim, '@ECHO off\r\n"%_prog%" "%dp0%\\codex-fixture.cjs" %*\r\n');
    const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: shim, args: [], model: null, enabled: true });
    let finish!: (id: string) => void;
    const ended = new Promise<string>((resolve) => { finish = resolve; });
    const runner = new SessionRunner(store, () => undefined, (session) => finish(session.id));
    try {
      const session = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task' });
      await Promise.race([ended, new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Codex fixture did not exit')), 10_000))]);
      const saved = store.session(session.id);
      const raw = store.sessionRawLogForProject(card.projectId, card.id, session.id)!;
      expect(saved.output).toContain('Visible result');
      expect(saved.output).not.toContain('synthetic secret');
      expect(raw.text).toContain('synthetic secret');
      expect(raw.truncatedCharacters).toBe(0);
      const usage = store.usageSessions({ projectId: card.projectId, since: new Date(Date.now() - 3_600_000).toISOString() });
      expect(usage.sessions[0]?.tokens).toEqual({ inputTokens: 500, cachedInputTokens: 400, outputTokens: 15 });
      expect(sessionRunEvidence(store, { projectId: card.projectId, sessionId: session.id }).tokens).toEqual(usage.sessions[0]?.tokens);
      expect(usage.sessions[0]?.work).toMatchObject({ commands: 1, tools: 0, partial: false });
      expect(JSON.stringify(usage)).not.toContain('synthetic secret');
      const observed = store.db.prepare('SELECT kind, result, exit_code, file_count FROM codex_observed_events WHERE session_id = ? ORDER BY id').all(session.id);
      expect(observed).toEqual([
        { kind: 'turn-started', result: null, exit_code: null, file_count: null },
        { kind: 'command-finished', result: 'completed', exit_code: 0, file_count: null },
        { kind: 'turn-completed', result: null, exit_code: null, file_count: null },
      ]);
    } finally { runner.dispose(); store.close(); }
  }, 15_000);
  it('streams output, persists it, and records a successful exit', async () => {
    const { store, card } = fixture();
    const agent = store.saveAgent({ name: 'Node fixture', kind: 'custom', command: process.execPath, args: ['-e', 'console.log("REAL_PTY_OK")'], model: null, enabled: true });
    const events: SessionEvent[] = [];
    let finish!: (value: string) => void;
    const ended = new Promise<string>((resolve) => { finish = resolve; });
    const runner = new SessionRunner(store, (event) => events.push(event), (session) => finish(session.id));
    const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
    const finishedId = await Promise.race([ended, new Promise<string>((_, reject) => setTimeout(() => reject(new Error('PTY did not exit')), 10_000))]);
    expect(finishedId).toBe(session.id);
    expect(store.session(session.id).state).toBe('exited');
    expect(store.session(session.id).output).toContain('REAL_PTY_OK');
    expect(events.some((event) => event.type === 'output' && event.data.includes('REAL_PTY_OK'))).toBe(true);
    runner.dispose();
    store.close();
  }, 15_000);

  it('runs a synthetic Antigravity-shaped CLI through the real PTY with column flags', async () => {
    const { store, card } = fixture();
    const root = mkdtempSync(join(tmpdir(), 'jarvis-studio-agy-'));
    roots.push(root);
    const script = join(root, 'agy-fixture.cjs');
    writeFileSync(script, 'console.log("AGY_ARGS=" + JSON.stringify(process.argv.slice(2)))');
    const agent = store.saveAgent({ name: 'Antigravity fixture', kind: 'antigravity', command: process.execPath, args: [script], model: null, enabled: true });
    store.updateColumn({ id: card.columnId, agentId: agent.id, model: 'synthetic-model', effort: 'high' });
    let finish!: (id: string) => void;
    const ended = new Promise<string>((resolve) => { finish = resolve; });
    const runner = new SessionRunner(store, () => undefined, (session) => finish(session.id));
    try {
      const session = runner.start({ cardId: card.id, mode: 'one-shot', prompt: 'Synthetic task' });
      await Promise.race([ended, new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Fake agy did not exit')), 10_000))]);
      const saved = store.session(session.id);
      expect(saved.state).toBe('exited');
      expect(saved.output).toContain('AGY_ARGS=');
      expect(saved.output.replace(/\s+/g, ' ')).toMatch(/"--model","synthetic-model","--effort","high","-p","Work on this card.*Synthetic task"/);
    } finally {
      runner.dispose();
      store.close();
    }
  }, 15_000);

  it('stops an explicitly launched long-running process', async () => {
    const { store, card } = fixture();
    const agent = store.saveAgent({ name: 'Waiting fixture', kind: 'custom', command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
    runner.stop(session.id);
    expect(store.session(session.id).state).toBe('stopped');
    runner.dispose();
    store.close();
  });

  it('keeps a running card for review when the app closes', () => {
    const { store, card, dbPath } = fixture();
    const agent = store.saveAgent({ name: 'Shutdown fixture', kind: 'custom', command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const events: SessionEvent[] = [];
    const runner = new SessionRunner(store, (event) => events.push(event), () => undefined);
    const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
    runner.dispose();
    expect(store.session(session.id).state).toBe('failed');
    expect(store.interruptedSessions(card.projectId).map((item) => item.sessionId)).toContain(session.id);
    expect(store.session(session.id).output).toContain('not replayed');
    expect(events.some((event) => event.state === 'stopped')).toBe(false);
    store.close();
    const reopened = new StudioStore(dbPath);
    try {
      expect(reopened.interruptedSessions(card.projectId).map((item) => item.sessionId)).toEqual([session.id]);
      expect(reopened.session(session.id).output.match(/not replayed/g)).toHaveLength(1);
    } finally { reopened.close(); }
  });

  it('requires isolated worktrees before a second manual card runs', () => {
    const { store, card } = fixture();
    const second = store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Another manual task' });
    const agent = store.saveAgent({ name: 'Waiting fixture', kind: 'custom', command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const firstRun = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
    expect(() => runner.start({ cardId: second.id, agentId: agent.id, prompt: '' })).toThrow('eigenen Git-Worktree');
    expect(() => runner.start({ cardId: second.id, agentId: agent.id, prompt: '', useWorktree: true })).toThrow('eigenen Git-Worktree');
    expect(store.session(firstRun.id).state).toBe('running');
    expect(store.latestSession(second.id)).toBeNull();
    expect(store.cardWorktree(second.id)).toBeNull();
    runner.stop(firstRun.id);
    runner.dispose();
    store.close();
  });

  it('unwraps a simple npm CMD shim to Node without running the batch file', async () => {
    const { store, card } = fixture();
    const root = mkdtempSync(join(tmpdir(), 'jarvis-studio-shim-'));
    roots.push(root);
    const script = join(root, 'agent.js');
    const shim = join(root, 'agent.cmd');
    writeFileSync(script, 'console.log("SHIM_OK")');
    writeFileSync(shim, '@ECHO off\r\nECHO THIS_BATCH_MUST_NOT_RUN\r\n"%_prog%" "%dp0%\\agent.js" %*\r\n');
    const launcher = resolveAgentLauncher(shim);
    expect(launcher?.prefixArgs).toEqual([script]);
    const agent = store.saveAgent({ name: 'Shim fixture', kind: 'custom', command: shim, args: [], model: null, enabled: true });
    let finish!: (id: string) => void;
    const ended = new Promise<string>((resolve) => { finish = resolve; });
    const runner = new SessionRunner(store, () => undefined, (session) => finish(session.id));
    const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
    await Promise.race([ended, new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Shim did not exit')), 10_000))]);
    expect(store.session(session.id).output).toContain('SHIM_OK');
    expect(store.session(session.id).output).not.toContain('THIS_BATCH_MUST_NOT_RUN');
    runner.dispose();
    store.close();
  }, 15_000);

  it('validates and applies a bounded terminal resize only while running', async () => {
    const { store, card } = fixture();
    const agent = store.saveAgent({ name: 'Resize fixture', kind: 'custom', command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
    expect(() => runner.resize({ sessionId: session.id, cols: 80, rows: 25 })).not.toThrow();
    expect(() => runner.resize({ sessionId: session.id, cols: 100, rows: 40 })).not.toThrow();
    expect(() => runner.resize({ sessionId: session.id, cols: 0, rows: 40 })).toThrow('Terminalgröße');
    expect(() => runner.resize({ sessionId: session.id, cols: 100.5, rows: 40 })).toThrow('Terminalgröße');
    runner.stop(session.id);
    expect(() => runner.resize({ sessionId: session.id, cols: 100, rows: 40 })).toThrow('läuft nicht');
    runner.dispose();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    store.close();
  }, 15_000);

  it('recovers an interrupted session as failed without replaying it', () => {
    const { store, card, dbPath } = fixture();
    const agent = store.agents()[0]!;
    const original = store.createSession({ cardId: card.id, agentId: agent.id });
    store.appendOutput(original.id, 'Synthetic output before interruption.');
    store.close();
    const reopened = new StudioStore(dbPath);
    const recovered = reopened.session(original.id);
    expect(recovered.state).toBe('failed');
    expect(recovered.endedAt).not.toBeNull();
    expect(recovered.output).toContain('Synthetic output before interruption.');
    expect(recovered.output).toContain('restarted');
    const events: SessionEvent[] = [];
    const runner = new SessionRunner(reopened, (event) => events.push(event), () => undefined);
    expect(events).toHaveLength(0);
    expect(() => runner.send({ sessionId: original.id, text: 'retry' })).toThrow('not running');
    expect(() => runner.stop(original.id)).toThrow('not running');
    expect(reopened.snapshot(card.projectId).sessions).toHaveLength(1);
    runner.dispose();
    reopened.close();
    const secondOpen = new StudioStore(dbPath);
    expect(secondOpen.session(original.id).output).toBe(recovered.output);
    secondOpen.close();
  });
});
