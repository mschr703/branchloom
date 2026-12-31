import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ConflictRadarResult } from '../../src/shared/conflict-radar';
import type { ProjectSnapshot } from '../../src/shared/types';
import { ConflictRadarNotice } from '../../src/renderer/components/ConflictRadarNotice';
import { CardPanel } from '../../src/renderer/components/CardPanel';

const base: ConflictRadarResult = { cardId: 'first', sessionId: 'session', checkedAt: '2026-11-23T20:00:00.000Z', state: 'clear', ownChangedCount: 1, peers: [], reason: null };

describe('conflict radar notice', () => {
  it('shows concrete overlapping paths and the peer card', () => {
    const result: ConflictRadarResult = { ...base, state: 'overlap', peers: [{ cardId: 'second', cardTitle: 'Zweite Karte', sessionId: 'other', state: 'overlap', changedCount: 2, commonPaths: ['src/file.ts'], commonCount: 1, reason: null }] };
    const html = renderToStaticMarkup(createElement(ConflictRadarNotice, { result }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('Zweite Karte');
    expect(html).toContain('src/file.ts');
    expect(html).toContain('1 gemeinsame Datei');
  });

  it('labels a stopped card worktree comparison as a manual preflight', () => {
    const result: ConflictRadarResult = { ...base, scope: 'all-worktrees', sessionId: null, state: 'overlap', peers: [{ cardId: 'second', cardTitle: 'Beendete Karte', sessionId: null, state: 'overlap', changedCount: 1, commonPaths: ['src/file.ts'], commonCount: 1, reason: null }] };
    const html = renderToStaticMarkup(createElement(ConflictRadarNotice, { result }));
    expect(html).toContain('Karten-Worktrees vergleichen');
    expect(html).toContain('Beendete Karte');
    expect(html).toContain('src/file.ts');
    expect(html).not.toContain('mehreren laufenden Worktrees');
  });

  it('does not present an incomplete Git check as safe', () => {
    const result: ConflictRadarResult = { ...base, state: 'unknown', reason: 'Diese Sitzung verwendet keinen isolierten Worktree.', peers: [{ cardId: 'second', cardTitle: 'Zweite Karte', sessionId: 'other', state: 'unknown', changedCount: null, commonPaths: [], commonCount: 0, reason: 'Git-Status konnte nicht gelesen werden.' }] };
    const html = renderToStaticMarkup(createElement(ConflictRadarNotice, { result }));
    expect(html).toContain('vollständige Prüfung war nicht möglich');
    expect(html).toContain('Git-Status konnte nicht gelesen werden');
    expect(html).not.toContain('keine gemeinsamen geänderten');
  });

  it('puts the cards without a common file into one closed line below the others', () => {
    const peer = (cardTitle: string, more: object) => ({ cardId: cardTitle, cardTitle, sessionId: null, changedCount: 1, commonPaths: [], commonCount: 0, reason: null, ...more });
    const peers = [peer('Fertig A', { state: 'clear' }), peer('Wartet', { state: 'overlap', commonPaths: ['src/file.ts'], commonCount: 1 }),
      peer('Fertig B', { state: 'clear' }), peer('Gelöscht', { state: 'unknown', reason: 'Gespeicherter Karten-Worktree fehlt.' })];
    const show = (more: object) => renderToStaticMarkup(createElement(ConflictRadarNotice, { result: { ...base, scope: 'all-worktrees', ...more } as ConflictRadarResult })).split('<details');
    const [open = '', closed = ''] = show({ state: 'overlap', peers });
    expect(open).toContain('Wartet');
    expect(open).toContain('Gespeicherter Karten-Worktree fehlt.');
    expect(open).not.toContain('Fertig');
    expect(closed).toContain('2 Karten ohne gleiche Datei');
    expect(closed).toContain('Fertig A');
    expect(closed).toContain('Fertig B');
    expect(closed.slice(0, closed.indexOf('>'))).not.toContain('open');
    expect(show({ state: 'clear', peers: peers.slice(0, 1) })[1]).toContain('1 Karte ohne gleiche Datei');
    expect(show({ state: 'overlap', peers: peers.slice(1, 2) })).toHaveLength(1);
  });

  it('labels a clear result as a momentary observation', () => {
    const result: ConflictRadarResult = { ...base, peers: [{ cardId: 'second', cardTitle: 'Zweite Karte', sessionId: 'other', state: 'clear', changedCount: 1, commonPaths: [], commonCount: 0, reason: null }] };
    const html = renderToStaticMarkup(createElement(ConflictRadarNotice, { result }));
    expect(html).toContain('Momentaufnahme');
    expect(html).toContain('Ignorierte Dateien und spätere Änderungen werden nicht erfasst');
    expect(html).toContain('role="status"');
  });

  it('offers automatic refresh only for a running card drawer, while keeping manual recheck', () => {
    const date = '2026-11-23T20:00:00.000Z';
    const card = { id: 'first', projectId: 'project', columnId: 'todo', title: 'Synthetic card', description: '', priority: 'none' as const,
      labels: [], position: 0, createdAt: date, updatedAt: date, archivedAt: null };
    const snapshot: ProjectSnapshot = {
      project: { id: 'project', name: 'Synthetic', path: 'C:\\synthetic', createdAt: date },
      columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [card], agents: [{ id: 'agent', name: 'Local CLI', kind: 'custom', command: 'cmd', args: [], model: null, enabled: true }],
      sessions: [{ id: 'running', projectId: 'project', cardId: card.id, agentId: 'agent', state: 'running', startedAt: date, endedAt: null,
        exitCode: null, output: '', worktreePath: 'C:\\synthetic-tree' }],
      workflows: [], notes: [], queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    };
    const render = (state: 'running' | 'exited') => renderToStaticMarkup(createElement(CardPanel, { card, snapshot: {
      ...snapshot, sessions: snapshot.sessions.map((item) => ({ ...item, state })),
    }, mutate: async () => null, onClose: () => undefined, onOpenCard: () => undefined, focusWorktree: { target: 'integration', token: 1 } }));
    expect(render('running')).toContain('alle 30 Sekunden automatisch aktualisiert');
    expect(render('running')).toContain('Karten-Worktrees vergleichen');
    expect(render('exited')).not.toContain('alle 30 Sekunden automatisch aktualisiert');
    expect(render('exited')).toContain('Karten-Worktrees vergleichen');
  });
});
