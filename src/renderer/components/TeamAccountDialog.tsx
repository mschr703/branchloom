import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CircleUserRound, ChevronLeft, ChevronRight, KeyRound, Laptop, LogOut, RefreshCw, X } from 'lucide-react';
import type { CloudSession } from '../../shared/cloud-account';
import './team-account-dialog.css';

const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
function when(value: string) { return date.format(new Date(value)); }

function accountMessage(reason: unknown) {
  const key = String(reason instanceof Error ? reason.message : reason).match(/\bCLOUD_[A-Z]+\b/)?.[0];
  switch (key) {
    case 'CLOUD_EXPIRED': return 'Die Sitzung ist abgelaufen oder wurde beendet.';
    case 'CLOUD_INVALID': return 'Anmeldung fehlgeschlagen. Prüfe dein Passwort. Wurdest du aus dem Team entfernt, melde dich hier ab und nutze eine neue Einladung.';
    case 'CLOUD_LOCKED': return 'Der Teamzugang ist zurzeit nicht aktiv. Frag den Team-Owner.';
    case 'CLOUD_PASSWORD': return 'Das bisherige Passwort stimmt nicht.';
    case 'CLOUD_DEVICE': return 'Diese Sitzung ist nicht mehr verfügbar. Aktualisiere die Liste.';
    case 'CLOUD_LIMIT': return 'Zu viele Versuche. Bitte warte eine Minute.';
    case 'CLOUD_UPDATE': return 'Die Sitzungsverwaltung benötigt eine neuere Serverversion.';
    case 'CLOUD_ACTIVE': return 'Beende zuerst deinen laufenden Team-Agenten.';
    case 'CLOUD_CONFLICT': return 'Der Zugang hat sich geändert. Öffne dein Konto erneut.';
    default: return 'Der Server konnte den Vorgang nicht bestätigen. Prüfe deine Verbindung.';
  }
}

interface AccountProps {
  workspaceId: string;
  displayName: string;
  onSignedOut: (workspaceId: string) => void;
  onReconnected?: (workspaceId: string) => void;
}

export function TeamAccountButton(props: AccountProps) {
  const [shown, setShown] = useState(false);
  return <>
    <button className="text-button team-account-button" type="button" aria-label="Mein Konto"
      onClick={() => setShown(true)} title={props.displayName ? 'Mein Konto · ' + props.displayName : 'Mein Konto'}>
      <CircleUserRound size={17} aria-hidden="true" /><span>Konto</span>
    </button>
    {shown && <TeamAccountDialog key={props.workspaceId} {...props} onDismiss={() => setShown(false)} />}
  </>;
}

