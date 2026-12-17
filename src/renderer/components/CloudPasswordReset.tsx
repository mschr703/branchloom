import { useUiLanguage } from '../ui-language';
import { teamAccessText } from './team-access-language';
import type { LanguagePreference } from '../language';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useCloudOrigin } from './TeamCloudAccount';
import './cloud-password-reset.css';

interface Props {
  username?: string;
  onBusy: (busy: boolean) => void;
  onDone: () => void;
  onBack: () => void;
}
const failMessage = (reason: unknown, language: LanguagePreference) => {
  const t = teamAccessText[language];
  const code = String(reason).match(/\bCLOUD_[A-Z]+\b/)?.[0];
  switch (code) {
    case 'CLOUD_INVALID': return t.invalidRecovery;
    case 'CLOUD_CONFLICT': return t.accountBusy;
    case 'CLOUD_LIMIT': return t.tryLater;
    case 'CLOUD_ACTIVE': return t.stopAgent;
    case 'CLOUD_LOCKED': return t.teamInactive;
    case 'CLOUD_UPDATE': return t.recoveryUnavailable;
    default: return t.resetUnknown;
  }
};

/** Single-use recovery is never a sign-in. No password, recovery code or login session in React state. */
export function CloudPasswordReset({ username, onBusy, onDone, onBack }: Props) {
  const language = useUiLanguage();
  const t = teamAccessText[language];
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
      setProblem(t.checkUsername); member.current?.focus(); return;
    }
    if (!/^BLS1\.[a-zA-Z0-9_-]{43}$/.test(proof)) {
      setProblem(t.recoveryHint);
      code.current?.focus(); return;
    }
    if (!password.trim() || [...password].length < 15 || [...password].length > 128 || password === proof) {
      setProblem(t.choosePassword); first.current?.focus(); return;
    }
    if (password !== repeat.current?.value) {
      setProblem(t.mismatch); repeat.current?.focus(); return;
    }
    const key = ++generation.current;
    setBusy(true); onBusy(true); setProblem('');
    event.currentTarget.querySelectorAll('input[type=password]').forEach(field => { (field as HTMLInputElement).value = ''; });
    try {
      await window.studio.recoverCloudPassword({ username: name, code: proof, newPassword: password });
      if (key === generation.current) onDone();
    } catch (reason) {
      if (key === generation.current) setProblem(failMessage(reason, language));
    } finally {
      if (key === generation.current) { setBusy(false); onBusy(false); }
    }
  }

  return <form className="cloud-password-reset" method="post" noValidate onSubmit={event => void submit(event)}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy) onBack(); } }}>
    <h3>{t.resetByCode}</h3>
    {origin ? <p>{username && <><strong>{username}</strong> · </>}{origin}</p>
      : <p role="status">{origin === null ? t.noServer : t.checking}</p>}
    <p>{t.whereToFind}</p>
    {!username && <label>{t.username}<input ref={member} name="username" autoComplete="username"
      maxLength={32} spellCheck={false} autoCapitalize="none" disabled={busy} /></label>}
    <label>{t.recoveryCode}<input ref={code} type="password" name="recoveryCode" autoComplete="off"
      maxLength={64} spellCheck={false} autoCapitalize="none" disabled={busy} /></label>
    <label>{t.newPassword}<input ref={first} type="password" name="newPassword" autoComplete="new-password" disabled={busy} />
      <small>{t.passwordLength}</small></label>
    <label>{t.repeatNew}<input ref={repeat} type="password" name="confirmation" autoComplete="new-password" disabled={busy} /></label>
    <p>{t.resetWarning}</p>
    {problem && <p role="alert">{problem}</p>}
    <div>
      <button type="submit" className="primary-button" disabled={busy || !origin}>
        {busy ? t.resetting : t.reset}</button>
      <button type="button" className="text-button" disabled={busy} onClick={onBack}>{t.backLogin}</button>
    </div>
  </form>;
}
