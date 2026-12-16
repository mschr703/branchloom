// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangelogCommits } from '../../src/renderer/components/ChangelogCommits';
import { ChangelogInspector } from '../../src/renderer/components/ChangelogInspector';
import { changelogDigest } from '../../src/renderer/changelog-digest';
import type { ChangelogCommit, ChangelogPushReceipt, ProjectChangelog } from '../../src/shared/changelog';

const head: ChangelogCommit = {
  hash: '0'.repeat(40), committedAt: '2026-01-03T11:00:00Z', subject: 'Layout anpassen', authorName: 'Jo Git',
  sources: [{ kind: 'project-head' }, { kind: 'card-worktree', cardId: 'draft', cardTitle: 'Optionen' }],
  fileCount: 2, files: [
    { path: 'src/theme.css', additions: 10, deletions: 1 },
    { path: 'src/view.ts', additions: 2, deletions: 3 },
  ],
};
const draft: ChangelogCommit = {
  hash: '0'.repeat(7) + 'b'.repeat(33), committedAt: '2026-01-02T10:00:00Z', subject: 'Menü öffnen', authorName: 'Alex Git',
  sources: [{ kind: 'card-worktree', cardId: 'draft', cardTitle: 'Optionen' }],
  fileCount: 30, files: [{ path: 'src/menu.ts', additions: 500, deletions: 123 }],
};
const report: ProjectChangelog = {
  projectId: 'test', scope: 'saved-worktrees', period: 'week', state: 'ready',
  since: '2025-12-27T12:00:00Z', until: '2026-01-03T12:00:00Z', checkedAt: '2026-01-03T12:00:00Z',
  head: head.hash, commits: [head, draft], checkedWorktrees: 1, moreAvailable: false, issues: [],
  pushReceipts: [{ hash: head.hash, targetRef: 'origin/main', pushedAt: '2026-01-03T11:15:00Z' }],
  qaObservations: [], qaTotal: 0, reviewActivity: [], reviewTotal: 0,
  agentRuns: [{ id: 'run', cardId: 'draft', cardTitle: 'Optionen', agentName: 'Sample CLI',
    state: 'running', startedAt: draft.committedAt, endedAt: null, exitCode: null, origin: 'direct' }], agentRunTotal: 1,
  integrationReceipts: [{ cardId: 'merged', cardTitle: 'Schriften', integratedHead: head.hash,
    integratedAt: head.committedAt, targetBranch: 'main', headPresence: 'present', approvalMode: 'manual',
    review: null, test: null }], integrationTotal: 1,
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const open = vi.fn();
const rows = () => [...host.querySelectorAll<HTMLButtonElement>('button[data-commit]')];
const render = (result = report, gitAuthor = '') => act(() => {
  root.render(<ChangelogCommits result={result} gitAuthor={gitAuthor} onOpenCommit={open}
    cardLabel={(id) => id === 'draft' ? '#12' : '#27'} />);
});
const search = (value: string) => act(() => {
  const input = host.querySelector<HTMLInputElement>('input[type=search]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  open.mockClear();
});

describe('project history commits', () => {
  it('uses the entire hash for push receipts and opening the drawer, without inferring the agent', () => {
    render();
    const [first, second] = rows();
    expect(first?.textContent).toContain('Gepusht');
    expect(first?.textContent).toContain('Übernahme #27');
    expect(first?.textContent).not.toContain('#12');
    expect(second?.textContent).toContain('Worktree #12');
    expect(second?.textContent).toContain('Alex Git');
    expect(second?.textContent).not.toMatch(/Gepusht|Lokal|Sample CLI/i);
    expect(second?.dataset.commit).toBe(draft.hash);
    second!.click();
    expect(open).toHaveBeenCalledWith(draft);
  });

  it('shows the witnessed push, linked sessions and changes without calling Git authors agents', async () => {
    const run = { sessionId: 'original', agentId: 'a', agentName: 'Maple', cardId: 'card-a', cardTitle: 'Icon' };
    const pushedBy = { sessionId: 'other', agentId: 'b', agentName: 'Rowan', cardId: 'card-b', cardTitle: 'Merge' };
    const commit = { ...head, linkedRuns: [run] };
    const push = { ...report.pushReceipts![0]!, mainUpdate: { commits: [commit, draft], baseHash: 'f'.repeat(40), pushedBy } };
    const result = { ...report, commits: [commit, draft], pushReceipts: [push] };
    render(result);
    search('Maple');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.textContent).toContain('Maple');
    const entry = changelogDigest(result, 10, { kind: 'push' }).days[0]?.entries[0];
    expect(entry?.cardId).toBe('card-b');
    expect(entry?.detail).toContain(head.subject);
    const onOpenSession = vi.fn();
    const onOpenCard = vi.fn();
    const modal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
    const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
    try {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: () => {} });
      Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: () => {} });
      const inspect = (item: ChangelogPushReceipt) => act(() => {
        root.render(<ChangelogInspector result={result} detail={{ kind: 'push', push: item }}
          onClose={vi.fn()} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />);
      });
      inspect(push);
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      await act(async () => host.querySelector<HTMLButtonElement>('.cl-revision button')!.click());
      expect(writeText).toHaveBeenCalledWith(head.hash);
      expect(host.querySelector('.cl-revision [role=status]')?.textContent).toBe('Kopiert');
      const text = host.querySelector('dl')!.textContent;
      expect(text).toContain('Rowan');
      expect(text).not.toContain('Jo Git');
      expect(host.textContent).toContain('Git-Autor Jo Git');
      expect(host.textContent).toContain('Maple');
      expect(host.textContent).toContain('Icon');
      expect(host.textContent).toContain('Merge');
      const click = (label: string) => act(() => { [...host.querySelectorAll('button')]
        .find(node => node.textContent?.includes(label))!.click(); });
      click('Maple');
      expect(onOpenSession).toHaveBeenCalledWith('original');
      click('Icon');
      expect(onOpenCard).toHaveBeenCalledWith('card-a');
      inspect(report.pushReceipts![0]!);
      expect(host.querySelector('dl')?.textContent).toContain('Nicht belegt');
    } finally {
      act(() => root.render(null));
      for (const [name, descriptor] of [['showModal', modal], ['close', close]] as const) {
        if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
        else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
      }
    }
  });

  it('shows known file counts but no line totals for truncated, binary or unavailable details', () => {
    render({ ...report, commits: [head, draft, {
      ...head, hash: 'c'.repeat(40), fileCount: 1, files: [{ path: 'image.png', additions: null, deletions: null }],
    }, { hash: 'd'.repeat(40), subject: 'Älterer Commit', committedAt: draft.committedAt }] });
    const [full, partial, binary, unknown] = rows();
    expect(full?.textContent).toContain('2 Dateien');
    expect(full?.textContent).toContain('+12 −4');
    expect(partial?.textContent).toContain('30 Dateien');
    expect(partial?.textContent).not.toMatch(/\+500|−123/);
    expect(binary?.textContent).toContain('1 Datei');
    expect(binary?.textContent).not.toMatch(/\+0|−0/);
    expect(unknown?.textContent).not.toContain('Datei');
  });

  it('searches loaded paths, subjects, authors, hashes and linked cards within the chosen Git author', () => {
    render();
    for (const query of [' SRC\\Menu.ts ', 'MENÜ', 'alex git', 'BBBBBBBB', '#12', 'Optionen', 'draft']) {
      search(query);
      expect(rows().map((row) => row.dataset.commit)).toEqual([draft.hash]);
    }
    search('Schriften');
    expect(rows().map((row) => row.dataset.commit)).toEqual([head.hash]);
    render(report, 'Alex Git');
    expect(rows()).toHaveLength(0);
    expect(host.textContent).toContain('Keine passenden Commits');
    expect(host.textContent).toContain('nur geladene Pfade');
    search('');
    expect(rows().map((row) => row.dataset.commit)).toEqual([draft.hash]);
  });

  it('includes hidden rows in search and moves keyboard focus to the next page on expansion', () => {
    const commits = Array.from({ length: 11 }, (_, i) => ({
      hash: i.toString(16).padStart(40, '1'), subject: 'Revision ' + i, committedAt: head.committedAt,
    }));
    render({ ...report, commits, moreAvailable: true });
    expect(rows()).toHaveLength(10);
    search('Revision 10');
    expect(rows().map((row) => row.dataset.commit)).toEqual([commits[10]!.hash]);
    search('');
    const more = host.querySelector<HTMLButtonElement>('button:not([data-commit])')!;
    act(() => more.click());
    expect(rows()).toHaveLength(11);
    expect(document.activeElement).toBe(rows()[10]);
    expect(host.textContent).toContain('Weitere Commits wurden nicht geladen');
  });

  it('clears searches when changing projects and distinguishes missing Git data from no search results', () => {
    render();
    search('Optionen');
    render({ ...report, projectId: 'other', commits: [head] });
    expect(host.querySelector<HTMLInputElement>('input')?.value).toBe('');
    expect(rows().map((row) => row.dataset.commit)).toEqual([head.hash]);
    const empty = { ...report, head: null, commits: [] };
    render({ ...empty, state: 'no-commits' });
    expect(host.textContent).toContain('noch keinen Commit');
    render({ ...empty, state: 'no-repository' });
    expect(host.textContent).toContain('kein Git-Repository');
  });
});
