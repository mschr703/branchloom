import { statSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { ProviderUsage } from '../shared/team-providers';
import { reserveBlock, type ReserveChoice, type ReserveDetails } from '../shared/usage-reserve';
import { ownCodexUsage } from './codex-usage-level';
import { codexHome } from './codex-conversation-record';

export class ReserveError extends Error {}

// The desktop main process owns the single device database. No renderer or team can supply a reading.
let active: DeviceReserve | undefined;
export function checkCodexReserve(kind: string | undefined) {
  if (kind === 'codex') active?.assertStart();
}

function credentialsChangedSince(iso: string) {
  // Metadata only. A change can also be a refresh. In doubt require a newer reading.
  try { return statSync(join(codexHome(), 'auth.json')).mtimeMs > Date.parse(iso); }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

export class DeviceReserve {
  private choice: ReserveChoice;
  private reading: ProviderUsage | null = null;
  private pending?: Promise<void>;
  private draining?: Promise<void>;
  private another = false;
  private readonly timer: ReturnType<typeof setInterval>;
  constructor(private readonly db: Database.Database, private readonly measure = ownCodexUsage(db),
    private readonly changed = credentialsChangedSince) {
    db.exec(`CREATE TABLE IF NOT EXISTS device_codex_reserve (
      id INTEGER PRIMARY KEY CHECK(id=1),
      hours INTEGER NOT NULL CHECK(hours BETWEEN 0 AND 100),
      week INTEGER NOT NULL CHECK(week BETWEEN 0 AND 100))`);
    this.choice = db.prepare('SELECT hours AS fiveHours, week FROM device_codex_reserve WHERE id=1').get() as ReserveChoice
      ?? { fiveHours: 0, week: 0 };
    const refresh = () => { if (this.choice.fiveHours || this.choice.week) void this.refresh(); };
    this.timer = setInterval(refresh, 30_000);
    this.timer.unref();
    active = this;
    refresh();
  }

  private refresh(): Promise<void> {
    return this.pending ??= Promise.resolve().then(() => this.measure()).then(reading => { this.reading = reading; },
      () => { this.reading = null; }).finally(() => { this.pending = undefined; });
  }

  private current(): ReserveDetails {
    const now = Date.now(), level = this.reading;
    const windows = level && Date.parse(level.measuredAt) <= now && !this.changed(level.measuredAt)
      ? level.windows.filter(row => [300, 10080].includes(row.minutes ?? 0) && Date.parse(row.resetsAt) > now
        && Number.isInteger(row.leftPercent) && row.leftPercent >= 0 && row.leftPercent <= 100) : [];
    const reading = level && windows.length ? { measuredAt: level.measuredAt, windows } : null;
    return { choice: { ...this.choice }, reading, blocked: reserveBlock(this.choice, reading, now) };
  }

  async details(choice?: ReserveChoice) {
    if (choice !== undefined) {
      if (!choice || ![choice.fiveHours, choice.week].every(value => Number.isInteger(value) && value >= 0 && value <= 100))
        throw new Error('Invalid Codex reserve');
      this.db.prepare('INSERT OR REPLACE INTO device_codex_reserve (id,hours,week) VALUES (1,?,?)').run(choice.fiveHours, choice.week);
      this.choice = { fiveHours: choice.fiveHours, week: choice.week };
    }
    await this.refresh();
    return this.current();
  }

  /** Re-read after the terminating call, even if a poll began while it was running. */
  async afterRun() {
    if (!this.choice.fiveHours && !this.choice.week) return;
    this.another = true;
    return this.draining ??= Promise.resolve().then(async () => {
      if (this.pending) await this.pending;
      while (this.another && this.db.open) {
        this.another = false;
        await this.refresh();
      }
    }).finally(() => { this.draining = undefined; });
  }

  assertStart() {
    if (!this.choice.fiveHours && !this.choice.week) return;
    const { blocked } = this.current();
    if (blocked === 'low') throw new ReserveError('Codex-Reserve unterschritten. Prüfe Einstellungen → Agentenläufe.');
    if (this.pending || this.draining) throw new ReserveError('Codex-Reserve wird aktualisiert. Gleich erneut versuchen.');
    if (blocked) throw new ReserveError('Codex-Reserve ohne aktuellen Messwert. Prüfe Einstellungen → Agentenläufe.');
  }

  dispose() {
    clearInterval(this.timer);
    if (active === this) active = undefined;
  }
}
