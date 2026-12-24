import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { GoogleCalendarIssue, GoogleCalendarRequest, GoogleCalendarState } from '../../shared/google-calendar';
import type { TeamCalendarEvent, TeamCalendarScope, TeamCalendarSnapshot } from '../../shared/team-calendar';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { googleCalendarCopy } from './google-calendar-language';
import './google-calendar-dialog.css';

interface Props {
  scope: TeamCalendarScope;
  snapshot: TeamCalendarSnapshot;
  stale: boolean;
}

type Confirmation = 'remove' | 'forget' | 'revoke' | 'resetCreation' | 'resetCalendar';
type Notice = 'saved' | 'forgotten' | 'removed' | 'revoked';

export function GoogleCalendarDialog(props: Props) {
  const { workspaceId, projectId, expectedMemberId } = props.scope;
  return <CalendarButton key={JSON.stringify([workspaceId, projectId, expectedMemberId])} {...props} />;
}

function CalendarButton(props: Props) {
  const t = googleCalendarCopy[useUiLanguage()];
  const [tab, setTab] = useState<(TeamCalendarScope & { sessionId: string }) | null>(null);
  return <>
    <button className="secondary-button" type="button" aria-haspopup="dialog"
      onClick={() => setTab({ ...props.scope, sessionId: crypto.randomUUID() })}>{t.title}</button>
    {tab && createPortal(<CalendarWindow {...props} tab={tab} dismiss={() => setTab(null)} />, document.body)}
  </>;
}

