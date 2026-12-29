import { existsSync, rmSync, writeFileSync } from 'node:fs';
import type { BackgroundReminderChoices, BackgroundReminderStatus, TeamReminderTarget } from '../shared/background-reminders';
import type { TeamCalendarEvent } from '../shared/team-calendar';
import type { BackgroundReminders } from './background-reminders';

/** Windows starts Branchloom with this argument to look for due reminders without a window. */
export const REMINDER_CHECK = '--branchloom-check-reminders';
export const isReminderCheck = (argv: readonly string[]): boolean => argv.slice(1).includes(REMINDER_CHECK);

const START_MS = 10_000;
const REGULAR_MS = 5 * 60_000;
const CHANGE_MS = 2_000;
const WAIT_MS = 200;
const WAITS = 40;
const LAST_WAITS = 5;
// Below the limit of the Windows task, so the check still saves and ends by itself.
const CHECK_LIMIT_MS = 4 * 60_000;

const sleep = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/**
 * A check without a window owns the profile for a few seconds. It ends as soon as a person starts Branchloom,
 * so that start waits here instead of being lost. An open desktop has no marker and takes over at once.
 */
export function claimProfile(request: () => boolean, marker: string, check: boolean, wait: (ms: number) => void = sleep): boolean {
  let owned = request();
  if (!owned && !check && existsSync(marker)) {
    for (let left = LAST_WAITS, all = WAITS; !owned && all > 0 && left > 0; all--) {
      wait(WAIT_MS);
      if (!existsSync(marker)) left--;
      owned = request();
    }
  }
  if (owned && check) writeFileSync(marker, String(process.pid));
  else if (owned) rmSync(marker, { force: true });
  return owned;
}

/** `opened` registers what happens when the person starts Branchloom during the check. */
export async function runReminderCheck(reminders: Pick<BackgroundReminders, 'startedByWindows' | 'check' | 'flush'>,
  marker: string, opened: (yield_: () => void) => void): Promise<void> {
  const abort = new AbortController();
  const ended = new Promise<void>((resolve) => abort.signal.addEventListener('abort', () => resolve(), { once: true }));
  opened(() => abort.abort());
  const limit = setTimeout(() => abort.abort(), CHECK_LIMIT_MS);
  try {
    await Promise.race([reminders.startedByWindows().then(() => reminders.check(abort.signal)), ended]);
    await reminders.flush();
  } catch { console.error('[Branchloom] reminder check failed'); }
  finally { clearTimeout(limit); rmSync(marker, { force: true }); }
}

/** The same reminders while Branchloom is open. */
export class ReminderDesktop {
  private timer: NodeJS.Timeout | null = null;
  private change: NodeJS.Timeout | null = null;
  private waiting: TeamReminderTarget | null = null;
  /** The first check of each session registers again: the task may be gone or point to an old folder. */
  private registered = false;
  private listening = false;
  private disposed = false;

  /** `show` returns false until the window can receive a target. `listen` registers this app for clicks in Windows. */
  constructor(private readonly reminders: BackgroundReminders, private readonly startNow: () => Promise<void>,
    private readonly show: (target: TeamReminderTarget) => boolean, private readonly listen: () => void,
    private readonly quiet?: () => boolean | null) {}

  start(): void {
    this.schedule(START_MS);
    void this.reminders.status().then((status) => this.receiveClicks(status)).catch(() => undefined);
  }

  private receiveClicks({ enabled }: BackgroundReminderStatus): void {
    if (!enabled || this.listening) return;
    this.listening = true;
    this.listen();
  }

  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.disposed) return;
    this.timer = setTimeout(() => { void this.look(); }, delay);
    this.timer.unref();
  }

  private async look(): Promise<void> {
    let next: Date | null = null;
    try {
      if ((await this.reminders.status()).enabled) {
        const register = !this.registered;
        this.registered = true;
        await this.reminders.check(undefined, register);
        next = await this.reminders.next();
      }
    } catch { console.error('[Branchloom] reminder check failed'); }
    this.schedule(Math.max(1_000, Math.min(REGULAR_MS, next ? next.getTime() - Date.now() : REGULAR_MS)));
  }

  async status(): Promise<BackgroundReminderStatus> { return this.withQuiet(await this.reminders.status()); }

  private withQuiet(status: BackgroundReminderStatus): BackgroundReminderStatus {
    return status.enabled && this.quiet?.() === true ? { ...status, quiet: true } : status;
  }

  async save(input: BackgroundReminderChoices): Promise<BackgroundReminderStatus> {
    const status = await this.reminders.save(input);
    if (!status.enabled) return status;
    this.receiveClicks(status);
    if (input.enabled === true && status.scheduled) {
      // The person should learn right away whether Windows can start the check, not after the first missed meeting.
      this.registered = true;
      void this.startNow().catch(() => undefined);
    }
    void this.look();
    return this.withQuiet(status);
  }

  async startedByWindows(): Promise<void> {
    await this.reminders.startedByWindows();
    await this.reminders.check();
  }

  /** The person saved a calendar event in this window. */
  changed(event: TeamCalendarEvent): void {
    void this.reminders.saved(event).catch(() => console.error('[Branchloom] reminder could not be saved'));
    if (this.change || this.disposed) return;
    this.change = setTimeout(() => { this.change = null; void this.look(); }, CHANGE_MS);
    this.change.unref();
  }

  pause(until: Date): Promise<void> { return this.reminders.pause(until); }

  async activated(activation: string): Promise<void> {
    const target = await this.reminders.target(activation);
    if (target && !this.show(target)) this.waiting = target;
  }

  windowReady(): void {
    const target = this.waiting;
    if (target && this.show(target)) this.waiting = null;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.change) clearTimeout(this.change);
  }
}
