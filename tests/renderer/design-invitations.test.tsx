// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { GlobalInboxItem } from '../../src/shared/global-inbox';
import type { ProjectSnapshot } from '../../src/shared/types';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CrossProjectInbox } from '../../src/renderer/components/CrossProjectInbox';
import { DecisionInbox } from '../../src/renderer/components/DecisionInbox';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { INBOX_CHANGED_EVENT } from '../../src/renderer/decision-navigation';
import { DEFAULT_NOTIFICATION_PREFERENCES, showInboxNotification } from '../../src/renderer/notification-preferences';

vi.mock('../../src/renderer/components/AgentQuestions', () => ({ AgentQuestions: () => null }));
vi.mock('../../src/renderer/components/RequirementConflictsPanel', () => ({ RequirementConflictsPanel: () => null }));
vi.mock('../../src/renderer/components/CardPanel', () => ({
  CardPanel: ({ card, focusDesignReview, focusDisclosureReview, onClose }: {
    focusDisclosureReview?: { id: string; token: number } | null;
    card: { id: string }; focusDesignReview?: { id: string; token: number } | null; onClose: () => void;
  }) => <button className="fixture-drawer" data-disclosure={focusDisclosureReview?.id}
    onClick={onClose}>{card.id}/{focusDesignReview?.id}/{focusDesignReview?.token}</button>,
}));

const createdAt = '2026-01-01T10:00:00.000Z';
const projectId = 'synthetic';
const snapshot = {
  project: { id: projectId, name: 'Example', path: '/synthetic', createdAt },
  columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [{ id: 'card', projectId, columnId: 'todo', title: 'Interface', description: '', priority: 'none',
    labels: [], createdAt, updatedAt: createdAt, archivedAt: null, position: 0 }],
  agents: [], sessions: [], workflows: [], notes: [], queue: { projectId, state: 'idle' },
} as ProjectSnapshot;
const item: GlobalInboxItem = { id: 'design:report', kind: 'design', projectId, sourceId: 'card', category: 'review',
  projectName: 'Example', title: 'Interface', recordedAt: createdAt, detail: 'Neue Aufnahme · 390 × 844 px' };
const source = { projectId, cardId: 'card', reportId: 'report' };

function fixture() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let visible = true;
  const dismiss = vi.fn(async () => { visible = false; });
  const open = vi.fn(), start = vi.fn(), ack = vi.fn();
  const review = { id: 'report', projectId, sourceId: 'card', sourceTitle: 'Interface', createdAt, location: '390 × 844 px' };
  vi.stubGlobal('studio', {
    hostedTeamMemberActivity: async () => null,
    cardRunGate: async (cardId: string) => ({ projectId, cardId, dependencies: [] }),
    startVisualCheck: start, dismissDesignInvitation: dismiss, acknowledgeQaInboxReport: ack,
    reviewInboxItems: async () => ({ items: [
      { ...review, kind: 'qa', body: 'Testfehler', qaStatus: 'failed' },
      ...(visible ? [{ ...review, kind: 'design', body: 'Design prüfen?' }] : []),
    ], hasMore: false }),
    globalInboxItems: async () => ({ items: visible ? [item] : [], hasMore: false, limitReached: false }),
    releaseUpdateState: async () => ({ phase: 'current' }), onReleaseUpdateState: () => () => undefined,
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const click = async (selector: string) => act(async () => { host.querySelector<HTMLButtonElement>(selector)!.click(); });
  const settle = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  return { host, root, open, start, ack, dismiss, click, settle };
}
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  localStorage.clear();
});

it('distinguishes a design invitation from a failure on the same report and dismisses only the invitation', async () => {
  const f = fixture();
  const changed = vi.fn();
  window.addEventListener(INBOX_CHANGED_EVENT, changed);
  try {
    await act(async () => { f.root.render(<DecisionInbox snapshot={snapshot} onOpenQaReport={f.open}
      onOpenWorkflow={vi.fn()} onOpenQueue={vi.fn()} onOpenSession={vi.fn()} onOpenCard={vi.fn()}
      onOpenDiffComment={vi.fn()} onAcknowledgeSession={vi.fn()} onOpenPlan={vi.fn()} />); });
    await f.settle();
    expect(f.host.querySelectorAll('.decision-review-item')).toHaveLength(2);
    await f.click('[data-design-report-id="report"] .secondary-button');
    expect(f.open).toHaveBeenLastCalledWith('card', 'report', 'design');
    await f.click('[data-qa-report-id="report"] .secondary-button');
    expect(f.open).toHaveBeenLastCalledWith('card', 'report');
    await f.click('[data-design-report-id="report"] .decision-subaction');
    expect(f.dismiss).toHaveBeenCalledExactlyOnceWith(source);
    expect(f.ack).not.toHaveBeenCalled();
    expect(f.host.querySelector('[data-design-report-id]')).toBeNull();
    expect(f.host.textContent).toContain('Testfehler');
    expect(changed).toHaveBeenCalledOnce();
    expect(f.start).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener(INBOX_CHANGED_EVENT, changed);
    await act(async () => f.root.unmount());
  }
});

