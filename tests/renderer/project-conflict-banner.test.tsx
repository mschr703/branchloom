// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectConflictRadarResult } from '../../src/shared/conflict-radar';
import { ProjectConflictBanner, ProjectConflictMonitor } from '../../src/renderer/components/ProjectConflictBanner';
import { projectConflictText } from '../../src/renderer/components/project-conflict-language';
import { CONFLICT_RADAR_REFRESH_MS } from '../../src/renderer/conflict-radar-schedule';
import type { LanguagePreference } from '../../src/renderer/language';
import { clearShown, leftInGerman, press, show } from './shown-language';

afterEach(clearShown);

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

  const pair = { leftCardId: 'a', leftCardTitle: 'Erste Karte', rightCardId: 'b', rightCardTitle: 'Zweite Karte', commonPaths: ['src/shared.ts'], commonCount: 1 };
  const overlap = { ...base, state: 'overlap' as const, runningCount: 3, pairCount: 1, pairs: [pair] };
  const behind = { cardId: 'c', cardTitle: 'Dritte Karte', comparedFrom: 'a'.repeat(40), projectHead: 'b'.repeat(40), commonHead: 'a', sourceHead: 'a', launchHead: 'a',
    changes: [{ path: 'src/part.ts', source: 'folder' as const, reference: 'src' }], changedCount: 4, relevantCount: 1, relation: 'behind' as const };
  const jargon = /Überschneidung|Worktree|Momentaufnahme|Git-Pfad|Sitzung|Radar/;
  const mount = async (result: ProjectConflictRadarResult, language: LanguagePreference = 'de', open = vi.fn(), refresh = vi.fn()) => {
    const host = await show(language, {}, <ProjectConflictBanner result={result} busy={false} onOpenCard={open} onRefresh={refresh} />);
    return { host, open, refresh, line: () => host.querySelector('summary .conflict-line-text')!.textContent };
  };

  it('says in one closed line which cards change the same file', async () => {
    expect(render(overlap)).toContain('<details');
    expect(render(overlap)).not.toMatch(/<details[^>]* open/);
    const { host, line } = await mount(overlap);
    expect(line()).toBe('„Erste Karte“ und „Zweite Karte“ ändern dieselbe Datei.');
    expect(host.textContent).not.toMatch(jargon);
    expect(host.querySelectorAll('summary')).toHaveLength(1);
  });

  it('shows cards, files and the next step on request', async () => {
    const { host, open, refresh } = await mount({ ...overlap, pairs: [{ ...pair, commonPaths: ['src/shared.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'], commonCount: 6 }] });
    const details = host.querySelector('.conflict-line-details')!;
    expect([...details.querySelectorAll('code')].map(item => item.textContent)).toEqual(['src/shared.ts', 'src/b.ts', 'src/c.ts']);
    expect(details.textContent).toContain('und 3 weitere');
    expect(details.textContent).toContain('beim Übernehmen der zweiten Karte einen Konflikt');
    await press(host, '.conflict-line-details li button');
    expect(open).toHaveBeenCalledExactlyOnceWith('a');
    await act(async () => [...details.querySelectorAll('button')].find(item => item.textContent === 'Erneut prüfen')!.click());
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('keeps to one line for many files, many cards and long titles', async () => {
    const line = async (more: Partial<ProjectConflictRadarResult>) => { const shown = (await mount({ ...overlap, ...more })).line(); await clearShown(); return shown; };
    expect(await line({ pairs: [{ ...pair, commonCount: 5 }] })).toBe('„Erste Karte“ und „Zweite Karte“ ändern 5 gleiche Dateien.');
    expect(await line({ pairCount: 14 })).toBe('Mehrere Karten ändern gleiche Dateien.');
    const long = await line({ pairs: [{ ...pair, leftCardTitle: 'Sehr lange Karte '.repeat(8), rightCardTitle: '🍅'.repeat(60) }] });
    expect(long!.length).toBeLessThan(190);
    expect(long).toContain('…“ und „🍅');
    expect(long).not.toContain('\uFFFD');
  });

  it('counts the pairs it does not list', async () => {
    const pairs = Array.from({ length: 12 }, (_, index) => ({ ...pair, leftCardId: `l${index}` }));
    const { host } = await mount({ ...overlap, pairs, pairCount: 14 });
    expect(host.querySelectorAll('.conflict-line-details li')).toHaveLength(5);
    expect(host.textContent).toContain('und 9 weitere');
  });

  it('needs no second line for a newer project or a card that could not be checked', async () => {
    const { host, line } = await mount({ ...overlap, basisChanges: [behind], issues: [{ cardId: 'd', cardTitle: 'Vierte Karte', reason: 'Git ist nicht erreichbar.' }] });
    expect(host.querySelectorAll('section')).toHaveLength(1);
    expect(line()).toContain('ändern dieselbe Datei.');
    expect(host.textContent).toContain('„Dritte Karte“ arbeitet mit einem älteren Stand des Projekts.');
    expect(host.textContent).toContain('src/part.ts');
    expect(host.textContent).toContain('Nicht geprüft'); expect(host.textContent).toContain('Vierte Karte'); expect(host.textContent).toContain('Git ist nicht erreichbar.');
  });

  it('says what it means when only the project is newer', async () => {
    expect((await mount({ ...base, basisChanges: [behind] })).line()).toBe('„Dritte Karte“ arbeitet mit einem älteren Stand des Projekts.');
    await clearShown();
    expect((await mount({ ...base, basisChanges: [behind, { ...behind, cardId: 'd' }] })).line()).toBe('2 Karten arbeiten mit einem älteren Stand des Projekts.');
  });

  it('reports an IPC failure as unknown, without claiming a clear scan', async () => {
    const { host, line } = await mount({ ...base, state: 'unknown', runningCount: null, reason: 'Git ist nicht erreichbar.' });
    expect(line()).toBe('Ob Karten gleiche Dateien ändern, konnte nicht geprüft werden.');
    expect(host.querySelector('.conflict-line-details')!.textContent).toContain('Git ist nicht erreichbar.');
    expect(host.querySelector('.has-overlap')).toBeNull();
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('leaves no German behind in %s', async language => {
    const names = ['Erste Karte', 'Zweite Karte', 'Dritte Karte', 'Vierte Karte'];
    for (const result of [{ ...overlap, basisChanges: [behind], issues: [{ cardId: 'd', cardTitle: 'Vierte Karte', reason: 'Git-Prüfung fehlgeschlagen.' }] }, { ...overlap, pairCount: 9 },
      { ...overlap, pairs: [{ ...pair, commonCount: 5 }] }, { ...base, basisChanges: [behind, { ...behind, relevantCount: 0 }] }, { ...base, state: 'unknown' as const, reason: 'Git-Prüfung fehlgeschlagen.' }]) {
      const { host } = await mount(result, language);
      expect(leftInGerman(host, language, projectConflictText, names)).toEqual([]);
      await clearShown();
    }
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
      .mockResolvedValue({ ...base, state: 'overlap', runningCount: 2, pairCount: 2 });
    await ui.show(['a', 'b']);
    await ui.show(['a', 'c']);
    await ui.show(['c', 'd']);
    await ui.tick();
    expect(ui.check).toHaveBeenCalledTimes(1);
    await act(async () => { fail(Error('Veraltete Prüfung')); });
    expect(ui.check).toHaveBeenCalledTimes(2);
    expect(ui.host.textContent).toContain('ändern gleiche Dateien.');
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
    expect(ui.host.textContent).toContain('Worktree fehlt.');
    await act(async () => ui.host.querySelector('button')!.click());
    expect(ui.check).toHaveBeenCalledTimes(2);
    expect(ui.host.textContent).toContain('„Diagramm“ arbeitet mit einem älteren Stand des Projekts.');
    await act(async () => ui.host.querySelector<HTMLButtonElement>('.conflict-line-details li button')!.click());
    expect(ui.open).toHaveBeenCalledExactlyOnceWith('target');
    await ui.show([]);
    expect(ui.host.textContent).toBe('');
  });
});
