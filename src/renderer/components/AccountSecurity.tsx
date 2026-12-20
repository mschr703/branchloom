import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, KeyRound, Laptop, RefreshCw } from 'lucide-react';
import type { CloudSession } from '../../shared/cloud-account';
import { validAccountPassword } from '../../shared/account-security';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { teamAccountText } from './team-account-language';
import { AccountMfa, FactorField } from './AccountMfa';
import { factorText } from './factor-language';
import { validTotp } from '../../shared/account-security';
import './account-security.css';

type Props = { accountId: string; busy: (pending: boolean) => void };
type Copy = typeof teamAccountText.de;
type Feedback = keyof Copy;

// Never show raw transport errors or server response text in the account dialog.
function problem(reason: unknown): Feedback {
  switch (String(reason instanceof Error ? reason.message : reason).match(/\bCLOUD_[A-Z_]+\b/)?.[0]) {
    case 'CLOUD_EXPIRED': return 'sessionExpired';
    case 'CLOUD_CONFLICT': case 'CLOUD_LOCKED': return 'accessChanged';
    case 'CLOUD_PASSWORD': return 'currentIncorrect';
    case 'CLOUD_DEVICE': return 'missingSession';
    case 'CLOUD_LIMIT': return 'securityLimit';
    case 'CLOUD_UPDATE': return 'sessionUpdate';
    default: return 'requestUnknown';
  }
}

export function AccountSecurity(props: Props) {
  // A new identity gets fresh DOM inputs, confirmations and session handles before any effects run.
  return <SecurityPanel key={props.accountId} {...props} />;
}

