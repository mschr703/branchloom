// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../src/renderer/components/LazySessionTerminal', () => ({ SessionTerminal: () => <div /> }));
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { linkedTeamReview } from '../../src/renderer/team-card-focus';
import type { AgentSession, Card, ProjectSnapshot } from '../../src/shared/types';

const at = '2026-01-02T10:00:00.000Z', later = '2026-01-02T12:00:00.000Z';
const card: Card = { id: 'card', projectId: 'p', columnId: 'todo', title: 'Brücke bauen', description: 'Aus Holz', wireframeRequired: false, assigneeMemberId: null, labels: [], priority: 'none', position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const result = { transferId: 'transfer', runId: 'run-mia', memberId: 'mia', memberName: 'Mia', receivedAt: '2026-01-02T11:00:00.000Z', decision: null as 'adopted' | 'declined' | null };
const snapshot = { project: { id: 'p', name: 'Beispielprojekt', path: '/synthetic', createdAt: at }, columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card, { ...card, id: 'other', title: 'Tor bauen' }], agents: [], sessions: [], workflows: [], notes: [], team: { workspaceId: 'w', revisions: { card: 0 } }, teamResults: { card: result },
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as unknown as ProjectSnapshot;
const own = (startedAt: string, state: AgentSession['state'] = 'exited') => ({ ...snapshot, sessions: [{ id: 'own', projectId: 'p', cardId: 'card', agentId: 'a', state, startedAt, endedAt: state === 'running' ? null : startedAt, cwd: '', baseRef: null, prompt: '', exitCode: 0, output: '' }] }) as unknown as ProjectSnapshot;
const answered = (decision: 'adopted' | 'declined') => ({ ...snapshot, teamResults: { card: { ...result, decision } } }) as ProjectSnapshot;
const look = { target: { transferId: 'transfer' }, token: 'token', adopted: false, blocker: null, script: 'test', scripts: ['test'], test: null, files: [], receivedAt: at, runId: 'run-mia' };
const openTeamResult = vi.fn(), refreshed = vi.fn();
let host: HTMLElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  openTeamResult.mockReset().mockImplementation(async () => { throw new Error('Synthetic end of the look'); }); refreshed.mockReset();
  const known: Record<string, unknown> = { openTeamResult, hostedTeamMemberRunForCard: async () => null, runHandoffs: async () => [], teamResults: async () => [] };
  vi.stubGlobal('studio', new Proxy({}, { get: (_, name) => known[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); document.body.replaceChildren(); });

const show = (props: Partial<Parameters<typeof CardPanel>[0]> = {}) => act(async () => root.render(<CardPanel card={card} snapshot={snapshot} ownerMemberId="ada"
  mutate={async <T,>(action: () => Promise<T>) => { refreshed(); return action(); }} onClose={() => undefined} onOpenCard={() => undefined} {...props} />));
const tab = () => [...host.querySelectorAll('.card-tabs-bar [role="tab"]')].find(entry => entry.getAttribute('aria-selected') === 'true')?.textContent;
const notice = () => host.querySelector('.own-result-notice');
const target = { workspaceId: 'w', projectId: 'p', cardId: 'card', expectedMemberId: 'ada', transferId: 'transfer' };

it('says at the card that a colleague has finished, and one click shows what changed', async () => {
  await show();
  expect(notice()?.textContent).toContain('Mia ist fertig. Sieh dir das Ergebnis an und übernimm es.');
  // Nothing is fetched before somebody looks.
  expect(tab()).toBe('Details'); expect(openTeamResult).not.toHaveBeenCalled();
  await act(async () => notice()!.querySelector('button')!.click());
  expect(tab()).toBe('Änderungen');
  expect(openTeamResult).toHaveBeenCalledWith(expect.objectContaining(target));
});

it('opens the proposal on the host even when its ID matches the waiting delivery', async () => {
  await show({ teamReviewFocus: linkedTeamReview(card.id, { proposalId: result.transferId }, 1) });
  expect(tab()).toBe('Details');
  expect(openTeamResult).not.toHaveBeenCalled();
  await show({ teamReviewFocus: linkedTeamReview(card.id, result.transferId, 2) });
  expect(tab()).toBe('Änderungen');
  expect(openTeamResult).toHaveBeenCalledWith(expect.objectContaining(target));
});

it('never opens the latest delivery in place of a link to a different result', async () => {
  await show({ teamReviewFocus: linkedTeamReview(card.id, 'missing-delivery', 1) });
  expect(tab()).not.toBe('Änderungen');
  expect(openTeamResult).not.toHaveBeenCalled();
});

it('opens at once at the result that a list or a message names, and nowhere else', async () => {
  await show({ teamReviewFocus: { cardId: 'card', requestId: 'transfer', token: 1 } });
  expect(tab()).toBe('Änderungen'); expect(openTeamResult).toHaveBeenCalledWith(expect.objectContaining(target));
  // A question about the text of the card still opens the details.
  await show({ teamReviewFocus: { cardId: 'card', requestId: 'another', token: 2 } });
  expect(tab()).toBe('Details');
});

it('shows what waits before the own work, and otherwise what is newer', async () => {
  await show({ snapshot: own(later) }); expect(notice()?.textContent).toContain('Mia ist fertig');
  await show({ snapshot: { ...own(later), teamResults: answered('adopted').teamResults } }); expect(notice()).toBeNull();
  await show({ snapshot: { ...own(at), teamResults: answered('adopted').teamResults } }); expect(notice()?.textContent).toContain('Ergebnis von Mia übernommen');
  await show({ snapshot: answered('declined') }); expect(notice()?.textContent).toContain('Ergebnis von Mia nicht übernommen');
  // An agent works on the card right now. What it says comes first.
  await show({ snapshot: own(later, 'running') }); expect(notice()).toBeNull();
});

it('is quiet at a finished card once somebody has decided, and at every other card', async () => {
  const done = { ...card, completedAt: later };
  await show({ card: done }); expect(notice()?.textContent).toContain('Mia ist fertig');
  await show({ card: done, snapshot: answered('adopted') }); expect(notice()).toBeNull();
  await show({ card: { ...card, id: 'other', title: 'Tor bauen' } }); expect(notice()).toBeNull();
});
