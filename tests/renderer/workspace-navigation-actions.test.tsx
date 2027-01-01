// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { SharedProjectNavigation, WorkspaceNavigation } from '../../src/renderer/components/WorkspaceNavigation';
import { ProjectHistoryNavigation } from '../../src/renderer/components/ProjectHistoryNavigation';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { resultPreviewCopy } from '../../src/renderer/components/result-preview-copy';

afterEach(() => { document.body.replaceChildren(); });

it.each(['local', 'shared'])('names the %s results button even when the sidebar only shows icons', async (mode) => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onResults = vi.fn();
  const onView = vi.fn();
  const render = (language: LanguagePreference, resultsActive: boolean) => act(async () => {
    const props = { activeView: 'board' as const, language, onView, onResults, resultsActive };
    root.render(mode === 'shared' ? <SharedProjectNavigation {...props} /> : <WorkspaceNavigation {...props} decisionCount={0} />);
  });
  try {
    for (const { value: language } of LANGUAGE_OPTIONS) {
      await render(language, false);
      const nav = host.querySelector('nav.side-nav')!;
      const label = resultPreviewCopy(language)('title');
      const buttons = nav.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`);
      expect(buttons).toHaveLength(1);
      expect(buttons[0].title).toBe(label);
      expect(buttons[0].textContent).toBe(label);
      expect(buttons[0].hasAttribute('aria-current')).toBe(false);
      buttons[0].click();
      await render(language, true);
      expect([...nav.querySelectorAll('[aria-current="page"]')]).toEqual([buttons[0]]);
    }
    expect(onResults).toHaveBeenCalledTimes(LANGUAGE_OPTIONS.length);
    expect(onView).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});

it.each(['local', 'shared'])('reveals an externally selected %s destination on horizontal and vertical overflow without moving focus', async (mode) => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (activeView: 'board' | 'memory') => act(async () => {
    const props = { activeView, onView: vi.fn() };
    root.render(mode === 'shared' ? <SharedProjectNavigation {...props} /> : <WorkspaceNavigation {...props} decisionCount={0} />);
  });
  try {
    await render('board');
    const nav = host.querySelector('nav')!;
    let width = 300;
    let height = 800;
    Object.defineProperties(nav, { clientWidth: { get: () => width }, scrollWidth: { value: 540 },
      clientHeight: { get: () => height }, scrollHeight: { value: 800 } });
    const board = nav.querySelector<HTMLButtonElement>('[aria-label="Board"]')!;
    const memory = nav.querySelector<HTMLButtonElement>('[aria-label="Memory"]')!;
    memory.scrollIntoView = vi.fn();
    board.focus();
    await render('memory');
    expect(memory.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(document.activeElement).toBe(board);
    await render('memory');
    width = 540;
    window.dispatchEvent(new Event('resize'));
    expect(memory.scrollIntoView).toHaveBeenCalledTimes(1);
    width = 300;
    window.dispatchEvent(new Event('resize'));
    expect(memory.scrollIntoView).toHaveBeenCalledTimes(2);
    width = 540; height = 600;
    window.dispatchEvent(new Event('resize'));
    expect(memory.scrollIntoView).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(board);
  } finally { await act(async () => root.unmount()); }
});

it('navigates the selected shared project directly, with presence only at reported destinations', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onView = vi.fn();
  const teammates = [{ memberId: 'm', displayName: 'Ada Tor', view: 'team' as const, observedAt: '2026-01-01T10:00:00Z' }];
  try {
    await act(async () => root.render(<SharedProjectNavigation activeView="calendar" onView={onView} teammates={teammates} />));
    const nav = host.querySelector('nav[aria-label="Gemeinsames Projekt"]')!;
    const buttons = [...nav.querySelectorAll('button')];
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Board', 'Ideenraum', 'Whiteboard', 'Workflows', 'Kalender', 'Team · Aktuell hier: Ada Tor',
      'Entscheidungen', 'Verlauf', 'Memory', 'Erstellen', 'Design',
    ]);
    expect(nav.querySelector('[aria-current="page"]')?.getAttribute('aria-label')).toBe('Kalender');
    expect(nav.querySelectorAll('.nav-presence')).toHaveLength(1);
    expect(nav.querySelector('.nav-count, .sidebar-status')).toBeNull();
    await act(async () => { buttons.forEach((button) => button.click()); });
    expect(onView.mock.calls.map(([id]) => id)).toEqual([
      'board', 'ideas', 'whiteboard', 'workflows', 'calendar', 'team', 'decisions', 'changelog', 'memory', 'create', 'design',
    ]);
    await act(async () => root.render(<SharedProjectNavigation activeView="create" language="en" onView={onView} />));
    expect(host.querySelector('nav[aria-label="Shared project"] button[aria-current="page"]')?.getAttribute('aria-label')).toBe('Create');
    await act(async () => root.render(<SharedProjectNavigation activeView="team" language="en" onView={onView} />));
    expect(host.querySelector('nav[aria-label="Shared project"] button[aria-label="History"]')).toBeTruthy();
    expect(host.querySelector('nav[aria-label="Shared project"] button[aria-current="page"]')?.getAttribute('aria-label')).toBe('Team');
    expect(host.querySelector('.nav-presence')).toBeNull();
  } finally { await act(async () => root.unmount()); }
});

it.each(['changelog', 'activity', 'milestones'] as const)('keeps the %s deep link under one history entry and routes via onView', async activeView => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onView = vi.fn();
  const teammates = [{ memberId: 'm', displayName: 'Ada Tor', view: 'activity' as const, observedAt: '2026-01-01T10:00:00Z' }];
  try {
    await act(async () => root.render(<>
      <WorkspaceNavigation activeView={activeView} decisionCount={0} onView={onView} teammates={teammates} />
      <ProjectHistoryNavigation view={activeView} language="de" onView={onView} />
    </>));
    expect(host.querySelector('.side-nav [aria-current]')?.getAttribute('aria-label')).toBe('Verlauf · Aktuell hier: Ada Tor');
    const controls = [...host.querySelectorAll<HTMLButtonElement>('[data-history-view]')];
    expect(controls.map(item => item.textContent)).toEqual(['Übersicht', 'Aktivität', 'Nutzung', 'Meilensteine']);
    expect(controls.filter(item => item.hasAttribute('aria-current')).map(item => item.dataset.historyView)).toEqual([activeView]);
    controls.forEach(button => button.click());
    expect(onView.mock.calls.flat()).toEqual(['changelog', 'activity', 'usage', 'milestones'].filter(id => id !== activeView));
  } finally { await act(async () => root.unmount()); }
});

it('opens the session view from the factual lower-left count, even when no run is active', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onView = vi.fn();
  const onOpenCard = vi.fn();
  try {
    await act(async () => { root.render(<WorkspaceNavigation activeView="board" decisionCount={0} onView={onView} onOpenCard={onOpenCard} status={{ activeCards: 2, runningSessions: 0 }} />); });
    expect(host.querySelector('.sidebar-status-live')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Agentensitzungen öffnen: 0 aktiv"]')!.click(); });
    expect(onView).toHaveBeenCalledWith('activity');

    await act(async () => { root.render(<WorkspaceNavigation activeView="board" decisionCount={0} onView={onView} onOpenCard={onOpenCard} status={{ activeCards: 2, runningSessions: 1, firstRunning: { cardId: 'c1', cardTitle: 'Synthetic task', agentName: 'Fixture agent' } }} />); });
    expect(host.querySelector('.sidebar-status-live')).not.toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('.sidebar-running-card')!.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('c1');
    expect(host.textContent).not.toMatch(/\d+\s*%/);
  } finally {
    await act(async () => { root.unmount(); });
  }
});
