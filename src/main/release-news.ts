import type Database from 'better-sqlite3';
import type { ReleaseNewsState } from '../shared/release-news';

const key = 'release_news_seen';

/** Remembers for this profile which version last showed what is new in it. */
export class ReleaseNews {
  /** Whoever starts the app for the first time has missed nothing. */
  constructor(private readonly db: Database.Database, private readonly version: string, firstStart: boolean) {
    if (firstStart) this.markSeen();
  }

  state(): ReleaseNewsState {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as { value_json: string } | undefined;
    let seen: unknown = null;
    try { seen = row && JSON.parse(row.value_json); } catch { /* Showing the news once more does no harm. */ }
    return { version: this.version, seen: typeof seen === 'string' ? seen : null };
  }

  markSeen(): void {
    this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json').run(key, JSON.stringify(this.version));
  }
}