it('offers the exact local source in notifications, respecting the existing review preference', async () => {
  const f = fixture();
  expect(showInboxNotification(item, { ...DEFAULT_NOTIFICATION_PREFERENCES, reviews: false })).toBe(false);
  try {
    await act(async () => f.root.render(<NotificationCenter onOpenItem={f.open} onOpenInbox={vi.fn()} />));
    expect(f.host.querySelector('.notification-count')?.textContent).toBe('1');
    await f.click('.notification-trigger');
    expect(f.host.textContent).toContain('Designprüfung möglich');
    await f.click('.notification-item');
    expect(f.open).toHaveBeenCalledExactlyOnceWith(item);
    expect(f.dismiss).not.toHaveBeenCalled();
    expect(f.start).not.toHaveBeenCalled();
  } finally { await act(async () => f.root.unmount()); }
});

it('opens and dismisses an invitation in the all-projects inbox without marking a review complete', async () => {
  const f = fixture();
  try {
    await act(async () => f.root.render(<CrossProjectInbox onOpen={f.open} />));
    await f.settle();
    expect(f.host.textContent).toContain('Aufnahme ansehen');
    expect(f.host.textContent).not.toContain('Als geprüft markieren');
    await f.click('[data-global-inbox-id="design:report"] .secondary-button');
    expect(f.open).toHaveBeenCalledExactlyOnceWith(item);
    await f.click('[data-global-inbox-id="design:report"] .decision-subaction');
    expect(f.dismiss).toHaveBeenCalledExactlyOnceWith(source);
    expect(f.host.querySelector('[data-global-inbox-id]')).toBeNull();
    expect(f.start).not.toHaveBeenCalled();
  } finally { await act(async () => f.root.unmount()); }
});

it('opens the exact design request once and clears it on a later ordinary card click', async () => {
  const f = fixture();
  const render = (token: number) => f.root.render(<BoardView snapshot={snapshot} mutate={action => action()}
    openCard={{ id: 'card', token, designReviewId: 'report' }} />);
  const drawer = () => f.host.querySelector('.fixture-drawer');
  try {
    await act(async () => render(1));
    expect(drawer()?.textContent).toBe('card/report/1');
    await f.click('.fixture-drawer');
    await act(async () => render(1));
    expect(drawer()).toBeNull();
    await f.click('#board-card-card');
    expect(drawer()?.textContent).toBe('card//');
    await act(async () => render(2));
    expect(drawer()?.textContent).toBe('card/report/2');
    await act(async () => f.root.render(<BoardView snapshot={snapshot} mutate={action => action()}
      openCard={{ id: 'card', token: 3, disclosureReviewId: 'private-check' }} />));
    expect(drawer()?.textContent).toBe('card//');
    expect(drawer()?.getAttribute('data-disclosure')).toBe('private-check');
    await f.click('.fixture-drawer');
    await f.click('#board-card-card');
    expect(drawer()?.hasAttribute('data-disclosure')).toBe(false);
  } finally { await act(async () => f.root.unmount()); }
});

it.each(['project', 'all'] as const)('opens and dismisses a local disclosure notice from the %s inbox', async scope => {
  const f = fixture();
  const check: GlobalInboxItem = { ...item, kind: 'disclosure', id: 'disclosure:check', detail: 'Prüflücke' };
  let visible = true;
  const dismiss = vi.fn(async () => { visible = false; });
  Object.assign(window.studio, {
    dismissDisclosureNotice: dismiss,
    reviewInboxItems: async () => ({ items: visible ? [{ kind: 'disclosure', id: 'check', projectId, sourceId: 'card',
      sourceTitle: 'Interface', createdAt, location: 'Git-Stand 12345678', body: 'Prüflücke' }] : [], hasMore: false }),
    globalInboxItems: async () => ({ items: visible ? [check] : [], hasMore: false, limitReached: false }),
  });
  expect(showInboxNotification(check, DEFAULT_NOTIFICATION_PREFERENCES)).toBe(true);
  expect(showInboxNotification(check, { ...DEFAULT_NOTIFICATION_PREFERENCES, reviews: false })).toBe(false);
  try {
    await act(async () => f.root.render(scope === 'all' ? <CrossProjectInbox onOpen={f.open} />
      : <DecisionInbox snapshot={snapshot} onOpenQaReport={f.open} onOpenWorkflow={vi.fn()} onOpenQueue={vi.fn()}
        onOpenSession={vi.fn()} onOpenCard={vi.fn()} onOpenDiffComment={vi.fn()} onAcknowledgeSession={vi.fn()} onOpenPlan={vi.fn()} />));
    await f.settle();
    const row = scope === 'all' ? '[data-global-inbox-id="disclosure:check"]' : '[data-disclosure-id="check"]';
    expect(f.host.querySelector(row)?.textContent).toContain('Lokaler Datenschutzcheck');
    expect(f.host.querySelector(row)?.textContent).not.toContain('Als geprüft markieren');
    await f.click(row + ' .secondary-button');
    if (scope === 'all') expect(f.open).toHaveBeenCalledExactlyOnceWith(check);
    else expect(f.open).toHaveBeenCalledExactlyOnceWith('card', 'check', 'disclosure');
    await f.click(row + ' .decision-subaction');
    expect(dismiss).toHaveBeenCalledExactlyOnceWith({ projectId, cardId: 'card', reviewId: 'check' });
    expect(f.host.querySelector(row)).toBeNull();
    expect(f.ack).not.toHaveBeenCalled();
    expect(f.start).not.toHaveBeenCalled();
    expect(f.dismiss).not.toHaveBeenCalled();
  } finally { await act(async () => f.root.unmount()); }
});
