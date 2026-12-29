// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { SetupHint } from '../../src/shared/setup-hints';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: ({ openCard }: { openCard?: { id: string } }) => <div data-testid="board-content">{openCard?.id}</div> }));
vi.mock('../../src/renderer/components/DecisionInbox', () => ({ DecisionInbox: ({ focusQuestion }: { focusQuestion?: string }) => <div data-testid="decisions">{focusQuestion}</div> }));
vi.mock('../../src/renderer/components/ProjectResultView', () => ({ ProjectResultView: ({ start, onClose, onCheck }: {
  start?: object; onClose: () => void; onCheck: (id: string, report: string) => void;
}) => <dialog open className="project-result-view">
  <button data-testid="results" onClick={onClose}>{JSON.stringify(start ?? null)}</button>
  <button data-testid="check" onClick={() => onCheck('rain', 'report')}>QA</button>
</dialog> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));

const HOUR = 3_600_000, returned = new Date(2026, 2, 4, 8, 0).getTime(), since = returned - 10 * HOUR;
const iso = (time: number) => new Date(time).toISOString();

async function app(seen: number | null, { hints = [] as SetupHint[] } = {}) {
  vi.useFakeTimers({ now: returned, toFake: ['Date'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  if (seen) localStorage.setItem('branchloom:last-here', JSON.stringify({ garden: { at: seen } }));
  const project = { id: 'garden', name: 'Garden', path: '/synthetic/garden', createdAt: '' };
  const card = (id: string, title: string) => ({ id, projectId: 'garden', title, description: '', columnId: 'todo', archivedAt: null, updatedAt: iso(since) });
  const session = (id: string, state: string) => ({ id, projectId: 'garden', cardId: id, agentId: 'mira', state, exitCode: state === 'failed' ? 1 : null, startedAt: iso(since + HOUR), endedAt: state === 'running' ? null : iso(since + 2 * HOUR), worktreePath: 'folder' });
  vi.stubGlobal('studio', {
    projects: async () => [project], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async () => ({ project, columns: [], cards: [card('rain', 'Rain'), card('music', 'Music')], agents: [{ id: 'mira', name: 'Mira', kind: 'claude' }], sessions: [session('music', 'running'), session('rain', 'failed')], notes: [], workflows: [],
      queue: { projectId: 'garden', state: 'off', items: [] }, runPause: { state: 'active', running: [] } } as unknown as ProjectSnapshot),
    agentQuestions: async () => [{ id: 'ask', projectId: 'garden', cardId: 'music', sessionId: 'music', receivable: true, delivery: 'open', answerId: null, sessionState: 'running', cardArchived: false, currentRevision: 1, cardRevision: 1, askedAt: iso(since + 3 * HOUR), question: 'At night too?' }],
    sessionRunEvidence: async ({ sessionId }: { sessionId: string }) => ({ projectId: 'garden', sessionId, cardId: sessionId, linkedQa: [], recentEvents: [] }),
    runResults: async () => [], integrationQueue: async () => [], setupHints: async () => hints, settleSetupHint: async () => undefined, onSetupHints: () => () => undefined,
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0,
    hostedTeamProject: async () => null, onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });
  await act(async () => root.render(<App />));
  const settle = async (selector: string) => { for (let i = 0; i < 12 && !mount.querySelector(selector); i++) await act(async () => { await vi.dynamicImportSettled(); }); return mount.querySelector<HTMLElement>(selector); };
  await settle('[data-testid=board-content]');
  const touch = () => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); });
  const click = (label: string) => act(async () => { const found = [...mount.querySelectorAll<HTMLButtonElement>('.return-report button')].find(entry => (entry.getAttribute('aria-label') ?? entry.textContent)!.includes(label)); if (!found) throw Error(`No ${label}`); found.click(); });
  return { mount, settle, touch, click };
}

it('greets the person after a night with what happened, and leads to every place', async () => {
  const { mount, settle, touch, click } = await app(since);
  expect(mount.querySelector('.return-report')).toBeNull();
  await touch();
  const report = await settle('.return-report');
  expect(report!.closest('.manager-corner')).not.toBeNull();
  expect(report!.textContent).toContain('Neu seit gestern, 22:00 Uhr');
  expect(report!.textContent).toContain('Hängt1Rain');
  expect(report!.textContent).toContain('Wartet auf dich1MusicAt night too?');
  await click('Rain');
  expect((await settle('[data-testid=results]'))!.textContent).toBe(JSON.stringify({ since, cardId: 'rain' }));
  // The page of the results has the room for itself. Afterwards the report is still there.
  expect(mount.querySelector('.return-report')).toBeNull();
  await act(async () => mount.querySelector<HTMLElement>('[data-testid=results]')!.click());
  await click('Music');
  expect((await settle('[data-testid=decisions]'))!.textContent).toBe('ask');
  expect(mount.querySelector('.return-report')).not.toBeNull();
  await click('Alle Ergebnisse');
  expect((await settle('[data-testid=results]'))!.textContent).toBe(JSON.stringify({ since }));
  await act(async () => mount.querySelector<HTMLElement>('[data-testid=results]')!.click());
  expect(mount.querySelector('.return-report')).toBeNull();
  // Opened by its own button, the page begins with today as before.
  await act(async () => mount.querySelector<HTMLElement>('.project-result-launcher')!.click());
  expect((await settle('[data-testid=results]'))!.textContent).toBe('null');
});

it('respects cancelled feedback navigation through the toolbar, sidebar and a link back to the current board', async () => {
  const { mount, settle } = await app(null);
  const ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  const click = (selector: string) => act(async () => mount.querySelector<HTMLElement>(selector)!.click());
  await click('.project-result-launcher');
  const draft = (await settle('[data-testid=results]'))!;
  draft.dataset.feedbackDiscard = 'Discard?';
  await click('.project-result-launcher');
  await click('.side-nav button[aria-label="Ideenraum"]');
  await click('[data-testid=check]');
  expect(ask).toHaveBeenCalledTimes(3);
  expect(draft.isConnected).toBe(true);
  expect(mount.querySelector('[data-testid=board-content]')!.textContent).toBe('');
  ask.mockReturnValueOnce(true);
  await click('[data-testid=check]');
  expect(ask).toHaveBeenCalledTimes(4);
  expect(draft.isConnected).toBe(false);
  expect(mount.querySelector('[data-testid=board-content]')!.textContent).toBe('rain');
});

it('focuses an open round editor instead of fetching the same report behind its back', async () => {
  const { mount, settle } = await app(null);
  const toolbar = mount.querySelector<HTMLButtonElement>('.project-result-launcher')!;
  const panel = document.createElement('section');
  panel.className = 'wf-round-results';
  panel.innerHTML = '<div data-feedback-editor><select disabled></select><textarea></textarea></div>';
  mount.querySelector('[data-testid=board-content]')!.append(panel);
  const field = panel.querySelector('textarea')!;
  field.value = 'Wrong platform';
  await act(async () => toolbar.click());
  expect(mount.querySelector('[data-testid=results]')).toBeNull();
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('Wrong platform');
  panel.remove();
  await act(async () => toolbar.click());
  expect(await settle('[data-testid=results]')).not.toBeNull();
});

it('returns from results to the opener or the visible navigation button, without moving another choice', async () => {
  const { mount, settle } = await app(null);
  const toolbar = mount.querySelector<HTMLButtonElement>('.project-result-launcher')!;
  const nav = [...mount.querySelectorAll<HTMLButtonElement>('nav.side-nav button')]
    .find(button => button.querySelector('.nav-label')?.textContent === 'Ergebnisse')!;
  const open = async (opener: HTMLButtonElement) => {
    opener.focus();
    await act(async () => opener.click());
    (await settle('[data-testid=results]'))!.focus();
  };
  const close = () => act(async () => mount.querySelector<HTMLElement>('[data-testid=results]')!.click());
  // A control inside .view-area becomes visible only after the open results dialog has unmounted.
  Object.defineProperty(nav, 'checkVisibility', { configurable: true, value: () => !mount.querySelector('[data-testid=results]') });
  await open(nav);
  await close();
  expect(document.activeElement).toBe(nav);
  await open(toolbar);
  toolbar.hidden = true;
  await close();
  expect(document.activeElement).toBe(nav);
  toolbar.hidden = false;
  await open(toolbar);
  await close();
  expect(document.activeElement).toBe(toolbar);
  await open(nav);
  const search = mount.querySelector<HTMLButtonElement>('.topbar .search-trigger')!;
  search.focus();
  await close();
  expect(document.activeElement).toBe(search);
});

it('says nothing on a first visit or after a short break', async () => {
  for (const seen of [null, returned - HOUR]) {
    const { mount, touch, settle } = await app(seen);
    await touch();
    expect(await settle('.return-report')).toBeNull();
    expect(mount.querySelector('[data-testid=board-content]')).not.toBeNull();
    localStorage.clear();
  }
});

it('lets the hint of the manager wait until the report is closed', async () => {
  const { mount, touch, settle, click } = await app(since, { hints: [{ kind: 'studio', announced: false }] });
  await touch();
  await settle('.return-report');
  expect(mount.querySelector('.setup-hint')).toBeNull();
  await click('Schließen');
  expect(mount.querySelector('.return-report')).toBeNull();
  expect(await settle('.setup-hint')).not.toBeNull();
});
