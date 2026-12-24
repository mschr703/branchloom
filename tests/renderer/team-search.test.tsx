// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SearchPalette, TeamSearchPalette } from '../../src/renderer/components/SearchPalette';
import type { ProjectSnapshot } from '../../src/shared/types';

const target = { workspaceId: 'workspace', projectId: 'project' };
const member = { workspaceId: target.workspaceId, id: 'reader', revokedAt: null };
const workspace = { member, projects: [{ id: target.projectId }] };
const card = { id: 'abc123-card', title: 'E-Mails planen', columnId: 'todo', nextStep: 'Entwürfe prüfen' };
const board = { columns: [{ id: 'todo', name: 'Offen' }], cards: [card], truncated: false };
const node = { id: 'box', projectId: target.projectId, title: '<b>Skizze</b>', description: 'Layout der Oberfläche', planState: 'draft' };
const drawing = { projectId: target.projectId, nodes: [node] };
const event = { id: 'review', projectId: target.projectId, title: 'Freigabe', agenda: 'Reihenfolge abstimmen',
  startsAt: '2026-07-14T16:30:00Z', kind: 'review', cancelledAt: null };

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function setup() {
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamBoard: vi.fn().mockResolvedValue(board),
    teamWhiteboard: vi.fn().mockResolvedValue(drawing),
    teamCalendarEvents: vi.fn().mockResolvedValue({ projectId: target.projectId, events: [
      event, { ...event, id: 'old', title: 'Abgesagt', cancelledAt: '2026-07-06T15:00:00Z' },
    ] }),
    searchSessionTranscripts: vi.fn().mockResolvedValue([]), snapshot: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const props = { ...target, projectName: 'Test', expectedMemberId: member.id, onOpenCard: vi.fn(),
    onOpenWhiteboard: vi.fn(), onOpenCalendar: vi.fn(), onClose: vi.fn() };
  const render = (overrides = {}) => act(async () => root.render(<TeamSearchPalette {...props} {...overrides} />));
  return { api, props, render };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
});

const input = () => host.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')];
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text);
  input().dispatchEvent(new Event('input', { bubbles: true }));
});
const press = (key: string) => act(async () => {
  input().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
});

it('searches only the authorized team snapshot and opens the exact card, box and appointment', async () => {
  const { api, props, render } = setup();
  await render();
  expect(api.teamWorkspace).toHaveBeenCalledWith(target.workspaceId);
  expect(api.teamBoard).toHaveBeenCalledWith({ ...target, expectedMemberId: member.id });
  expect(api.teamWhiteboard).toHaveBeenCalledWith({ ...target, levels: true });
  expect(api.teamCalendarEvents).toHaveBeenCalledWith({ ...target, expectedMemberId: member.id });
  expect(host.querySelector('.search-inline [role="listbox"]')).not.toBeNull();
  expect(document.activeElement).toBe(input());
  expect(options()).toHaveLength(3);
  expect(host.textContent).not.toContain('Abgesagt');
  expect(host.querySelector('b')).toBeNull();

  await press('ArrowUp');
  expect(input().getAttribute('aria-activedescendant')).toBe(options()[2]!.id);
  await press('Enter');
  expect(props.onOpenCalendar).toHaveBeenCalledWith({ id: event.id, startsAt: event.startsAt });
  await type('oberflache skizze');
  expect(options()).toHaveLength(1);
  await act(async () => options()[0]!.click());
  expect(props.onOpenWhiteboard).toHaveBeenCalledWith(node.id);
  await type('emails prüfen #ABC123 offen');
  await press('Enter');
  expect(props.onOpenCard).toHaveBeenCalledWith(card.id);
  await type('reihenfolge');
  expect(options()[0]?.textContent).toContain(event.title);
  await type('fehlt');
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(host.textContent).toContain('Keine Treffer');
  expect(input().hasAttribute('aria-activedescendant')).toBe(false);
  await press('Escape');
  expect(props.onClose).toHaveBeenCalledTimes(4);
  expect(api.teamBoard).toHaveBeenCalledTimes(1);
  expect(api.teamWhiteboard).toHaveBeenCalledTimes(1);
  expect(api.teamCalendarEvents).toHaveBeenCalledTimes(1);
  expect(api.searchSessionTranscripts).not.toHaveBeenCalled();
  expect(api.snapshot).not.toHaveBeenCalled();
});

