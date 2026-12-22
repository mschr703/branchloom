import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isGoogleCalendarId } from './google-calendar-api';
import { GoogleCalendarError } from './google-calendar-http';
import type { TeamSecretStorage } from './team-secret-storage';

export interface CalendarWrite {
  revision: number;
  digest: string;
  marker: string;
}

export interface CalendarLink {
  scope: string;
  eventId: string;
  copyId: string;
  saved: (CalendarWrite & { etag: string }) | null;
  pending: CalendarWrite | null;
  removing: boolean;
}

export interface CalendarIndex {
  account: string;
  calendarId: string | null;
  creating: boolean;
  links: CalendarLink[];
}

const key = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const id = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
const write = (value: CalendarWrite) => value && Number.isSafeInteger(value.revision) && value.revision > 0 &&
  key(value.digest) && id(value.marker);
export const calendarUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);

function checked(data: CalendarIndex, account: string): CalendarIndex {
  const sources = new Set<string>();
  const targets = new Set<string>();
  if (data.account !== account || !key(account) || typeof data.creating !== 'boolean' ||
      !Array.isArray(data.links) || data.links.length > 5_000 ||
      (data.calendarId === null ? data.links.length > 0 : data.creating || !isGoogleCalendarId(data.calendarId))) {
    throw new GoogleCalendarError('storage');
  }
  for (const link of data.links) {
    const source = link.scope + ':' + link.eventId;
    if (!key(link.scope) || !calendarUuid(link.eventId) || !id(link.copyId) || sources.has(source) || targets.has(link.copyId) ||
        typeof link.removing !== 'boolean' || (!link.saved && !link.pending) ||
        (link.saved !== null && (!write(link.saved) || typeof link.saved.etag !== 'string' ||
          !/^"[\x21\x23-\x7e]{1,256}"$/.test(link.saved.etag))) ||
        (link.pending !== null && !write(link.pending))) throw new GoogleCalendarError('storage');
    sources.add(source);
    targets.add(link.copyId);
  }
  return data;
}

/** One encrypted index per Google account. No access tokens, titles or participant lists. */
export class GoogleCalendarStore {
  constructor(private directory: string, private secure: Pick<TeamSecretStorage,
    'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'>) {}

  private file(account: string) {
    if (!key(account)) throw new GoogleCalendarError('storage');
    return join(this.directory, 'google-calendar-' + account + '.bin');
  }

  async load(account: string): Promise<CalendarIndex> {
    const path = this.file(account);
    try {
      if (!await this.secure.isAsyncEncryptionAvailable()) throw new GoogleCalendarError('storage');
      const info = await lstat(path).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      });
      if (!info) return { account, calendarId: null, creating: false, links: [] };
      if (!info.isFile() || info.size > 4_001_024) throw new GoogleCalendarError('storage');
      const plain = await this.secure.decryptStringAsync(await readFile(path));
      return checked(JSON.parse(plain.result), account);
    } catch { throw new GoogleCalendarError('storage'); }
  }

  async save(data: CalendarIndex): Promise<void> {
    const path = this.file(data.account);
    const temporary = path + '.' + randomUUID() + '.tmp';
    try {
      if (!await this.secure.isAsyncEncryptionAvailable()) throw new GoogleCalendarError('storage');
      const sealed = await this.secure.encryptStringAsync(JSON.stringify(checked(data, data.account)));
      if (!sealed.length || sealed.length > 4_001_024) throw new GoogleCalendarError('storage');
      await writeFile(temporary, sealed, { mode: 0o600, flag: 'wx', flush: true });
      await rename(temporary, path);
    } catch {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw new GoogleCalendarError('storage');
    }
  }
}
