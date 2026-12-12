import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CardPanel, inactiveInteractiveMinutes } from '../../src/renderer/components/CardPanel';
import type { ProjectSnapshot, Session } from '../../src/shared/types';

vi.mock('../../src/renderer/session-input-mode', () => ({ useSessionInputMode: () => 'interactive' }));

const now = Date.parse('2026-12-12T12:00:00.000Z');
const session: Session = {
  id: 'run', projectId: 'project', cardId: 'card', agentId: 'codex', state: 'running',
  startedAt: new Date(now - 60 * 60_000).toISOString(), endedAt: null, exitCode: null,
  output: 'Sitzung läuft', lastOutputAt: new Date(now - 16 * 60_000).toISOString(),
};

const snapshot: ProjectSnapshot = {
  project: { id: 'project', name: 'Synthetic', path: 'C:\\synthetic', createdAt: session.startedAt },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: 'codex', model: null, effort: null }],
  cards: [{ id: 'card', projectId: 'project', columnId: 'todo', title: 'Synthetic card', description: '', priority: 'none', labels: [], position: 0, createdAt: session.startedAt, updatedAt: session.startedAt, archivedAt: null }],
  agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [session], workflows: [], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

afterEach(() => vi.useRealTimers());

describe('direct interactive card run inactivity', () => {
  it('uses the last saved output time, and falls back to start only when no valid output time exists', () => {
    expect(inactiveInteractiveMinutes(session, 'interactive', now)).toBe(16);
    expect(inactiveInteractiveMinutes({ ...session, lastOutputAt: new Date(now - 14 * 60_000).toISOString() }, 'interactive', now)).toBeNull();
    expect(inactiveInteractiveMinutes({ ...session, lastOutputAt: null, startedAt: new Date(now - 15 * 60_000).toISOString() }, 'interactive', now)).toBe(15);
    expect(inactiveInteractiveMinutes({ ...session, lastOutputAt: 'invalid' }, 'interactive', now)).toBe(60);
    expect(inactiveInteractiveMinutes({ ...session, startedAt: 'invalid', lastOutputAt: null }, 'interactive', now)).toBeNull();
    expect(inactiveInteractiveMinutes({ ...session, state: 'stopped' }, 'interactive', now)).toBeNull();
    expect(inactiveInteractiveMinutes(session, 'one-shot', now)).toBeNull();
    expect(inactiveInteractiveMinutes(session, 'unknown', now)).toBeNull();
  });

  it('shows the measured warning and one Stoppen action while the card remains in its existing column', () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const html = renderToStaticMarkup(createElement(CardPanel, {
      card: snapshot.cards[0]!, snapshot, mutate: async <T,>(action: () => Promise<T>) => action(),
      onClose: () => undefined, onOpenCard: () => undefined,
    }));
    expect(html).toContain('Seit 16 Min. keine neue lesbare Ausgabe');
    expect(html).toContain('Der Lauf gilt weiter als laufend.');
    expect(html.match(/> Stoppen<\/button>/g)).toHaveLength(1);
    expect(html).toContain('<dt>Stand</dt><dd>To Do · Agent läuft</dd>');
    expect(html).not.toContain('Für Review vormerken');
  });
});
