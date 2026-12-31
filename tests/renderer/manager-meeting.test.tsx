// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ManagerMeeting } from '../../src/renderer/components/ManagerMeeting';
import { ProjectCalendarView } from '../../src/renderer/components/ProjectCalendarView';
import { meetingAction, meetingProposal } from '../../src/renderer/meeting-proposal';
import { managerReminderIds } from '../../src/renderer/team-manager-calendar';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, dismissTeamReminder, loadTeamReminderState,
  saveTeamReminderPreferences } from '../../src/renderer/team-calendar-reminders';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';
import type { ProjectSnapshot } from '../../src/shared/types';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const scope = { workspaceId, projectId, memberId };
const event: TeamCalendarEvent = {
  id: '44444444-4444-4444-8444-444444444444', kind: 'meeting', title: 'Release', projectId,
  startsAt: '2034-05-04T10:00:00.000Z', endsAt: '2034-05-04T10:45:00.000Z',
  timeZone: 'UTC', participantIds: [memberId], cardId: 'card', agenda: 'Deployment', createdBy: memberId,
  revision: 3, cancelledAt: null, createdAt: '2026-01-01T10:00:00.000Z', updatedAt: '2026-01-01T10:00:00.000Z',
};
const now = new Date(2034, 4, 1, 12, 0);
const row = { id: memberId, displayName: 'Atlas', role: 'owner', workspaceId };
const snapshot = { events: [event], projectId, observedAt: now.toISOString(), truncated: false };

function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue({ member: row, projects: [{ id: projectId, canManageTask: true }] }),
    teamBoard: vi.fn().mockResolvedValue({ cards: [{ id: 'card', title: 'Prepare UI' }], projectPauseState: 'active' }),
    teamProjectMembers: vi.fn().mockResolvedValue([row, { ...row, id: 'another', displayName: 'Echo' }]),
    teamCalendarEvents: vi.fn().mockResolvedValue(snapshot),
    saveTeamCalendarEvent: vi.fn().mockImplementation(async input => ({
      event: { ...event, ...input, revision: input.expectedRevision + 1, cancelledAt: input.cancelled ? now.toISOString() : null },
    })),
  };
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value(this: HTMLDialogElement) {
      this.open = method !== 'close';
    } });
    return () => saved ? Object.defineProperty(proto, method, saved) : Reflect.deleteProperty(proto, method);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onEditing = vi.fn();
  const changed = vi.fn();
  window.addEventListener('branchloom:calendar-changed', changed);
  onTestFinished(() => {
    act(() => root.unmount());
    window.removeEventListener('branchloom:calendar-changed', changed);
    host.remove();
    restore.forEach(cleanup => cleanup());
    window.localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const render = (question: string) => act(async () => {
    root.render(<ManagerMeeting scope={scope} question={question} cardId="card" disabled={false} onEditing={onEditing} />);
  });
  return { api, root, render, changed, onEditing };
}
const click = (selector: string) => act(async () => { document.querySelector<HTMLElement>(selector)!.click(); });

it('does not make calendar requests for drafts and only shares explicitly confirmed fields', async () => {
  const { api, render, changed, onEditing } = setup();
  await render('Wie ist der Projektstand?');
  expect(document.querySelector('button')).toBeNull();
  await render('Plane ein Meeting „Review“ morgen um 15 Uhr. Interne Anmerkung');
  expect(api.teamWorkspace).not.toHaveBeenCalled();
  await click('.manager-meeting-button');
  expect(onEditing).toHaveBeenLastCalledWith(true);
  expect(api.saveTeamCalendarEvent).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('');
  expect(document.body.textContent).not.toContain('Interne Anmerkung');
  await click('.appointment-people input');
  await act(async () => { document.querySelector('.appointment-people [role=option][aria-selected=false]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
  await click('.team-calendar-actions button');
  expect(api.saveTeamCalendarEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    workspaceId, projectId, expectedMemberId: memberId, eventId: null, expectedRevision: 0,
    title: 'Review', agenda: '', cardId: 'card', participantIds: [memberId, 'another'],
    startsAt: new Date(2034, 4, 2, 15).toISOString(), endsAt: new Date(2034, 4, 2, 15, 30).toISOString(),
  }));
  expect(changed).toHaveBeenCalledOnce();
  expect(onEditing).toHaveBeenLastCalledWith(false);
  expect(document.querySelector('.manager-meeting-button')).toBeNull();
  expect(document.body.textContent).toContain('Termin gespeichert');
});

it('refuses a change after the confirmed event revision has been replaced', async () => {
  const { api, render } = setup();
  await render('Verschiebe den Termin „Release“ auf 2034-05-07 13:15');
  await click('.manager-meeting-button');
  expect(document.querySelector<HTMLInputElement>('.team-calendar-time input[type=time]')!.value).toBe('13:15');
  expect(document.querySelectorAll<HTMLInputElement>('.team-calendar-time input[type=time]')[1]!.value).toBe('14:00');
  api.teamCalendarEvents.mockResolvedValue({ ...snapshot, events: [{ ...event, revision: 4 }] });
  await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
  expect(document.querySelector<HTMLButtonElement>('.team-calendar-actions button')?.disabled).toBe(true);
  await click('.team-calendar-actions button');
  expect(api.saveTeamCalendarEvent).not.toHaveBeenCalled();
});

it.each([false, true])('checks the exact stored event and requires confirmation for a manager change, cancel %s', async cancel => {
  const { api, render } = setup();
  await render(cancel ? 'Termin „Release“ absagen' : 'Termin „Release“ auf morgen 11:15 verschieben');
  await click('.manager-meeting-button');
  expect(api.saveTeamCalendarEvent).not.toHaveBeenCalled();
  await click('.team-calendar-actions button');
  expect(api.saveTeamCalendarEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    expectedRevision: 3, eventId: event.id, title: 'Release', cardId: event.cardId,
    agenda: 'Deployment', participantIds: [memberId], cancelled: cancel,
    startsAt: cancel ? event.startsAt : new Date(2034, 4, 2, 11, 15).toISOString(),
    endsAt: cancel ? event.endsAt : new Date(2034, 4, 2, 12).toISOString(),
  }));
});

