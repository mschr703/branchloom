// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { GoogleCalendarDialog } from '../../src/renderer/components/GoogleCalendarDialog';
import { googleCalendarCopy } from '../../src/renderer/components/google-calendar-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { GoogleCalendarRequest, GoogleCalendarResult } from '../../src/shared/google-calendar';
import type { TeamCalendarEvent, TeamCalendarSnapshot } from '../../src/shared/team-calendar';

const t = googleCalendarCopy.de;
const scope = { workspaceId: 'ws', projectId: 'p', expectedMemberId: 'member' };
const stamp = new Date().toISOString();
const event: TeamCalendarEvent = {
  id: 'review', projectId: 'p', kind: 'review', title: 'Release review', agenda: 'Internal notes',
  startsAt: new Date(2099, 3, 14, 14, 25).toISOString(), endsAt: new Date(2099, 3, 14, 15, 10).toISOString(),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, participantIds: ['other', 'member'],
  revision: 3, cardId: 'card', cancelledAt: null, createdBy: 'other', createdAt: stamp, updatedAt: stamp,
};
const snapshot: TeamCalendarSnapshot = { projectId: 'p', observedAt: stamp, truncated: false, events: [
  event,
  { ...event, id: 'outside', title: 'Other meeting', participantIds: ['other'], createdBy: 'member' },
  { ...event, id: 'cancelled', title: 'Cancelled review', cancelledAt: stamp },
] };
const updated = { ...event, revision: event.revision + 1, title: 'Updated review' };
const other = { ...event, id: 'planning', title: 'Release planning' };
const pair = { ...snapshot, events: [event, other] };
const refreshed = { ...snapshot, observedAt: new Date(Date.parse(stamp) + 5_000).toISOString(), events: [updated] };
const connected: GoogleCalendarResult = {
  ok: true, connection: { expiresAt: Date.now() + 60_000, calendar: 'new', links: [] },
};
const link = { eventId: event.id, revision: event.revision, pending: false, version: '0123456789abcdef'.repeat(4) };
const linkedResult = (receipt = link): GoogleCalendarResult => ({
  ok: true, connection: { expiresAt: Date.now() + 60_000, calendar: 'ready', links: [receipt] },
});
const unlinkedResult = (): GoogleCalendarResult => ({
  ok: true, connection: { expiresAt: Date.now() + 60_000, calendar: 'ready', links: [] },
});

const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');
const button = (label: string) => [...document.querySelectorAll('button')]
  .find(item => item.textContent?.trim() === label || item.getAttribute('aria-label') === label);
const click = (label: string) => act(async () => {
  const target = button(label);
  expect(target, label).toBeDefined();
  target!.click();
});
const selectEvent = (id = event.id) => act(async () => {
  const select = dialog()!.querySelector('select')!;
  select.value = id;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});

async function openCalendar(connection = Promise.resolve(connected)) {
  const googleCalendar = vi.fn(async (input: GoogleCalendarRequest): Promise<GoogleCalendarResult> => {
    if (input.action === 'connect') return connection;
    if (input.action === 'publish') return { ok: false, issue: 'conflict' };
    return { ok: true, connection: null };
  });
  vi.stubGlobal('studio', { googleCalendar });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const proto = HTMLDialogElement.prototype;
  const stub = !proto.showModal;
  if (stub) {
    proto.showModal = function () { this.open = true; };
    proto.close = function () {
      if (!this.open) return;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  }
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    if (stub) { Reflect.deleteProperty(proto, 'showModal'); Reflect.deleteProperty(proto, 'close'); }
  });
  const render = (identity = scope, data = snapshot) => act(async () => root.render(
    <UiLanguageContext.Provider value="de">
      <GoogleCalendarDialog scope={identity} snapshot={data} stale={false} />
    </UiLanguageContext.Provider>));
  await render();
  expect(googleCalendar).not.toHaveBeenCalled();
  await click(t.title);
  expect(dialog()).toBeTruthy();
  expect(googleCalendar).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'status',
    sessionId: expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i) });
  const session = { ...scope, sessionId: googleCalendar.mock.calls[0]![0].sessionId };
  await click(t.connect);
  expect(googleCalendar).toHaveBeenNthCalledWith(2, { ...session, action: 'connect' });
  return { googleCalendar, session, render };
}

