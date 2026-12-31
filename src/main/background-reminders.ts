import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, MAX_SAVED_REMINDERS, canonicalInstant, changeMattersAt, checkedTeamReminderScope,
  cleanKnownTeamEvents, cleanTeamReminderMarks, cleanTeamReminderPreferences, dueTeamReminders, hearEvent,
  inTeamReminderQuietHours, teamEventChanges, teamReminderDelivery, teamReminderDeliveryAt, teamReminderKey, validTeamReminderKey,
  validReminderLead, type KnownTeamEvent, type TeamReminderPreferences, type TeamReminderScope }
  from '../shared/team-reminder-rules';
import type { BackgroundReminderChoices, BackgroundReminderStatus, ReminderLanguage, SeenReminders, TeamReminderTarget }
  from '../shared/background-reminders';
import type { TeamCalendarEvent } from '../shared/team-calendar';
import { changeText, reminderText } from './background-reminder-text';
import { isBusy, onceFree } from './busy-file';

const MAX_ACCOUNTS = 12;
const MAX_TOASTS = 5;
const MAX_TIMES = 20;
const MAX_LAUNCHES = 20;
const RETRIES = 3;
const RETRY_MS = 10_000;
const KEEP_MS = 2 * 24 * 60 * 60 * 1000;
const LANGUAGES: readonly ReminderLanguage[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

export type ReminderAccount = Pick<TeamReminderScope, 'workspaceId' | 'memberId'>;
/** 'denied' is an answer of the coordinator. 'offline' covers every read without a trustworthy answer. */
export type ReminderRead = { state: 'denied' } | { state: 'offline' } |
  { state: 'confirmed'; projects: Array<{ projectId: string; events: TeamCalendarEvent[] | 'denied' | 'offline' }> };
export interface ReminderToast { /** The event ID. A newer notification for the same event replaces it. */ id: string; title: string; body: string }
export interface ReminderSchedule {
  /** Start a check at these moments and regularly in between, but never before `notBefore`.
   * Returns a mark for this plan. Nothing is registered again while `current` still matches. */
  apply(times: Date[], current: string | null, notBefore?: Date): Promise<string>;
  remove(): Promise<void>;
}

export interface BackgroundReminderDevice {
  file: string;
  accounts(): Promise<ReminderAccount[]>;
  read(account: ReminderAccount): Promise<ReminderRead>;
  deliver(toast: ReminderToast): Promise<'shown' | 'failed' | 'unknown'>;
  locked(): boolean;
  /** Whether somebody could see a notification on the screen just now. Without a clear answer, nobody did. */
  seen?(): Promise<boolean>;
  /** Null when this installation cannot start its own check. */
  schedule: ReminderSchedule | null;
  now?(): Date;
  wait?(ms: number): Promise<void>;
}

type PlannedEvent = Pick<TeamCalendarEvent, 'id' | 'startsAt' | 'endsAt' | 'managerLeadMinutes'>;
interface PlannedScope extends TeamReminderScope { confirmedAt: string; events: PlannedEvent[]; known: KnownTeamEvent[] }
/** Events of a team that answered during this check. */
type Fresh = Map<PlannedScope, TeamCalendarEvent[]>;
interface SavedReminders {
  version: 1;
  enabled: boolean;
  enabledAt: string | null;
  preferences: TeamReminderPreferences;
  language: ReminderLanguage;
  dismissed: string[];
  snoozed: Record<string, string>;
  heard: KnownTeamEvent[];
  delivered: string[];
  seen: Record<string, SeenReminders>;
  scopes: PlannedScope[];
  launches: TeamReminderTarget[];
  /** The mark of the plan that Windows accepted. */
  schedule: string | null;
  startedByWindowsAt: string | null;
  lastCheck: BackgroundReminderStatus['lastCheck'];
  problem: BackgroundReminderStatus['problem'];
}

const empty = (): SavedReminders => ({ version: 1, enabled: false, enabledAt: null,
  preferences: { ...DEFAULT_TEAM_REMINDER_PREFERENCES }, language: 'de', dismissed: [], snoozed: {}, heard: [], delivered: [],
  seen: {}, scopes: [], launches: [], schedule: null, startedByWindowsAt: null, lastCheck: null, problem: null });

const instant = (value: unknown): string | null => canonicalInstant(value) ? value : null;
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value)
  ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object') : [];