it('bounds results, discloses truncated sources and respects a cancelled navigation', async () => {
  const { api, props, render } = setup();
  api.teamBoard.mockResolvedValue({ ...board, truncated: true,
    cards: Array.from({ length: 60 }, (_, i) => ({ ...card, id: 'task-' + i })) });
  props.onOpenCard.mockReturnValue(false);
  await render({ onOpenCalendar: undefined });
  expect(api.teamCalendarEvents).not.toHaveBeenCalled();
  expect(options()).toHaveLength(30);
  expect(host.textContent).toContain('Ausschnitt');
  await type('emails');
  expect(host.textContent).toContain('30+ Treffer');
  await press('ArrowDown'); await press('Enter');
  expect(props.onOpenCard).toHaveBeenCalledWith('task-1');
  expect(props.onClose).not.toHaveBeenCalled();
  await type('#task-59');
  expect(options()).toHaveLength(1);
});

it.each([
  { ...workspace, projects: [] },
  { ...workspace, member: { ...member, id: 'other' } },
  { ...workspace, member: { ...member, workspaceId: 'elsewhere' } },
  { ...workspace, member: { ...member, revokedAt: '2026-06-01' } },
])('fails closed before reading a project the viewer cannot access', async denied => {
  const { api, render } = setup();
  api.teamWorkspace.mockResolvedValue(denied);
  await render();
  expect(api.teamBoard).not.toHaveBeenCalled();
  expect(api.teamWhiteboard).not.toHaveBeenCalled();
  expect(api.teamCalendarEvents).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(options()).toHaveLength(0);
});

it('clears results on loss of access, rejects changed accounts mid-read and supports retry', async () => {
  const { api, render } = setup();
  await render();
  expect(options()).toHaveLength(3);
  api.teamWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, member: { ...member, id: 'other' } });
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(options()).toHaveLength(0);
  expect(host.textContent).toContain('Projektzugriff');
  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(document.activeElement).toBe(input());
  expect(options()).toHaveLength(3);
  api.teamWorkspace.mockRejectedValue(new Error('internal fixture detail'));
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(host.textContent).not.toContain('internal fixture detail');
  expect(options()).toHaveLength(0);
});

it('discards late data and query state when the active reader changes', async () => {
  const { api, render } = setup();
  let resolve!: (value: object) => void;
  api.teamWhiteboard.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render();
  expect(host.textContent).toContain('geladen');
  await type('reader query');
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...member, id: 'other' } });
  api.teamWhiteboard.mockResolvedValue({ ...drawing, nodes: [] });
  await render({ expectedMemberId: 'other' });
  expect(input().value).toBe('');
  await act(async () => resolve(drawing));
  expect(host.textContent).not.toContain(node.title);
  expect(options()).toHaveLength(2);
  api.teamWhiteboard.mockResolvedValue({ ...drawing, nodes: [{ ...node, projectId: 'foreign' }] });
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(options()).toHaveLength(0);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});

it('keeps local keyboard navigation and debounced transcript hits separate from team data', async () => {
  const { api } = setup();
  const onNavigate = vi.fn();
  const snapshot = { project: { id: 'local', name: 'Local' }, columns: [], cards: [], workflows: [],
    notes: [{ id: 'note', title: 'Lokal', tags: [], updatedAt: '2026-01-02', body: 'Privat' }] } as ProjectSnapshot;
  api.searchSessionTranscripts.mockResolvedValue([{ cardTitle: 'Lokal', sessionId: 'run', agentName: 'Test',
    startedAt: '2026-01-01', snippet: 'Beispiel' }]);
  await act(async () => root.render(<SearchPalette snapshot={snapshot} onNavigate={onNavigate} onClose={vi.fn()} />));
  await type('lok'); await type('lokal');
  expect(options()).toHaveLength(1);
  expect(api.searchSessionTranscripts).not.toHaveBeenCalled();
  await press('Enter');
  expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ kind: 'note', id: 'note' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(150); });
  expect(api.searchSessionTranscripts).toHaveBeenCalledExactlyOnceWith({ projectId: 'local', query: 'lokal' });
  await press('ArrowDown'); await press('Enter');
  expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ kind: 'session', id: 'run' }));
  expect(api.teamBoard).not.toHaveBeenCalled();
});