it('previews only active invitations and publishes the selected revision once on confirmation', async () => {
  const { googleCalendar, session } = await openCalendar();
  const select = dialog()!.querySelector('select')!;
  expect(select.value).toBe('');
  expect([...select.options].map(option => option.value)).toEqual(['', event.id]);
  await selectEvent();
  const preview = dialog()!.cloneNode(true) as HTMLDialogElement;
  preview.querySelector('select')!.remove();
  expect(preview.textContent).toContain(event.title);
  expect(preview.textContent).toContain('14:25');
  expect(preview.textContent).toContain('15:10');
  expect(dialog()!.textContent).not.toContain(event.agenda);
  expect(googleCalendar).toHaveBeenCalledTimes(2);
  await click(t.add);
  expect(dialog()!.textContent).toContain(t.problems.conflict);
  expect(googleCalendar.mock.calls.slice(2)).toStrictEqual([
    [{ ...session, action: 'publish', eventId: event.id, expectedRevision: event.revision }],
  ]);
});

it('requires a new selection when the reviewed revision changes', async () => {
  const { googleCalendar, render } = await openCalendar();
  await selectEvent();
  expect(button(t.add)?.disabled).toBe(false);
  await render(scope, { ...snapshot, events: [{ ...event, revision: event.revision + 1 }] });
  expect(button(t.add)?.matches(':enabled')).not.toBe(true);
  expect(googleCalendar).toHaveBeenCalledTimes(2);
});

it('clears a rejected stale selection and waits for the refreshed event to be chosen again', async () => {
  const { googleCalendar, session, render } = await openCalendar();
  const option = () => dialog()!.querySelector<HTMLOptionElement>(`option[value="${event.id}"]`)!;
  await selectEvent();
  googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'stale' });
  await click(t.add);
  expect(dialog()!.textContent).toContain(t.problems.stale);
  expect(dialog()!.querySelector('select')?.value).toBe('');
  expect(option().disabled).toBe(true);
  expect(button(t.add)).toBeUndefined();

  await render(scope, refreshed);
  expect(dialog()!.querySelector('select')?.value).toBe('');
  expect(dialog()!.querySelector('select')?.disabled).toBe(false);
  expect(option().disabled).toBe(false);
  await selectEvent();
  expect(dialog()!.textContent).not.toContain(t.problems.stale);
  expect(googleCalendar).toHaveBeenCalledTimes(3);
  googleCalendar.mockResolvedValueOnce(linkedResult({ ...link, revision: updated.revision }));
  await click(t.add);
  expect(googleCalendar.mock.calls.slice(2)).toStrictEqual([
    [{ ...session, action: 'publish', eventId: event.id, expectedRevision: event.revision }],
    [{ ...session, action: 'publish', eventId: updated.id, expectedRevision: updated.revision }],
  ]);
  expect(dialog()!.textContent).toContain(t.saved);
});

it('keeps both rejected events disabled until a fresh calendar view arrives', async () => {
  const { googleCalendar, render } = await openCalendar();
  await render(scope, pair);
  const blocked = () => [...dialog()!.querySelectorAll<HTMLOptionElement>('option:disabled')].map(option => option.value);
  for (const item of pair.events) {
    await selectEvent(item.id);
    googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'stale' });
    await click(t.add);
    expect(dialog()!.querySelector('select')?.value).toBe('');
  }
  expect(blocked()).toEqual([event.id, other.id]);
  await render(scope, { ...pair, observedAt: refreshed.observedAt });
  expect(blocked()).toEqual([]);
  expect(dialog()!.querySelector('select')?.value).toBe('');
  expect(googleCalendar).toHaveBeenCalledTimes(4);
});

