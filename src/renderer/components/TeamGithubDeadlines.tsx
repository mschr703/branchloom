import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, ShieldCheck } from 'lucide-react';
import { githubDeadlineDays, type GithubDeadlineChange, type GithubDeadlineDays, type GithubDeadlineMember } from '../../shared/team-github-deadline';
import { languageLocale } from '../language';
import { teamFailure } from '../team-failure';
import { useUiLanguage } from '../ui-language';
import { githubDeadlineText } from './github-deadline-language';
import { teamRoleName } from './team-access-language';
import './github-deadline.css';

interface Props { workspaceId: string; expectedMemberId: string; onChanged: () => void }

/** For the owner: members from before the GitHub condition get a date instead of a sudden lock. */
export function TeamGithubDeadlines(props: Props) {
  return <Deadlines key={props.workspaceId + ' ' + props.expectedMemberId} {...props} />;
}

function Deadlines({ workspaceId, expectedMemberId, onChanged }: Props) {
  const language = useUiLanguage();
  const t = githubDeadlineText(language);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<GithubDeadlineMember[] | null>(null);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [days, setDays] = useState<GithubDeadlineDays>(14);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const mounted = useRef(true);
  const load = () => window.studio.teamGithubDeadlines({ workspaceId, expectedMemberId });

  async function refresh() {
    setBusy(true); setError(''); setDone('');
    try {
      const next = await load();
      if (mounted.current) setRows(next);
    } catch (reason) {
      if (mounted.current) setError(t('unread') + ' ' + teamFailure(reason, language));
    } finally { if (mounted.current) setBusy(false); }
  }
  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; };
  }, []);

  const movable = rows?.filter(row => row.state !== 'required') ?? [];
  // Nothing left to convert. An error stays visible, because the list is unknown then.
  if (!movable.length && !error) return null;
  const now = Date.now();
  const required = rows?.filter(row => row.state === 'required') ?? [];
  const waiting = movable.filter(row => row.state === 'open');
  const paused = movable.filter(row => row.dueAt && Date.parse(row.dueAt) <= now && !row.github);
  const running = movable.length - waiting.length - paused.length;
  const selected = movable.filter(row => chosen ? chosen.includes(row.memberId) : row.state === 'open');
  const dueAt = now + days * 86_400_000;
  const later = selected.filter(row => row.dueAt && Date.parse(row.dueAt) >= dueAt);
  const day = (value: string | number) => new Date(value).toLocaleDateString(languageLocale(language), { dateStyle: 'medium' });
  const moment = (value: string | number) => new Date(value).toLocaleString(languageLocale(language), { dateStyle: 'long', timeStyle: 'short' });
  const names = (list: GithubDeadlineMember[]) => new Intl.ListFormat(languageLocale(language)).format(list.map(row => row.displayName));

  async function apply(action: GithubDeadlineChange['action']) {
    const members = selected.map(row => ({ memberId: row.memberId, expectedDueAt: row.dueAt ?? null }));
    setBusy(true); setError(''); setDone('');
    try {
      const next = await window.studio.teamGithubDeadlines({ workspaceId, expectedMemberId,
        change: action === 'set' ? { action, days, members } : { action, members } });
      if (!mounted.current) return;
      const saved = next.find(row => row.memberId === members[0]?.memberId)?.dueAt;
      setRows(next); setChosen(null);
      setDone(action === 'set' && saved ? t('saved', { date: moment(saved) }) : action === 'lift' ? t('lifted') : '');
      onChanged();
    } catch (reason) {
      // The answer may have been lost after the change was saved. Show what applies now.
      const current = await load().catch(() => null);
      if (!mounted.current) return;
      if (current) { setRows(current); setChosen(null); onChanged(); }
      setError(teamFailure(reason, language));
    } finally { if (mounted.current) setBusy(false); }
  }

  function status(row: GithubDeadlineMember): string {
    const account = row.github ? t('account', { login: '@' + row.github.login }) : t('noAccount');
    if (!row.dueAt) return account;
    if (Date.parse(row.dueAt) <= now)
      return row.github ? `${account} · ${t('passed', { date: day(row.dueAt) })}` : t('pausedSince', { date: day(row.dueAt) });
    return `${t('dueOn', { date: day(row.dueAt) })} · ${row.github ? account
      : row.seenAt ? t('seen', { date: day(row.seenAt) }) : t('unseen')}`;
  }

  return <section className="github-deadlines" aria-label={t('title')}>
    <div className="github-deadlines-head">
      <button type="button" className="github-deadlines-title" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <ShieldCheck aria-hidden size={17} /><span>{t('title')}
        {rows && <small>{[waiting.length && t('without', { count: waiting.length }),
          running > 0 && t('running', { count: running }), paused.length && t('paused', { count: paused.length })].filter(Boolean).join(' · ')}</small>}</span>
        {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}</button>
      {open && <button type="button" className="icon-button" disabled={busy} title={t('refresh')} aria-label={t('refresh')}
        onClick={() => void refresh()}><RefreshCw size={15} aria-hidden /></button>}
    </div>
    <div id={id} className="github-deadlines-content" hidden={!open}>
      {rows && <>
        <p>{t('intro')}</p>
        <ul>{movable.map(row => <li key={row.memberId}><label>
          <input type="checkbox" checked={selected.includes(row)} disabled={busy} onChange={() => {
            const ids = selected.map(item => item.memberId);
            setChosen(ids.includes(row.memberId) ? ids.filter(item => item !== row.memberId) : [...ids, row.memberId]);
            setDone('');
          }} />
          <span><strong>{row.displayName}</strong> <small>{teamRoleName(language, row)}</small></span>
          <small className="github-deadlines-state">{status(row)}</small>
        </label></li>)}</ul>
        {required.length > 0 && <p><small>{t('already', { names: names(required) })}</small></p>}
        <fieldset disabled={busy}>
          <legend>{t('period')}</legend>
          {githubDeadlineDays.map(count => <label key={count}><input type="radio" name={id + 'days'} checked={days === count}
            onChange={() => { setDays(count); setDone(''); }} />{t('days', { count })}</label>)}
        </fieldset>
        <p><strong>{t('date', { date: moment(dueAt) })}</strong><br />{t('effect')}</p>
        <p><small>{t('older')}</small></p>
        {later.length > 0 && <p role="status">{t('later', { names: names(later) })}</p>}
        <div className="github-deadlines-actions">
          <button type="button" className="primary-button" disabled={busy || !selected.length || later.length > 0}
            onClick={() => void apply('set')}>{t('set')}{selected.length > 0 && ' · ' + selected.length}</button>
          {selected.length > 0 && selected.every(row => row.state === 'deadline') &&
            <button type="button" className="text-button" disabled={busy} onClick={() => void apply('lift')}>{t('lift')}</button>}
          {busy && <small role="status">{t('saving')}</small>}
          {done && <small role="status">{done}</small>}
        </div>
      </>}
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
  </section>;
}
