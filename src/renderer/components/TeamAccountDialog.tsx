import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { CircleUserRound, ChevronLeft, ChevronRight, KeyRound, Laptop, LogOut, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { ProfileButton } from './TeamProfile';
import type { ProfileScope } from '../../shared/team-profile';
import type { CloudSession } from '../../shared/cloud-account';
import { CloudPasswordReset } from './CloudPasswordReset';
import { TeamRecoveryCode } from './TeamRecoveryCode';
import './team-account-dialog.css';

const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
function when(value: string) { return date.format(new Date(value)); }

const accountError = (reason: unknown) => String(reason instanceof Error ? reason.message : reason).match(/\bCLOUD_[A-Z_]+\b/)?.[0];
function accountMessage(reason: unknown, action?: 'reconnect' | 'logout' | 'recovery') {
  switch (accountError(reason)) {
    case 'CLOUD_EXPIRED': return 'Die Sitzung ist abgelaufen oder wurde beendet.';
    case 'CLOUD_INVALID': return action === 'recovery' ? 'Prüfe dein aktuelles Passwort.'
      : 'Anmeldung fehlgeschlagen. Prüfe dein Passwort. Wurdest du aus dem Team entfernt, melde dich hier ab und nutze eine neue Einladung.';
    case 'CLOUD_LOCKED': return 'Der Teamzugang ist zurzeit nicht aktiv. Frag den Team-Owner.';
    case 'CLOUD_PASSWORD': return action === 'recovery' ? 'Dein aktuelles Passwort stimmt nicht.' : 'Das bisherige Passwort stimmt nicht.';
    case 'CLOUD_RECOVERY_CHANGED': return 'Der Notfallcode wurde inzwischen geändert. Verwende den neuesten Code oder erstelle hier einen neuen.';
    case 'CLOUD_DEVICE': return 'Diese Sitzung ist nicht mehr verfügbar. Aktualisiere die Liste.';
    case 'CLOUD_LIMIT': return 'Zu viele Versuche. Bitte warte eine Minute.';
    case 'CLOUD_UPDATE': return action === 'recovery' ? 'Für Notfallcodes brauchst du eine neuere Serverversion.'
      : 'Die Sitzungsverwaltung benötigt eine neuere Serverversion.';
    case 'CLOUD_ACTIVE': return 'Beende zuerst deinen laufenden Team-Agenten.';
    case 'CLOUD_CONFLICT': return action === 'reconnect'
      ? 'Bist du auf einem anderen Gerät erneut beigetreten? Dann melde dich hier ab und wähle „Anmelden“. Lokale Entwürfe der früheren Mitgliedschaft bleiben getrennt.'
      : 'Der Zugang hat sich geändert. Öffne dein Konto erneut.';
    default:
      if (action === 'recovery') return 'Der Server konnte die Erstellung nicht bestätigen. Der bisherige Notfallcode kann bereits ungültig sein. Prüfe die Verbindung und erstelle einen neuen Code.';
      if (action === 'logout') return 'Abmeldung nicht bestätigt. Dein Zugang bleibt auf diesem Gerät gespeichert. Prüfe deine Verbindung und versuche es erneut.';
      return 'Der Server konnte den Vorgang nicht bestätigen. Prüfe deine Verbindung.';
  }
}

interface AccountProps {
  profileScope?: ProfileScope;
  onProfileSaved?: () => void;
  workspaceId: string;
  displayName: string;
  onSignedOut: (workspaceId: string) => void;
  onReconnected?: (workspaceId: string) => void;
}
type AccountPage = 'account' | 'password' | 'recovery' | 'reset';

export function TeamAccountButton(props: AccountProps) {
  const [shown, setShown] = useState(false);
  return <>
    <button className="text-button team-account-button" type="button" aria-label="Mein Konto"
      onClick={() => setShown(true)} title={props.displayName ? 'Mein Konto · ' + props.displayName : 'Mein Konto'}>
      <CircleUserRound size={17} aria-hidden="true" /><span>Konto</span>
    </button>
    {shown && <TeamAccountDialog key={props.workspaceId + '/' + props.displayName} {...props} onDismiss={() => setShown(false)} />}
  </>;
}

export function TeamAccountDialog({ workspaceId, displayName, onDismiss, onSignedOut, onReconnected, profileScope, onProfileSaved }: AccountProps & { onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const oldInput = useRef<HTMLInputElement>(null);
  const nextInput = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [sessions, setSessions] = useState<CloudSession[] | null>(null);
  const [page, setPage] = useState<AccountPage>('account');
  const passwordAction = useRef<HTMLButtonElement>(null);
  const recoveryAction = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<AccountPage | null>(null);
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
  useLayoutEffect(() => {
    if (busy || reading) return;
    if (page === 'password') oldInput.current?.focus();
    if (page !== 'account' || !returnFocus.current) return;
    const target = returnFocus.current === 'password' ? passwordAction.current
      : returnFocus.current === 'recovery' ? recoveryAction.current : loginPassword.current;
    (target ?? loginPassword.current ?? dialog.current?.querySelector('button'))?.focus();
    returnFocus.current = null;
  }, [page, busy, reading, expired]);
  useLayoutEffect(() => {
    const fields = dialog.current?.querySelectorAll<HTMLInputElement>('input[type=password]');
    return () => { fields?.forEach(field => { field.value = ''; }); };
  }, [page, expired]);

  function mode(value: AccountPage) {
    if (busy || reading) return;
    setPage(value); setProblem(''); setConfirm(''); setNotice('');
    if (value === 'account') {
      returnFocus.current = page;
      if (page !== 'reset') void refresh();
    }
  }

  function resetDone() {
    returnFocus.current = 'reset';
    setPage('account');
    setNotice('Passwort zurückgesetzt. Melde dich mit deinem neuen Passwort an.');
  }

  function credentialError(reason: unknown, recovery = false) {
    const key = accountError(reason);
    if (key === 'CLOUD_EXPIRED' || key === 'CLOUD_LOCKED' || key === 'CLOUD_CONFLICT') {
      returnFocus.current = page;
      setPage('account'); setSessions(null); setExpired(key === 'CLOUD_EXPIRED');
    }
    setProblem(accountMessage(reason, recovery ? 'recovery' : undefined));
  }

  async function issueCode(currentPassword: string): Promise<string | null> {
    if (busy || reading || page !== 'recovery' || !sessions?.some(item => item.current)) return null;
    if (!currentPassword.trim() || [...currentPassword].length < 15 || [...currentPassword].length > 128) {
      setProblem('Prüfe dein aktuelles Passwort.'); return null;
    }
    const current = ++request.current;
    setBusy(true); setProblem('');
    try {
      if (!window.studio.issueCloudRecovery) throw new Error('CLOUD_UPDATE');
      const result = await window.studio.issueCloudRecovery({ workspaceId, currentPassword });
      if (request.current !== current) return null;
      if (typeof result?.code !== 'string' || !/^BLS1\.[A-Za-z0-9_-]{43}$/.test(result.code))
        throw new Error('CLOUD_UNAVAILABLE');
      return result.code;
    } catch (reason) {
      if (request.current === current) credentialError(reason, true);
      return null;
    } finally { setBusy(false); }
  }

  async function reconnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = loginPassword.current;
    if (busy || reading || !expired || !displayName || !input?.value) return;
    const secret = input.value;
    input.value = '';
    const current = ++request.current;
    setBusy(true); setProblem(''); setNotice('');
    try {
      const row = await window.studio.connectCloudAccount({ username: displayName, password: secret });
      if (request.current !== current) return;
      if (row.workspaceId !== workspaceId || row.displayName !== displayName) throw new Error('CLOUD_CONFLICT');
      onDismiss();
      onReconnected?.(workspaceId);
    } catch (reason) { setProblem(accountMessage(reason, 'reconnect')); }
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
      returnFocus.current = 'password';
      setPage('account'); setNotice('Passwort geändert. Alle anderen Sitzungen wurden abgemeldet. Der bisherige Notfallcode ist ungültig.');
      await refresh();
    } catch (reason) {
      if (oldInput.current) { oldInput.current.value = ''; oldInput.current.focus(); }
      credentialError(reason);
    } finally { setBusy(false); }
  }

  async function signOut(id?: string) {
    if (busy || (id && !sessions?.some(item => item.id === id && !item.current))) return;
    // A session list requested before sign-out cannot confirm the resulting state.
    const current = ++request.current;
    setReading(false);
    if (!id) { setSessions(null); setConfirm(''); }
    if (loginPassword.current) loginPassword.current.value = '';
    setBusy(true); setProblem(''); setNotice('');
    try {
      if (id) {
        await window.studio.revokeCloudSession({ workspaceId, sessionId: id });
        if (request.current !== current) return;
        setNotice('Andere Sitzung abgemeldet.');
        await refresh();
      } else {
        await window.studio.disconnectCloudAccount(workspaceId);
        // A denied poll can unmount this dialog while logout completes.
        // Always notify the parent about the workspace we actually removed.
        if (request.current === current) onDismiss();
        onSignedOut(workspaceId);
      }
    } catch (reason) { setProblem(accountMessage(reason, id ? undefined : 'logout')); setConfirm(''); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="team-access-dialog team-account-dialog" aria-labelledby="team-account-heading"
    onCancel={event => { event.preventDefault(); if (!busy) { if (page !== 'account') mode('account'); else onDismiss(); } }}>
    <header>
      <div>
        {(page === 'password' || page === 'recovery') && <button className="text-button team-account-back" type="button" disabled={busy} onClick={() => mode('account')}>
          <ChevronLeft size={15} aria-hidden="true" />Konto</button>}
        <h2 id="team-account-heading">{page === 'password' ? 'Passwort ändern' : page === 'recovery' ? 'Notfallcode' : displayName || 'Mein Konto'}</h2>
        {page === 'account' && <p>Branchloom Cloud</p>}
      </div>
      <button type="button" className="icon-button" disabled={busy} onClick={onDismiss} aria-label="Schließen"><X size={18} /></button>
    </header>
    {problem && <p className="inline-error" role="alert">{problem}</p>}
    {notice && <p className="team-account-note" role="status">{notice}</p>}
    {page === 'reset' ? <CloudPasswordReset username={displayName} onBusy={setBusy} onDone={resetDone} onBack={() => mode('account')} />
    : page === 'recovery' ? <TeamRecoveryCode displayName={displayName} busy={busy} issue={issueCode} onBack={() => mode('account')} />
    : page === 'password' ? <form onSubmit={event => void change(event)} method="post" className="team-password-form" noValidate>
      <input type="hidden" name="username" value={displayName} autoComplete="username" />
      <label>Bisheriges Passwort<input name="currentPassword" type="password" autoComplete="current-password"
        disabled={busy} ref={oldInput} maxLength={256} required /></label>
      <label>Neues Passwort<input name="newPassword" type="password" autoComplete="new-password"
        disabled={busy} ref={nextInput} maxLength={256} required /><small>15 bis 128 Zeichen</small></label>
      <label>Neues Passwort wiederholen<input name="confirmation" type="password" autoComplete="new-password"
        disabled={busy} ref={confirmation} maxLength={256} required /></label>
      <p>Der bisherige Notfallcode wird ungültig. Andere Geräte werden abgemeldet. Laufende Team-Agenten dort können dadurch anhalten.</p>
      <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Speichert…' : 'Passwort ändern'}</button>
    </form> : <>
      {expired && displayName && <form method="post" className="team-password-form team-reconnect"
        onSubmit={event => void reconnect(event)}>
        <input type="hidden" name="username" value={displayName} autoComplete="username" />
        <label>Passwort für {displayName}<input ref={loginPassword} type="password" autoComplete="current-password"
          required maxLength={256} disabled={reading || busy} /></label>
        <button type="submit" className="primary-button" disabled={reading || busy}>Erneut anmelden</button>
        <button type="button" className="text-button team-password-forgot" disabled={reading || busy}
          onClick={() => mode('reset')}>Passwort vergessen?</button>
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
        {sessions && profileScope && onProfileSaved &&
          <ProfileButton scope={profileScope} onSaved={onProfileSaved} disabled={busy || reading} />}
        {sessions && <button ref={passwordAction} type="button" disabled={busy || reading} onClick={() => mode('password')}>
          <KeyRound size={16} aria-hidden="true" />Passwort ändern<ChevronRight size={16} aria-hidden="true" />
        </button>}
        {sessions?.some(item => item.current) && <button ref={recoveryAction} type="button" disabled={busy || reading}
          onClick={() => mode('recovery')}>
          <ShieldCheck size={16} aria-hidden="true" />Notfallcode<ChevronRight size={16} aria-hidden="true" />
        </button>}
        <button type="button" disabled={busy} className="team-cloud-logout" onClick={() => void signOut()}>
          <LogOut size={16} aria-hidden="true" />Auf diesem Gerät abmelden
        </button>
      </div>
    </>}
  </dialog>;
}
