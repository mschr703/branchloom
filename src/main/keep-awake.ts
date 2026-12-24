import type Database from 'better-sqlite3';
import { deviceRunCount } from './device-runs';

const CHECK_EVERY = 10_000;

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

/** Asks the system not to fall asleep by itself while an agent works. The display may still switch off. */
export class KeepAwake {
  private blocker: number | null = null;
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly db: Database.Database, private readonly system: SleepBlocker, every = CHECK_EVERY) {
    this.timer = setInterval(() => this.check(), every);
    this.timer.unref();
    this.check();
  }

  get active(): boolean { return this.blocker !== null; }

  check(): void {
    if (!this.db.open) return this.release();
    if (!keepAwakeEnabled(this.db) || deviceRunCount(this.db) === 0) return this.release();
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
