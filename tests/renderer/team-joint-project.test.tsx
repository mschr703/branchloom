// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { TeamJointResults } from '../../src/renderer/components/TeamJointResults';
import type { JointOverview, JointResult } from '../../src/shared/team-joint-result';
import type { JointProjectPreview } from '../../src/shared/team-joint-project';
import type { StudioAPI } from '../../src/shared/types';

const id = (n: number) => n.toString().padStart(6, '0') + '00-0000-4000-8000-000000000001';
const session = { workspaceId: id(1), projectId: id(2), memberId: id(3) };
const scope = { ...session, groupId: id(4), revision: 1 };
const stamp = '2026-03-10T09:00:00Z', commit = 'a'.repeat(40), baseCommit = 'b'.repeat(40), fingerprint = 'c'.repeat(64);
const parts = [5, 6].map(n => ({ cardId: id(n), runId: id(n + 10), actorId: id(n + 20), fileCount: 1,
  generation: 1, digest: 'e'.repeat(64), sharedAt: stamp, canShare: true }));
const status: JointOverview = { ...scope, selection: 'd'.repeat(64), baseCommit, owner: true, fingerprint, parts };
const result: JointResult = { commit, baseCommit, fingerprint, fieldTest: null, builtAt: stamp,
  contributions: parts.map(({ cardId, runId }) => ({ cardId, runId, commit })),
  files: parts.map(({ cardId }, i) => ({ cardId, path: i ? 'menu.html' : 'index.html', bytes: 42, deleted: false,
    excerpt: 'changed file', truncated: false })) };
const group = { groupId: scope.groupId, revision: 1, locked: false, stale: false, state: 'unchecked',
  cardIds: parts.map(p => p.cardId), expectedCards: Object.fromEntries(parts.map(p => [p.cardId, 1])),
  runs: parts.map(({ cardId, runId }) => ({ cardId, runId, state: 'finished' })) };
const board = { projectName: 'Shop', recentMemberRuns: [], projectPauseState: 'active',
  cards: parts.map(({ cardId }, i) => ({ id: cardId, title: i ? 'Menü' : 'Katalog', coordination: { id: scope.groupId } })),
} as unknown as CollaborativeTeamBoard;
const frame = { kind: 'image' as const, width: 1280, height: 800, clipped: false, incomplete: false, links: [] };
const project: JointProjectPreview = { fingerprint, commit, baseCommit, viewport: 'desktop',
  page: 'index.html', pages: ['index.html', 'menu.html'], base: { ...frame, image: 'data:image/png;base64,YQ==' },
  current: { ...frame, image: 'data:image/png;base64,Yg==', links: [{ page: 'menu.html', x: 10, y: 30, width: 80, height: 30 }] },
  changes: [{ path: 'index.html', cardId: id(5), change: 'modified', state: 'complete',
    lines: [{ kind: 'removed', text: 'Old', oldLine: 3, newLine: null },
      { kind: 'added', text: '<script>new</script>', oldLine: null, newLine: 3 }] }] };

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.startsWith(text));
const click = (node: HTMLElement | null | undefined) => act(async () => { expect(node).toBeTruthy(); node!.click(); });
const step = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });

async function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    teamManagerCoordination: vi.fn(async () => ({ ...session, groups: [group] })),
    teamJointOverview: vi.fn<StudioAPI['teamJointOverview']>().mockResolvedValue(status),
    prepareTeamJointResult: vi.fn<StudioAPI['prepareTeamJointResult']>().mockResolvedValue(result),
    previewTeamJointProject: vi.fn<StudioAPI['previewTeamJointProject']>().mockImplementation(async input =>
      ({ ...project, page: input.page ?? project.page, viewport: input.viewport ?? 'desktop' })),
    publishTeamJointReport: vi.fn(), openTeamJointResult: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const polyfill = !proto.showModal;
  if (polyfill) {
    proto.showModal = function () { this.open = true; };
    proto.close = function () { this.open = false; };
  }
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    if (polyfill) { Reflect.deleteProperty(proto, 'showModal'); Reflect.deleteProperty(proto, 'close'); }
    vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const render = (value: CollaborativeTeamBoard = board) => act(async () => {
    root.render(<StrictMode><TeamJointResults {...session} board={value} members={null} /></StrictMode>);
  });
  await render();
  await click(find('.joint-trigger'));
  await click(find('.joint-build'));
  return { api, render };
}

