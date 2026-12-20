import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { validAccountPassword, validTotp } from '../../shared/account-security';
import { useUiLanguage } from '../ui-language';
import { factorText } from './factor-language';
import { teamAccountText } from './team-account-language';

export function FactorField({ disabled, focus }: { disabled: boolean; focus?: boolean }) {
  const f = factorText(useUiLanguage());
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = field.current!;
    if (focus) input.focus();
    return () => { input.value = ''; };
  }, [focus]);
  return <label>{f('code')}<input name="totp" ref={field} inputMode="numeric" autoComplete="one-time-code"
    disabled={disabled} required maxLength={6} pattern="[0-9]{6}" spellCheck={false} />
    <small>{f('fresh')}</small></label>;
}

type Stage = 'closed' | 'setup' | 'confirm' | 'disable' | 'backup';
type Props = {
  accountId: string; disabled: boolean; busy: (pending: boolean) => void;
  onExpanded: (value: boolean) => void; onEnabled: (value: boolean) => void; onChange: () => void;
};

export function AccountMfa({ accountId, disabled, busy, onExpanded, onEnabled, onChange }: Props) {
  const language = useUiLanguage();
  const t = teamAccountText[language];
  const f = factorText(language);
  const [stage, setStage] = useState<Stage>('closed');
  useLayoutEffect(() => { onExpanded(stage !== 'closed'); }, [stage]);
  const [enabled, setEnabled] = useState<boolean>();
  const [available, setAvailable] = useState(false);
  const [error, setError] = useState('');
  const [writing, setWriting] = useState(false);
  const pending = useRef(false);
  const alive = useRef(false);
  const password = useRef<HTMLInputElement>(null);
  const display = useRef<HTMLInputElement>(null);
  const value = useRef('');
  const expires = useRef(0);

  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      value.current = '';
      if (pending.current) busy(false);
    };
  }, []);
  useEffect(() => {
    let live = true;
    if (!window.studio.personalMfa) return;
    void window.studio.personalMfa({ action: 'status', accountId }).then(status => {
      if (!live || status.action !== 'status') return;
      setEnabled(status.enabled); onEnabled(status.enabled); setAvailable(status.setupAvailable);
    }).catch(reason => {
      if (live && !String(reason).includes('CLOUD_UPDATE')) setError(t.requestUnknown);
    });
    return () => { live = false; };
  }, [accountId]);

  useLayoutEffect(() => {
    const field = display.current;
    const secret = password.current;
    if (field) { field.value = value.current; field.focus(); field.select(); }
    else secret?.focus();
    return () => {
      if (field) field.value = '';
      if (secret && !alive.current) secret.value = '';
    };
  }, [stage]);

  function close() {
    if (pending.current) return;
    if (password.current) password.current.value = '';
    value.current = '';
    setStage('closed'); setError('');
  }
  useEffect(() => {
    if (stage !== 'confirm' || writing) return;
    const timeout = setTimeout(() => {
      if (!pending.current) { close(); setError(f('timeout')); }
    }, Math.max(0, expires.current - Date.now()));
    return () => clearTimeout(timeout);
  }, [stage, writing]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || disabled || stage === 'closed' || stage === 'backup') return;
    const currentPassword = password.current!.value;
    if (!validAccountPassword(currentPassword)) { setError(t.enterCurrent); password.current?.focus(); return; }
    const field = event.currentTarget.querySelector<HTMLInputElement>('[name="totp"]');
    const totp = field?.value ?? '';
    if (stage !== 'setup' && !validTotp(totp)) { setError(f('fresh')); field?.focus(); return; }
    if (field) field.value = '';
    setError(''); pending.current = true; setWriting(true); busy(true);
    try {
      const result = await window.studio.personalMfa(stage === 'setup'
        ? { action: stage, accountId, currentPassword }
        : { action: stage, accountId, currentPassword, totp });
      if (!alive.current) return;
      if (result.action !== stage) throw new Error('CLOUD_UNAVAILABLE');
      if (result.action === 'setup') {
        value.current = result.secret; expires.current = Date.parse(result.expiresAt);
        setStage('confirm');
      } else {
        password.current!.value = '';
        const enabled = result.action === 'confirm';
        setEnabled(enabled); onEnabled(enabled);
        value.current = result.action === 'confirm' ? result.backupCode : '';
        setStage(enabled ? 'backup' : 'closed'); onChange();
      }
    } catch (reason) {
      if (!alive.current) return;
      const code = String(reason);
      if (password.current) password.current.value = '';
      setError(code.includes('CLOUD_LIMIT') ? t.securityLimit : code.includes('CLOUD_PASSWORD') ? t.currentIncorrect
        : code.includes('CLOUD_FACTOR') ? f('fresh') : t.requestUnknown);
    } finally {
      if (alive.current) { pending.current = false; setWriting(false); busy(false); }
    }
  }

  if (enabled === undefined || (!enabled && !available)) return error ? <p role="alert">{error}</p> : null;
  const lock = disabled || writing;
  const keyField = (label: string) => <label>{label}<input ref={display} readOnly autoComplete="off"
    className="personal-one-time" onFocus={e => e.currentTarget.select()} spellCheck={false} /></label>;
  return <section className="personal-factor" aria-label={f('title')}>
    {stage === 'closed' ? <button className="account-project" type="button" disabled={lock}
      onClick={() => { setError(''); setStage(enabled ? 'disable' : 'setup'); }}>
      <ShieldCheck size={16} aria-hidden />{f('title')}<small>{enabled ? f('active') : f('start')}</small>
      <ChevronRight size={16} aria-hidden />
    </button> : stage === 'backup' ? <div className="account-form">
      <strong>{f('save')}</strong>{keyField(f('backup'))}
      <button type="button" className="primary-button" onClick={close}>{f('saved')}</button>
    </div> : <form className="account-form" method="post" noValidate onSubmit={submit}>
      <strong>{f('title')}</strong>
      <label>{t.currentPassword}<input type="password" ref={password} name="currentPassword" required
        autoComplete="current-password" disabled={lock} maxLength={256} /></label>
      {stage === 'confirm' && keyField(f('key'))}
      {stage !== 'setup' && <FactorField disabled={lock} />}
      <small>{f('sessions')}</small>
      <div className="account-actions">
        <button type="submit" className="primary-button" disabled={lock}>{writing ? t.saving :
          stage === 'confirm' ? f('enable') : stage === 'setup' ? f('start') : f('remove')}</button>
        <button type="button" className="text-button" disabled={lock} onClick={close}>{t.cancel}</button>
      </div>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
