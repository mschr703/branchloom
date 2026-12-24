import { GoogleCalendarError, googleRequest } from './google-calendar-http';

export interface GoogleChange {
  title: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  marker: string;
}

export interface GoogleCopy extends GoogleChange { etag: string }

const calendars = 'https://www.googleapis.com/calendar/v3/calendars';
const eventFields = [
  'id', 'etag', 'status', 'summary', 'visibility', 'start(date,dateTime,timeZone)', 'end(date,dateTime,timeZone)',
  'extendedProperties/private', 'recurrence', 'recurringEventId', 'attendees(responseStatus)', 'attendeesOmitted',
  'organizer(self)', 'eventType', 'locked', 'endTimeUnspecified',
].join(',');

export function isGoogleCalendarId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}@group\.calendar\.google\.com$/.test(value);
}

function isKey(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
}

function checkedEtag(value: unknown): string {
  if (typeof value !== 'string' || !/^"[\x21\x23-\x7e]{1,256}"$/.test(value)) throw new GoogleCalendarError('invalid');
  return value;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function zone(value: unknown): string {
  if (typeof value !== 'string' || value.length > 80 || /^[+-]/.test(value)) throw new GoogleCalendarError('invalid');
  try { return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone; }
  catch { throw new GoogleCalendarError('invalid'); }
}

function instant(value: unknown): string {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10))
    throw new GoogleCalendarError('invalid');
  return new Date(value).toISOString();
}

function normalized(input: Record<keyof GoogleChange, unknown>): GoogleChange {
  const startsAt = instant(input.startsAt);
  const endsAt = instant(input.endsAt);
  if (!isKey(input.marker) || typeof input.title !== 'string' || !input.title.trim() || input.title.length > 160 ||
      /[\x00-\x1f\x7f]/.test(input.title) || startsAt >= endsAt) throw new GoogleCalendarError('invalid');
  return { title: input.title, startsAt, endsAt, timeZone: zone(input.timeZone), marker: input.marker };
}

function copyOf(body: unknown, id: string): GoogleCopy | 'deleted' | 'conflict' {
  const event = record(body);
  if (event.id !== id) throw new GoogleCalendarError('invalid');
  if (event.status === 'cancelled') return 'deleted';
  // A lost write reply leaves no known ETag. Never adopt user annotations as our own.
  if (event.description || event.location || event.attachments || event.conferenceData || event.source ||
      event.colorId || event.transparency === 'transparent' || record(event.reminders).useDefault === false) return 'conflict';
  const properties = record(event.extendedProperties);
  const local = record(properties.private);
  if (Object.keys(local).some(key => key !== 'branchloomWrite') || Object.keys(record(properties.shared)).length)
    return 'conflict';
  const marker = local.branchloomWrite;
  const start = record(event.start);
  const end = record(event.end);
  if (!isKey(marker) || event.visibility !== 'private' || event.status === 'tentative' ||
      (event.eventType !== undefined && event.eventType !== 'default') ||
      (event.organizer !== undefined && record(event.organizer).self !== true) ||
      (event.attendees !== undefined && (!Array.isArray(event.attendees) || event.attendees.length)) ||
      event.attendeesOmitted || event.locked || event.recurrence !== undefined || event.recurringEventId !== undefined ||
      event.endTimeUnspecified || start.date !== undefined || end.date !== undefined) return 'conflict';
  if (event.status !== 'confirmed') throw new GoogleCalendarError('invalid');
  const change = normalized({ title: event.summary, startsAt: start.dateTime, endsAt: end.dateTime,
    timeZone: start.timeZone, marker });
  if (change.timeZone !== zone(end.timeZone)) return 'conflict';
  return { ...change, etag: checkedEtag(event.etag) };
}

function eventUrl(calendarId: string, id: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', recovering = false): string {
  if (!isGoogleCalendarId(calendarId) || !isKey(id)) throw new GoogleCalendarError('invalid');
  const path = calendars + '/' + encodeURIComponent(calendarId) + '/events' + (method === 'POST' ? '' : '/' + id);
  const query = new URLSearchParams();
  if (method !== 'DELETE') query.set('fields', eventFields + (recovering ?
    ',extendedProperties/shared,description,location,attachments(fileId),conferenceData(conferenceId),' +
    'source(title),colorId,transparency,reminders(useDefault)' : ''));
  if (method !== 'GET') query.set('sendUpdates', 'none');
  return path + '?' + query;
}

