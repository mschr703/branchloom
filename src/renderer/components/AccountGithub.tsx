import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, GitBranch } from 'lucide-react';
import type { PersonalGithub, PersonalGithubResult } from '../../shared/account-github';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { githubText } from './account-github-language';
import { teamAccountText } from './team-account-language';
import './account-github.css';

type Status = { available: boolean; connection: PersonalGithub | null };
/** What the service has stored. Undefined while it loads, null after a failed request. */
export type GithubAccount = { status: Status | null | undefined; update: (status: Status) => void; reload: () => void };

export function useGithubAccount(accountId: string | undefined): GithubAccount {
  const [known, setKnown] = useState<{ accountId: string; status: Status | null }>();
  const turn = useRef(0);
  const reload = useCallback(() => {
    const current = ++turn.current;
    setKnown(old => old?.status ? old : undefined);
    if (!accountId || !window.studio.personalGithub) return;
    const settle = (status: Status | null) => { if (current === turn.current) setKnown({ accountId, status }); };
    void window.studio.personalGithub({ action: 'status', accountId }).then(result =>
      settle(result.action === 'status' ? { available: result.available, connection: result.connection } : null),
    () => settle(null));
  }, [accountId]);
  useEffect(() => { reload(); return () => { turn.current++; }; }, [reload]);
  const update = useCallback((status: Status) => {
    turn.current++;
    if (accountId) setKnown({ accountId, status });
  }, [accountId]);
  return { status: known && known.accountId === accountId ? known.status : undefined, update, reload };
}

type Attempt = Extract<PersonalGithubResult, { action: 'start' }>;
type Problem = 'denied' | 'expired' | 'taken' | 'limit' | 'session' | 'lost';

function problemOf(reason: unknown): Problem {
  const message = String(reason);
  return message.includes('CLOUD_GITHUB_TAKEN') ? 'taken' : message.includes('CLOUD_LIMIT') ? 'limit' :
    /CLOUD_(EXPIRED|CONFLICT)/.test(message) ? 'session' : 'lost';
}

