import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';

const displayTime = 120_000;

interface Props {
  displayName: string;
  busy: boolean;
  issue: (currentPassword: string) => Promise<string | null>;
  onBack: () => void;
}

export function TeamRecoveryCode({ displayName, busy, issue, onBack }: Props) {
  const password = useRef<HTMLInputElement>(null);
  const output = useRef<HTMLTextAreaElement>(null);
  const reveal = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const code = useRef<string | null>(null);
  const deadline = useRef(0);
  const [stage, setStage] = useState<'request' | 'hidden' | 'visible' | 'timeout'>('request');
  const issued = stage === 'hidden' || stage === 'visible';

  // Keep the secret out of React state, serialized DOM and the clipboard. Only
  // an explicit reveal fills the live field, which is also scrubbed on detach.
  useLayoutEffect(() => {
    const input = password.current;
    const field = output.current;
    if (input && !busy) input.focus();
    if (stage === 'hidden') reveal.current?.focus();
    if (field && stage === 'visible' && code.current && Date.now() < deadline.current) {
      field.value = code.current;
      field.focus();
    }
    return () => {
      if (field) field.value = '';
      if (input) input.value = '';
    };
  }, [stage, busy]);

  useLayoutEffect(() => {
    if (!issued) return;
    const hide = () => {
      if (output.current) output.current.value = '';
      if (code.current) setStage('hidden');
    };
    const expire = () => {
      code.current = null;
      if (output.current) output.current.value = '';
      setStage('timeout');
    };
    const check = () => {
      if (Date.now() >= deadline.current) expire();
      else if (document.hidden) hide();
    };
    const timer = setTimeout(expire, Math.max(0, deadline.current - Date.now()));
    window.addEventListener('blur', hide);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      code.current = null;
      clearTimeout(timer);
      window.removeEventListener('blur', hide);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [issued]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = password.current;
    if (!input || busy || pending.current || issued) return;
    const currentPassword = input.value;
    input.value = '';
    pending.current = true;
    try {
      const result = await issue(currentPassword);
      if (!result || password.current !== input) return;
      code.current = result;
      deadline.current = Date.now() + displayTime;
      setStage('hidden');
    } finally { pending.current = false; }
  }

  if (!issued) return <form className="team-password-form" onSubmit={event => void submit(event)} method="post">
    {stage === 'timeout' && <p role="status">Die Anzeige ist beendet. Falls du den Code nicht gesichert hast, erstelle einen neuen.</p>}
    <p>Mit dem Notfallcode kannst du dein Passwort einmal zurücksetzen. Bewahre ihn offline an einem sicheren Ort auf.</p>
    <p>Ein neuer Code ersetzt den bisherigen sofort. Auch eine Passwortänderung oder ein erneuter Teambeitritt macht den bisherigen Code ungültig.</p>
    <input type="hidden" name="username" value={displayName} autoComplete="username" />
    <label>Aktuelles Passwort<input name="currentPassword" type="password" autoComplete="current-password"
      ref={password} maxLength={256} required disabled={busy} /></label>
    <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Erstellt…' : 'Notfallcode erstellen'}</button>
  </form>;

  return <section className="team-password-form team-recovery-code">
    <p role="status">Notfallcode erstellt. Du kannst ihn hier zwei Minuten lang anzeigen. Beim Verlassen dieser Ansicht verschwindet er.</p>
    <p>Wer deinen Benutzernamen und den Code kennt, kann dein Passwort zurücksetzen. Sichere den Code offline und gib ihn nicht weiter.</p>
    {stage === 'visible' && <label>Dein Notfallcode<textarea ref={output} readOnly rows={2}
      dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="none" translate="no" /></label>}
    <button className="secondary-button" ref={reveal} type="button" onClick={() => {
      if (Date.now() >= deadline.current) setStage('timeout');
      else setStage(stage === 'visible' ? 'hidden' : 'visible');
    }}>{stage === 'visible' ? <><EyeOff size={16} aria-hidden="true" />Code ausblenden</>
        : <><Eye size={16} aria-hidden="true" />Code anzeigen</>}</button>
    <button className="primary-button" type="button" onClick={onBack}>Fertig</button>
  </section>;
}
