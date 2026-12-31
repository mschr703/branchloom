// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DirectRunSupplement } from '../../src/renderer/components/DirectRunSupplement';

type Props = Parameters<typeof DirectRunSupplement>[0];
const scope = { workspaceId: 'team', projectId: 'game', memberId: 'ada' }, observedAt = '2026-03-01T10:00:00.000Z';
const card = { id: 'shop', title: 'Shop', revision: 3, columnId: 'doing', assigneeMemberId: 'sam', completedAt: null,
  memberRun: { runId: 'running-1', actorId: 'sam', actorName: 'Sam', state: 'running', updatedAt: observedAt, stopRequestedAt: null },
  supplement: { runId: 'running-1', state: 'available' } } as unknown as Props['card'];
const board = { observedAt, projectPauseState: 'active', queueState: 'off', cards: [card] } as unknown as Props['board'];
const silence = new Error('Coordinator is unavailable.');
const studio: Record<string, ReturnType<typeof vi.fn>> = {};
let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const deputy = { id: 'duty', ownerId: 'jana', ownerName: 'Jana', deputyId: 'ada', deputyName: 'Ada', expiresAt: Date.now() + 60_000, active: true };
  Object.assign(studio, {
    supportsDeviceManager: vi.fn(() => true), teamBoard: vi.fn(async () => board),
    deviceManagerSettings: vi.fn(async () => ({ ...scope, agentId: 'planner', revision: 1, profiles: [{ id: 'planner', name: 'Lou' }], deputy, assignmentRevision: 2 })),
    teamManagerDeputy: vi.fn(async () => ({ ...scope, revision: 2, assignment: deputy, acceptedHere: true })),
    teamRunSupplement: vi.fn(async (command: object) => ({ requestId: 'sent', text: '', ...command, state: 'offered', actorId: 'sam', senderId: 'ada', createdAt: observedAt })),
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); Reflect.deleteProperty(window, 'studio'); vi.useRealTimers(); vi.unstubAllGlobals(); });

const onEditing = vi.fn(), offers = () => studio.teamRunSupplement!.mock.calls.map(([command]) => command).filter(command => command.action === 'offer');
const show = (props: Partial<Props> = {}) => act(async () => root.render(<DirectRunSupplement scope={scope} board={board} card={card} disabled={false} onEditing={onEditing} {...props} />));
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent!.trim() === label)!;
const press = (label: string) => act(async () => button(label).click());
const field = () => host.querySelector('input');
/** The substitution is read again whenever the window comes back. */
const look = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
async function write(text: string) {
  await press('Nachtrag direkt schreiben');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field()!, text);
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('keeps the note of a deputy, but not the way to send it, while nobody confirms the substitution', async () => {
  await show();
  await write('Bitte auch den Rückweg prüfen');
  studio.teamManagerDeputy!.mockRejectedValueOnce(silence);
  await look();
  expect(field()?.value).toBe('Bitte auch den Rückweg prüfen');
  expect(button('Änderung prüfen').disabled).toBe(true);
  await look();
  expect(field()!.value).toBe('Bitte auch den Rückweg prüfen');
  await press('Änderung prüfen');
  await press('Bitte an Mitglied senden');
  expect(offers()).toEqual([expect.objectContaining({ text: 'Bitte auch den Rückweg prüfen', assignmentId: 'duty', assignmentRevision: 2 })]);
});

it.each([['refused', new Error('Coordinator request failed (HTTP 403).')], ['unknown', new Error('withdrawn')]])('drops the note at once when the substitution is %s', async (_, reason) => {
  await show();
  await write('Bitte auch den Rückweg prüfen');
  studio.teamManagerDeputy!.mockRejectedValueOnce(reason);
  await look();
  expect(host.textContent).toBe('');
});

it('drops the note when the substitution ran out while nobody answered', async () => {
  vi.useFakeTimers({ now: Date.now() });
  await show();
  await write('Bitte auch den Rückweg prüfen');
  studio.teamManagerDeputy!.mockRejectedValue(silence);
  await look();
  expect(field()).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(host.textContent).toBe('');
});

it('drops the note when the first answer after the outage names another substitution', async () => {
  await show();
  await write('Bitte auch den Rückweg prüfen');
  studio.teamManagerDeputy!.mockRejectedValueOnce(silence);
  await look();
  expect(field()).not.toBeNull();
  const before = await studio.teamManagerDeputy!();
  studio.teamManagerDeputy!.mockResolvedValue({ ...before, revision: 3 });
  await look();
  expect(host.textContent).toBe('');
});

it('asks for the own manager only once the team server answers', async () => {
  await show({ offline: true });
  expect(studio.deviceManagerSettings).not.toHaveBeenCalled();
  await show({ offline: false });
  await write('Kurz');
  await show({ offline: true });
  await show({ offline: false });
  expect(field()!.value).toBe('Kurz');
  expect(studio.deviceManagerSettings).toHaveBeenCalledOnce();
});

it('takes the text back into the field when nothing was sent', async () => {
  await show();
  await write('Bitte auch den Rückweg prüfen');
  await press('Änderung prüfen');
  studio.teamBoard!.mockRejectedValueOnce(silence);
  await press('Bitte an Mitglied senden');
  expect(offers()).toHaveLength(0);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await press('Bearbeiten');
  expect(field()!.value).toBe('Bitte auch den Rückweg prüfen');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await press('Änderung prüfen');
  await press('Bitte an Mitglied senden');
  expect(offers()).toHaveLength(1);
});

it('does not offer the text again when it may have arrived', async () => {
  await show();
  await write('Bitte auch den Rückweg prüfen');
  await press('Änderung prüfen');
  studio.teamRunSupplement!.mockRejectedValueOnce(silence);
  await press('Bitte an Mitglied senden');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(button('Bearbeiten')).toBeUndefined();
  expect(button('Bitte an Mitglied senden').disabled).toBe(true);
  // A new note has not left yet.
  await press('Schließen');
  await write('Und die Tür');
  await press('Änderung prüfen');
  await press('Bearbeiten');
  expect(field()!.value).toBe('Und die Tür');
});
