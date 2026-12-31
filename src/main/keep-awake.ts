import type Database from 'better-sqlite3';
import { deviceRunCount } from './device-runs';
import { limitWaits } from './usage-limit-wait';

const CHECK_EVERY = 10_000;
/** What follows a run needs the computer as well: the test of its card, a look in the browser and the folder of the next card. */
const AFTER_RUN = 15 * 60_000;

/** Off until somebody switches it on, because it changes how this computer saves power. */
export function installKeepAwake(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS device_keep_awake_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
  );`);
}

export function keepAwakeEnabled(db: Database.Database): boolean {
  return db.prepare('SELECT enabled FROM device_keep_awake_settings WHERE id = 1').pluck().get() === 1;
}

export function setKeepAwake(db: Database.Database, enabled: boolean): boolean {
  if (typeof enabled !== 'boolean') throw new Error('Ungültige Auswahl für den Ruhezustand.');
  db.prepare(`INSERT INTO device_keep_awake_settings (id, enabled) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled`).run(Number(enabled));
  return enabled;
}

/** The part of Electron's `powerSaveBlocker` that is needed here. */
export interface SleepBlocker { start(type: 'prevent-app-suspension'): number; stop(id: number): unknown }

/** Asks the system not to fall asleep by itself while an agent works or is about to go on. The display may still switch off. */
export class KeepAwake {
  private blocker: number | null = null;
  private until = 0;
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly db: Database.Database, private readonly system: SleepBlocker, every = CHECK_EVERY) {
    this.timer = setInterval(() => this.check(), every);
    this.timer.unref();
    this.check();
  }

  get active(): boolean { return this.blocker !== null; }

  check(): void {
    if (!this.db.open || !keepAwakeEnabled(this.db)) return this.release();
    const now = Date.now();
    // A computer that sleeps would miss the end of a usage limit, and the conversation would not go on.
    const planned = () => limitWaits(this.db).some(wait => Date.parse(wait.resumeAt ?? '') > now);
    if (deviceRunCount(this.db) > 0 || planned()) this.until = now + AFTER_RUN;
    if (now >= this.until) return this.release();
    this.blocker ??= this.system.start('prevent-app-suspension');
  }

  private release(): void {
    if (this.blocker === null) return;
    this.system.stop(this.blocker);
    this.blocker = null;
  }

  dispose(): void {
    clearInterval(this.timer);
    this.release();
  }
}