/** The person confirms the account on GitHub. This view only shows the code and waits for the service. */
export function AccountGithub({ accountId, github, busy, invited }: {
  accountId: string; github: GithubAccount; busy: (pending: boolean) => void;
  /** An invitation asks for it, so the general introduction would only repeat that. */
  invited?: boolean;
}) {
  const language = useUiLanguage();
  const t = githubText(language);
  const account = teamAccountText[language];
  const { status, update, reload } = github;
  const [attempt, setAttempt] = useState<Attempt>();
  const [silent, setSilent] = useState(false);
  const [hint, setHint] = useState<'copied' | 'copyFailed' | 'openFailed'>();
  const [problem, setProblem] = useState<Problem>();
  const [leaving, setLeaving] = useState(false);
  const [writing, setWriting] = useState(false);
  const live = useRef(false);
  const pending = useRef(false);
  const section = useRef<HTMLElement>(null);
  const next = useRef('');

  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (pending.current) busy(false);
    };
  }, []);
  // The control that was used is gone after each step. Hand the focus to the one that follows.
  useLayoutEffect(() => {
    const target = next.current && section.current?.querySelector<HTMLElement>(next.current);
    if (target) { next.current = ''; target.focus(); }
  });

  useEffect(() => {
    if (!attempt) return;
    let open = true, asking = false;
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => { open = false; clearTimeout(timer); window.removeEventListener('focus', ask); };
    function end(result: PersonalGithub | Problem | 'elsewhere') {
      stop();
      setAttempt(undefined);
      if (typeof result === 'object') { update({ available: true, connection: result }); next.current = '.account-github-name'; }
      else if (result === 'elsewhere') { reload(); next.current = '.account-github-name'; }
      else { setProblem(result); next.current = '.account-github-connect'; }
    }
    async function ask() {
      if (asking) return;
      asking = true;
      clearTimeout(timer);
      let pause = attempt!.interval;
      try {
        const result = await window.studio.personalGithub({ action: 'check', accountId, attemptId: attempt!.attemptId });
        if (!open) return;
        if (result.action !== 'check') throw new Error('CLOUD_UNAVAILABLE');
        if (result.state === 'connected') return end(result.connection);
        if (result.state !== 'pending') return end(result.state);
        pause = result.retryAfter;
        setSilent(false);
      } catch (reason) {
        if (!open) return;
        if (String(reason).includes('CLOUD_GITHUB_CONNECTED')) return end('elsewhere');
        const issue = problemOf(reason);
        if (issue === 'taken' || issue === 'session') return end(issue);
        // Nothing is decided yet. The service keeps the attempt until its code expires.
        setSilent(true);
      } finally { asking = false; }
      if (Date.now() >= Date.parse(attempt!.expiresAt)) return end('expired');
      timer = setTimeout(() => void ask(), pause * 1000);
    }
    timer = setTimeout(() => void ask(), attempt.interval * 1000);
    window.addEventListener('focus', ask);
    return () => {
      if (!open) return;
      stop();
      // A later confirmation on GitHub must not connect anything after this view was left.
      void window.studio.personalGithub({ action: 'cancel', accountId, attemptId: attempt.attemptId })
        .catch(() => undefined).then(reload);
    };
  }, [attempt, accountId, update, reload]);

  async function write(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setWriting(true); setProblem(undefined); busy(true);
    try { await work(); }
    catch (reason) {
      if (!live.current) return;
      setLeaving(false);
      next.current = '.account-github-leave, .account-github-connect';
      if (!String(reason).includes('CLOUD_GITHUB_CONNECTED')) setProblem(problemOf(reason));
      reload();
    } finally {
      if (live.current) { pending.current = false; setWriting(false); busy(false); }
    }
  }
  const connect = () => write(async () => {
    const result = await window.studio.personalGithub({ action: 'start', accountId });
    if (!live.current) return;
    if (result.action !== 'start') throw new Error('CLOUD_UNAVAILABLE');
    next.current = '.account-github-open';
    setSilent(false); setHint(undefined); setAttempt(result);
  });
  const disconnect = (connection: PersonalGithub) => write(async () => {
    const result = await window.studio.personalGithub({ action: 'disconnect', accountId, githubId: connection.id });
    if (!live.current) return;
    if (result.action !== 'disconnect') throw new Error('CLOUD_UNAVAILABLE');
    next.current = '.account-github-connect';
    setLeaving(false);
    update({ available: result.available, connection: result.connection });
  });
  async function open(code: string) {
    setHint(undefined);
    const copied = await navigator.clipboard.writeText(code).then(() => true, () => false);
    const opened = await window.studio.openGithubVerification().then(() => true, () => false);
    if (live.current) setHint(!opened ? 'openFailed' : copied ? 'copied' : 'copyFailed');
  }

  const day = (value: string) => new Date(value).toLocaleDateString(languageLocale(language), { dateStyle: 'medium' });
  const around = (text: string, mark: string, value: string, iso: string) => {
    const [before, after] = text.split(mark);
    return <>{before}<time dateTime={iso}>{value}</time>{after}</>;
  };

  if (!attempt && status === undefined) return <p role="status">{t('loading')}</p>;
  const connection = status?.connection;
  return <section className="account-form account-github" aria-label={t('title')} ref={section}>
    {invited && <p>{t('invited')}</p>}
    {problem && <p role="alert">{problem === 'limit' ? account.securityLimit : problem === 'session' ? account.sessionExpired : t(problem)}</p>}
    {attempt ? <>
      <p>{t('enter')}</p>
      <output className="account-github-code" aria-label={t('code')}>{attempt.userCode}</output>
      <small>{around(t('until'), '{time}', new Date(attempt.expiresAt).toLocaleTimeString(languageLocale(language), { timeStyle: 'short' }),
        attempt.expiresAt)}</small>
      <div className="account-actions">
        <button type="button" className="primary-button account-github-open" onClick={() => void open(attempt.userCode)}>
          {t('open')}<ArrowUpRight size={16} aria-hidden /></button>
        <button type="button" className="text-button" onClick={() => { next.current = '.account-github-connect'; setAttempt(undefined); }}>
          {account.cancel}</button>
      </div>
      {hint && hint !== 'copied' && <p role="alert">{t(hint)}</p>}
      <p role="status">{hint === 'copied' && !silent && t('copied') + ' '}{t(silent ? 'offline' : 'waiting')}</p>
    </> : status === null ? <div className="account-line">
      <p role="alert">{t('unread')}</p>
      <button type="button" className="text-button" onClick={reload}>{t('again')}</button>
    </div> : connection ? <>
      <div className="account-line account-github-name" tabIndex={-1}>
        <GitBranch size={20} aria-hidden />
        <div className="account-primary"><strong><bdi>{connection.login}</bdi></strong>
          <small>{around(t('confirmed'), '{date}', day(connection.connectedAt), connection.connectedAt)}</small></div>
        {!leaving && <button type="button" className="text-button account-github-leave" disabled={writing}
          onClick={() => { next.current = '.account-github-stay'; setProblem(undefined); setLeaving(true); }}>{t('disconnect')}</button>}
      </div>
      {leaving && <div role="group" aria-label={t('disconnect')} className="account-github-confirm">
        <p>{t('consequences')}</p>
        {!status!.available && <p>{t('noReturn')}</p>}
        <div className="account-actions">
          <button type="button" className="secondary-button" disabled={writing} onClick={() => void disconnect(connection)}>{t('disconnect')}</button>
          <button type="button" className="text-button account-github-stay" disabled={writing}
            onClick={() => { next.current = '.account-github-leave'; setLeaving(false); }}>{account.cancel}</button>
        </div>
      </div>}
    </> : !status?.available ? <p>{t('unavailable')}</p> : <>
      {!invited && <p>{t('intro')}</p>}
      <p>{t('reads')}</p>
      <button type="button" className="primary-button account-github-connect" disabled={writing} onClick={() => void connect()}>
        {writing ? t('starting') : t('connect')}</button>
    </>}
  </section>;
}
