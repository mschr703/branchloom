import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionRunner } from '../../src/main/cli';
import { recordSessionProcess, sessionProcess } from '../../src/main/session-processes';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(async () => {
  await new Promise(resolve => setTimeout(resolve, 300));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function fixture(script: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-process-')));
  roots.push(root);
  const store = new StudioStore(join(root, 'store.sqlite'));
  const project = store.createProject({ name: 'Process', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Real process' });
  const agent = store.saveAgent({ name: 'Process fixture', kind: 'custom', command: process.execPath, args: ['-e', script], model: null, enabled: true });
  const runner = new SessionRunner(store, () => undefined, () => undefined);
  return { root, store, card, agent, runner };
}

describe('process of a run', () => {
  it('records the real process that was started, with its program and folder', async () => {
    const { root, store, card, agent, runner } = fixture('console.log("pid " + process.pid); setInterval(() => {}, 1000)');
    const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
    await expect.poll(() => store.session(session.id).output, { timeout: 8_000 }).toMatch(/pid \d+/);
    const saved = sessionProcess(store.db, session.id)!;
    expect(saved).toEqual({ sessionId: session.id, pid: Number(/pid (\d+)/.exec(store.session(session.id).output)![1]), executable: process.execPath, cwd: root, spawnedAt: expect.any(String) });
    expect(Math.abs(Date.parse(saved.spawnedAt) - Date.parse(session.startedAt))).toBeLessThan(5_000);
    const { identified } = store.db.prepare('SELECT identified_at AS identified FROM session_processes WHERE session_id = ?').get(session.id) as { identified: string };
    expect(Date.parse(identified) - Date.parse(saved.spawnedAt)).toBeGreaterThanOrEqual(0);
    expect(Date.parse(identified) - Date.parse(saved.spawnedAt)).toBeLessThan(5_000);
    runner.stop(session.id);
    runner.dispose();
    await new Promise(resolve => setTimeout(resolve, 500));
    store.close();
  }, 15_000);

  it('keeps the last proof of life when the app was closed during the run', () => {
    const { root, store, card, agent } = fixture('');
    const session = store.createSession({ cardId: card.id, agentId: agent.id, prompt: '' });
    recordSessionProcess(store.db, { sessionId: session.id, pid: 500, executable: '/opt/codex', cwd: root, spawnedAt: session.startedAt });
    store.db.prepare("UPDATE sessions SET last_output_at = '2026-12-22T10:00:00.000Z' WHERE id = ?").run(session.id);
    store.close();
    for (let start = 0; start < 2; start++) {
      const later = new StudioStore(join(root, 'store.sqlite'));
      expect(later.session(session.id).state).toBe('failed');
      expect(later.db.prepare('SELECT pid, seen_at FROM session_processes WHERE session_id = ?').get(session.id)).toEqual({ pid: 500, seen_at: '2026-12-22T10:00:00.000Z' });
      later.close();
    }
  });

  it('knows about typed text that was not sent yet and ignores what the terminal answers by itself', async () => {
    const { store, card, agent, runner } = fixture('setInterval(() => {}, 1000)');
    const session = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' });
    const type = (data: string) => { runner.writeRaw({ sessionId: session.id, data }); return runner.hasUnsentInput(session.id); };
    expect(runner.hasUnsentInput(session.id)).toBe(false);
    expect(type('\u001b[I')).toBe(false);
    expect(type('\u001b[12;4R\u001b[?1;2c\u001b]11;rgb:0000/0000/0000\u001b\\')).toBe(false);
    expect(type('\u001b[A')).toBe(false);
    expect(type('Bl')).toBe(true);
    expect(type('\u001b[D')).toBe(true);
    expect(type('ue\r')).toBe(false);
    expect(type('\u001b[200~line one\rline two\u001b[201~')).toBe(true);
    expect(type('\u0003')).toBe(false);
    expect(type('again')).toBe(true);
    runner.send({ sessionId: session.id, text: 'Done' });
    expect(runner.hasUnsentInput(session.id)).toBe(false);
    runner.stop(session.id);
    runner.dispose();
    await new Promise(resolve => setTimeout(resolve, 500));
    store.close();
  }, 15_000);
});