export function TeamAccountDialog({ workspaceId, displayName, onDismiss, onSignedOut, onReconnected }: AccountProps & { onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const oldInput = useRef<HTMLInputElement>(null);
  const nextInput = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [sessions, setSessions] = useState<CloudSession[] | null>(null);
  const [password, setPassword] = useState(false);
  const [expired, setExpired] = useState(false);
  const loginPassword = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    const current = ++request.current;
    setReading(true); setProblem(''); setConfirm('');
    try {
      const data = await window.studio.cloudDeviceSessions(workspaceId);
      if (request.current === current) { setSessions(data); setExpired(false); }
    } catch (reason) {
      if (request.current === current) {
        setProblem(accountMessage(reason)); setSessions(null);
        setExpired(/\bCLOUD_EXPIRED\b/.test(String(reason)));
      }
    } finally { if (request.current === current) setReading(false); }
  }, [workspaceId]);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    void refresh();
    return () => { request.current++; node.close(); };
  }, [refresh]);
  useEffect(() => {
    if (password) oldInput.current?.focus();
  }, [password]);

  function mode(value: boolean) {
    if (busy) return;
    setPassword(value); setProblem(''); setConfirm(''); setNotice('');
    if (!value) void refresh();
  }

  async function reconnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = loginPassword.current;
    if (busy || reading || !expired || !displayName || !input?.value) return;
    const secret = input.value;
    input.value = '';
    setBusy(true); setProblem('');
    try {
      const row = await window.studio.connectCloudAccount({ username: displayName, password: secret });
      if (row.workspaceId !== workspaceId || row.displayName !== displayName) throw new Error('CLOUD_CONFLICT');
      onDismiss();
      onReconnected?.(workspaceId);
    } catch (reason) { setProblem(accountMessage(reason)); }
    finally { setBusy(false); }
  }

  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const currentPassword = oldInput.current!.value;
    const newPassword = nextInput.current!.value;
    if (!currentPassword) { oldInput.current?.focus(); setProblem('Gib dein bisheriges Passwort ein.'); return; }
    if (!newPassword.trim() || [...newPassword].length < 15 || [...newPassword].length > 128 || currentPassword === newPassword) {
      nextInput.current?.focus(); setProblem('Wähle ein anderes Passwort mit 15 bis 128 Zeichen.'); return;
    }
    if (newPassword !== confirmation.current?.value) {
      confirmation.current?.focus(); setProblem('Die neuen Passwörter stimmen nicht überein.'); return;
    }
    setBusy(true); setProblem('');
    try {
      await window.studio.changeCloudPassword({ workspaceId, currentPassword, newPassword });
      setPassword(false); setNotice('Passwort geändert. Alle anderen Sitzungen wurden abgemeldet.');
      await refresh();
    } catch (reason) {
      if (oldInput.current) { oldInput.current.value = ''; oldInput.current.focus(); }
      setProblem(accountMessage(reason));
    } finally { setBusy(false); }
  }

  async function signOut(id?: string) {
    if (busy || (id && !sessions?.some(item => item.id === id && !item.current))) return;
    setBusy(true); setProblem(''); setNotice('');
    try {
      if (id) {
        await window.studio.revokeCloudSession({ workspaceId, sessionId: id });
        setNotice('Andere Sitzung abgemeldet.');
        await refresh();
      } else {
        await window.studio.disconnectCloudAccount(workspaceId);
        onDismiss();
        onSignedOut(workspaceId);
      }
    } catch (reason) { setProblem(accountMessage(reason)); setConfirm(''); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="team-access-dialog team-account-dialog" aria-labelledby="team-account-heading"
    onCancel={event => { event.preventDefault(); if (!busy) { if (password) mode(false); else onDismiss(); } }}>
    <header>
      <div>
        {password && <button className="text-button team-account-back" type="button" disabled={busy} onClick={() => mode(false)}>
          <ChevronLeft size={15} aria-hidden="true" />Konto</button>}
        <h2 id="team-account-heading">{password ? 'Passwort ändern' : displayName || 'Mein Konto'}</h2>
        {!password && <p>Branchloom Cloud</p>}
      </div>
      <button type="button" className="icon-button" disabled={busy} onClick={onDismiss} aria-label="Schließen"><X size={18} /></button>
    </header>
    {problem && <p className="inline-error" role="alert">{problem}</p>}
    {notice && <p className="team-account-note" role="status">{notice}</p>}
    {password ? <form onSubmit={event => void change(event)} method="post" className="team-password-form" noValidate>
      <input type="hidden" name="username" value={displayName} autoComplete="username" />
      <label>Bisheriges Passwort<input name="currentPassword" type="password" autoComplete="current-password"
        disabled={busy} ref={oldInput} maxLength={256} required /></label>
      <label>Neues Passwort<input name="newPassword" type="password" autoComplete="new-password"
        disabled={busy} ref={nextInput} maxLength={256} required /><small>15 bis 128 Zeichen</small></label>
      <label>Neues Passwort wiederholen<input name="confirmation" type="password" autoComplete="new-password"
        disabled={busy} ref={confirmation} maxLength={256} required /></label>
      <p>Andere Geräte werden abgemeldet. Laufende Team-Agenten dort können dadurch anhalten.</p>
      <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Speichert…' : 'Passwort ändern'}</button>
    </form> : <>
      {expired && displayName && <form method="post" className="team-password-form team-reconnect"
        onSubmit={event => void reconnect(event)}>
        <input type="hidden" name="username" value={displayName} autoComplete="username" />
        <label>Passwort für {displayName}<input ref={loginPassword} type="password" autoComplete="current-password"
          required maxLength={256} disabled={reading || busy} /></label>
        <button type="submit" className="primary-button" disabled={reading || busy}>Erneut anmelden</button>
      </form>}
      <div className="team-account-sessions-heading">
        <h3>Angemeldete Sitzungen</h3>
        <button type="button" className="icon-button" disabled={busy || reading} aria-label="Sitzungen aktualisieren"
          title="Aktualisieren" onClick={() => { setNotice(''); void refresh(); }}><RefreshCw size={15} /></button>
      </div>
      {!sessions && reading && <p role="status">Sitzungen werden geladen…</p>}
      {sessions && <ul aria-busy={reading} className="team-account-sessions">{sessions.map(session =>
        <li key={session.id}>
          <Laptop size={18} aria-hidden="true" />
          <div>
            <strong>{session.current ? 'Diese Sitzung' : session.createdAt ? 'Anmeldung vom ' + when(session.createdAt) : 'Weitere Sitzung'}</strong>
            <small>{session.current ? 'Spätestens bis ' + when(session.expiresAt) : 'Zuletzt genutzt ' + when(session.lastUsedAt)}</small>
            {!session.current && <small>Sitzung {session.id.slice(0, 8)}</small>}
          </div>
          {!session.current && confirm !== session.id && <button type="button" className="text-button" disabled={reading || busy}
            onClick={() => { setNotice(''); setConfirm(session.id); }}>Abmelden</button>}
          {!session.current && confirm === session.id && <div className="team-account-confirm">
            <span>Diese andere Sitzung beenden? Ein laufender Team-Agent dort kann anhalten.</span>
            <div><button type="button" disabled={busy} onClick={() => setConfirm('')}>Abbrechen</button>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void signOut(session.id)}>Sitzung beenden</button></div>
          </div>}
        </li>)}</ul>}
      {sessions && <p className="team-account-idle">Nach zwei Stunden ohne Verbindung ist eine neue Anmeldung nötig.</p>}
      <div className="team-account-actions">
        {sessions && <button type="button" disabled={busy || reading} onClick={() => mode(true)}>
          <KeyRound size={16} aria-hidden="true" />Passwort ändern<ChevronRight size={16} aria-hidden="true" />
        </button>}
        <button type="button" disabled={busy} className="team-cloud-logout" onClick={() => void signOut()}>
          <LogOut size={16} aria-hidden="true" />Auf diesem Gerät abmelden
        </button>
      </div>
    </>}
  </dialog>;
}
