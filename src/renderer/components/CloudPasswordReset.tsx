import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useCloudOrigin } from './TeamCloudAccount';
import './cloud-password-reset.css';

interface Props {
  username?: string;
  onBusy: (busy: boolean) => void;
  onDone: () => void;
  onBack: () => void;
}
const failMessage = (reason: unknown) => {
  const code = String(reason).match(/\bCLOUD_[A-Z]+\b/)?.[0];
  switch (code) {
    case 'CLOUD_INVALID': return 'Prüfe deinen Benutzernamen und den neuesten unbenutzten Notfallcode.';
    case 'CLOUD_CONFLICT': return 'Ein anderer Kontovorgang läuft. Versuche es danach erneut.';
    case 'CLOUD_LIMIT': return 'Zu viele Versuche. Warte vor dem nächsten Versuch eine Minute.';
    case 'CLOUD_ACTIVE': return 'Beende zuerst deinen laufenden Team-Agenten.';
    case 'CLOUD_LOCKED': return 'Das Team ist zurzeit nicht aktiv. Wende dich an den Team-Owner.';
    case 'CLOUD_UPDATE': return 'Dieser Server unterstützt noch keine Notfallcodes.';
    default: return 'Die Änderung konnte nicht bestätigt werden. Versuche, dich mit dem neuen Passwort anzumelden.';
  }
};

/** Single-use recovery is never a sign-in. No password, recovery code or login session in React state. */
export function CloudPasswordReset({ username, onBusy, onDone, onBack }: Props) {
  const origin = useCloudOrigin(true);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const member = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const repeat = useRef<HTMLInputElement>(null);
  const generation = useRef(0);

  useLayoutEffect(() => {
    const element = form.current;
    (username ? code : member).current?.focus();
    return () => {
      generation.current++;
      element?.querySelectorAll('input').forEach(field => { field.value = ''; });
    };
  }, [username]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !origin) return;
    const name = username ?? member.current!.value.trim();
    const proof = code.current!.value.trim();
    const password = first.current!.value;
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{2,31}$/.test(name)) {
      setProblem('Prüfe deinen Benutzernamen.'); member.current?.focus(); return;
    }
    if (!/^BLS1\.[a-zA-Z0-9_-]{43}$/.test(proof)) {
      setProblem('Verwende den vollständigen Notfallcode aus deinem Konto. Ein Einladungscode ist dafür ungeeignet.');
      code.current?.focus(); return;
    }
    if (!password.trim() || [...password].length < 15 || [...password].length > 128 || password === proof) {
      setProblem('Wähle ein eigenes Passwort mit 15 bis 128 Zeichen.'); first.current?.focus(); return;
    }
    if (password !== repeat.current?.value) {
      setProblem('Die Passwörter stimmen nicht überein.'); repeat.current?.focus(); return;
    }
    const key = ++generation.current;
    setBusy(true); onBusy(true); setProblem('');
    event.currentTarget.querySelectorAll('input[type=password]').forEach(field => { (field as HTMLInputElement).value = ''; });
    try {
      await window.studio.recoverCloudPassword({ username: name, code: proof, newPassword: password });
      if (key === generation.current) onDone();
    } catch (reason) {
      if (key === generation.current) setProblem(failMessage(reason));
    } finally {
      if (key === generation.current) { setBusy(false); onBusy(false); }
    }
  }

  return <form className="cloud-password-reset" method="post" noValidate onSubmit={event => void submit(event)}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy) onBack(); } }}>
    <h3>Mit Notfallcode zurücksetzen</h3>
    {origin ? <p>{username && <><strong>{username}</strong> · </>}{origin}</p>
      : <p role="status">{origin === null ? 'Kein Cloud-Server eingerichtet.' : 'Server wird geprüft …'}</p>}
    <p>Du brauchst den Code, den du unter „Mein Konto“ erstellt hast. Er ist einmal gültig.</p>
    {!username && <label>Benutzername<input ref={member} name="username" autoComplete="username"
      maxLength={32} spellCheck={false} autoCapitalize="none" disabled={busy} /></label>}
    <label>Notfallcode<input ref={code} type="password" name="recoveryCode" autoComplete="off"
      maxLength={64} spellCheck={false} autoCapitalize="none" disabled={busy} /></label>
    <label>Neues Passwort<input ref={first} type="password" name="newPassword" autoComplete="new-password" disabled={busy} />
      <small>15 bis 128 Zeichen</small></label>
    <label>Neues Passwort wiederholen<input ref={repeat} type="password" name="confirmation" autoComplete="new-password" disabled={busy} /></label>
    <p>Alle Geräte werden abgemeldet. Laufende Team-Agenten können anhalten.</p>
    {problem && <p role="alert">{problem}</p>}
    <div>
      <button type="submit" className="primary-button" disabled={busy || !origin}>
        {busy ? 'Wird geändert …' : 'Passwort zurücksetzen'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={onBack}>Zurück zur Anmeldung</button>
    </div>
  </form>;
}