/** A damaged entry is dropped. The next confirmed read rebuilds the plan. */
function clean(value: unknown): SavedReminders {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const enabledAt = instant(saved.enabledAt);
  const told = { delivered: deliveredKeys(saved.delivered), seen: Object.fromEntries(
    Object.entries((saved.seen ?? {}) as Record<string, Partial<SeenReminders> | null>).map(([memberId, item]) =>
      [memberId, { reminders: deliveredKeys(item?.reminders), changes: cleanKnownTeamEvents(item?.changes) }])) };
  if (saved.version !== 1 || saved.enabled !== true || !enabledAt) return { ...empty(), ...told };
  const scoped = <T>(row: Record<string, unknown>, build: (scope: TeamReminderScope) => T | null): T[] => {
    try {
      const item = build(checkedTeamReminderScope({ workspaceId: String(row.workspaceId),
        projectId: String(row.projectId), memberId: String(row.memberId) }));
      return item ? [item] : [];
    } catch { return []; }
  };
  const lastCheck = saved.lastCheck && typeof saved.lastCheck === 'object' ? saved.lastCheck as Record<string, unknown> : {};
  const checkedAt = instant(lastCheck.at);
  return { version: 1, enabled: true, enabledAt, preferences: cleanTeamReminderPreferences(saved.preferences),
    language: LANGUAGES.includes(saved.language as ReminderLanguage) ? saved.language as ReminderLanguage : 'de',
    ...cleanTeamReminderMarks(saved), ...told,
    scopes: list(saved.scopes).flatMap((row) => scoped(row, ({ workspaceId, projectId, memberId }) => {
      const confirmedAt = instant(row.confirmedAt);
      return confirmedAt === null ? null : { workspaceId, projectId, memberId, confirmedAt, events: list(row.events)
        .map(({ id, startsAt, endsAt, managerLeadMinutes }) => ({ id, startsAt, endsAt,
          ...(validReminderLead(managerLeadMinutes) && { managerLeadMinutes }) }) as PlannedEvent)
        .filter((event) => validTeamReminderKey(teamReminderKey(event)) && canonicalInstant(event.endsAt)),
        // An older version only kept the plan.
        known: cleanKnownTeamEvents(row.known ?? row.events) };
    })),
    launches: list(saved.launches).flatMap((row) => scoped(row, ({ workspaceId, projectId, memberId }) =>
      validTeamReminderKey(`${row.eventId}@${row.startsAt}`) ? { workspaceId, projectId, memberId,
        eventId: String(row.eventId), startsAt: String(row.startsAt) } : null)),
    schedule: typeof saved.schedule === 'string' ? saved.schedule : null, startedByWindowsAt: instant(saved.startedByWindowsAt),
    lastCheck: checkedAt ? { at: checkedAt, complete: lastCheck.complete === true } : null,
    problem: saved.problem === 'schedule' || saved.problem === 'notification' || saved.problem === 'connections'
      ? saved.problem : null };
}

/** `event@start`, or `event@start#snoozed until` after the person asked for another reminder. */
function deliveredKeys(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => {
    if (typeof item !== 'string') return false;
    const [key, until] = item.split('#');
    return validTeamReminderKey(key) && (until === undefined || canonicalInstant(until));
  }) : [];
}

/** The events that can still remind this participant. */
const planned = (events: TeamCalendarEvent[], { projectId, memberId }: TeamReminderScope, now: Date): PlannedEvent[] =>
  events.filter((event) => event.projectId === projectId && !event.cancelledAt &&
    event.participantIds.includes(memberId) && Date.parse(event.endsAt) > now.getTime())
    .map(({ id, startsAt, endsAt, managerLeadMinutes }) => ({ id, startsAt, endsAt,
      ...(validReminderLead(managerLeadMinutes) && { managerLeadMinutes }) }));

/** Another lead time applies to these events. Where it is still to come, the reminder for the former one does not count. */
function renew(state: SavedReminders, events: PlannedEvent[], now: Date): void {
  const ahead = events.filter((event) => teamReminderDeliveryAt(event.startsAt, state.preferences,
    state.snoozed[teamReminderKey(event)], event.managerLeadMinutes) > now).map(teamReminderKey);
  const counts = (delivery: string) => !ahead.includes(delivery.split('#')[0]!);
  state.delivered = state.delivered.filter(counts);
  for (const item of Object.values(state.seen)) item.reminders = item.reminders.filter(counts);
}

