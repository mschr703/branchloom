import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isSafeBrowserUrl } from './browser-policy';

export const MAX_BROWSER_TABS = 24;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const FILE_NAME = 'browser-spaces.json';
/** One list for all projects, written before every project had its own. It is read, never changed. */
const EARLIER_FILE_NAME = 'browser-session.json';
const KEY = /^(?:none|project:[^:\s]+|team:[^:\s]+:[^:\s]+:[^:\s]+)$/u;

export interface SavedBrowserSession { urls: Array<string | null>; activeIndex: number }
export interface SavedBrowserSpaces {
  /** The one project that took over the earlier shared session, if the person decided so. */
  assignedTo: string | null;
  spaces: Map<string, SavedBrowserSession>;
}
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

function savedSession(value: unknown): SavedBrowserSession | null {
  const entry = record(value);
  if (!entry || !Array.isArray(entry.urls) || entry.urls.length > MAX_BROWSER_TABS || !Number.isInteger(entry.activeIndex)) return null;
  const entries = entry.urls.map((url, index) => ({ url: url as unknown, index })).filter(({ url }) => url === null || (typeof url === 'string' && url.length <= 2048 && isSafeBrowserUrl(url)));
  const urls = entries.map(({ url }) => url as string | null);
  return { urls, activeIndex: urls.length === 0 ? -1 : Math.max(0, entries.findIndex(({ index }) => index === entry.activeIndex)) };
}

export class BrowserSessionPersistence {
  private readonly file: string;
  private readonly earlierFile: string;

  constructor(private readonly userDataDirectory: string) {
    this.file = join(userDataDirectory, FILE_NAME);
    this.earlierFile = join(userDataDirectory, EARLIER_FILE_NAME);
  }

  /** True while the list from before the separation is still there. */
  get hasEarlier(): boolean { return existsSync(this.earlierFile); }
  forgetEarlier(): void { rmSync(this.earlierFile, { force: true }); }

  load(): SavedBrowserSpaces {
    const saved = this.read(this.file), entries = record(saved?.spaces);
    if (saved?.version !== 2 || !entries || !(saved.assignedTo === null || typeof saved.assignedTo === 'string' && KEY.test(saved.assignedTo) && saved.assignedTo !== 'none')) {
      const before = this.read(this.earlierFile), session = before?.version === 1 ? savedSession(before) : null;
      return { assignedTo: null, spaces: new Map(session ? [['none', session]] : []) };
    }
    const spaces = new Map<string, SavedBrowserSession>();
    for (const [key, value] of Object.entries(entries)) {
      const session = KEY.test(key) ? savedSession(value) : null;
      if (session) spaces.set(key, session);
    }
    return { assignedTo: saved.assignedTo, spaces };
  }

  save({ assignedTo, spaces }: SavedBrowserSpaces): void {
    for (const [key, { urls, activeIndex }] of spaces) {
      if (!KEY.test(key) || urls.length > MAX_BROWSER_TABS || urls.some((url) => url !== null && (url.length > 2048 || !isSafeBrowserUrl(url)))) throw new Error('Ungültiger Browser-Snapshot.');
      if (!Number.isInteger(activeIndex) || activeIndex < -1 || activeIndex >= urls.length || (urls.length > 0 && activeIndex < 0)) throw new Error('Ungültiger aktiver Browser-Tab.');
    }
    mkdirSync(this.userDataDirectory, { recursive: true });
    const temporary = join(this.userDataDirectory, `.${FILE_NAME}.${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, JSON.stringify({ version: 2, assignedTo, spaces: Object.fromEntries(spaces) }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      renameSync(temporary, this.file);
    } finally {
      try { unlinkSync(temporary); } catch { /* The rename consumed the temporary file. */ }
    }
  }

  private read(file: string): Record<string, unknown> | null {
    try {
      const stat = lstatSync(file);
      return stat.isFile() && stat.size <= MAX_FILE_BYTES ? record(JSON.parse(readFileSync(file, 'utf8'))) : null;
    } catch { return null; }
  }
}