// A rejected write leaves the previous receipt valid. An unexpected success body may describe a new copy.
export class GoogleCalendarWriteConflict extends GoogleCalendarError {
  constructor() { super('conflict'); }
}

export class GoogleCalendarApi {
  constructor(private readonly accessToken: string, private readonly request: typeof fetch = fetch,
    private readonly signal?: AbortSignal) {}

  private async send(method: string, url: string, data?: object, etag?: string) {
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.accessToken };
    if (method === 'PATCH' || method === 'DELETE') headers['If-Match'] = checkedEtag(etag);
    if (data) headers['Content-Type'] = 'application/json';
    const result = await googleRequest(this.request, url, { method, headers, body: JSON.stringify(data) }, this.signal);
    const { status } = result;
    if (status === 401) throw new GoogleCalendarError('expired');
    if (status === 403) throw new GoogleCalendarError('denied');
    if (status === 409 || status === 412) {
      if (method !== 'GET') throw new GoogleCalendarWriteConflict();
      throw new GoogleCalendarError('conflict');
    }
    if (status === 404 || status === 410) {
      if (method === 'GET') return result;
      throw new GoogleCalendarError(method === 'POST' ? 'missing' : 'conflict');
    }
    if (status < 200 || status >= 300) throw new GoogleCalendarError('unavailable');
    if (method === 'DELETE' ? status !== 204 : status !== 200 && !(method === 'POST' && status === 201))
      throw new GoogleCalendarError('invalid');
    return result;
  }

  async createCalendar(): Promise<string> {
    const { body } = await this.send('POST', calendars + '?fields=id', { summary: 'Branchloom' });
    const { id } = record(body);
    if (!isGoogleCalendarId(id)) throw new GoogleCalendarError('invalid');
    return id;
  }

  async calendarExists(calendarId: string): Promise<boolean> {
    if (!isGoogleCalendarId(calendarId)) throw new GoogleCalendarError('invalid');
    const { status, body } = await this.send('GET', calendars + '/' + encodeURIComponent(calendarId) + '?fields=id');
    if (status === 404 || status === 410) return false;
    if (record(body).id !== calendarId) throw new GoogleCalendarError('invalid');
    return true;
  }

  async read(calendarId: string, id: string, recovering = false): Promise<GoogleCopy | 'missing' | 'deleted' | 'conflict'> {
    const { status, body } = await this.send('GET', eventUrl(calendarId, id, 'GET', recovering));
    if (status === 404) return 'missing';
    if (status === 410) return 'deleted';
    return copyOf(body, id);
  }

  private async write(method: 'POST' | 'PATCH', calendarId: string, id: string, input: GoogleChange, etag?: string) {
    const url = eventUrl(calendarId, id, method);
    const change = normalized(input);
    const { title, startsAt, endsAt, timeZone, marker } = change;
    const { body } = await this.send(method, url, {
      ...(method === 'POST' ? { id } : {}),
      summary: title, start: { dateTime: startsAt, timeZone }, end: { dateTime: endsAt, timeZone },
      visibility: 'private', extendedProperties: { private: { branchloomWrite: marker } },
    }, etag);
    const copy = copyOf(body, id);
    if (typeof copy === 'string' || copy.title !== title || copy.startsAt !== startsAt || copy.endsAt !== endsAt ||
        copy.timeZone !== timeZone || copy.marker !== marker) throw new GoogleCalendarError('conflict');
    return copy;
  }

  insert(calendarId: string, id: string, change: GoogleChange): Promise<GoogleCopy> {
    return this.write('POST', calendarId, id, change);
  }

  update(calendarId: string, id: string, etag: string, change: GoogleChange): Promise<GoogleCopy> {
    return this.write('PATCH', calendarId, id, change, etag);
  }

  async remove(calendarId: string, id: string, etag: string): Promise<void> {
    await this.send('DELETE', eventUrl(calendarId, id, 'DELETE'), undefined, etag);
  }
}
