import { useUiLanguage } from '../ui-language';
import { teamAccessText } from './team-access-language';
import type { LanguagePreference } from '../language';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import './team-cloud-account.css';

const usernamePattern = /^[A-Za-z][A-Za-z0-9_-]{2,31}$/;

export function useCloudOrigin(active: boolean, scope?: 'distribution') {
  const [origin, setOrigin] = useState<string | null>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    void Promise.resolve().then(() => window.studio.cloudAccountOrigin?.(scope)).then((value) => {
      if (!live) return;
      const url = value ? new URL(value) : null;
      setOrigin(url?.protocol === 'https:' && url.origin === value ? url.origin : null);
    }).catch(() => { if (live) setOrigin(null); });
    return () => { live = false; };
  }, [active, scope]);
  return origin;
}

export function cloudAccountError(reason: unknown, signingIn: boolean, rejoin = false, language: LanguagePreference = 'de') {
  const t = teamAccessText[language];
  // Never render a raw IPC error. It may contain submitted values or internal server details.
  const message = reason instanceof Error ? reason.message : String(reason);
  const code = message.match(/\bCLOUD_[A-Z]+\b/)?.[0];
  const retryLogin = signingIn ? '' : ' ' + t.retryLogin;
  switch (code) {
    case 'CLOUD_UPDATE': return t.update;
    case 'CLOUD_INVALID': return rejoin ? t.rejoinError : signingIn ? t.loginFailed
      : t.invalid + retryLogin;
    case 'CLOUD_FULL': return t.full;
    case 'CLOUD_UNAVAILABLE': return t.offline + retryLogin;
    case 'CLOUD_LOCKED': return t.locked;
    case 'CLOUD_LIMIT': return t.limited;
    case 'CLOUD_ACTIVE': return t.stopAgent;
    case 'CLOUD_CONFLICT': return t.conflict;
    default: return signingIn ? t.loginUnavailable
      : t.accountUnknown + retryLogin;
  }
}

export function readCloudCredentials(form: HTMLFormElement, language: LanguagePreference = 'de'): { error: string } | { username: string; password: string } {
  const t = teamAccessText[language];
  const username = form.querySelector<HTMLInputElement>('input[name="username"]')!;
  const password = form.querySelector<HTMLInputElement>('input[name="password"]')!;
  if (!usernamePattern.test(username.value)) {
    username.focus();
    return { error: t.checkUsername + ' ' + t.usernameHint };
  }
  if (!password.value.trim() || [...password.value].length < 15 || [...password.value].length > 128) {
    password.focus();
    return { error: t.checkPassword + ' ' + t.passwordHint };
  }
  const confirmation = form.querySelector<HTMLInputElement>('input[name="confirmPassword"]');
  if (confirmation && confirmation.value !== password.value) {
    confirmation.focus();
    return { error: t.mismatch };
  }
  return { username: username.value, password: password.value };
}

export function TeamCloudAccountFields({ origin, signingIn, activation, rejoin, onRejoin, busy, problem, personal, children, submitLabel, known }: {
  /** The name of the last account on this device. Then only the password is missing. */ known?: string | null;
  children?: React.ReactNode;
  submitLabel?: string;
  personal?: string;
  activation?: boolean;
  rejoin: boolean;
  onRejoin: (value: boolean) => void;
  origin: string | null | undefined;
  signingIn: boolean;
  busy: boolean;
  problem: string | null;
}) {
  const t = teamAccessText[useUiLanguage()];
  const id = useId();
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const confirm = useRef<HTMLInputElement>(null);
  // Keep the password out of React state. Also clear detached inputs on a form or invitation change.
  useLayoutEffect(() => {
    const user = username.current;
    const secret = password.current;
    const second = confirm.current;
    if (known && signingIn && user && !user.value) user.value = known;
    (user?.value ? secret : user)?.focus();
    return () => {
      if (user) user.value = '';
      if (secret) secret.value = '';
      if (second) second.value = '';
    };
  }, [origin, signingIn]);

  if (origin === undefined) return <p className="team-workspace-muted" role="status">{t.checkingCloud}</p>;
  if (!origin) return <p className="team-workspace-code-error" role="alert">{t.cloudMissing}</p>;
  const disabled = busy || Boolean(problem);
  return <>
    <p className="team-workspace-code-destination">{t.accountAt} <strong>{origin}</strong></p>
    {problem && <p className="team-workspace-muted" role="status">{problem}</p>}
    {!signingIn && !activation && !personal && <label className="team-rejoin"><input type="checkbox" checked={rejoin}
      disabled={disabled} onChange={(event) => onRejoin(event.currentTarget.checked)} />{t.former}</label>}
    {rejoin && <small className="team-return-hint">{t.rejoinHint}</small>}
    <label>{t.username}<input ref={username} name="username" required autoComplete="username"
      minLength={3} maxLength={32} disabled={disabled} spellCheck={false} autoCapitalize="none"
      aria-label={t.username} aria-describedby={signingIn || rejoin ? undefined : id + '-user'} />
      {!signingIn && !rejoin && <small id={id + '-user'}>{t.usernameHint}</small>}
    </label>
    {personal && !signingIn && <label>{t.yourName}
      <input required disabled={disabled} name="displayName" autoComplete="nickname" maxLength={80} />
    </label>}
    <label>{t.password}<input ref={password} name="password" type="password" required
      autoComplete={signingIn || rejoin ? 'current-password' : 'new-password'} minLength={15} maxLength={256}
      disabled={disabled} aria-label={t.password} aria-describedby={signingIn || rejoin ? undefined : id + '-password'} />
      {!signingIn && !rejoin && <small id={id + '-password'}>{t.passwordHint}</small>}
    </label>
    {!signingIn && !rejoin && <label>{t.repeat}<input ref={confirm} name="confirmPassword"
      type="password" autoComplete="new-password" maxLength={256} required disabled={disabled} /></label>}
    {children}
    <button type="submit" className="primary-button" disabled={disabled}>
      {busy ? t.connecting : submitLabel ? submitLabel : signingIn ? t.login : rejoin ? t.rejoin : activation ? t.activate : personal ?? t.register}
    </button>
  </>;
}
