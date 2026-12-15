import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import './team-cloud-account.css';

export const cloudInvite = /^BLC1\.[A-Za-z0-9_-]{43}$/;
const usernamePattern = /^[A-Za-z][A-Za-z0-9_-]{2,31}$/;
const usernameHint = '3 bis 32 Zeichen. Beginne mit einem Buchstaben und nutze A–Z, a–z, Ziffern, Bindestrich oder Unterstrich.';
const passwordHint = '15 bis 128 Zeichen. Leerzeichen zählen mit.';

export function useCloudOrigin(active: boolean) {
  const [origin, setOrigin] = useState<string | null>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    void Promise.resolve().then(() => window.studio.cloudAccountOrigin?.()).then((value) => {
      if (!live) return;
      const url = value ? new URL(value) : null;
      setOrigin(url?.protocol === 'https:' && url.origin === value ? url.origin : null);
    }).catch(() => { if (live) setOrigin(null); });
    return () => { live = false; };
  }, [active]);
  return origin;
}

export function cloudAccountError(reason: unknown, signingIn: boolean, rejoin = false) {
  // Never render a raw IPC error. It may contain submitted values or internal server details.
  const message = reason instanceof Error ? reason.message : String(reason);
  const code = message.match(/\bCLOUD_[A-Z]+\b/)?.[0];
  const retryLogin = signingIn ? '' : ' Falls das Konto schon angelegt wurde, versuche „Anmelden“.';
  switch (code) {
    case 'CLOUD_UPDATE': return 'Bitte aktualisiere den Cloud-Server.';
    case 'CLOUD_INVALID': return rejoin ? 'Prüfe deine bisherigen Zugangsdaten und verwende die neue Einladung des Owners.' : signingIn ? 'Anmeldung fehlgeschlagen. Prüfe deinen Benutzernamen und dein Passwort.'
      : 'Der Code ist ungültig oder verbraucht, oder der Benutzername ist bereits vergeben.' + retryLogin;
    case 'CLOUD_FULL': return 'Im Team ist kein Platz mehr frei. Wende dich an den Team-Owner.';
    case 'CLOUD_UNAVAILABLE': return 'Der Cloud-Server ist gerade nicht erreichbar.' + retryLogin;
    case 'CLOUD_LOCKED': return 'Dein Zugang ist abgelaufen oder inaktiv. Wende dich an den Team-Owner.';
    case 'CLOUD_LIMIT': return 'Zu viele Versuche. Bitte warte etwas, bevor du es erneut versuchst.';
    case 'CLOUD_ACTIVE': return 'Beende zuerst deinen laufenden Team-Agenten.';
    case 'CLOUD_CONFLICT': return 'Auf diesem Gerät ist für das Team bereits ein anderer Zugang gespeichert. Öffne „Konto“ und melde dich zuerst ab.';
    default: return signingIn ? 'Anmeldung fehlgeschlagen. Bitte versuche es später erneut.'
      : 'Die Kontoanlage konnte nicht bestätigt werden.' + retryLogin;
  }
}

export function readCloudCredentials(form: HTMLFormElement): { error: string } | { username: string; password: string } {
  const username = form.querySelector<HTMLInputElement>('input[name="username"]')!;
  const password = form.querySelector<HTMLInputElement>('input[name="password"]')!;
  if (!usernamePattern.test(username.value)) {
    username.focus();
    return { error: 'Prüfe deinen Benutzernamen. ' + usernameHint };
  }
  if (!password.value.trim() || [...password.value].length < 15 || [...password.value].length > 128) {
    password.focus();
    return { error: 'Prüfe dein Passwort. ' + passwordHint };
  }
  const confirmation = form.querySelector<HTMLInputElement>('input[name="confirmPassword"]');
  if (confirmation && confirmation.value !== password.value) {
    confirmation.focus();
    return { error: 'Die Passwörter stimmen nicht überein.' };
  }
  return { username: username.value, password: password.value };
}

export function TeamCloudAccountFields({ origin, signingIn, activation, rejoin, onRejoin, busy, problem }: {
  activation?: boolean;
  rejoin: boolean;
  onRejoin: (value: boolean) => void;
  origin: string | null | undefined;
  signingIn: boolean;
  busy: boolean;
  problem: string | null;
}) {
  const id = useId();
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const confirm = useRef<HTMLInputElement>(null);
  // Keep the password out of React state. Also clear detached inputs on a form or invitation change.
  useLayoutEffect(() => {
    const user = username.current;
    const secret = password.current;
    const second = confirm.current;
    user?.focus();
    return () => {
      if (user) user.value = '';
      if (secret) secret.value = '';
      if (second) second.value = '';
    };
  }, [origin, signingIn]);

  if (origin === undefined) return <p className="team-workspace-muted" role="status">Cloud-Adresse wird geprüft…</p>;
  if (!origin) return <p className="team-workspace-code-error" role="alert">Die Cloud-Anmeldung ist in dieser App nicht eingerichtet.</p>;
  const disabled = busy || Boolean(problem);
  return <>
    <p className="team-workspace-code-destination">Cloud-Konto bei <strong>{origin}</strong></p>
    {problem && <p className="team-workspace-muted" role="status">{problem}</p>}
    {!signingIn && !activation && <label className="team-rejoin"><input type="checkbox" checked={rejoin}
      disabled={disabled} onChange={(event) => onRejoin(event.currentTarget.checked)} />Ich war schon in diesem Team</label>}
    {rejoin && <small className="team-return-hint">Verwende dein bisheriges Passwort. Deine neue Einladung bestimmt die Rolle und den Projektzugriff.</small>}
    <label>Benutzername<input ref={username} name="username" required autoComplete="username"
      minLength={3} maxLength={32} disabled={disabled} spellCheck={false} autoCapitalize="none"
      aria-label="Benutzername" aria-describedby={signingIn || rejoin ? undefined : id + '-user'} />
      {!signingIn && !rejoin && <small id={id + '-user'}>{usernameHint}</small>}
    </label>
    <label>Passwort<input ref={password} name="password" type="password" required
      autoComplete={signingIn || rejoin ? 'current-password' : 'new-password'} minLength={15} maxLength={256}
      disabled={disabled} aria-label="Passwort" aria-describedby={signingIn || rejoin ? undefined : id + '-password'} />
      {!signingIn && !rejoin && <small id={id + '-password'}>{passwordHint}</small>}
    </label>
    {!signingIn && !rejoin && <label>Passwort wiederholen<input ref={confirm} name="confirmPassword"
      type="password" autoComplete="new-password" maxLength={256} required disabled={disabled} /></label>}
    <button type="submit" className="primary-button" disabled={disabled}>
      {busy ? 'Verbindung wird hergestellt…' : signingIn ? 'Anmelden' : rejoin ? 'Erneut beitreten' : activation ? 'Teamkonto einrichten' : 'Konto anlegen und beitreten'}
    </button>
  </>;
}
