import { createHash, randomBytes } from 'node:crypto';
import type { TeamCalendarEvent, TeamCalendarScope, TeamCalendarSnapshot } from '../shared/team-calendar';
import type { GoogleCalendarRequest, GoogleCalendarResult, GoogleCalendarState } from '../shared/google-calendar';
import { GoogleCalendarApi, GoogleCalendarWriteConflict, type GoogleChange, type GoogleCopy } from './google-calendar-api';
import { type GoogleCalendarAuth, type GoogleSession, isGoogleClientId } from './google-calendar-auth';
import { GoogleCalendarError } from './google-calendar-http';
import { calendarUuid, type CalendarIndex, type CalendarLink, type GoogleCalendarStore } from './google-calendar-store';

type TeamSession = { memberId: string; fingerprint: string };
type Selection = Extract<GoogleCalendarRequest, { eventId: string }>;
interface TeamReader {
  checkoutSession(workspaceId: string, expected?: TeamSession): Promise<TeamSession>;
  workspace(workspaceId: string, expected: TeamSession): Promise<{
    member: { workspaceId: string; id: string; revokedAt: string | null };
    projects: { id: string; archived?: boolean }[];
  }>;
  calendarEvents(scope: TeamCalendarScope): Promise<TeamCalendarSnapshot>;
}

interface Binding {
  owner: string;
  session: TeamSession;
  scope: string;
  account: string;
  google: GoogleSession;
  missingCalendar?: string;
  timer: NodeJS.Timeout;
}