function CalendarWindow({ snapshot, stale, tab, dismiss }: Props & {
  tab: TeamCalendarScope & { sessionId: string }; dismiss: () => void;
}) {
  const language = useUiLanguage();
  const t = googleCalendarCopy[language];
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [connection, setConnection] = useState<GoogleCalendarState | null>(null);
  const [selection, setSelection] = useState<{ id: string; revision: number } | null>(null);
  const [rejected, setRejected] = useState<{ observedAt: string; revisions: Map<string, number> }>();
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [pending, setPending] = useState<GoogleCalendarRequest['action'] | null>('status');
  const [issue, setIssue] = useState<GoogleCalendarIssue | null>(null);
  const [missingCalendar, setMissingCalendar] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const generation = useRef(0);
  const previous = useRef<Confirmation | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  const links = new Map(connection?.links.map(link => [link.eventId, link]));
  const invited = (event: TeamCalendarEvent) => !event.cancelledAt && event.participantIds.includes(tab.expectedMemberId);
  const choices = snapshot.events.filter(event => event.projectId === tab.projectId && (invited(event) || links.has(event.id)));
  const needsRefresh = (event: TeamCalendarEvent) => rejected?.observedAt === snapshot.observedAt &&
    rejected.revisions.get(event.id) === event.revision;
  const selected = choices.find(event => event.id === selection?.id && event.revision === selection.revision);
  const link = selected && links.get(selected.id);
  const staleSelection = selection !== null && !selected;
  const blocked = stale || snapshot.truncated || snapshot.projectId !== tab.projectId;
  const creating = connection?.calendar === 'creating';
  const unavailable = creating || missingCalendar;
  const date = (time: string, timeZone: string) => {
    try {
      return new Date(time).toLocaleString(languageLocale(language), { year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', timeZone, timeZoneName: 'shortOffset' });
    } catch { return t.problems.invalid; }
  };
  const warning = confirm && ({ remove: t.removeWarning, forget: t.forgetWarning, revoke: t.revokeWarning,
    resetCreation: t.creationWarning, resetCalendar: t.resetWarning })[confirm];
  const needsSelection = confirm === 'remove' || confirm === 'forget';

  async function send(action: Exclude<GoogleCalendarRequest['action'], 'close'>) {
    let request: GoogleCalendarRequest;
    if (action === 'publish' || action === 'remove' || action === 'forget') {
      if (!selected || blocked || unavailable) return;
      const event = { ...tab, eventId: selected.id, expectedRevision: selected.revision };
      if (action === 'publish') request = { ...event, action };
      else {
        if (!link) return;
        request = { ...event, action, expectedLink: link.version };
      }
    } else request = { ...tab, action };
    const current = ++generation.current;
    setIssue(null); setNotice(null); setConfirm(null); setPending(action);
    try {
      const result = await window.studio.googleCalendar(request)
        .catch(() => ({ ok: false, issue: 'unavailable' } as const));
      if (current !== generation.current) return;
      if (!result.ok) {
        setIssue(result.issue);
        if (result.issue === 'stale') {
          setSelection(null);
          if (action === 'publish' && selected) {
            const { observedAt } = snapshot;
            setRejected(previous => ({
              observedAt,
              revisions: new Map(previous?.observedAt === observedAt ? previous.revisions : undefined)
                .set(selected.id, selected.revision),
            }));
          }
        }
        const checksLink = action === 'remove' || action === 'forget';
        const lostReset = (action === 'resetCreation' || action === 'resetCalendar') && result.issue === 'unavailable';
        const uncertain = ['uncertain', 'offline', 'storage', 'unavailable'].includes(result.issue);
        if (result.issue === 'missingCalendar') setMissingCalendar(true);
        if (action === 'resetCalendar' && result.issue === 'conflict') setMissingCalendar(false);
        if (result.issue === 'expired' || result.issue === 'access') {
          setConnection(null); setSelection(null);
        } else if (lostReset || (checksLink && result.issue === 'stale') || ((checksLink || action === 'publish') && uncertain)) {
          // A stale link or a lost response can invalidate the local receipt. Never retry a write on its own.
          const check = await window.studio.googleCalendar({ ...tab, action: 'status' }).catch(() => null);
          if (current !== generation.current) return;
          if (check?.ok) {
            setConnection(check.connection);
            if (!check.connection || check.connection.calendar === 'creating') setSelection(null);
            if (lostReset && check.connection?.calendar === 'new') {
              setMissingCalendar(false); setSelection(null); setIssue(null);
            }
          } else {
            // An unconfirmed deletion must never look like an ordinary read-only check.
            setConnection(null); setSelection(null);
            if (check) setIssue(check.issue);
            await window.studio.googleCalendar({ ...tab, action: 'close' }).catch(() => undefined);
          }
        }
        return;
      }
      setConnection(result.connection);
      if (action === 'connect' || action === 'resetCalendar') setMissingCalendar(false);
      if (action === 'publish') setNotice('saved');
      if (action === 'resetCalendar' || action === 'resetCreation') setSelection(null);
      if (action === 'forget' || action === 'remove' || action === 'revoke') {
        setSelection(null);
        setNotice(action === 'forget' ? 'forgotten' : action === 'remove' ? 'removed' : 'revoked');
      }
    } catch { if (current === generation.current) setIssue('unavailable'); }
    finally { if (current === generation.current) setPending(null); }
  }

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    void send('status');
    return () => {
      generation.current++;
      element.close();
      void window.studio.googleCalendar({ ...tab, action: 'close' }).catch(() => undefined);
    };
  }, [tab]);

  useLayoutEffect(() => {
    if (confirm) cancel.current?.focus();
    else if (previous.current) {
      const button = dialog.current?.querySelector<HTMLButtonElement>('[data-confirm="' + previous.current + '"]');
      if (button && !button.disabled) button.focus();
      else dialog.current?.querySelector<HTMLButtonElement>('header button')?.focus();
    }
    previous.current = confirm;
  }, [confirm]);

  useLayoutEffect(() => {
    if (!connection) return;
    const expire = () => {
      if (Date.now() < connection.expiresAt) return;
      generation.current++;
      setPending(null); setConnection(null); setSelection(null); setConfirm(null); setNotice(null); setIssue('expired');
      void window.studio.googleCalendar({ ...tab, action: 'close' }).catch(() => undefined);
    };
    const timer = setTimeout(expire, Math.max(0, connection.expiresAt - Date.now()));
    document.addEventListener('visibilitychange', expire);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', expire); };
  }, [connection, tab]);

  const status = selected && (selected.cancelledAt ? t.cancelledEvent : !invited(selected) ? t.noParticipation :
    link?.pending ? t.pending : link && (link.revision === selected.revision ? t.current : t.changed));
  const select = (id: string) => {
    const next = choices.find(event => event.id === id && !needsRefresh(event));
    setSelection(next ? { id, revision: next.revision } : null);
    // A different event must not inherit the previous event's confirmation focus.
    previous.current = null;
    setNotice(null); setIssue(null); setConfirm(null);
  };
  const notices = { saved: t.saved, forgotten: t.forgetDone, removed: t.removed, revoked: t.revoked };

  return <dialog ref={dialog} className="google-calendar-dialog" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <header>
      <h2 id={heading}>{t.title}</h2>
      <button type="button" className="icon-button" aria-label={t.close} onClick={dismiss}><X size={18} /></button>
    </header>
    {!connection ? <>
      <p>{t.intro}</p>
      <p>{t.permissions}</p>
      <p>{t.privacy}</p>
      <p className="google-calendar-note">{t.lifetime}</p>
    </> : <>
      <p>{t.connected}</p>
      {unavailable ? (creating && <p>{t.creationWarning}</p>) : choices.length ? <>
        <label>{t.choose}
          <select value={selected?.id ?? ''} disabled={!!pending || blocked} onChange={event => select(event.target.value)}>
            <option value="">{t.choose}</option>
            {choices.map(event => <option key={event.id} value={event.id} disabled={needsRefresh(event)}>
              {date(event.startsAt, event.timeZone)} · {event.title}
            </option>)}
          </select>
        </label>
        {selected && <div className="google-calendar-selection">
          <strong><bdi>{selected.title}</bdi></strong>
          <div>{date(selected.startsAt, selected.timeZone)} – {date(selected.endsAt, selected.timeZone)}</div>
          <div>{selected.timeZone}</div>
          {status && <small>{status}</small>}
        </div>}
        {selected && invited(selected) && <p className="google-calendar-note">{t.privacy}</p>}
      </> : <p>{t.noEvents}</p>}
    </>}
    {(blocked || staleSelection) && <p role="alert">{t.stale}</p>}
    {issue && <p role="alert">{t.problems[issue]}</p>}
    {pending && <p role="status">{pending === 'connect' ? t.connecting : t.busy}</p>}
    {notice && !(notice === 'saved' && (blocked || staleSelection)) && <p role="status">{notices[notice]}</p>}
    {confirm && warning ? <>
      {confirm !== 'resetCreation' && <p role="alert">{warning}</p>}
      <footer>
        <button type="button" ref={cancel} className="secondary-button" onClick={() => setConfirm(null)}>{t.cancel}</button>
        <button type="button" className="danger-button" disabled={!!pending || (needsSelection && (!selected || blocked))}
          onClick={() => void send(confirm)}>{t.confirm}</button>
      </footer>
    </> : !connection ? <footer>
      <button type="button" className="primary-button" disabled={!!pending || blocked}
        onClick={() => void send('connect')}>{t.connect}</button>
    </footer> : <>
      <footer>
        {missingCalendar && <button data-confirm="resetCalendar" type="button"
          className="secondary-button" disabled={!!pending} onClick={() => setConfirm('resetCalendar')}>{t.resetCalendar}</button>}
        {creating && <button data-confirm="resetCreation" type="button" className="secondary-button" disabled={!!pending}
          onClick={() => setConfirm('resetCreation')}>{t.resetCreation}</button>}
        {!unavailable && link && <button data-confirm="remove" type="button" className="secondary-button" disabled={!!pending || blocked}
          onClick={() => setConfirm('remove')}>{t.remove}</button>}
        {!unavailable && selected && invited(selected) && <button type="button" className="primary-button" disabled={!!pending || blocked}
          onClick={() => void send('publish')}>
          {!link ? t.add : link.pending ? t.retry : link.revision === selected.revision ? t.check : t.update}
        </button>}
      </footer>
      <div className="google-calendar-disconnect">
        {!unavailable && link && <button data-confirm="forget" type="button" className="text-button" disabled={!!pending || blocked}
          onClick={() => setConfirm('forget')}>{t.forget}</button>}
        <button data-confirm="revoke" type="button" className="text-button" disabled={!!pending}
          onClick={() => setConfirm('revoke')}>{t.revoke}</button>
      </div>
    </>}
  </dialog>;
}