it('rejects ambiguous targets and revoked management privileges', async () => {
  for (const events of [[], [event, event], [{ ...event, cancelledAt: now.toISOString() }],
    [{ ...event, projectId: 'other' }], [{ ...event, cardId: 'other' }]]) {
    expect(meetingProposal('Cancel meeting "Release"', 'cancel', events, { ...scope, cardId: 'card' }, now)).toBeNull();
  }
  const { api, render } = setup();
  api.teamWorkspace.mockResolvedValue({ member: { ...row, role: 'viewer' }, projects: [{ id: projectId, canManageTask: true }] });
  await render('Cancel meeting "Release"');
  await click('.manager-meeting-button');
  expect(api.teamCalendarEvents).not.toHaveBeenCalled();
  expect(document.querySelector('.team-calendar-detail')).toBeNull();
  expect(document.body.textContent).toContain('Admins');
});

it('uses the existing dismissed state for meeting indicators without a second reminder', () => {
  setup();
  saveTeamReminderPreferences(window.localStorage, { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
  const soon = { ...event, startsAt: new Date(now.getTime() + 60_000).toISOString() };
  expect(managerReminderIds([soon], scope, now)).toEqual([soon.id]);
  dismissTeamReminder(window.localStorage, scope, loadTeamReminderState(window.localStorage, scope, now), soon.id + '@' + soon.startsAt);
  expect(managerReminderIds([soon], scope, now)).toEqual([]);
  expect(managerReminderIds([{ ...soon, startsAt: new Date(now.getTime() + 120_000).toISOString() }], scope, now)).toEqual([soon.id]);
  expect(managerReminderIds([{ ...soon, cancelledAt: now.toISOString() }], scope, now)).toEqual([]);
});

it('can hide run outcomes while retaining observed starts and explicit card completions', async () => {
  const { root } = setup();
  const at = now.toISOString();
  const project = { cards: [{ id: 'card', title: 'Ship', completedAt: at }],
    sessions: [{ id: 'run', cardId: 'card', startedAt: at, endedAt: at, state: 'exited', exitCode: 0 }] } as ProjectSnapshot;
  await act(async () => root.render(<ProjectCalendarView snapshot={project} onOpenCard={vi.fn()} />));
  expect(document.querySelector('.is-run-ended')).toBeTruthy();
  await click('.calendar-outcomes input');
  expect(document.querySelector('.is-run-ended')).toBeNull();
  expect(document.querySelector('.is-run-started')).toBeTruthy();
  expect(document.querySelector('.is-completed')).toBeTruthy();
});

it.each(['Plan a meeting', 'Créer une réunion', '安排会议', 'Назначить встречу'])('supports %s', text => {
  expect(meetingAction(text)).toBe('create');
});