const hash = (values: string[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const freshId = () => randomBytes(16).toString('hex');
const digest = (change: Omit<GoogleChange, 'marker'>) =>
  hash([change.title, change.startsAt, change.endsAt, change.timeZone]);

function valid(input: GoogleCalendarRequest) {
  if (!input || !calendarUuid(input.sessionId) || !calendarUuid(input.workspaceId) ||
      !calendarUuid(input.expectedMemberId) || !calendarUuid(input.projectId)) return false;
  switch (input.action) {
    case 'connect': case 'close': case 'revoke': case 'status': case 'resetCreation': case 'resetCalendar': return true;
    case 'publish': case 'remove': case 'forget':
      return calendarUuid(input.eventId) && Number.isSafeInteger(input.expectedRevision) && input.expectedRevision > 0 &&
        (input.action === 'publish' || (typeof input.expectedLink === 'string' && /^[a-f0-9]{64}$/.test(input.expectedLink)));
    default: return false;
  }
}

// A confirmation belongs to one copy in one view. Recreating it can leave the team revision unchanged.
const version = (active: Binding, link: CalendarLink) => hash([active.owner, active.account, link.scope, link.copyId]);

function state(index: CalendarIndex, active: Binding): GoogleCalendarState {
  return {
    expiresAt: active.google.expiresAt,
    calendar: index.creating ? 'creating' : index.calendarId ? 'ready' : 'new',
    links: index.links.filter(link => link.scope === active.scope).map(link => ({
      eventId: link.eventId, version: version(active, link),
      revision: link.saved?.revision ?? null, pending: Boolean(link.pending || link.removing),
    })),
  };
}

function projection(event: TeamCalendarEvent) {
  try {
    return { title: event.title, startsAt: new Date(event.startsAt).toISOString(),
      endsAt: new Date(event.endsAt).toISOString(),
      timeZone: new Intl.DateTimeFormat('en', { timeZone: event.timeZone }).resolvedOptions().timeZone };
  } catch { throw new GoogleCalendarError('invalid'); }
}

/** A matching marker alone is insufficient: an edit on Google can preserve private properties. */
function reconcile(link: CalendarLink, copy: GoogleCopy) {
  const contents = digest(copy);
  if (link.pending?.marker === copy.marker && link.pending.digest === contents) {
    link.saved = { ...link.pending, etag: copy.etag };
    link.pending = null;
    link.removing = false;
  } else if (link.saved?.marker !== copy.marker || link.saved.digest !== contents || link.saved.etag !== copy.etag) {
    throw new GoogleCalendarError('conflict');
  }
}

/** One active calendar view, one operation at a time. No background transfers. */
export class GoogleCalendar {
  private binding?: Binding;
  private running?: { owner: string; abort: AbortController };

  constructor(private clientId: string, private auth: Pick<GoogleCalendarAuth, 'connect' | 'revoke'>,
    private team: TeamReader, private endpoint: (scope: TeamCalendarScope) => Promise<string | undefined>,
    private store: Pick<GoogleCalendarStore, 'load' | 'save'>, private request: typeof fetch = fetch) {}

  get available() { return isGoogleClientId(this.clientId); }
  get busy() { return Boolean(this.running); }

  close() {
    this.running?.abort.abort();
    clearTimeout(this.binding?.timer);
    this.binding = undefined;
  }

  // A read already in flight can finish on the coordinator. Its result has no authority after close.
  private async reading<T>(start: () => Promise<T>): Promise<T> {
    const signal = this.running!.abort.signal;
    signal.throwIfAborted();
    let cancel: () => void;
    const stop = new Promise<never>((_, reject) => {
      cancel = () => reject(new GoogleCalendarError('cancelled'));
      signal.addEventListener('abort', cancel, { once: true });
    });
    try { return await Promise.race([start(), stop]); }
    finally { signal.removeEventListener('abort', cancel!); }
  }

  private async verify(scope: TeamCalendarScope, session?: TeamSession) {
    try {
      const current = await this.reading(() => this.team.checkoutSession(scope.workspaceId, session));
      if (current.memberId !== scope.expectedMemberId || (session && session.fingerprint !== current.fingerprint))
        throw new GoogleCalendarError('access');
      return current;
    } catch { throw new GoogleCalendarError('access'); }
  }

  private async access(scope: TeamCalendarScope, session: TeamSession) {
    try {
      const { member, projects } = await this.reading(() => this.team.workspace(scope.workspaceId, session));
      const project = projects.filter(item => item.id === scope.projectId);
      if (member.workspaceId !== scope.workspaceId || member.id !== scope.expectedMemberId ||
          member.revokedAt !== null || project.length !== 1 || project[0]?.archived)
        throw new GoogleCalendarError('access');
      await this.verify(scope, session);
    } catch { throw new GoogleCalendarError('access'); }
  }

  private async selection(input: Selection, session: TeamSession): Promise<TeamCalendarEvent> {
    const { workspaceId, expectedMemberId, projectId } = input;
    const snapshot = await this.reading(() => this.team.calendarEvents({ workspaceId, expectedMemberId, projectId }))
      .catch(() => { throw new GoogleCalendarError('access'); });
    await this.verify(input, session);
    const matches = snapshot.events.filter(event => event.id === input.eventId);
    const event = matches[0];
    if (snapshot.truncated || snapshot.projectId !== projectId || !event || matches.length !== 1 ||
        event.projectId !== projectId || event.revision !== input.expectedRevision) throw new GoogleCalendarError('stale');
    if (input.action === 'publish' && (event.cancelledAt !== null || !event.participantIds.includes(expectedMemberId)))
      throw new GoogleCalendarError('stale');
    return event;
  }

  async run(input: GoogleCalendarRequest): Promise<GoogleCalendarResult> {
    if (!valid(input)) return { ok: false, issue: 'invalid' };
    const { workspaceId, projectId, expectedMemberId, sessionId } = input;
    const owner = hash([workspaceId, projectId, expectedMemberId, sessionId]);
    if (input.action === 'close') {
      if (this.binding?.owner === owner || this.running?.owner === owner) this.close();
      return { ok: true, connection: null };
    }
    if (!this.available) return { ok: false, issue: 'unavailable' };
    if (input.action === 'status' && !this.binding && !this.running) return { ok: true, connection: null };
    if (this.running) return { ok: false, issue: 'busy' };
    const abort = new AbortController();
    const { signal } = abort;
    this.running = { owner, abort };
    try {
      if (input.action === 'connect') {
        if (this.binding) throw new GoogleCalendarError('busy');
        const session = await this.verify(input);
        await this.access(input, session);
        const url = await this.endpoint({ workspaceId, projectId, expectedMemberId });
        if (!url) throw new GoogleCalendarError('access');
        await this.verify(input, session);
        signal.throwIfAborted();
        const google = await this.auth.connect(signal);
        await this.access(input, session);
        signal.throwIfAborted();
        if (google.expiresAt <= Date.now()) throw new GoogleCalendarError('expired');
        const account = hash([this.clientId, google.subject]);
        const timer = setTimeout(() => this.close(), google.expiresAt - Date.now());
        timer.unref();
        this.binding = { owner, session, scope: hash([url, workspaceId, projectId, expectedMemberId]), account, google, timer };
      }
      const active = this.binding;
      if (!active || active.owner !== owner) throw new GoogleCalendarError('expired');
      if (active.google.expiresAt <= Date.now()) throw new GoogleCalendarError('expired');
      if (input.action === 'revoke') {
        await this.verify(input, active.session);
        await this.auth.revoke(active.google.accessToken, signal);
        this.close();
        return { ok: true, connection: null };
      }
      if (input.action !== 'connect') await this.access(input, active.session);
      const index = await this.store.load(active.account);
      await this.verify(input, active.session);
      signal.throwIfAborted();
      if (input.action === 'resetCreation') {
        if (!index.creating || index.calendarId !== null) throw new GoogleCalendarError('invalid');
        index.creating = false;
        await this.store.save(index);
      } else if (input.action === 'resetCalendar') {
        if (!index.calendarId || active.missingCalendar !== index.calendarId) throw new GoogleCalendarError('invalid');
        const api = new GoogleCalendarApi(active.google.accessToken, this.request, signal);
        if (await api.calendarExists(index.calendarId)) {
          active.missingCalendar = undefined;
          throw new GoogleCalendarError('conflict');
        }
        await this.access(input, active.session);
        signal.throwIfAborted();
        await this.store.save({ ...index, calendarId: null, links: [] });
        active.missingCalendar = undefined;
        index.calendarId = null;
        index.links = [];
      } else if (input.action === 'publish' || input.action === 'remove' || input.action === 'forget') {
        try { await this.sync(input, active, index, signal); }
        catch (error) {
          if (error instanceof GoogleCalendarError && error.code === 'missing' && index.calendarId) {
            const api = new GoogleCalendarApi(active.google.accessToken, this.request, signal);
            if (!await api.calendarExists(index.calendarId)) {
              active.missingCalendar = index.calendarId;
              throw new GoogleCalendarError('missingCalendar');
            }
          }
          throw error;
        }
      }
      await this.verify(input, active.session);
      signal.throwIfAborted();
      return { ok: true, connection: state(index, active) };
    } catch (error) {
      const issue = signal.aborted ? 'cancelled' : error instanceof GoogleCalendarError ? error.code : 'unavailable';
      if (this.binding?.owner === owner && (issue === 'access' || issue === 'expired' ||
          (input.action === 'connect' && issue !== 'busy'))) this.close();
      return { ok: false, issue };
    } finally { this.running = undefined; }
  }

  private async sync(input: Selection, active: Binding, index: CalendarIndex, signal: AbortSignal) {
    const { scope, session, google } = active;
    const event = await this.selection(input, session);
    const change = projection(event);
    const check = async () => {
      signal.throwIfAborted();
      await this.access(input, session);
      const latest = await this.selection(input, session);
      if (digest(projection(latest)) !== digest(change)) throw new GoogleCalendarError('stale');
      if (Date.now() >= google.expiresAt) throw new GoogleCalendarError('expired');
      signal.throwIfAborted();
    };
    signal.throwIfAborted();
    let link = index.links.find(item => item.scope === scope && item.eventId === input.eventId);
    if (input.action !== 'publish' && (!link || input.expectedLink !== version(active, link)))
      throw new GoogleCalendarError('stale');
    // Even a confirmed team snapshot may lag behind a copy or an unresolved write.
    if (link && Math.max(link.saved?.revision ?? 0, link.pending?.revision ?? 0) > event.revision)
      throw new GoogleCalendarError('stale');
    const forget = async () => {
      index.links = index.links.filter(item => item !== link);
      await this.store.save(index);
    };
    if (input.action === 'forget') return forget();

    const api = new GoogleCalendarApi(google.accessToken, this.request, signal);
    if (!index.calendarId) {
      // Calendar creation has no caller-supplied ID. Never silently repeat an ambiguous POST.
      if (index.creating) throw new GoogleCalendarError('uncertain');
      index.creating = true;
      await this.store.save(index);
      let sent = false;
      try {
        await check();
        sent = true;
        index.calendarId = await api.createCalendar();
      } catch (error) {
        if (!sent || (error instanceof GoogleCalendarError && ['denied', 'expired'].includes(error.code))) {
          index.creating = false;
          await this.store.save(index);
          throw error;
        }
        throw new GoogleCalendarError('uncertain');
      }
      index.creating = false;
      await this.store.save(index);
    }
    const calendarId = index.calendarId;
    if (link) {
      const current = await api.read(calendarId, link.copyId, !!link.pending);
      if (current === 'conflict') throw new GoogleCalendarError('conflict');
      if (current === 'deleted' || (current === 'missing' && link.saved)) {
        if (current === 'deleted' && input.action === 'remove') return forget();
        throw new GoogleCalendarError('missing');
      }
      if (typeof current !== 'string') reconcile(link, current);
      if (input.action === 'remove') {
        if (!link.saved || current === 'missing') throw new GoogleCalendarError('missing');
        const wasRemoving = link.removing;
        link.removing = true;
        await this.store.save(index);
        let sent = false;
        try {
          await check();
          sent = true;
          await api.remove(calendarId, link.copyId, link.saved.etag);
        } catch (error) {
          if (!sent || (error instanceof GoogleCalendarError && ['conflict', 'denied', 'expired'].includes(error.code))) {
            link.removing = wasRemoving;
            await this.store.save(index);
          }
          throw error;
        }
        return forget();
      }
      // A conditional PATCH also resolves a pending DELETE. Only one can consume the original ETag.
      if (link.saved?.digest === digest(change) && !link.pending && !link.removing) {
        link.saved.revision = event.revision;
        await this.store.save(index);
        return;
      }
    } else {
      link = { scope, eventId: event.id, copyId: freshId(), saved: null, pending: null, removing: false };
      index.links.push(link);
    }

    // Persist the target and write receipt before sending. A retry can recover a lost response by ID.
    const previous = link.pending;
    if (!link.pending || link.pending.digest !== digest(change)) {
      link.pending = { digest: digest(change), marker: freshId(), revision: event.revision };
    }
    await this.store.save(index);
    let sent = false;
    let written: GoogleCopy;
    try {
      await check();
      const data = { ...change, marker: link.pending.marker };
      sent = true;
      written = link.saved ? await api.update(calendarId, link.copyId, link.saved.etag, data) :
        await api.insert(calendarId, link.copyId, data);
    } catch (error) {
      // An explicit rejection leaves no new receipt. An older unresolved attempt still matters.
      if (!sent || error instanceof GoogleCalendarWriteConflict ||
          (error instanceof GoogleCalendarError && ['denied', 'expired', 'missing'].includes(error.code))) {
        link.pending = previous;
        if (!link.saved && !previous) await forget();
        else await this.store.save(index);
      }
      throw error;
    }
    link.removing = false;
    link.saved = { ...link.pending, revision: event.revision, etag: written.etag };
    link.pending = null;
    await this.store.save(index);
  }
}
