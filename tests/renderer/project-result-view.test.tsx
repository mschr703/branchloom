// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectResultView } from '../../src/renderer/components/ProjectResultView';
import type { ProjectSnapshot } from '../../src/shared/types';

type Props = ComponentProps<typeof ProjectResultView>;
const projectId = 'project';
const at = '2026-03-10T12:00:00Z';
const head = 'a'.repeat(40);
const live = { projectId, id: 'preview', head, state: 'live' };
const cardId = 'card-a';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl4bPgAAAAASUVORK5CYII=';
const shot = { id: 'qa1', cardId, endedAt: at, requestedUrl: 'https://example.invalid/page', viewportWidth: 1280, viewportHeight: 800, status: 'passed' };
const run = { projectId, id: 'run', cardId, branch: 'draft', state: 'ready', managed: true,
  port: 4242, url: 'http://127.0.0.1:4242/', output: 'hidden output' };
const cards = [cardId, 'card-b'].map((id, i) => ({ projectId, id, updatedAt: at, title: i ? 'Layout' : 'Import' }));
const snapshot = { project: { id: projectId }, cards } as ProjectSnapshot;
const remote = { workspaceId: 'workspace', projectId, expectedMemberId: 'member' };
const report = { projectId, head, commits: [{ hash: head, subject: 'Handle empty rows', committedAt: at }],
  integrationReceipts: [{ cardId, cardTitle: 'Import', integratedHead: head, integratedAt: at, headPresence: 'present', targetBranch: 'main' }] };

function studio() {
  return {
    projectChangelog: vi.fn().mockResolvedValue(report),
    integrationQueue: vi.fn().mockResolvedValue([{ cardId: 'card-b', projectId, state: 'queued', sourceHead: 'b'.repeat(40), updatedAt: at }]),
    projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head, available: true }),
    projectStaticPreviewStatus: vi.fn().mockResolvedValue(null),
    startProjectStaticPreview: vi.fn().mockResolvedValue(live),
    openProjectStaticPreview: vi.fn().mockResolvedValue(undefined),
    stopProjectStaticPreview: vi.fn().mockResolvedValue(null),
    cardDevEnvironment: vi.fn().mockResolvedValue(null),
    listProjectQaCaptures: vi.fn().mockResolvedValue({ items: [] }), cardQaScreenshot: vi.fn().mockResolvedValue(png),
    verifyCardDevEnvironment: vi.fn().mockResolvedValue(run),
    startCardDevEnvironment: vi.fn(), browserNewTab: vi.fn(), browserNavigate: vi.fn(),
    teamWorkspace: vi.fn().mockResolvedValue({ projects: [{ id: projectId, canStartAgent: true }],
      member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null } }),
    teamBoard: vi.fn().mockResolvedValue({ cards, recentMemberRuns: [], observedAt: at }),
    teamAgentSetup: vi.fn(),
    reviewBaseHistory: vi.fn().mockResolvedValue({ projectId, entries: [{
      revision: 3, commit: 'e'.repeat(40), adoptedAt: at,
      sources: cards.map(card => ({ cardId: card.id, runId: 'run-' + card.id })),
    }] }),
  };
}

const node = (selector: string) => document.querySelector<HTMLElement>('.project-result-view ' + selector);
const text = () => document.body.textContent;
const click = (suffix: string) => act(async () => { node('.project-result-' + suffix)!.click(); });