it.each(['pending', 'failed'])('rechecks a rejected update without publishing again (status %s)', async status => {
  const { googleCalendar, session, render } = await openCalendar();
  await selectEvent();
  googleCalendar.mockResolvedValueOnce(linkedResult());
  await click(t.add);
  expect(dialog()!.textContent).toContain(t.saved);
  await render(scope, refreshed);
  await selectEvent();
  googleCalendar.mockRejectedValueOnce(new Error('Update interrupted'));
  if (status === 'pending') googleCalendar.mockResolvedValueOnce(linkedResult({ ...link, pending: true }));
  else googleCalendar.mockRejectedValueOnce(new Error('Status unavailable'));
  await click(t.update);
  expect(googleCalendar.mock.calls.slice(3)).toStrictEqual([
    [{ ...session, action: 'publish', eventId: updated.id, expectedRevision: updated.revision }],
    [{ ...session, action: 'status' }],
    ...(status === 'failed' ? [[{ ...session, action: 'close' }]] : []),
  ]);
  expect(dialog()!.textContent).toContain(t.problems.unavailable);
  expect(dialog()!.textContent).not.toContain(t.saved);
  expect(button(t.update)).toBeUndefined();
  if (status === 'pending') {
    expect(dialog()!.textContent).toContain(t.pending);
    expect(button(t.retry)?.disabled).toBe(false);
  } else {
    expect(dialog()!.querySelector('select')).toBeNull();
    expect(button(t.connect)?.disabled).toBe(false);
  }
});

it.each(['close', 'member change'])('ends pending sign-in on %s and ignores its late result', async reason => {
  let complete!: (result: GoogleCalendarResult) => void;
  const pending = new Promise<GoogleCalendarResult>(resolve => { complete = resolve; });
  const { googleCalendar, session, render } = await openCalendar(pending);
  const nextScope = reason === 'close' ? scope : { ...scope, expectedMemberId: 'other' };
  if (reason === 'close') await click(t.close);
  else await render(nextScope);
  expect(googleCalendar).toHaveBeenCalledWith({ ...session, action: 'close' });
  expect(dialog()).toBeNull();
  await click(t.title);
  expect(googleCalendar).toHaveBeenLastCalledWith({ ...nextScope, action: 'status', sessionId: expect.any(String) });
  expect(googleCalendar.mock.calls.at(-1)![0].sessionId).not.toBe(session.sessionId);
  await act(async () => complete(connected));
  expect(button(t.connect)?.disabled).toBe(false);
  expect(dialog()!.querySelector('select')).toBeNull();
});

it('shows only calendar recovery after losing the create response and restores keyboard focus on cancel', async () => {
  const { googleCalendar } = await openCalendar();
  await selectEvent();
  googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'uncertain' })
    .mockResolvedValueOnce({ ok: true, connection: { expiresAt: Date.now() + 60_000, calendar: 'creating', links: [] } });
  await click(t.add);
  expect(dialog()!.textContent).toContain(t.creationWarning);
  expect(button(t.add)).toBeUndefined();
  expect(dialog()!.querySelector('select')).toBeNull();
  await click(t.resetCreation);
  expect(document.activeElement).toBe(button(t.cancel));
  await click(t.cancel);
  expect(document.activeElement).toBe(button(t.resetCreation));
  expect(googleCalendar).toHaveBeenCalledTimes(4);
});

it('does not present a stale receipt as confirmation of a new revision', async () => {
  const { googleCalendar, render } = await openCalendar();
  await selectEvent();
  googleCalendar.mockResolvedValueOnce(linkedResult());
  await click(t.add);
  expect(dialog()!.textContent).toContain(t.saved);
  await render(scope, { ...snapshot, events: [{ ...event, revision: event.revision + 1 }] });
  expect(dialog()!.textContent).not.toContain(t.saved);
  expect(button(t.update)).toBeUndefined();
  expect(googleCalendar).toHaveBeenCalledTimes(3);
});

it.each(['remove', 'forget'] as const)('sends the reviewed link version only after confirming %s', async action => {
  const previous = linkedResult({ ...link, revision: event.revision - 1 });
  const { googleCalendar, session } = await openCalendar(Promise.resolve(previous));
  await selectEvent();
  await click(t[action]);
  expect(dialog()!.textContent).toContain(action === 'remove' ? t.removeWarning : t.forgetWarning);
  expect(googleCalendar).toHaveBeenCalledTimes(2);
  await click(t.cancel);
  expect(button(t.confirm)).toBeUndefined();
  expect(googleCalendar).toHaveBeenCalledTimes(2);

  await click(t[action]);
  expect(googleCalendar).toHaveBeenCalledTimes(2);
  await click(t.confirm);
  expect(googleCalendar.mock.calls.slice(2)).toStrictEqual([
    [{ ...session, action, eventId: event.id, expectedRevision: event.revision, expectedLink: link.version }],
  ]);
});

