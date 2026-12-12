import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordCodexObservedEvents } from '../../src/main/codex-observed-events';
import { projectChangelog } from '../../src/main/changelog';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); });

describe('persisted Codex event metadata', () => {
  it('keeps bounded, source-bound events after restart without raw CLI fields or cross-project leakage', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-codex-observed-'));
    roots.push(root);
    const dbPath = join(root, 'studio.sqlite');
    const firstPath = join(root, 'project-one'); mkdirSync(firstPath);
    const secondPath = join(root, 'project-two'); mkdirSync(secondPath);
    let store = new StudioStore(dbPath);
    const first = store.createProject({ name: 'First', path: firstPath });
    const second = store.createProject({ name: 'Second', path: secondPath });
    const firstCard = store.createCard({ projectId: first.id, columnId: store.snapshot(first.id).columns[0]!.id, title: 'Visible' });
    const secondCard = store.createCard({ projectId: second.id, columnId: store.snapshot(second.id).columns[0]!.id, title: 'Hidden' });
    const agent = store.saveAgent({ name: 'Codex test', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
    const firstSession = store.createSession({ cardId: firstCard.id, agentId: agent.id });
    const secondSession = store.createSession({ cardId: secondCard.id, agentId: agent.id });
    try {
      const event = { kind: 'command-finished' as const, result: 'completed' as const, exitCode: 0 };
      expect(recordCodexObservedEvents(store, firstSession.id, Array.from({ length: 100 }, () => event))).toBe(100);
      recordCodexObservedEvents(store, firstSession.id, Array.from({ length: 100 }, () => event));
      const extraFields = { kind: 'file-change' as const, result: 'unknown' as const, fileCount: 1,
        command: 'SECRET', path: 'C:/PRIVATE/SECRET.ts' };
      recordCodexObservedEvents(store, firstSession.id, [extraFields]);
      recordCodexObservedEvents(store, secondSession.id, [{ kind: 'error', result: 'failed' }]);
      const count = store.db.prepare('SELECT COUNT(*) AS count FROM codex_observed_events WHERE session_id = ?')
        .get(firstSession.id) as { count: number };
      expect(count.count).toBe(200);
      expect(JSON.stringify(store.db.prepare('SELECT * FROM codex_observed_events').all())).not.toContain('SECRET');
    } finally { store.close(); }
    store = new StudioStore(dbPath);
    try {
      const report = await projectChangelog(store, first.id, 'day', new Date());
      expect(report.codexEventTotal).toBe(200);
      expect(report.codexEvents).toHaveLength(120);
      expect(report.codexEvents?.[0]).toMatchObject({ sessionId: firstSession.id, cardId: firstCard.id,
        cardTitle: 'Visible', agentName: 'Codex test', kind: 'file-change', fileCount: 1 });
      expect(report.codexEvents?.some((entry) => entry.sessionId === secondSession.id)).toBe(false);
    } finally { store.close(); }
  });
});
