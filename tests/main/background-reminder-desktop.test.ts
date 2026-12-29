import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReminderDesktop, claimProfile, isReminderCheck, runReminderCheck } from '../../src/main/background-reminder-desktop';
import type { BackgroundReminders } from '../../src/main/background-reminders';
import type { BackgroundReminderStatus, TeamReminderTarget } from '../../src/shared/background-reminders';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';
import { DEFAULT_TEAM_REMINDER_PREFERENCES } from '../../src/shared/team-reminder-rules';

let marker = '';
let root = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'branchloom-reminder-desktop-')); marker = join(root, 'check.pid'); });
afterEach(() => { vi.useRealTimers(); rmSync(root, { recursive: true, force: true }); });

it('recognises only the exact check argument', () => {
  expect(isReminderCheck(['Branchloom.exe', '--branchloom-check-reminders'])).toBe(true);
  expect(isReminderCheck(['electron.exe', 'C:\\app', '--branchloom-check-reminders', '--allow-file-access'])).toBe(true);
  expect(isReminderCheck(['Branchloom.exe', 'branchloom://join'])).toBe(false);
  expect(isReminderCheck(['--branchloom-check-reminders'])).toBe(false);
});

describe('profile ownership', () => {
  const lock = (answers: boolean[]) => vi.fn(() => answers.shift() ?? false);

  it('lets the person start Branchloom while a short check still runs', () => {
    writeFileSync(marker, '1');
    const request = lock([false, false, true]);
    expect(claimProfile(request, marker, false, () => undefined)).toBe(true);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('waits for the last moment of a check that has just removed its marker', () => {
    writeFileSync(marker, '1');
    const request = lock([false, false, true]);
    expect(claimProfile(request, marker, false, () => rmSync(marker, { force: true }))).toBe(true);
  });

  it('hands over at once when Branchloom is already open', () => {
    const request = lock([false, true]);
    expect(claimProfile(request, marker, false, () => undefined)).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('never makes a check wait and gives up on a leftover marker', () => {
    writeFileSync(marker, '1');
    const check = lock([false, true]);
    expect(claimProfile(check, marker, true, () => undefined)).toBe(false);
    expect(check).toHaveBeenCalledTimes(1);
    expect(claimProfile(lock([]), marker, false, () => undefined)).toBe(false);
  });

  it('removes a leftover marker when the desktop owns the profile', () => {
    writeFileSync(marker, '1');
    expect(claimProfile(lock([true]), marker, false, () => undefined)).toBe(true);
    expect(existsSync(marker)).toBe(false);
    expect(claimProfile(lock([true]), marker, true, () => undefined)).toBe(true);
    expect(existsSync(marker)).toBe(true);
  });
});

describe('check without a window', () => {
  it('ends after the check and removes its marker', async () => {
    writeFileSync(marker, '1');
    const steps: string[] = [];
    await runReminderCheck({ startedByWindows: async () => { steps.push('started'); },
      check: async () => { steps.push('checked'); }, flush: async () => { steps.push('saved'); } }, marker, () => undefined);
    expect(steps).toEqual(['started', 'checked', 'saved']);
    expect(existsSync(marker)).toBe(false);
  });

  it('makes room as soon as the person opens Branchloom', async () => {
    let open = () => {};
    let aborted = false;
    const run = runReminderCheck({ startedByWindows: async () => undefined, flush: async () => undefined,
      check: (signal) => { signal!.addEventListener('abort', () => { aborted = true; }); return new Promise(() => undefined); } },
    marker, (opened) => { open = opened; });
    await vi.waitFor(() => expect(open).not.toBeUndefined());
    open();
    await run;
    expect(aborted).toBe(true);
  });

  it('ends even when the check fails', async () => {
    writeFileSync(marker, '1');
    await runReminderCheck({ startedByWindows: async () => { throw new Error('disk'); }, check: async () => undefined,
      flush: async () => undefined }, marker, () => undefined);
    expect(existsSync(marker)).toBe(false);
  });
});

describe('open desktop', () => {
  const on: BackgroundReminderStatus = { supported: true, enabled: true, scheduled: true, startedByWindowsAt: null, lastCheck: null, problem: null };
  const choices = { preferences: DEFAULT_TEAM_REMINDER_PREFERENCES, language: 'de' as const, dismissed: [], snoozed: {}, heard: [] };
  const target: TeamReminderTarget = { workspaceId: 'w', projectId: 'p', memberId: 'm', eventId: 'e', startsAt: 's' };
  const event = { id: 'e', revision: 2 } as TeamCalendarEvent;

  function desktop(status = on, next: Date | null = null, quiet: () => boolean | null = () => null) {
    const reminders = { status: vi.fn(async () => status), save: vi.fn(async () => status), check: vi.fn(async () => undefined),
      startedByWindows: vi.fn(async () => undefined), next: vi.fn(async () => next), pause: vi.fn(async () => undefined), saved: vi.fn(async () => undefined),
      target: vi.fn(async (value: string) => value === 'known' ? target : null) };
    const sent: TeamReminderTarget[] = [];
    const startNow = vi.fn(async () => undefined);
    const listen = vi.fn();
    let ready = true;
    const service = new ReminderDesktop(reminders as unknown as BackgroundReminders, startNow,
      (item) => { if (ready) sent.push(item); return ready; }, listen, quiet);
    return { reminders, sent, startNow, listen, service, setReady: (value: boolean) => { ready = value; } };
  }

  it('registers and checks shortly after the start, then regularly and at the next reminder', async () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-12-22T09:00:00.000Z');
    const { service, reminders } = desktop(on, new Date('2026-12-22T09:02:00.000Z'));
    service.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reminders.check.mock.calls).toEqual([[undefined, true]]);
    await vi.advanceTimersByTimeAsync(110_000);
    expect(reminders.check).toHaveBeenCalledTimes(2);
    reminders.next.mockResolvedValue(null);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const calls = reminders.check.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(reminders.check.mock.calls.length).toBe(calls + 1);
    service.dispose();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(reminders.check.mock.calls.length).toBe(calls + 1);
  });

  it('does nothing while the switch is off', async () => {
    vi.useFakeTimers();
    const { service, reminders } = desktop({ ...on, enabled: false });
    service.start();
    service.changed(event);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(reminders.check).not.toHaveBeenCalled();
    service.dispose();
  });

  it('asks Windows for one real start after the person turned it on', async () => {
    const { service, reminders, startNow } = desktop();
    await service.save(choices);
    expect(startNow).not.toHaveBeenCalled();
    service.dispose();
    await service.save({ ...choices, enabled: true });
    expect(startNow).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(reminders.check).toHaveBeenCalledTimes(2));
  });

  it('does not ask for a start that Windows has refused to schedule', async () => {
    const { service, startNow } = desktop({ ...on, scheduled: false, problem: 'schedule' });
    await service.save({ ...choices, enabled: true });
    expect(startNow).not.toHaveBeenCalled();
  });

  it('checks for Windows, even if this only cleans up', async () => {
    const { service, reminders } = desktop({ ...on, enabled: false });
    await service.startedByWindows();
    expect(reminders.startedByWindows).toHaveBeenCalledTimes(1);
    expect(reminders.check).toHaveBeenCalledTimes(1);
  });

  it('receives clicks only for people who use these reminders', async () => {
    const off = desktop({ ...on, enabled: false });
    off.service.start();
    await off.service.save(choices);
    expect(off.listen).not.toHaveBeenCalled();
    off.service.dispose();
    const used = desktop();
    used.service.start();
    // The click that started Branchloom must arrive before the first check.
    await vi.waitFor(() => expect(used.listen).toHaveBeenCalledTimes(1));
    await used.service.save({ ...choices, enabled: true });
    expect(used.listen).toHaveBeenCalledTimes(1);
    used.service.dispose();
  });

  it('collects several calendar changes into one check', async () => {
    vi.useFakeTimers();
    const { service, reminders } = desktop();
    // The person changed it here, so nobody has to tell them. A problem with that stops no check.
    reminders.saved.mockRejectedValueOnce(new Error('Synthetic disk is full.'));
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    service.changed(event); service.changed({ ...event, revision: 3 });
    expect(reminders.saved.mock.calls).toEqual([[event], [{ ...event, revision: 3 }]]);
    await vi.advanceTimersByTimeAsync(2_000);
    complaint.mockRestore();
    expect(reminders.check).toHaveBeenCalledTimes(1);
    service.dispose();
  });

  it('opens a clicked reminder once the window can receive it', async () => {
    const { service, sent, setReady } = desktop();
    setReady(false);
    await service.activated('known');
    expect(sent).toEqual([]);
    setReady(true);
    service.windowReady();
    service.windowReady();
    expect(sent).toEqual([target]);
    await service.activated('unknown');
    expect(sent).toHaveLength(1);
  });

  it('passes on Do Not Disturb only when Windows says so, and does not ask while reminders are off', async () => {
    const quiet = vi.fn<() => boolean | null>(() => true);
    expect(await desktop(on, null, quiet).service.status()).toEqual({ ...on, quiet: true });
    expect(await desktop(on, null, quiet).service.save(choices)).toEqual({ ...on, quiet: true });
    expect(await desktop(on, null, () => false).service.status()).toEqual(on);
    expect(await desktop(on, null, () => null).service.status()).toEqual(on);
    quiet.mockClear();
    expect(await desktop({ ...on, enabled: false }, null, quiet).service.status()).toEqual({ ...on, enabled: false });
    expect(quiet).not.toHaveBeenCalled();
  });
});
