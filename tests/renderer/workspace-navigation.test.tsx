import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { projectNavigationStatus, WorkspaceNavigation, views } from '../../src/renderer/components/WorkspaceNavigation';
import { decisionNavigationStatus } from '../../src/renderer/decision-navigation';

describe('compact workspace navigation', () => {
  it('keeps every view reachable by its full name with one current destination', () => {
    const html = renderToStaticMarkup(createElement(WorkspaceNavigation, { activeView: 'memory', decisionCount: 0, onView: () => undefined }));
    expect((html.match(/<button /g) ?? [])).toHaveLength(views.length);
    expect((html.match(/aria-current="page"/g) ?? [])).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*aria-current="page"[^>]*aria-label="Memory"/);
    for (const view of views) expect(html).toContain(`aria-label="${view.name}"`);
    expect(html).toContain('aria-label="Erstellen"');
    expect(html).toContain('aria-label="Verlauf"');
    expect(html).not.toMatch(/aria-label="(Changelog|Aktivität|Zeitmaschine|Meilensteine)"/);
    expect(html).toContain('aria-label="Planung"');
    expect(html).toContain('aria-label="Weitere Ansichten"');
    expect(html).toContain('aria-label="Zusammenarbeit"');
    expect(html).toContain('aria-label="Wissen &amp; Entwurf"');
    expect(html).not.toMatch(/aria-label="(Werkzeuge|Verlauf &amp; Prüfung|Projektgespräch|Agenten|Webvorschau|Projekt-Terminal|Einstellungen)"/);
    expect(html.indexOf('aria-label="Entscheidungen"')).toBeLessThan(html.indexOf('aria-label="Verlauf"'));
    expect(html.indexOf('aria-label="Verlauf"')).toBeLessThan(html.indexOf('aria-label="Memory"'));
  });

  it('announces an open decision count without changing the destination name', () => {
    const html = renderToStaticMarkup(createElement(WorkspaceNavigation, { activeView: 'board', decisionCount: 3, onView: () => undefined }));
    expect(html).toContain('aria-label="Entscheidungen: 3 offen"');
    expect(html).toContain('class="nav-count" aria-hidden="true">3</span>');
  });

  it('shows an honest lower bound when older review pages exist and no stale count on project changes', () => {
    const snapshot = { project: { id: 'p' }, columns: [], cards: [], agents: [], sessions: [], workflows: [], queue: { state: 'off' } } as ProjectSnapshot;
    expect(decisionNavigationStatus(snapshot, 'p', { projectId: 'other', reviewCount: 7, questionCount: 0, hasMore: false })).toBeNull();
    expect(decisionNavigationStatus(snapshot, 'p', { projectId: 'p', reviewCount: 100, questionCount: 2, hasMore: true })).toEqual({ count: 102, hasMore: true });
    const html = renderToStaticMarkup(createElement(WorkspaceNavigation, { activeView: 'board', decisionCount: 102, decisionHasMore: true, onView: () => undefined }));
    expect(html).toContain('aria-label="Entscheidungen: mindestens 102 offen"');
    expect(html).toContain('class="nav-count" aria-hidden="true">102+</span>');
    const loading = renderToStaticMarkup(createElement(WorkspaceNavigation, { activeView: 'board', decisionCount: null, onView: () => undefined }));
    expect(loading).toContain('aria-label="Entscheidungen: offene Einträge werden geprüft"');
    expect(loading).not.toContain('102+');
  });

  it('uses only the current project snapshot for real sidebar counts', () => {
    const snapshot = { project: { id: 'p' }, cards: [{ archivedAt: null }, { archivedAt: '2026-01-01' }], sessions: [{ state: 'running' }, { state: 'stopped' }] } as ProjectSnapshot;
    expect(projectNavigationStatus(snapshot, 'other')).toBeNull();
    expect(projectNavigationStatus(null, 'p')).toBeNull();
    const status = projectNavigationStatus(snapshot, 'p');
    expect(status).toEqual({ activeCards: 1, runningSessions: 1 });
    const html = renderToStaticMarkup(createElement(WorkspaceNavigation, { activeView: 'board', decisionCount: 0, onView: () => undefined, status }));
    expect(html).toContain('aria-label="Projektstatus"');
    expect(html).toContain('aria-label="Agentensitzungen öffnen: 1 aktiv"');
    expect(html).toContain('1</strong> Lauf aktiv');
    expect(html).toContain('1</strong> Karte');
    expect(html).not.toContain('heute erledigt');
  });

  it('links observed running work from navigation without inventing a teammate or progress', () => {
    const snapshot = {
      project: { id: 'p' }, cards: [{ id: 'c1', title: 'Synthetic task', archivedAt: null }],
      agents: [{ id: 'a1', name: 'Codex fixture' }], sessions: [{ id: 's1', state: 'running', cardId: 'c1', agentId: 'a1' }],
    } as ProjectSnapshot;
    const status = projectNavigationStatus(snapshot, 'p');
    expect(status?.firstRunning).toEqual({ cardId: 'c1', cardTitle: 'Synthetic task', agentId: 'a1', agentName: 'Codex fixture' });
    const html = renderToStaticMarkup(createElement(WorkspaceNavigation, { activeView: 'board', decisionCount: 0, onView: () => undefined, onOpenCard: () => undefined, status }));
    expect(html).toContain('aria-label="Board: 1 aktive Agentenläufe"');
    expect(html).toContain('class="nav-running-indicator"');
    expect(html).toContain('Codex fixture');
    expect(html).toContain('Synthetic task');
    expect(html).not.toContain('70%');
  });

  it('shows only reported teammate viewing locations with names available to assistive technology', () => {
    const teammates = [
      { memberId: 'a', displayName: 'Ava Chen', view: 'board' as const, observedAt: '2026-11-28T12:00:00.000Z' },
      { memberId: 'b', displayName: 'Ben Wu', view: 'board' as const, observedAt: '2026-11-28T12:00:00.000Z' },
      { memberId: 'c', displayName: 'Mia Ko', view: 'workflows' as const, observedAt: '2026-11-28T12:00:00.000Z' },
    ];
    const html = renderToStaticMarkup(createElement(WorkspaceNavigation, { activeView: 'board', decisionCount: 0,
      onView: () => undefined, teammates }));
    expect(html).toContain('aria-label="Board · Aktuell hier: Ava Chen, Ben Wu"');
    expect(html).toContain('aria-label="Workflows · Aktuell hier: Mia Ko"');
    expect(html).toContain('class="nav-presence-face">AC</span>');
    expect(html).toContain('class="nav-presence-more">+1</span>');
    expect(html).not.toContain('Bearbeitet');
    const empty = renderToStaticMarkup(createElement(WorkspaceNavigation, { activeView: 'board', decisionCount: 0,
      onView: () => undefined }));
    expect(empty).not.toContain('nav-presence-face');
  });
});
