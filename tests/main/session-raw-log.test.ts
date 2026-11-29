import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_SESSION_RAW_LOG_CHARACTERS, StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-raw-log-'));
  roots.push(root);
  const dbPath = join(root, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic card' });
  const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  return { root, dbPath, store, project, card, agent };
}

describe('local Codex raw logs', () => {
  it('keeps a bounded per-session tail outside snapshots and survives a restart', () => {
    const { dbPath, store, project, card, agent } = fixture();
    const session = store.createSession({ cardId: card.id, agentId: agent.id });
    store.startCodexRawLog(session.id);
    store.appendCodexRawLog(session.id, 'A'.repeat(MAX_SESSION_RAW_LOG_CHARACTERS));
    store.appendCodexRawLog(session.id, 'B'.repeat(17));
    const raw = store.sessionRawLogForProject(project.id, card.id, session.id)!;
    expect(raw.text).toHaveLength(MAX_SESSION_RAW_LOG_CHARACTERS);
    expect(raw.text.endsWith('B'.repeat(17))).toBe(true);
    expect(raw.truncatedCharacters).toBe(17);
    expect(store.snapshot(project.id).sessions[0]).not.toHaveProperty('rawText');
    expect(JSON.stringify(store.snapshot(project.id))).not.toContain('B'.repeat(17));
    store.finishSession(session.id, 'stopped', null);
    store.appendCodexRawLog(session.id, 'after stop');
    expect(store.sessionRawLogForProject(project.id, card.id, session.id)?.text).not.toContain('after stop');
    store.close();
    const reopened = new StudioStore(dbPath);
    try { expect(reopened.sessionRawLogForProject(project.id, card.id, session.id)).toEqual(raw); }
    finally { reopened.close(); }
  });

  it('counts decoded characters even when the PTY output contains a NUL', () => {
    const { store, project, card, agent } = fixture();
    const session = store.createSession({ cardId: card.id, agentId: agent.id });
    store.startCodexRawLog(session.id);
    store.appendCodexRawLog(session.id, `${'x'.repeat(MAX_SESSION_RAW_LOG_CHARACTERS)}\0z`);
    const raw = store.sessionRawLogForProject(project.id, card.id, session.id)!;
    expect(raw.text).toHaveLength(MAX_SESSION_RAW_LOG_CHARACTERS);
    expect(raw.text.endsWith('\0z')).toBe(true);
    expect(raw.truncatedCharacters).toBe(2);
    store.close();
  });

  it('rejects a foreign project/card and leaves other sessions without a raw log', () => {
    const { root, store, project, card, agent } = fixture();
    const otherDir = join(root, 'other'); mkdirSync(otherDir);
    const otherProject = store.createProject({ name: 'Other project', path: otherDir });
    const otherCard = store.createCard({ projectId: otherProject.id, columnId: store.snapshot(otherProject.id).columns[0]!.id, title: 'Other card' });
    const session = store.createSession({ cardId: card.id, agentId: agent.id });
    store.startCodexRawLog(session.id);
    store.appendCodexRawLog(session.id, '{"type":"turn.started"}\n');
    store.finishSession(session.id, 'exited', 0);
    const resumed = store.createSession({ cardId: card.id, agentId: agent.id });
    expect(() => store.sessionRawLogForProject(otherProject.id, card.id, session.id)).toThrow();
    expect(() => store.sessionRawLogForProject(project.id, otherCard.id, session.id)).toThrow();
    expect(store.sessionRawLogForProject(project.id, card.id, resumed.id)).toBeNull();
    store.close();
  });

  it('creates the raw log table when reopening a database predating the feature', () => {
    const { dbPath, store, project, card, agent } = fixture();
    store.db.exec('DROP TABLE session_raw_logs');
    store.close();
    const reopened = new StudioStore(dbPath);
    try {
      const session = reopened.createSession({ cardId: card.id, agentId: agent.id });
      reopened.startCodexRawLog(session.id);
      reopened.appendCodexRawLog(session.id, '{"type":"turn.started"}\n');
      expect(reopened.sessionRawLogForProject(project.id, card.id, session.id)?.text).toContain('turn.started');
    } finally { reopened.close(); }
  });
});