it.each(['remove', 'forget'] as const)('keeps focus on the selector when changing events during %s confirmation', async action => {
  const links = [link, { ...link, eventId: other.id, version: 'b'.repeat(64) }];
  const { googleCalendar, render } = await openCalendar(Promise.resolve<GoogleCalendarResult>({
    ok: true, connection: { expiresAt: Date.now() + 60_000, calendar: 'ready', links },
  }));
  await render(scope, pair);
  await selectEvent();
  await click(t[action]);
  expect(document.activeElement).toBe(button(t.cancel));
  const select = dialog()!.querySelector('select')!;
  select.focus();
  await selectEvent(other.id);
  expect(select.value).toBe(other.id);
  expect(document.activeElement).toBe(select);
  expect(button(t.confirm)).toBeUndefined();
  expect(googleCalendar).toHaveBeenCalledTimes(2);
});

it.each(['remove', 'forget'] as const)('requires a new selection and confirmation after a stale %s link', async action => {
  const { googleCalendar, session, render } = await openCalendar(Promise.resolve(linkedResult()));
  const replacement = { ...link, version: 'b'.repeat(64) };
  const request = { ...session, action, eventId: event.id, expectedRevision: event.revision };
  await selectEvent();
  await click(t[action]);
  googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'stale' }).mockResolvedValueOnce(linkedResult(replacement));
  await click(t.confirm);
  expect(googleCalendar.mock.calls.slice(2)).toStrictEqual([
    [{ ...request, expectedLink: link.version }], [{ ...session, action: 'status' }],
  ]);
  expect(dialog()!.querySelector('select')?.value).toBe('');
  expect(button(t.confirm)).toBeUndefined();
  expect(button(t[action])).toBeUndefined();
  await render(scope, { ...snapshot, observedAt: refreshed.observedAt });
  await selectEvent();
  await click(t[action]);
  expect(googleCalendar).toHaveBeenCalledTimes(4);
  googleCalendar.mockResolvedValueOnce(unlinkedResult());
  await click(t.confirm);
  expect(googleCalendar.mock.calls.slice(4)).toStrictEqual([[{ ...request, expectedLink: replacement.version }]]);
});

it('drops an absent link after a lost forget reply without repeating the action', async () => {
  const { googleCalendar, session } = await openCalendar(Promise.resolve(linkedResult()));
  await selectEvent();
  await click(t.forget);
  googleCalendar.mockRejectedValueOnce(new Error('Reply lost')).mockResolvedValueOnce(unlinkedResult());
  await click(t.confirm);
  expect(dialog()!.textContent).not.toContain(t.forgetDone);
  await selectEvent();
  expect(button(t.forget)).toBeUndefined();
  expect(button(t.remove)).toBeUndefined();
  expect(button(t.add)?.disabled).toBe(false);
  expect(googleCalendar.mock.calls.slice(2)).toStrictEqual([
    [{ ...session, action: 'forget', eventId: event.id, expectedRevision: event.revision, expectedLink: link.version }],
    [{ ...session, action: 'status' }],
  ]);
});

it('waits for an explicit retry to copy the same revision after an uncertain deletion', async () => {
  const { googleCalendar, session } = await openCalendar(Promise.resolve(linkedResult()));
  await selectEvent();
  expect(button(t.check)?.disabled).toBe(false);
  googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'offline' })
    .mockResolvedValueOnce(linkedResult({ ...link, pending: true, version: 'b'.repeat(64) }));
  await click(t.remove);
  await click(t.confirm);
  expect(googleCalendar.mock.calls.slice(2)).toStrictEqual([
    [{ ...session, action: 'remove', eventId: event.id, expectedRevision: event.revision, expectedLink: link.version }],
    [{ ...session, action: 'status' }],
  ]);
  expect(dialog()!.textContent).toContain(t.pending);
  expect(button(t.check)).toBeUndefined();
  expect(button(t.retry)?.disabled).toBe(false);
  await click(t.retry);
  expect(googleCalendar.mock.calls.slice(4)).toStrictEqual([
    [{ ...session, action: 'publish', eventId: event.id, expectedRevision: event.revision }],
  ]);
});