function replan(state: SavedReminders, scope: PlannedScope, events: PlannedEvent[], now: Date): void {
  renew(state, events.filter((event) => scope.events.some(({ id, managerLeadMinutes }) =>
    id === event.id && managerLeadMinutes !== event.managerLeadMinutes)), now);
  scope.events = events;
}

/** This member had these reminders, and maybe a change, on the screen. */
function see({ seen }: SavedReminders, { memberId }: TeamReminderScope, reminders: string[], change?: TeamCalendarEvent): void {
  const before = seen[memberId] ?? { reminders: [], changes: [] };
  seen[memberId] = { reminders: [...before.reminders, ...reminders].slice(-MAX_SAVED_REMINDERS),
    changes: change ? hearEvent(before.changes, change).slice(-MAX_SAVED_REMINDERS) : before.changes };
}

const sameAccount = (left: ReminderAccount, right: ReminderAccount) =>
  left.workspaceId === right.workspaceId && left.memberId === right.memberId;

/**
 * Reminders of this device through the operating system. A planned time is only a reason to look:
 * every notification follows a new read of the current event. The file keeps IDs and times, never event text.
 */
export class BackgroundReminders {
  private state: SavedReminders | null = null;
  private writes: Promise<void> = Promise.resolve();
  private running: Promise<void> | null = null;
  private again = false;

  constructor(private readonly device: BackgroundReminderDevice) {}

