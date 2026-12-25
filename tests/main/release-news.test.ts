import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { ReleaseNews } from '../../src/main/release-news';
import { compareVersions, hasUnseenNews } from '../../src/shared/release-news';

let directory: string, store: StudioStore;
const open = () => { store = new StudioStore(join(directory, 'studio.sqlite')); return store.db; };
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'branchloom-release-news-')); });
afterEach(() => { store?.close(); rmSync(directory, { recursive: true, force: true }); });

const shows = (version: string, firstStart = false) => hasUnseenNews('0.2.0', new ReleaseNews(store.db, version, firstStart).state());

it('compares versions by number, not by letter', () => {
  expect(compareVersions('0.1.9', '0.1.10')).toBeLessThan(0);
  expect(compareVersions('1.0.0', '0.9.9')).toBeGreaterThan(0);
  expect(compareVersions('0.1.27', '0.1.27')).toBe(0);
  expect(compareVersions('0.1.27-test.1', '0.1.27')).toBe(0);
});

it('shows the news once after the update, also when the app was used before there was such a window', () => {
  const db = open();
  expect(shows('0.2.0')).toBe(true);
  // Ending the app without closing the window does not count.
  store.close();
  open();
  expect(shows('0.2.0')).toBe(true);

  new ReleaseNews(store.db, '0.2.0', false).markSeen();
  expect(shows('0.2.0')).toBe(false);
  store.close();
  open();
  expect(db).not.toBe(store.db);
  expect(shows('0.2.0')).toBe(false);
});

it('stays quiet for a new user, for news still to come and for a small update without news', () => {
  open();
  expect(shows('0.1.9')).toBe(false);
  expect(shows('0.2.0', true)).toBe(false);
  expect(shows('0.2.1')).toBe(false);
});

it('shows them to somebody who left out a few versions, and after a step back and forth only once', () => {
  open();
  new ReleaseNews(store.db, '0.1.4', false).markSeen();
  expect(shows('0.3.0')).toBe(true);
  new ReleaseNews(store.db, '0.3.0', false).markSeen();
  expect(shows('0.1.4')).toBe(false);
  expect(shows('0.3.0')).toBe(false);
});

it('survives a stored value it cannot read', () => {
  const db = open();
  for (const value of ['{broken', '7', 'null', '"soon"']) {
    db.prepare("INSERT OR REPLACE INTO settings VALUES ('release_news_seen', ?)").run(value);
    expect(shows('0.2.0'), value).toBe(true);
  }
});