async function mount(api = studio(), options: Partial<Props> = {}) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value(this: HTMLDialogElement) {
      this.open = method === 'showModal';
    } });
    return () => saved ? Object.defineProperty(proto, method, saved) : Reflect.deleteProperty(proto, method);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const callbacks = { onClose: vi.fn(), onOpenCard: vi.fn(), onBrowser: vi.fn(), onChanges: vi.fn(), onFeed: vi.fn(), onCheck: vi.fn() };
  const render = (next: Partial<Props> = {}) => act(async () => {
    root.render(<ProjectResultView projectId={projectId} projectName="Demo" snapshot={snapshot}
      language="de" items={[]} {...callbacks} {...options} {...next} />);
  });
  onTestFinished(() => {
    act(() => root.unmount());
    restore.forEach(cleanup => cleanup());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  await render();
  return { api, render, ...callbacks };
}

it('links separate Git and draft evidence and opens only the selected static revision on request', async () => {
  const { api, onOpenCard, onClose, onFeed, onChanges } = await mount();
  const dialog = document.querySelector('dialog')!;
  expect(dialog.open).toBe(true);
  expect(document.activeElement).toBe(node('h2'));
  expect(text()).toContain('Handle empty rows');
  expect(text()).toContain('Im Git-Verlauf dieses Stands');
  expect(text()).toContain('Zur Übernahme vorgemerkt');
  expect(api.startProjectStaticPreview).not.toHaveBeenCalled();
  expect(api.openProjectStaticPreview).not.toHaveBeenCalled();
  await click('static');
  expect(api.startProjectStaticPreview).toHaveBeenCalledWith(projectId);
  expect(api.openProjectStaticPreview).toHaveBeenCalledWith(projectId);
  await click('stop');
  expect(api.stopProjectStaticPreview).toHaveBeenCalledWith(projectId);
  await click('link');
  expect(onOpenCard).toHaveBeenCalledWith(cardId);
  await click('feed'); await click('history');
  expect(onFeed).toHaveBeenCalledOnce();
  expect(onChanges).toHaveBeenCalledOnce();
  await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
  await click('close');
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('withdraws stale receipts and refuses a preview when HEAD changes during preparation', async () => {
  const api = studio();
  const changed = 'd'.repeat(40);
  api.startProjectStaticPreview.mockResolvedValue({ ...live, head: changed });
  await mount(api);
  api.projectStaticPreviewAvailability.mockResolvedValue({ head: changed, available: true });
  await click('static');
  expect(api.openProjectStaticPreview).not.toHaveBeenCalled();
  expect(text()).not.toContain('Im Git-Verlauf dieses Stands');
  expect(node('.project-result-static')).toBeNull();
  expect(node('[role=alert]')).toBeTruthy();
});

it('cancels preparation and ignores even a late successful response', async () => {
  const api = studio();
  let resolve!: (value: typeof live) => void;
  api.startProjectStaticPreview.mockReturnValue(new Promise(done => { resolve = done; }));
  await mount(api);
  await click('static');
  expect(node('.project-result-stop')?.textContent).toContain('abbrechen');
  await click('stop');
  await act(async () => { resolve(live); });
  expect(api.stopProjectStaticPreview).toHaveBeenCalledWith(projectId);
  expect(api.openProjectStaticPreview).not.toHaveBeenCalled();
});

it('reopens the same live revision without a restart and withdraws a stale live state', async () => {
  const api = studio();
  api.projectStaticPreviewStatus.mockResolvedValue(live);
  await mount(api);
  expect(text()).toContain('Vorschau läuft');
  await click('static');
  expect(api.startProjectStaticPreview).not.toHaveBeenCalled();
  expect(api.openProjectStaticPreview).toHaveBeenCalledOnce();
  api.projectStaticPreviewStatus.mockResolvedValue({ ...live, state: 'head-changed' });
  api.projectStaticPreviewAvailability.mockResolvedValue({ available: true, head: 'f'.repeat(40) });
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(text()).not.toContain('Vorschau läuft');
  expect(node('.project-result-static')).toBeNull();
});

it('separates local run evidence from adoption and excludes other projects, team content and superseded attempts', async () => {
  const api = studio();
  api.integrationQueue.mockResolvedValue([]);
  api.projectChangelog.mockResolvedValue({ ...report, integrationReceipts: [] });
  const item = { source: 'local', state: 'finished', projectId, cardId, id: 'item', sessionId: 'session', at,
    cardTitle: 'Import', label: 'Prozess beendet', agentName: 'Agent A', commit: 'e'.repeat(40), report: 'Hidden report' } as const;
  await mount(api, { items: [item,
    { ...item, cardId: 'card-b', projectId: 'another-project', label: 'Other project' },
    { ...item, cardId: 'card-b', source: 'team', label: 'Other scope' },
    { ...item, cardId: 'card-b', superseded: true, label: 'Earlier attempt' }] });
  expect(text()).toContain('Prozess beendet');
  expect(text()).toContain('e'.repeat(12));
  expect(text()).toContain('Keine Übernahme');
  expect(text()).not.toMatch(/Hidden report|Other project|Other scope|Earlier attempt|Im Git-Verlauf dieses Stands/);
});

it('rechecks managed worktrees before opening the browser and never starts a server', async () => {
  const api = studio();
  api.projectStaticPreviewAvailability.mockResolvedValue({ head, available: false });
  api.cardDevEnvironment.mockResolvedValue(run);
  const { onBrowser } = await mount(api);
  expect(node('.project-result-static')).toBeNull();
  expect(text()).toContain('index.html');
  expect(text()).not.toContain(run.output);
  expect(api.browserNavigate).not.toHaveBeenCalled();
  await click('draft');
  expect(api.verifyCardDevEnvironment).toHaveBeenCalledWith({ cardId, expectedRunId: run.id });
  expect(api.browserNavigate).toHaveBeenCalledWith(run.url);
  expect(onBrowser).toHaveBeenCalledOnce();
  api.verifyCardDevEnvironment.mockResolvedValue({ ...run, id: 'replacement' });
  await click('draft');
  expect(api.browserNewTab).toHaveBeenCalledOnce();
  expect(api.startCardDevEnvironment).not.toHaveBeenCalled();
  expect(node('[role=alert]')).toBeTruthy();
});

it('enlarges a saved local screenshot and links its own card and report, ignoring hidden cards and URLs', async () => {
  const api = studio();
  api.listProjectQaCaptures.mockResolvedValue({ items: [{ ...shot, cardId: 'other' }, shot, { ...shot, id: 'qa2' }] });
  api.cardQaScreenshot.mockResolvedValueOnce(png).mockResolvedValueOnce(shot.requestedUrl);
  const { onCheck, render } = await mount(api);
  expect(api.listProjectQaCaptures).toHaveBeenCalledWith(projectId);
  expect(api.cardQaScreenshot).toHaveBeenCalledTimes(2);
  expect(document.images).toHaveLength(1);
  expect(node('img')?.getAttribute('src')).toBe(png);
  expect(node('.project-result-capture')?.textContent).toContain('Import');
  expect(node('.project-result-capture time')?.getAttribute('datetime')).toBe(at);
  await click('capture');
  expect(node('.project-result-capture')?.getAttribute('aria-expanded')).toBe('true');
  await click('check');
  expect(onCheck).toHaveBeenCalledWith(cardId, shot.id);
  await render({ snapshot: { ...snapshot, cards: [] } });
  expect(document.images).toHaveLength(0);
  expect(text()).not.toContain('Gespeicherte QA-Aufnahmen');
});

it('limits image reads, rejects fake PNG data and discards late captures after switching to a team', async () => {
  const api = studio();
  api.listProjectQaCaptures.mockResolvedValue({ items: Array.from({ length: 5 }, (_, i) => ({ ...shot, id: 'qa' + i })) });
  api.cardQaScreenshot.mockResolvedValue('data:image/png;base64,c3ludGhldGlj');
  const { render } = await mount(api);
  expect(api.cardQaScreenshot).toHaveBeenCalledTimes(3);
  expect(document.images).toHaveLength(0);
  let resolve!: (image: string) => void;
  api.cardQaScreenshot.mockReturnValue(new Promise(done => { resolve = done; }));
  await click('refresh');
  await render({ remote, snapshot: null });
  await act(async () => { resolve(png); });
  expect(document.images).toHaveLength(0);
  expect(api.listProjectQaCaptures).toHaveBeenCalledTimes(2);
});

it('reads only authorized team evidence and clears it when the member changes', async () => {
  const { api } = await mount(studio(), { remote, snapshot: null });
  expect(api.teamBoard).toHaveBeenCalledWith(remote);
  expect(text()).toContain('Als Teambasis übernommen');
  expect(text()).toContain('Import');
  expect(text()).toContain('e'.repeat(12));
  api.teamWorkspace.mockResolvedValue({ projects: [{ id: projectId }],
    member: { id: 'other', workspaceId: remote.workspaceId, revokedAt: null } });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(text()).not.toContain('Import');
  expect(node('[role=alert]')).toBeTruthy();
  expect(node('footer')).toBeNull();
  for (const call of [api.teamAgentSetup, api.cardDevEnvironment, api.projectChangelog, api.listProjectQaCaptures, api.cardQaScreenshot,
    api.projectStaticPreviewAvailability, api.projectStaticPreviewStatus, api.integrationQueue]) expect(call).not.toHaveBeenCalled();
});

it('drops a team response if the account loses access during the read', async () => {
  const api = studio();
  api.teamWorkspace.mockResolvedValueOnce({ projects: [{ id: projectId, canStartAgent: true }],
    member: { id: remote.expectedMemberId, workspaceId: remote.workspaceId, revokedAt: null } })
    .mockRejectedValueOnce(Error('Access denied'));
  await mount(api, { remote, snapshot: null });
  expect(api.teamWorkspace).toHaveBeenCalledTimes(2);
  expect(node('[role=alert]')).toBeTruthy();
  expect(text()).not.toContain('Import');
  expect(text()).not.toContain('e'.repeat(12));
});

it('hides the previous project immediately on a scope mismatch', async () => {
  const { render } = await mount();
  expect(text()).toContain('Import');
  await render({ projectId: 'other' });
  expect(text()).not.toContain('Import');
  expect(node('.project-result-static')).toBeNull();
});

it.each([['en', 'Open static preview'], ['fr', 'Ouvrir l’aperçu statique'], ['zh-CN', '打开静态预览'],
  ['ru', 'Открыть статический просмотр']] as const)('uses the %s interface language', async (language, label) => {
  await mount(studio(), { language });
  expect(node('.project-result-static')?.textContent).toContain(label);
});