it('returns a named team plan only with a verified reader, and keeps search open when leaving is cancelled', async () => {
  const { api, props, render } = setup();
  const onOpenWorkflow = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  api.teamBoard.mockResolvedValue({ ...board, supportsWorkflowPlans: true, cards: [{ ...card, labels: ['Landingpage'] }] });
  const result = { ...target, memberId: member.id, entries: [{ id: 'template', active: true, name: 'Kiosk eröffnen', size: 2 }] };
  const plans = vi.fn().mockResolvedValue(result);
  Object.assign(api, { teamWorkflowPlans: plans });
  await render({ onOpenWorkflow });
  expect(plans).toHaveBeenCalledWith({ ...target, expectedMemberId: member.id, operation: { action: 'read', select: null } });
  await type('landingpage');
  expect(options()[0]?.textContent).toContain(card.title);
  await type('eröffnen');
  expect(options()).toHaveLength(1);
  expect(options()[0]?.textContent).toContain('Übernommener Ablauf');
  await press('Enter');
  expect(onOpenWorkflow).toHaveBeenCalledWith('template', member.id);
  expect(props.onClose).not.toHaveBeenCalled();
  await press('Enter');
  expect(props.onClose).toHaveBeenCalledOnce();
  plans.mockResolvedValueOnce({ ...result, memberId: 'other' });
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(options()).toHaveLength(0);
  expect(host.querySelector('[role=alert]')).toBeTruthy();
  expect(api.searchSessionTranscripts).not.toHaveBeenCalled();
});

it.each(['', 'Hosted team: '])('keeps fresh cards during a temporary secondary outage (%s), removes old entries, and can retry without losing the query', async kind => {
  const { api, render } = setup();
  await render();
  await type('Freigabe');
  expect(options()).toHaveLength(1);
  api.teamCalendarEvents.mockRejectedValueOnce(new Error(kind + 'Coordinator is unavailable.'));
  api.teamWhiteboard.mockRejectedValueOnce(new Error(`Error invoking remote method 'studio:teamWhiteboard': Error: ${kind}Coordinator is unavailable.`));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(options()).toHaveLength(0);
  expect(host.querySelector('.search-warning')?.textContent).toContain('Whiteboard, Kalender');
  await type('planen');
  expect(options()[0]?.textContent).toContain(card.title);
  await type('Freigabe');
  await act(async () => host.querySelector<HTMLButtonElement>('.search-warning button')!.click());
  expect(input().value).toBe('Freigabe');
  expect(options()[0]?.textContent).toContain('Freigabe');
  expect(document.activeElement).toBe(input());
  expect(host.querySelector('.search-warning')).toBeNull();
});

it.each(['account', 'permission', 'unknown', 'board', 'invalid', 'missing'])('drops the entire index on %s failure despite a partial outage', async kind => {
  const { api, render } = setup();
  await render();
  api.teamCalendarEvents.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  if (kind === 'account') api.teamWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, member: { ...member, id: 'other' } });
  if (kind === 'permission') api.teamWhiteboard.mockRejectedValueOnce(new Error('Team action is not permitted.'));
  if (kind === 'unknown') api.teamWhiteboard.mockRejectedValueOnce(new Error('Permission denied: Coordinator is unavailable.'));
  if (kind === 'board') api.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  if (kind === 'invalid') api.teamWhiteboard.mockResolvedValueOnce({ ...drawing, projectId: 'foreign' });
  if (kind === 'missing') api.teamWhiteboard.mockResolvedValueOnce(null);
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(options()).toHaveLength(0);
  expect(host.querySelector('[role=alert]')).toBeTruthy();
  expect(host.textContent).not.toContain(card.title);
  expect(api.snapshot).not.toHaveBeenCalled();
});

it('finds boxes on sub-boards and says where they lie', async () => {
  const { api, props, render } = setup();
  api.teamWhiteboard.mockResolvedValue({ ...drawing, nodes: [node,
    { ...node, id: 'board', title: 'Konzept', description: '', planState: 'accepted', subBoard: true },
    { ...node, id: 'nested', title: 'Farbwelt', description: '', boardId: 'board' },
  ] });
  await render();
  await type('farbwelt');
  expect(options()).toHaveLength(1);
  expect(options()[0]!.textContent).toContain('Whiteboard · Konzept · Entwurf');
  await act(async () => options()[0]!.click());
  expect(props.onOpenWhiteboard).toHaveBeenCalledWith('nested');
  await type('konzept');
  // A sub-board has nothing to approve.
  expect(options()[0]!.textContent).toContain('Konzept');
  expect(options()[0]!.textContent).not.toMatch(/freigegeben|übernommen/i);
});
