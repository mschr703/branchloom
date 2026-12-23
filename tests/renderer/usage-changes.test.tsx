// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { RunGitChanges, UsageSession } from '../../src/shared/usage';
import { UsagePanel } from '../../src/renderer/components/UsagePanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { projectUsage } from '../../src/renderer/usage-data';

const now = Date.parse('2026-11-24T12:00:00.000Z');
const commit = (letter: string) => letter.repeat(40);
const changes = (added: number | null, removed: number | null, keys: string[], more: Partial<RunGitChanges> = {}): RunGitChanges =>
  ({ base: commit('a'), head: commit('b'), open: false, files: keys.length, added, removed, uncounted: 0, mixed: false, keys, ...more });
const run = (id: string, hour: number, own?: RunGitChanges): UsageSession => ({ id, cardId: `card-${id}`, cardTitle: id, agentId: 'codex', state: 'exited',
  startedAt: `2026-11-24T${String(hour).padStart(2, '0')}:00:00.000Z`, endedAt: `2026-11-24T${String(hour).padStart(2, '0')}:10:00.000Z`,
  exitCode: 0, origin: 'direct', workflowId: null, workflowName: null, ...(own ? { changes: own } : {}) });
const sum = (...sessions: UsageSession[]) => projectUsage({ truncated: false, sessions }, [], now, 7).changes;

describe('files and lines of several runs', () => {
  it('counts a file once, keeps lines per comparison and leaves out a comparison with other work', () => {
    const first = run('first', 8, changes(120, 30, ['login', 'style', 'test']));
    // The second run edits two of the same files again: 3 + 3 files, but only 4 different ones.
    const second = run('second', 9, changes(10, 5, ['login', 'style', 'docs']));
    expect(sum(first, first, second, run('neighbour', 10, changes(900, 900, ['login', 'other'], { mixed: true })), run('older', 10)))
      .toEqual({ comparedRuns: 2, mixedRuns: 1, files: 4, sharedFiles: 2, added: 130, removed: 35, uncounted: 0, partial: false });
  });

  it('keeps a measured zero apart from runs without a comparison', () => {
    expect(sum(run('idle', 8, changes(0, 0, [])))).toMatchObject({ comparedRuns: 1, files: 0, added: 0, removed: 0 });
    expect(sum(run('older', 8), run('files only', 9, changes(null, null, [], { files: 3 })))).toBeUndefined();
    expect(sum(run('neighbour', 8, changes(4, 0, ['x'], { mixed: true })))).toMatchObject({ comparedRuns: 0, mixedRuns: 1 });
  });

  it('gives a lower bound when not every file could be told apart', () => {
    expect(sum(run('large', 8, changes(5000, 0, ['a', 'b'], { files: 900, uncounted: 2 })), run('small', 9, changes(1, 1, ['c']))))
      .toMatchObject({ files: 900, partial: true, added: 5001, uncounted: 2 });
  });
});