it('opens only on demand and binds local links, widths and the plain-text comparison to one owner receipt', async () => {
  const { api } = await setup();
  expect(api.previewTeamJointProject).not.toHaveBeenCalled();
  await click(button('Projekt öffnen'));
  const input = { ...scope, commit, fingerprint, viewport: 'desktop', confirmed: true };
  expect(api.previewTeamJointProject).toHaveBeenCalledExactlyOnceWith(input);
  expect(find('iframe,webview')).toBeNull();
  expect(find('.joint-web-page img')?.getAttribute('src')).toBe('data:image/png;base64,Yg==');
  expect(find('.joint-project')?.textContent).toContain('Dokumentiere deine Probe lokal im Prüfbericht');
  expect(find('.trial-feedback-start')).toBeNull();
  await click(button('Git-Basis'));
  expect(find('.joint-web-page img')?.getAttribute('src')).toBe('data:image/png;base64,YQ==');
  await click(button('Änderungen'));
  expect(find('[data-kind=removed] code')?.textContent).toBe('Old');
  expect(find('[data-kind=added] code')?.textContent).toBe('<script>new</script>');
  expect(find('.joint-project script')).toBeNull();
  expect(api.previewTeamJointProject).toHaveBeenCalledOnce();
  await click(button('Prüfstand'));
  await click(find('[aria-label="Seite menu.html öffnen"]'));
  expect(api.previewTeamJointProject).toHaveBeenLastCalledWith({ ...input, page: 'menu.html' });
  await click(find('[aria-label="Mobil · 390 px"]'));
  expect(api.previewTeamJointProject).toHaveBeenLastCalledWith({ ...input, page: 'menu.html', viewport: 'mobile' });
  await click(button('Zum Prüfbericht'));
  expect(document.activeElement).toBe(button('Projekt öffnen'));
  expect(find('.joint-web-page')).toBeNull();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
});

const inspected = { ...frame, image: 'data:image/png;base64,Yg==',
  links: [{ page: 'menu.html', x: 10, y: 30, width: 80, height: 30 }],
  linkCheck: { present: ['menu.html'], missing: ['retired.html', 'other.html'], limited: false } };
const previous = { ...frame, image: 'data:image/png;base64,YQ==',
  linkCheck: { present: ['retired.html'], missing: ['menu.html'], limited: false } };

it('shows only this page and revision below the image, comparing just the same linked targets on both sides', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, pages: [...project.pages, 'retired.html', 'other.html'],
    current: inspected, base: previous });
  await click(button('Projekt öffnen'));
  const details = find('.joint-web-scroll + details.joint-page-links');
  expect(details?.hasAttribute('open')).toBe(false);
  expect(find('.joint-page-links summary')?.textContent).toContain('Prüfstand');
  expect(find('.joint-page-links summary')?.textContent).toContain('1 vorhanden · 2 Ziele fehlen');
  await click(find('.joint-page-links summary'));
  expect(details?.hasAttribute('open')).toBe(true);
  expect(details?.querySelector('button, a')).toBeNull();
  expect(details?.textContent).toContain('Zielseiten wurden nicht geöffnet');
  const rows = () => [...document.querySelectorAll('.joint-page-links li')].map(li =>
    [li.querySelector('bdi')?.textContent, li.querySelector('span')?.textContent]);
  // The selector includes other.html, but no visible link to that page was verified in the base.
  expect(rows()).toEqual([['retired.html', 'Fehlt · In der Git-Basis vorhanden'], ['other.html', 'Fehlt'],
    ['menu.html', 'Vorhanden']]);
  expect(document.querySelectorAll('.joint-web-link')).toHaveLength(1);
  await click(button('Git-Basis'));
  expect(find('.joint-page-links')?.hasAttribute('open')).toBe(false);
  expect(find('.joint-page-links summary')?.textContent).toContain('Git-Basis');
  expect(find('.joint-page-links summary')?.textContent).toContain('1 vorhanden · 1 Ziel fehlt');
  expect(rows()).toEqual([['menu.html', 'Fehlt · Im Prüfstand vorhanden'], ['retired.html', 'Vorhanden']]);
  await click(button('Änderungen'));
  expect(find('.joint-page-links')).toBeNull();
  expect(api.previewTeamJointProject).toHaveBeenCalledOnce();
  expect(api.openTeamJointResult).not.toHaveBeenCalled();
  expect(api.publishTeamJointReport).not.toHaveBeenCalled();
});

