import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eventNoticeText } from '../shared/event-notice-text';
import { EVENT_KINDS, NOTICE_SOUNDS, SILENT_MINUTES, type EventChoice, type EventKind, type EventNoticeChange, type EventNoticePreferences,
  type EventNoticeSignal, type EventNoticeStatus, type EventNoticeTarget } from '../shared/event-notices';
import { inTeamReminderQuietHours } from '../shared/team-reminder-rules';
import { awakeTime } from './awake-time';
import { noticeSources, type NoticeSource } from './event-notice-source';
import type { FinishedProposal } from './project-planning-service';
import type { StudioStore } from './store';

const LOOK_MS = 5_000;
// A failed run pauses its workflow a moment later. Both should be known before anything is announced.
const SETTLE_MS = 1_500;
const SAME_CAUSE_MS = 60_000;
const RECENT = 20;
const AGENT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export interface EventNoticeDevice {
  /** `open` is null when several events share the notification. `done` reports whether it appeared. */
  notify(text: { title: string; body: string }, open: EventNoticeTarget | null, done: (shown: boolean) => void): void;
  signal(signal: EventNoticeSignal): void;
  focused(): boolean;
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const choice = (value: unknown): value is EventChoice => record(value) && typeof value.notify === 'boolean' &&
  NOTICE_SOUNDS.includes(value.sound as never);
const valid: { [Key in Exclude<keyof EventNoticePreferences, 'events'>]: (value: unknown) => boolean } = {
  volume: (value) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 100,
  quiet: (value) => record(value) && typeof value.enabled === 'boolean' && CLOCK.test(String(value.start)) && CLOCK.test(String(value.end)),
  mutedAgentIds: (value) => Array.isArray(value) && value.length <= 100 && value.every((id) => typeof id === 'string' && AGENT_ID.test(id)),
  language: (value) => typeof value === 'string' && Object.hasOwn(eventNoticeText, value),
};
const active = (value: EventChoice) => value.notify || value.sound !== 'off';

/** Announces new events of this device. After an update everything is off, so nobody suddenly gets more notices. */
export class EventNotices {
  private readonly file: string;
  private preferences: EventNoticePreferences;
  /** What was already there or announced. An event that ends and comes back is new again. */
  private readonly seen = new Map<EventKind, Set<string>>();
  private readonly since = new Map<EventKind, string>();
  private readonly plans = new Set<string>();
  private proposals: () => readonly FinishedProposal[] = () => [];
  private announced: Array<{ kind: EventKind; key: string }> = [];
  private readonly causes = new Map<string, { rank: number; at: number }>();
  private failed = false;
  private awake = () => -Infinity;
  private timer: NodeJS.Timeout | null = null;
  private soon: NodeJS.Timeout | null = null;

  constructor(private readonly store: StudioStore, directory: string, private readonly device: EventNoticeDevice,
    private readonly now: () => Date = () => new Date()) {
    this.file = join(directory, 'event-notices.json');
    this.preferences = this.load();
    for (const kind of this.kinds()) this.begin(kind);
    this.schedule();
  }

  private load(): EventNoticePreferences {
    const value: EventNoticePreferences = { events: Object.fromEntries(EVENT_KINDS.map((kind) => [kind, { notify: false, sound: 'off' }])) as EventNoticePreferences['events'],
      volume: 60, quiet: { enabled: false, start: '22:00', end: '08:00' }, mutedAgentIds: [], language: 'de' };
    let saved: unknown;
    try { saved = JSON.parse(readFileSync(this.file, 'utf8')); } catch { return value; }
    if (!record(saved)) return value;
    for (const kind of EVENT_KINDS) if (record(saved.events) && choice(saved.events[kind])) value.events[kind] = saved.events[kind];
    for (const key of Object.keys(valid) as Array<keyof typeof valid>) if (valid[key](saved[key])) Object.assign(value, { [key]: saved[key] });
    return value;
  }

  private kinds(): EventKind[] { return EVENT_KINDS.filter((kind) => active(this.preferences.events[kind])); }

  private read(kind: EventKind): NoticeSource[] {
    return noticeSources(this.store, kind, this.since.get(kind) ?? this.now().toISOString(), this.now(), this.plans, this.proposals());
  }

  /** Everything that is already there when an event is turned on counts as known. */
  private begin(kind: EventKind): void {
    this.since.set(kind, this.now().toISOString());
    this.seen.set(kind, new Set(this.read(kind).map((item) => item.key)));
  }

  status(): EventNoticeStatus {
    const on = new Set(this.kinds());
    const current = new Map([...on].flatMap((kind) => this.read(kind).map((item) => [item.key, item] as const)));
    return { preferences: structuredClone(this.preferences), failed: this.failed, recent: this.announced.flatMap(({ kind, key }) => {
      const item = current.get(key);
      return item && on.has(kind) ? [{ key, kind, projectName: item.projectName, title: item.title, at: item.at, open: item.open }] : [];
    }).slice(0, RECENT) };
  }

  save(input: EventNoticeChange): EventNoticeStatus {
    if (!record(input) || Object.entries(input).some(([key, value]) => key === 'events'
      ? !record(value) || Object.entries(value).some(([kind, entry]) => !EVENT_KINDS.includes(kind as EventKind) || !choice(entry))
      : !Object.hasOwn(valid, key) || !valid[key as keyof typeof valid](value))) throw new Error('Invalid event notice settings.');
    const before = new Set(this.kinds());
    const next = structuredClone({ ...this.preferences, ...input, events: { ...this.preferences.events, ...input.events } });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, this.file);
    } finally { rmSync(temporary, { force: true }); }
    this.preferences = next;
    for (const kind of this.kinds()) if (!before.has(kind)) this.begin(kind);
    this.schedule();
    return this.status();
  }

  private schedule(): void {
    if (!this.kinds().length) return this.dispose();
    if (!this.timer) this.awake = awakeTime(() => this.now().getTime());
    this.timer ??= setInterval(() => this.look(), LOOK_MS);
    this.timer.unref();
  }

  /** Something about a run changed. Nothing waits for the next regular look. */
  changed(): void {
    if (!this.timer || this.soon) return;
    this.soon = setTimeout(() => { this.soon = null; this.look(); }, SETTLE_MS);
    this.soon.unref();
  }

  /** An agent wrote this plan. A plan the person edited is saved the same way and must not be announced. */
  planned(id: string): void {
    if (!this.kinds().includes('plan')) return;
    this.plans.add(id);
    this.look();
  }

  /** Proposals of the manager live in the memory of the app and are not saved. */
  follow(proposals: () => readonly FinishedProposal[]): void { this.proposals = proposals; }

  look(): void {
    try { this.announce(); }
    catch { console.error('[Branchloom] event notices could not be checked'); }
  }

  private announce(): void {
    const time = this.now().getTime(), slept = time - this.awake() < SILENT_MINUTES * 60_000;
    for (const [card, cause] of this.causes) if (time - cause.at > SAME_CAUSE_MS) this.causes.delete(card);
    const fresh = new Map<EventKind, NoticeSource[]>();
    for (const kind of this.kinds()) {
      const rank = EVENT_KINDS.indexOf(kind), known = this.seen.get(kind)!;
      // While the computer slept no agent could print anything. What was known before stays known.
      const items = this.read(kind).filter((item) => !slept || !item.key.startsWith('silent:') || known.has(item.key));
      this.seen.set(kind, new Set(items.map((item) => item.key)));
      const found = items.filter((item) => !known.has(item.key) && !(item.same && this.seen.get(item.same.kind)?.has(item.same.key)) && !(item.agentId && this.preferences.mutedAgentIds.includes(item.agentId)) &&
        !item.cards.some((card) => (this.causes.get(card)?.rank ?? rank) < rank));
      if (!found.length) continue;
      for (const card of found.flatMap((item) => item.cards)) this.causes.set(card, { rank, at: time });
      fresh.set(kind, found);
      this.announced.unshift(...found.map(({ key }) => ({ kind, key })));
    }
    if (!fresh.size) return;
    this.announced = this.announced.slice(0, RECENT * 2);
    const { quiet, events, language, volume } = this.preferences;
    const still = quiet.enabled && inTeamReminderQuietHours(this.now(), quiet.start, quiet.end);
    if (!still && !this.device.focused()) for (const [kind, items] of fresh) {
      if (!events[kind].notify) continue;
      const text = eventNoticeText[language];
      this.device.notify({ title: items.length > 1 ? `${text[kind]} (${items.length})` : text[kind], body: text.body },
        items.length > 1 ? null : items[0]!.open, (shown) => { this.failed = !shown; });
    }
    const sound = still ? undefined : [...fresh.keys()].map((kind) => events[kind].sound).find((value) => value !== 'off');
    this.device.signal({ sound: sound ?? 'off', volume });
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
    this.timer = this.soon = null;
  }
}
