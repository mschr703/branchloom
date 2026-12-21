// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectConflictRadarResult } from '../../src/shared/conflict-radar';
import { ProjectConflictBanner, ProjectConflictMonitor } from '../../src/renderer/components/ProjectConflictBanner';
import { CONFLICT_RADAR_REFRESH_MS } from '../../src/renderer/conflict-radar-schedule';

const base: ProjectConflictRadarResult = { projectId: 'p', checkedAt: '2026-11-23T20:00:00.000Z', state: 'idle', runningCount: 1,
  pairCount: 0, pairs: [], issues: [], reason: null };
const render = (result: ProjectConflictRadarResult) => renderToStaticMarkup(createElement(ProjectConflictBanner, {
  result, busy: false, onOpenCard: () => undefined, onRefresh: () => undefined,
}));

describe('project-wide conflict notice', () => {
  it('stays quiet when no comparison or no overlap exists', () => {
    expect(render(base)).toBe('');
    expect(render({ ...base, state: 'clear', runningCount: 2 })).toBe('');
  });

  it('names the affected cards, observed paths and incomplete checks', () => {
    const html = render({ ...base, state: 'overlap', runningCount: 3, pairCount: 1,
      pairs: [{ leftCardId: 'a', leftCardTitle: 'Erste Karte', rightCardId: 'b', rightCardTitle: 'Zweite Karte', commonPaths: ['src/shared.ts'], commonCount: 1 }],
      issues: [{ cardId: 'c', cardTitle: 'Dritte Karte', reason: 'Worktree fehlt.' }] });
    expect(html).toContain('Projektweites Konflikt-Radar');
    expect(html).toContain('1 Überschneidung');
    expect(html).toContain('Erste Karte');
    expect(html).toContain('Zweite Karte');
    expect(html).toContain('src/shared.ts');
    expect(html).toContain('Dritte Karte');
    expect(html).toContain('Unvollständig geprüft');
    expect(html).toContain('Erneut prüfen');
  });

  it('reports an IPC failure as unknown, without claiming a clear scan', () => {
    const html = render({ ...base, state: 'unknown', runningCount: null, reason: 'Git ist nicht erreichbar.' });
    expect(html).toContain('Konfliktprüfung unvollständig');
    expect(html).toContain('Anzahl laufender Sitzungen unbekannt');
    expect(html).toContain('Git ist nicht erreichbar.');
    expect(html).not.toContain('Keine Überschneidungen');
  });
});

function monitor() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const check = vi.fn<(projectId: string) => Promise<ProjectConflictRadarResult>>();
  vi.stubGlobal('studio', { reviewProjectConflicts: check });
  const host = document.createElement('div');
  const root = createRoot(host);
  const open = vi.fn();
  type Props = ComponentProps<typeof ProjectConflictMonitor>;
  const show = (ids: string[], running: Props['running'] = [], ended: string[] = []) => act(async () => {
    root.render(<ProjectConflictMonitor projectId="p" onOpenCard={open} running={running} sessions={[
      ...ids.map(id => ({ id, state: 'running' as const })), ...ended.map(id => ({ id, state: 'exited' as const })),
    ]} />);
  });
  const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(CONFLICT_RADAR_REFRESH_MS); });
  onTestFinished(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers(); vi.unstubAllGlobals();
  });
  return { check, host, show, tick, open };
}

describe('project conflict checks follow the running sessions', () => {
  it('discards a late warning when the last session exits, including a pending process exit', async () => {
    const ui = monitor();
    let finish!: (value: ProjectConflictRadarResult) => void;
    ui.check.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await ui.show(['a']);
    expect(ui.check).toHaveBeenCalledExactlyOnceWith('p');
    await ui.show([], [{ id: 'a', kind: 'agent' }], ['a']);
    await act(async () => { finish({ ...base, state: 'unknown', reason: 'Kartenstand hat sich während der Prüfung geändert.' }); });
    await ui.tick();
    expect(ui.host.textContent).toBe('');
    expect(ui.check).toHaveBeenCalledTimes(1);
  });

  it('serializes changes and checks only the latest set even when the number of sessions stays the same', async () => {
    const ui = monitor();
    let fail!: (error: Error) => void;
    ui.check.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValue({ ...base, state: 'overlap', runningCount: 2, pairCount: 1 });
    await ui.show(['a', 'b']);
    await ui.show(['a', 'c']);
    await ui.show(['c', 'd']);
    await ui.tick();
    expect(ui.check).toHaveBeenCalledTimes(1);
    await act(async () => { fail(Error('Veraltete Prüfung')); });
    expect(ui.check).toHaveBeenCalledTimes(2);
    expect(ui.host.textContent).toContain('1 Überschneidung');
    expect(ui.host.textContent).not.toContain('Veraltete Prüfung');
    await ui.show(['d', 'c']);
    expect(ui.check).toHaveBeenCalledTimes(2);
    await ui.tick();
    expect(ui.check).toHaveBeenCalledTimes(3);
    await ui.show([]);
    expect(ui.host.textContent).toBe('');
  });

  it('keeps individual worktree problems and basis changes visible for an older active session', async () => {
    const ui = monitor();
    ui.check.mockResolvedValueOnce({ ...base, state: 'unknown', reason: 'Worktree fehlt.' })
      .mockResolvedValueOnce({ ...base, basisChanges: [{ cardId: 'target', cardTitle: 'Diagramm',
        comparedFrom: 'abc', projectHead: 'def', commonHead: 'abc', sourceHead: 'abc', launchHead: 'abc',
        changes: [], changedCount: 0, relevantCount: 0, relation: 'behind' }] });
    await ui.show([], [{ id: 'background', kind: 'team-agent' }, { id: 'integration', kind: 'integration-test' }]);
    expect(ui.check).not.toHaveBeenCalled();
    await ui.show([], [{ id: 'older', kind: 'agent' }]);
    expect(ui.host.textContent).toContain('1 laufende Sitzung ·');
    expect(ui.host.textContent).toContain('Worktree fehlt.');
    await act(async () => ui.host.querySelector('button')!.click());
    expect(ui.check).toHaveBeenCalledTimes(2);
    expect(ui.host.textContent).toContain('Neuer Projektstand');
    await act(async () => ui.host.querySelector<HTMLButtonElement>('.basis-notice .project-conflict-pair button')!.click());
    expect(ui.open).toHaveBeenCalledExactlyOnceWith('target');
    await ui.show([]);
    expect(ui.host.textContent).toBe('');
  });
});