  private now(): Date { return this.device.now?.() ?? new Date(); }
  private wait(): Promise<void> { return (this.device.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(RETRY_MS); }

  private async load(): Promise<SavedReminders> {
    if (!this.state) {
      let saved: unknown = null;
      try { saved = JSON.parse(await onceFree(() => readFile(this.device.file, 'utf8'))); }
      // Missing or damaged means switched off. A file that stays busy does not.
      catch (error) { if (isBusy(error)) throw error; }
      this.state ??= clean(saved);
    }
    return this.state;
  }

  private write(state: SavedReminders): Promise<void> {
    const content = JSON.stringify(state);
    this.writes = this.writes.catch(() => undefined).then(async () => {
      const temporary = `${this.device.file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
        await onceFree(() => rename(temporary, this.device.file));
      } finally { await rm(temporary, { force: true }); }
    });
    return this.writes;
  }

  private active(state: SavedReminders): boolean {
    return Boolean(this.device.schedule) && state.enabled && state.preferences.enabled;
  }

  async status(): Promise<BackgroundReminderStatus> {
    const { enabled, schedule, startedByWindowsAt, lastCheck, problem, seen } = await this.load();
    const supported = Boolean(this.device.schedule);
    return { supported, enabled: supported && enabled, scheduled: supported && schedule !== null,
      startedByWindowsAt, lastCheck, problem, ...(Object.keys(seen).length > 0 && { seen }) };
  }

  /** The window owns these choices. The switch changes only when the person used it. */
  async save(input: BackgroundReminderChoices): Promise<BackgroundReminderStatus> {
    const state = await this.load(), { leadMinutes } = state.preferences;
    state.preferences = cleanTeamReminderPreferences(input?.preferences);
    if (LANGUAGES.includes(input?.language)) state.language = input.language;
    const { heard, ...marks } = cleanTeamReminderMarks(input);
    Object.assign(state, marks);
    for (const event of heard) state.heard = hearEvent(state.heard, event);
    if (state.preferences.leadMinutes !== leadMinutes) renew(state, state.scopes.flatMap(({ events }) => events), this.now());
    if (this.device.schedule && typeof input?.enabled === 'boolean' && input.enabled !== state.enabled) {
      Object.assign(state, { enabled: input.enabled, enabledAt: input.enabled ? this.now().toISOString() : null,
        scopes: [], launches: [], startedByWindowsAt: null, lastCheck: null, problem: null });
    }
    await this.reschedule(state);
    await this.write(state);
    return this.status();
  }

  /** The person saved this event here. Nobody has to tell them, and the plan must not wait for the next answer. */
  async saved(event: TeamCalendarEvent): Promise<void> {
    const state = await this.load();
    if (!this.active(state)) return;
    state.heard = hearEvent(state.heard, event);
    for (const scope of state.scopes) if (scope.projectId === event.projectId)
      replan(state, scope, [...scope.events.filter(({ id }) => id !== event.id), ...planned([event], scope, this.now())], this.now());
    await this.write(state);
  }

  /** Proof that the operating system really starts the check on this device. */
  async startedByWindows(): Promise<void> {
    const state = await this.load();
    if (!this.active(state)) return;
    state.startedByWindowsAt = this.now().toISOString();
    await this.write(state);
  }

  /** The event behind a clicked notification. Access is checked again before it opens. */
  async target(activation: string): Promise<TeamReminderTarget | null> {
    const { launches } = await this.load();
    return launches.find((item) => activation.includes(item.eventId)) ?? (launches.length === 1 ? launches[0]! : null);
  }

  async next(): Promise<Date | null> {
    const state = await this.load();
    return this.active(state) ? this.times(state, this.now())[0] ?? null : null;
  }

  async flush(): Promise<void> { await this.writes.catch(() => undefined); }

  /** An update replaces the program file. A check started in between would block it. */
  async pause(until: Date): Promise<void> {
    const state = await this.load();
    if (!this.active(state)) return;
    await this.reschedule(state, until);
    await this.write(state);
  }

  /** With `register`, the schedule is written again even if this device believes it is current. */
  check(signal?: AbortSignal, register = false): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      if (register) (await this.load()).schedule = null;
      do { this.again = false; await this.run(signal); } while (this.again && !signal?.aborted);
    })().finally(() => { this.running = null; });
    return this.running;
  }

  private async run(signal?: AbortSignal): Promise<void> {
    const state = await this.load();
    const stopped = () => signal?.aborted === true || !this.active(state);
    if (!this.active(state)) {
      // Windows can still know a schedule that this file has lost.
      await this.device.schedule?.remove();
      return;
    }
    // The clock was ahead when the person switched this on. No event before that moment would remind them.
    if (Date.parse(state.enabledAt!) > this.now().getTime()) state.enabledAt = this.now().toISOString();
    let accounts: ReminderAccount[];
    try { accounts = (await this.device.accounts()).slice(0, MAX_ACCOUNTS); }
    catch {
      // Without the saved accounts nobody knows whether this device still has access.
      state.problem = 'connections';
      state.lastCheck = { at: this.now().toISOString(), complete: false };
      await this.write(state);
      return;
    }
    if (stopped()) return;
    if (state.problem === 'connections') state.problem = null;
    this.forget(state, (scope) => !accounts.some((account) => sameAccount(account, scope)));
    for (const id of Object.keys(state.seen)) if (!accounts.some(({ memberId }) => memberId === id)) delete state.seen[id];

    const fresh: Fresh = new Map();
    const attempted = new Set<string>(), announced = new Set<string>();
    const unanswered = new Set<ReminderAccount>();
    let pending = accounts;
    for (let attempt = 0; ; attempt++) {
      const reads = await Promise.all(pending.map((account) => this.device.read(account)
        .catch((): ReminderRead => ({ state: 'offline' })).then((read) => ({ account, read }))));
      if (stopped()) return;
      for (const { account, read } of reads) {
        if (this.accept(state, account, read, fresh)) unanswered.delete(account); else unanswered.add(account);
      }
      await this.write(state);
      await this.announce(state, fresh, announced, stopped);
      await this.deliver(state, fresh, attempted, stopped);
      if (stopped()) return;
      // After waking up, the network may need a moment. Only a due reminder is worth waiting for.
      const waiting = this.due(state, null).filter(({ scope }) => !fresh.has(scope));
      pending = [...unanswered].filter((account) => waiting.some(({ scope }) => sameAccount(account, scope)));
      if (!pending.length || attempt === RETRIES) break;
      await this.wait();
      if (stopped()) return;
    }
    await this.deliver(state, null, attempted, stopped, fresh);
    if (stopped()) return;
    state.lastCheck = { at: this.now().toISOString(), complete: !unanswered.size };
    const next = this.times(state, this.now())[0];
    await this.reschedule(state);
    await this.write(state);
    // A busy computer may answer too late. Until then, Windows only knows the times from before this check.
    for (let attempt = 0; state.problem === 'schedule' && attempt < RETRIES; attempt++) {
      await this.wait();
      if (stopped()) return;
      // A changed setting or an update may have registered its own times meanwhile.
      if (state.problem !== 'schedule') break;
      await this.reschedule(state);
      await this.write(state);
    }
    // This time passed meanwhile. Windows would start its check late or, after another attempt, not at all.
    if (next && next <= this.now()) this.again = true;
  }

  /** Returns false when some part of this team gave no trustworthy answer. */
  private accept(state: SavedReminders, account: ReminderAccount, read: ReminderRead, fresh: Fresh): boolean {
    if (read.state === 'offline') return false;
    const projects = read.state === 'denied' ? [] : read.projects;
    this.forget(state, (scope) => sameAccount(scope, account) &&
      !projects.some((project) => project.projectId === scope.projectId && project.events !== 'denied'));
    const now = this.now();
    for (const { projectId, events } of projects) {
      if (!Array.isArray(events)) continue;
      const previous = state.scopes.find((scope) => sameAccount(scope, account) && scope.projectId === projectId);
      // Before the first answer, only somebody else can have heard of an event on this device.
      const { known } = teamEventChanges(events, { ...account, projectId }, previous?.known ?? [], previous ? state.heard : [], now);
      const scope: PlannedScope = { ...account, projectId, confirmedAt: now.toISOString(), known, events: previous?.events ?? [] };
      replan(state, scope, planned(events, scope, now), now);
      if (previous) fresh.delete(previous);
      state.scopes = [...state.scopes.filter((item) => item !== previous), scope];
      fresh.set(scope, events);
    }
    return !projects.some((project) => project.events === 'offline');
  }

  private forget(state: SavedReminders, matches: (scope: TeamReminderScope) => boolean): void {
    state.scopes = state.scopes.filter((scope) => !matches(scope));
    state.launches = state.launches.filter((launch) => !matches(launch));
  }

  /** `delivery` identifies one promised notification. Postponing asks for exactly one more. */
  private due(state: SavedReminders, attempted: Set<string> | null) {
    const now = this.now();
    return state.scopes.flatMap((scope) => dueTeamReminders(scope.events.map((event) => ({ ...event,
      projectId: scope.projectId, cancelledAt: null, participantIds: [scope.memberId] })), scope, state.preferences,
    { activatedAt: state.enabledAt!, dismissed: state.dismissed, snoozed: state.snoozed }, now)
      .map((item) => ({ ...item, scope, delivery: this.delivery(state, item.key) })))
      .filter((item) => Date.parse(item.event.endsAt) > now.getTime() && !state.delivered.includes(item.delivery) &&
        !attempted?.has(item.delivery))
      .sort((left, right) => left.dueAt.localeCompare(right.dueAt) || left.key.localeCompare(right.key));
  }

  private delivery(state: SavedReminders, key: string): string {
    return teamReminderDelivery(key, state.snoozed[key]);
  }

  /** Moved and cancelled events. Such a notification takes the place of an older reminder that Windows still shows. */
  private async announce(state: SavedReminders, fresh: Fresh, announced: Set<string>, stopped: () => boolean): Promise<void> {
    while (announced.size < MAX_TOASTS && !stopped()) {
      const now = this.now(), { quietStart, quietEnd } = state.preferences;
      if (inTeamReminderQuietHours(now, quietStart, quietEnd)) return;
      const next = [...fresh].flatMap(([scope, events]) => teamEventChanges(events, scope, scope.known, state.heard, now).changes
        .map((change) => ({ ...change, scope }))).filter(({ event }) => !announced.has(event.id))
        .sort((left, right) => changeMattersAt(left).localeCompare(changeMattersAt(right)))[0];
      if (!next) return;
      const { scope, event, was } = next, { id } = event, before = scope.known;
      announced.add(id);
      scope.known = hearEvent(before, event);
      // It names the current time. A reminder that is due for the same time has nothing to add.
      const said = this.due(state, null).filter((item) => item.scope === scope && item.event.id === id).map((item) => item.delivery);
      state.delivered = [...state.delivered, ...said];
      const result = await this.show(state, scope, event, changeText(state.language, { event, was, now, locked: this.device.locked() }));
      if (result === 'failed') {
        scope.known = before;
        state.delivered = state.delivered.filter((item) => !said.includes(item));
      } else if (result === 'seen') {
        see(state, scope, said, event);
      }
      await this.write(state);
    }
  }

  /** With `fresh`, only confirmed events. Without it, the remaining last known times. */
  private async deliver(state: SavedReminders, fresh: Fresh | null, attempted: Set<string>, stopped: () => boolean,
    answered?: Fresh): Promise<void> {
    while (attempted.size < MAX_TOASTS && !stopped()) {
      // Choices can change while a notification is shown. Evaluate the rest again each time.
      // An organizer's reminder must still have a current invitation. Do not send it from an offline plan.
      const next = this.due(state, attempted).find(({ scope, event }) => fresh ? fresh.has(scope)
        : event.managerLeadMinutes === undefined && !answered?.has(scope));
      if (!next) return;
      const source = fresh?.get(next.scope)?.find((event) => event.id === next.event.id);
      attempted.add(next.delivery);
      const now = this.now();
      state.delivered = [...state.delivered, next.delivery];
      const result = await this.show(state, next.scope, next.event, reminderText(state.language, {
        startsAt: next.event.startsAt, now, confirmedAt: next.scope.confirmedAt, locked: this.device.locked(),
        ...(source ? { confirmed: { kind: source.kind, title: source.title } } : {}) }));
      if (result === 'failed') state.delivered = state.delivered.filter((item) => item !== next.delivery);
      else if (result === 'seen') see(state, next.scope, [next.delivery]);
      await this.write(state);
    }
  }

  /** The caller has already noted the notification. It must take that back when the device refused it. */
  private async show(state: SavedReminders, { workspaceId, projectId, memberId }: TeamReminderScope,
    { id, startsAt }: Pick<TeamCalendarEvent, 'id' | 'startsAt'>, text: Omit<ReminderToast, 'id'>): Promise<'seen' | 'sent' | 'failed'> {
    state.launches = [{ workspaceId, projectId, memberId, eventId: id, startsAt },
      ...state.launches.filter((item) => item.eventId !== id)].slice(0, MAX_LAUNCHES);
    // Saved first: a crash may lose one notification, but it can never repeat one.
    await this.write(state);
    const result = await this.device.deliver({ id, ...text }).catch(() => 'failed' as const);
    if (result !== 'shown') state.problem = 'notification';
    else if (state.problem === 'notification') state.problem = null;
    if (result !== 'shown') return result === 'failed' ? 'failed' : 'sent';
    return await this.device.seen?.().catch(() => false) ? 'seen' : 'sent';
  }

  private async reschedule(state: SavedReminders, notBefore?: Date): Promise<void> {
    const { schedule } = this.device;
    if (!schedule) return;
    const now = this.now();
    // By number, not by age: a clock that was wrong for a moment must not repeat old reminders.
    state.delivered = state.delivered.slice(-MAX_SAVED_REMINDERS);
    state.launches = state.launches.filter(({ startsAt }) => Date.parse(startsAt) > now.getTime() - KEEP_MS);
    try {
      if (this.active(state)) state.schedule = await schedule.apply(this.times(state, now, notBefore), state.schedule, notBefore);
      else if (state.schedule !== null) { await schedule.remove(); state.schedule = null; }
      if (state.problem === 'schedule') state.problem = null;
    } catch {
      if (this.active(state)) state.schedule = null;
      state.problem = 'schedule';
    }
  }

  private times(state: SavedReminders, now: Date, notBefore?: Date): Date[] {
    const times = state.scopes.flatMap((scope) => scope.events.flatMap((event) => {
      const key = teamReminderKey(event);
      if (state.dismissed.includes(key) || state.delivered.includes(this.delivery(state, key))) return [];
      const at = teamReminderDeliveryAt(event.startsAt, state.preferences, state.snoozed[key], event.managerLeadMinutes).getTime();
      return at > now.getTime() && at < Date.parse(event.endsAt) ? [Math.max(at, notBefore?.getTime() ?? 0)] : [];
    }));
    return [...new Set(times)].sort((left, right) => left - right).slice(0, MAX_TIMES).map((time) => new Date(time));
  }
}