it('withholds partial evidence and avoids comparisons across limited, blocked or mismatched captures', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project,
    current: { ...inspected, incomplete: true }, base: { ...previous, clipped: true } });
  await click(button('Projekt öffnen'));
  expect(find('.joint-web-surface')?.textContent).toContain('unvollständig');
  expect(find('.joint-page-links')).toBeNull();
  await click(button('Git-Basis'));
  expect(find('.joint-web-surface')?.textContent).toContain('Ausschnitt');
  expect(find('.joint-page-links')).toBeNull();
  await click(button('Zum Prüfbericht'));
  for (const base of [{ ...previous, linkCheck: { ...previous.linkCheck, limited: true } },
    { ...previous, width: 390 }, { ...previous, incomplete: true }, { kind: 'script-shell' as const }]) {
    api.previewTeamJointProject.mockResolvedValueOnce({ ...project, current: inspected, base });
    await click(button('Projekt öffnen'));
    expect(find('.joint-page-links li span')?.textContent).toBe('Fehlt');
    await click(button('Zum Prüfbericht'));
  }
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project,
    current: { ...inspected, linkCheck: { ...inspected.linkCheck, limited: true } },
    base: { ...previous, linkCheck: { present: [], missing: [], limited: false } } });
  await click(button('Projekt öffnen'));
  expect(find('.joint-page-links summary')?.textContent).toContain('Auswahl');
  expect(find('.joint-page-links p')?.textContent).toContain('ersten 64');
  await click(button('Git-Basis'));
  expect(find('.joint-web-surface')?.textContent).toContain('Keine sichtbaren lokalen HTML-Verweise erkannt');
});

it('forgets a late image after live withdrawal and drops the open page on a pause', async () => {
  const { api, render } = await setup();
  await click(button('Projekt öffnen'));
  await render({ ...board, projectPauseState: 'paused' });
  expect(find('.joint-project')).toBeNull();
  expect(button('Projekt öffnen')?.disabled).toBe(true);
  await render();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, current: inspected });
  await click(button('Projekt öffnen'));
  expect(find('.joint-page-links')).toBeTruthy();
  let release!: (value: JointProjectPreview) => void;
  api.previewTeamJointProject.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  await click(find('.joint-web-link'));
  expect(find('.joint-web-surface')?.getAttribute('aria-busy')).toBe('true');
  expect(find('.joint-page-links')).toBeNull();
  api.teamJointOverview.mockResolvedValue({ ...status, fingerprint: null,
    parts: parts.map(p => ({ ...p, generation: 2, digest: null, sharedAt: null })) });
  await step();
  expect(find('.joint-project')).toBeNull();
  await act(async () => release({ ...project, current: inspected, page: 'menu.html' }));
  expect(document.body.textContent).not.toContain('retired.html');
  expect(find('dialog img, .joint-files, .joint-project, .joint-open')).toBeNull();
  expect(document.body.textContent).not.toContain('changed file');
});

it('rejects another receipt, unsupported image sources and untrusted error details', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, current: { ...frame, image: 'https://other.invalid/private.png' } });
  await click(button('Projekt öffnen'));
  expect(find('.joint-project img')).toBeNull();
  expect(find('[role=alert]')?.textContent).toContain('fehlgeschlagen');
  await click(button('Zum Prüfbericht'));
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, commit: 'e'.repeat(40) });
  await click(button('Projekt öffnen'));
  expect(find('.joint-project,.joint-result')).toBeNull();
  expect(find('[role=alert]')?.textContent).toContain('geändert');
  await click(button('Neu laden'));
  await click(find('.joint-build'));
  api.previewTeamJointProject.mockRejectedValueOnce(Error('private diagnostics'));
  await click(button('Projekt öffnen'));
  expect(document.body.textContent).not.toContain('private diagnostics');
  expect(find('.joint-project,.joint-result')).toBeNull();
});

it('opens the actual file comparison when static HTML is unavailable and identifies partial evidence', async () => {
  const { api } = await setup();
  api.previewTeamJointProject.mockResolvedValueOnce({ ...project, page: null, pages: [],
    current: { kind: 'missing' }, base: { kind: 'legacy' },
    changes: [{ ...project.changes[0]!, state: 'truncated' }] });
  await click(button('Projekt öffnen'));
  expect(button('Prüfstand')?.disabled).toBe(true);
  expect(find('.joint-web-hint')?.textContent).toContain('statische HTML-Datei');
  expect(find('.joint-diff')?.textContent).toContain('Gekürzte Ansicht');
  expect(find('.joint-diff-text')).toBeTruthy();
  expect(find('.joint-web-page')).toBeNull();
});