function SecurityPanel({ accountId, busy }: Props) {
  const language = useUiLanguage();
  const t = teamAccountText[language];
  const [sessions, setSessions] = useState<CloudSession[]>([]);
  const [reading, setReading] = useState(true);
  const [writing, setWriting] = useState(false);
  const [password, setPassword] = useState(false);
  const [protectedLogin, setProtectedLogin] = useState(false);
  const [factorOpen, setFactorOpen] = useState(false);
  const [factorProblem, setFactorProblem] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<Feedback>();
  const [notice, setNotice] = useState<Feedback>();
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const current = useRef<HTMLInputElement>(null), next = useRef<HTMLInputElement>(null), repeat = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<'password' | 'sessions' | undefined>(undefined);
  const returnSession = useRef<string>('');
  const pending = reading || writing || factorOpen;

  async function load() {
    const request = ++epoch.current;
    setReading(true); setError(undefined); setConfirm(''); setSessions([]);
    try {
      const result = await window.studio.personalDeviceSessions(accountId);
      if (request === epoch.current) setSessions(result);
    } catch (reason) {
      if (request === epoch.current) setError(problem(reason));
    } finally {
      if (request === epoch.current) setReading(false);
    }
  }

  useEffect(() => {
    void load();
    return () => {
      epoch.current++;
      if (inFlight.current) { inFlight.current = false; busy(false); }
    };
  }, [accountId]);

  useEffect(() => {
    if (pending) return;
    if (password) { current.current?.focus(); return; }
    if (returnTo.current === 'password' && change.current) change.current.focus();
    else if (returnTo.current) refresh.current?.focus();
    returnTo.current = undefined;
  }, [pending, password]);

  async function update(action: () => Promise<void>, success: 'personalChanged' | 'ended') {
    if (inFlight.current || pending || !sessions.length) return;
    const request = ++epoch.current;
    inFlight.current = true;
    busy(true); setWriting(true); setError(undefined); setNotice(undefined);
    try {
      await action();
      if (request !== epoch.current) return;
      setNotice(success); setPassword(false); setConfirm('');
      returnTo.current = success === 'personalChanged' ? 'password' : 'sessions';
      void load();
    } catch (reason) {
      if (request !== epoch.current) return;
      if (/\bCLOUD_(?:MFA|FACTOR)\b/.test(String(reason))) {
        setProtectedLogin(true); setFactorProblem(true); return;
      }
      const feedback = problem(reason);
      setError(feedback); setConfirm('');
      if (feedback !== 'currentIncorrect' && feedback !== 'securityLimit') {
        setSessions([]); setPassword(false); returnTo.current = 'sessions';
      }
    } finally {
      if (inFlight.current) {
        inFlight.current = false;
        busy(false); setWriting(false);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || inFlight.current || !password) return;
    const currentPassword = current.current!.value;
    const newPassword = next.current!.value;
    if (!validAccountPassword(currentPassword)) {
      setError('enterCurrent'); current.current?.focus(); return;
    }
    if (!validAccountPassword(newPassword) || currentPassword === newPassword) {
      setError('choosePassword'); next.current?.focus(); return;
    }
    if (repeat.current?.value !== newPassword) {
      setError('mismatch'); repeat.current?.focus(); return;
    }
    const code = event.currentTarget.querySelector<HTMLInputElement>('[name="totp"]');
    const totp = code?.value;
    if (protectedLogin && !validTotp(totp)) { setFactorProblem(true); code?.focus(); return; }
    setFactorProblem(false);
    event.currentTarget.reset();
    void update(() => window.studio.changePersonalPassword({
      accountId, currentPassword, newPassword, ...(totp ? { totp } : {}),
    }), 'personalChanged');
  }

  function revoke(sessionId: string) {
    if (confirm !== sessionId || !sessions.some(row => row.id === sessionId && !row.current)) return;
    void update(() => window.studio.revokePersonalSession({ accountId, sessionId }), 'ended');
  }

  const formatter = new Intl.DateTimeFormat(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' });
  const when = (value: string) => <time dateTime={value}>{formatter.format(new Date(value))}</time>;

  return <section className="personal-security" aria-label={t.security}>
    {error && <p role="alert">{t[error]}</p>}
    {notice && <p role="status">{t[notice]}</p>}
    {password ? <form className="account-form" method="post" noValidate onSubmit={submit}>
      <label>{t.currentPassword}<input name="currentPassword" ref={current} type="password" autoComplete="current-password"
        required disabled={pending} maxLength={256} /></label>
      <label>{t.newPassword}<input name="newPassword" ref={next} type="password" autoComplete="new-password"
        required disabled={pending} maxLength={256} aria-describedby="personal-password-length" />
        <small id="personal-password-length">{t.passwordLength}</small></label>
      <label>{t.repeatNew}<input name="repeatPassword" ref={repeat} type="password" autoComplete="new-password"
        required disabled={pending} maxLength={256} /></label>
      {protectedLogin && <FactorField disabled={pending} />}
      {factorProblem && <p role="alert">{factorText(language)('fresh')}</p>}
      <p id="personal-password-warning">{t.personalWarning}</p>
      <div className="account-actions">
        <button type="submit" className="primary-button" disabled={pending} aria-describedby="personal-password-warning">
          {writing ? t.saving : t.changePassword}</button>
        <button type="button" className="text-button" disabled={pending} onClick={() => {
          returnTo.current = 'password'; setPassword(false); setError(undefined);
        }}>{t.cancel}</button>
      </div>
    </form> : <>
      <AccountMfa accountId={accountId} disabled={reading || writing || !sessions.length} busy={busy}
        onExpanded={setFactorOpen} onEnabled={setProtectedLogin} onChange={() => { setNotice(undefined); void load(); }} />
      {sessions.length > 0 && <button className="account-project" type="button" ref={change} disabled={pending}
        onClick={() => { setError(undefined); setNotice(undefined); setConfirm(''); setFactorProblem(false); setPassword(true); }}>
        <KeyRound size={16} aria-hidden />{t.changePassword}<ChevronRight size={16} aria-hidden />
      </button>}
      <div className="account-line">
        <h3 id="personal-session-title">{t.sessions}</h3>
        <button type="button" className="icon-button" disabled={pending} ref={refresh}
          aria-label={t.refreshSessions} title={t.refreshSessions} onClick={() => {
            returnTo.current = 'sessions'; setNotice(undefined); void load();
          }}><RefreshCw size={16} aria-hidden /></button>
      </div>
      {reading && <p role="status">{t.loadingSessions}</p>}
      {sessions.length > 0 && <>
        <ul aria-labelledby="personal-session-title" aria-busy={pending}>
          {sessions.map((item, index) => <li key={item.id}>
            <Laptop size={18} aria-hidden />
            <div className="account-primary">
              <strong>{item.current ? t.current : item.createdAt ? <>{t.since} {when(item.createdAt)}</> : t.other}</strong>
              <small>{item.current ? <>{t.until} {when(item.expiresAt)}</> : <>{t.lastUsed} {when(item.lastUsedAt)}</>}</small>
              {!item.current && <small id={'personal-handle-' + index}>{t.session} <bdi>{item.id.slice(0, 8)}</bdi></small>}
            </div>
            {!item.current && (confirm !== item.id
              ? <button type="button" className="text-button" disabled={pending} aria-describedby={'personal-handle-' + index}
                ref={button => { if (button && returnSession.current === item.id) { returnSession.current = ''; button.focus(); } }}
                onClick={() => { setError(undefined); setNotice(undefined); setConfirm(item.id); }}>{t.signOut}</button>
              : <div className="personal-session-confirm" role="group" aria-labelledby={'personal-handle-' + index}>
                <p id="personal-session-warning">{t.confirmEnd}</p>
                <div className="account-actions">
                  <button type="button" className="text-button" autoFocus disabled={pending}
                    onClick={() => { returnSession.current = item.id; setConfirm(''); }}>{t.cancel}</button>
                  <button type="button" className="secondary-button" disabled={pending} aria-describedby="personal-session-warning"
                    onClick={() => revoke(item.id)}>{writing ? t.saving : t.endSession}</button>
                </div>
              </div>)}
          </li>)}
        </ul>
        <p>{t.idle}</p>
      </>}
    </>}
  </section>;
}