it('discards the previous check action if a lost deletion cannot be rechecked', async () => {
  const { googleCalendar, session } = await openCalendar(Promise.resolve(linkedResult()));
  await selectEvent();
  googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'offline' })
    .mockResolvedValueOnce({ ok: false, issue: 'storage' });
  await click(t.remove);
  await click(t.confirm);
  expect(googleCalendar).toHaveBeenLastCalledWith({ ...session, action: 'close' });
  expect(dialog()!.textContent).toContain(t.problems.storage);
  expect(button(t.check)).toBeUndefined();
  expect(button(t.remove)).toBeUndefined();
  expect(button(t.connect)?.disabled).toBe(false);
  expect(googleCalendar.mock.calls.map(([input]) => input.action))
    .toEqual(['status', 'connect', 'remove', 'status', 'close']);
});

it('closes the connection if rechecking a pending transfer reports loss of access', async () => {
  const { googleCalendar } = await openCalendar();
  await selectEvent();
  googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'offline' })
    .mockResolvedValueOnce({ ok: false, issue: 'access' });
  await click(t.add);
  expect(dialog()!.textContent).toContain(t.problems.access);
  expect(dialog()!.textContent).not.toContain(t.connected);
  expect(button(t.connect)?.disabled).toBe(false);
});

it('discards a late reply if the session expired during the transfer', async () => {
  const { googleCalendar } = await openCalendar();
  await selectEvent();
  let resolve!: (value: GoogleCalendarResult) => void;
  googleCalendar.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await click(t.add);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
  try {
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(button(t.connect)?.disabled).toBe(false);
    await act(async () => resolve(connected));
    expect(dialog()!.textContent).toContain(t.problems.expired);
    expect(dialog()!.textContent).not.toContain(t.saved);
    expect(dialog()!.querySelector('select')).toBeNull();
  } finally { clock.mockRestore(); }
});

it.each(['resetCreation', 'resetCalendar'] as const)('reads status once after a lost %s reply and clears the old selection', async action => {
  const { googleCalendar, session } = await openCalendar(Promise.resolve(action === 'resetCalendar' ? linkedResult() : connected));
  await selectEvent();
  if (action === 'resetCreation') {
    googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'uncertain' })
      .mockResolvedValueOnce({ ok: true, connection: { expiresAt: Date.now() + 60_000, calendar: 'creating', links: [] } });
    await click(t.add);
  } else {
    googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'missingCalendar' });
    await click(t.check);
  }
  const before = googleCalendar.mock.calls.length;
  googleCalendar.mockRejectedValueOnce(Error('IPC reply lost')).mockResolvedValueOnce(connected);
  await click(t[action]);
  await click(t.confirm);
  expect(googleCalendar.mock.calls.slice(before)).toStrictEqual([
    [{ ...session, action }], [{ ...session, action: 'status' }],
  ]);
  expect(button(t[action])).toBeUndefined();
  expect(dialog()!.querySelector('select')?.value).toBe('');
  expect(button(t.add)).toBeUndefined();
  await selectEvent();
  expect(button(t.add)?.disabled).toBe(false);
  expect(googleCalendar).toHaveBeenCalledTimes(before + 2);
});

it('keeps recovery available when checking the missing calendar fails', async () => {
  const { googleCalendar } = await openCalendar();
  await selectEvent();
  googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'missingCalendar' })
    .mockResolvedValueOnce({ ok: false, issue: 'offline' });
  await click(t.add);
  await click(t.resetCalendar); await click(t.confirm);
  expect(dialog()!.textContent).toContain(t.problems.offline);
  expect(button(t.resetCalendar)?.disabled).toBe(false);
  expect(dialog()!.querySelector('select')).toBeNull();
  expect(button(t.add)).toBeUndefined();
});

it('restores event selection when the calendar reset reports a conflict', async () => {
  const { googleCalendar, session } = await openCalendar(Promise.resolve(linkedResult()));
  await selectEvent();
  googleCalendar.mockResolvedValueOnce({ ok: false, issue: 'missingCalendar' })
    .mockResolvedValueOnce({ ok: false, issue: 'conflict' });
  await click(t.check);
  expect(dialog()!.querySelector('select')).toBeNull();
  await click(t.resetCalendar);
  await click(t.confirm);
  expect(googleCalendar).toHaveBeenLastCalledWith({ ...session, action: 'resetCalendar' });
  expect(dialog()!.textContent).toContain(t.problems.conflict);
  expect(button(t.resetCalendar)).toBeUndefined();
  expect(dialog()!.querySelector('select')?.disabled).toBe(false);
  await selectEvent();
  expect(button(t.check)?.disabled).toBe(false);
  expect(googleCalendar).toHaveBeenCalledTimes(4);
});