describe('files and lines in the usage view', () => {
  let host: HTMLDivElement;
  let root: Root;
  const render = (sessions: UsageSession[], language: 'de' | 'en' = 'de') => {
    vi.stubGlobal('studio', { usageSessions: async () => ({ sessions, truncated: false }) });
    const snapshot = { project: { id: 'project' }, sessions: [], workflows: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex' }] } as unknown as ProjectSnapshot;
    return act(async () => root.render(<UiLanguageContext.Provider value={language}><UsagePanel snapshot={snapshot} now={now}
      onOpenCard={vi.fn()} onOpenSession={vi.fn()} onOpenWorkflow={vi.fn()} onShowAgent={vi.fn()} /></UiLanguageContext.Provider>));
  };
  const figures = () => Object.fromEntries([...host.querySelectorAll('.usage-changes dl > div')]
    .map(item => [item.querySelector('dt')!.textContent, item.querySelector('dd')!.textContent]));
  const section = () => host.querySelector('.usage-changes')!.textContent!;
  const rows = () => [...host.querySelectorAll<HTMLElement>('.usage-recent-row')];
  const titles = () => rows().map(row => row.querySelector('.usage-run-open')!.firstChild!.textContent);
  const lines = (title: string) => rows()[titles().indexOf(title)]!.querySelector<HTMLElement>('td.is-lines')!;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  it('names what was compared, how many runs it covers and what is left out', async () => {
    await render([run('first', 8, changes(1200, 30, ['login', 'style'])), run('second', 9, changes(10, 5, ['login'], { uncounted: 1 })),
      run('neighbour', 10, changes(900, 900, ['login'], { mixed: true })), run('older', 11)]);
    expect(figures()).toEqual({ 'Geänderte Dateien': '2', 'Hinzugefügte Zeilen': '1.210', 'Entfernte Zeilen': '35' });
    expect(section()).toContain('Verglichene Läufe: 2 von 4');
    expect(section()).toContain('Davon in mehreren Läufen: 1');
    expect(section()).toContain('nicht mitgezählt: 1');
    expect(section()).toContain('Bilder und sehr große Dateien');
    expect(section()).toContain('überschneiden');
  });

  it('shows missing comparisons as not recorded', async () => {
    await render([run('older', 8)]);
    expect(figures()).toEqual({ 'Geänderte Dateien': 'Nicht erfasst', 'Hinzugefügte Zeilen': 'Nicht erfasst', 'Entfernte Zeilen': 'Nicht erfasst' });
    expect(section()).toContain('Verglichene Läufe: 0 von 1');
    expect(section()).not.toContain('nicht mitgezählt');
  });

  it('shows a run without changes as zero', async () => {
    await render([run('idle', 8, changes(0, 0, []))]);
    expect(figures()).toEqual({ 'Geänderte Dateien': '0', 'Hinzugefügte Zeilen': '0', 'Entfernte Zeilen': '0' });
    expect(lines('idle').textContent).toContain('+0 −0');
  });

  it('shows the lines of each run with the exact comparison behind them and sorts by them', async () => {
    await render([run('small', 8, changes(4, 1, ['x'])), run('older', 9), run('large', 10, changes(1200, 30, ['x', 'y'], { open: true })),
      run('neighbour', 11, changes(90, 0, ['x'], { mixed: true })), run('files only', 7, changes(null, null, [], { files: 3 }))]);
    expect(lines('large').textContent).toContain('+1.200 −30');
    expect(lines('large').title).toBe('Geänderte Dateien: 2 · Vergleich: aaaaaaa bis bbbbbbb mit offenen Änderungen');
    expect(lines('small').title).toBe('Geänderte Dateien: 1 · Vergleich: aaaaaaa bis bbbbbbb');
    expect(lines('large').querySelector('.sr-only')!.textContent).toContain('Geänderte Dateien: 2');
    expect(lines('neighbour').textContent).toContain('+90 −0');
    expect(lines('neighbour').querySelector('small')!.textContent).toBe('mit anderen Änderungen');
    expect(lines('small').querySelector('small')).toBeNull();
    expect(lines('older').textContent).toBe('Nicht erfasst');
    expect(lines('files only').textContent).toContain('Nicht erfasst');
    expect(lines('files only').title).toContain('Geänderte Dateien: 3');
    const head = host.querySelector<HTMLButtonElement>('.usage-runs th.is-lines button')!;
    await act(async () => head.click());
    expect(titles()).toEqual(['large', 'neighbour', 'small', 'older', 'files only']);
    await act(async () => head.click());
    expect(titles()).toEqual(['small', 'neighbour', 'large', 'older', 'files only']);
  });

  it('reads the same figures in English', async () => {
    await render([run('first', 8, changes(1200, 30, ['login']))], 'en');
    expect(figures()).toEqual({ 'Changed files': '1', 'Added lines': '1,200', 'Removed lines': '30' });
    expect(lines('first').title).toBe('Changed files: 1 · Compared: aaaaaaa to bbbbbbb');
  });
});
