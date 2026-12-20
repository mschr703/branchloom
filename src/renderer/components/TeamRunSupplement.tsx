import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type SupplementAction, type SupplementReport, type SupplementScope, type SupplementLink } from '../../shared/team-run-supplement';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { supplementLabels } from './team-run-supplement-language';
import './team-run-supplement.css';

type Props = Omit<SupplementScope, 'runId'> & {
  link?: SupplementLink;
  offline?: boolean;
  onChanged?: () => void;
  onEditing?: (editing: boolean) => void;
  historyRunId?: string;
  historyRead?: number;
  title?: string;
};

export function TeamRunSupplement(props: Props) {
  const { workspaceId, projectId, expectedMemberId, cardId, link } = props;
  const runId = props.historyRunId ?? link?.runId;
  if (!runId || link?.state === 'available' || props.offline || typeof window.studio.teamRunSupplement !== 'function') return null;
  const scope = { workspaceId, projectId, expectedMemberId, cardId, runId };
  return <Report key={JSON.stringify(scope)} scope={scope} hint={link?.state ?? 'history'} {...props} />;
}

/** Board hints only identify the source. Reading it never records a worker fetch. */
function Report({ scope, hint, onChanged, onEditing, historyRunId: historical, historyRead, title }: Props & { scope: SupplementScope; hint: string }) {
  const language = useUiLanguage();
  const t = supplementLabels(language);
  const [view, setView] = useState<SupplementReport>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const writing = useRef(false);
  const historyPending = useRef(false);
  const editing = busy || (!!view?.evidence && !!note);
  useLayoutEffect(() => {
    onEditing?.(editing);
    return () => onEditing?.(false);
  }, [editing, onEditing]);
  async function send(input: SupplementAction) {
    if (writing.current) return;
    const commit = input.action !== 'status';
    if (historical && historyPending.current) return;
    if (historical) historyPending.current = true;
    const id = ++generation.current;
    if (commit) { writing.current = true; setBusy(true); }
    setFailed(false);
    try {
      const current = await window.studio.teamRunSupplement(input);
      if (id !== generation.current) return;
      if (!Object.entries(scope).every(([key, value]) => current[key as keyof SupplementScope] === value)
        || (input.action !== 'status' && current.requestId !== input.requestId)) throw Error();
      setView({ ...current });
      if (commit) { setNote(''); onChanged?.(); }
    } catch {
      if (id === generation.current) { setFailed(true); setView(undefined); }
    } finally {
      if (historical && id === generation.current) historyPending.current = false;
      if (commit) { writing.current = false; if (id === generation.current) setBusy(false); }
    }
  }
  const load = () => void send({ ...scope, action: 'status' });
  useEffect(() => {
    const visible = () => {
      if (historical) {
        ++generation.current;
        historyPending.current = false;
        setView(undefined);
      }
      if (!document.hidden) load();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      ++generation.current;
      historyPending.current = false;
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  // The card events are readable by a broader audience than this private receipt.
  useEffect(() => {
    if (!historical || (!document.hidden && !failed)) load();
  }, [hint, historyRead]);
  useEffect(() => {
    if (!historical || !view) return;
    const expiry = setTimeout(() => {
      ++generation.current;
      historyPending.current = false;
      setFailed(true);
      setView(undefined);
    }, 10_000);
    return () => clearTimeout(expiry);
  }, [historical, view]);

  if (!view && (!failed || historical)) return null;
  if (!view) return <p role="alert">{t('unavailable')} <button type="button" className="text-button" onClick={load}>{t('reload')}</button></p>;
  const date = (value: string) => <time dateTime={value}>{new Date(value).toLocaleString(languageLocale(language),
    { dateStyle: 'short', timeStyle: 'medium' })}</time>;
  const action = { ...scope, requestId: view.requestId, confirmed: true as const };
  const review = (accepted: boolean) => {
    if (view.evidence && note.trim()) void send({ ...action, action: 'review', accepted, note: note.trim(), evidence: view.evidence });
  };
  return <section className="team-run-supplement" aria-label={t('title')}>
    <header><strong>{t('title')}{title && <> · <bdi>{title}</bdi></>}</strong>
      <button className="text-button" type="button" disabled={busy} onClick={load}>{t('reload')}</button>
    </header>
    <p role="status">{t(view.state)}</p>
    <p><bdi>{view.text}</bdi></p>
    <small>{t('source')} #{view.requestId.slice(0, 8)} · {t('run')} #{scope.runId.slice(0, 8)} · {date(view.createdAt)}</small>
    {view.releasedAt && <small>{t('granted')} · {date(view.releasedAt)}</small>}
    {view.fetchedAt ? <small>{t('read')} · {date(view.fetchedAt)}</small> : <small>{t('waiting')}</small>}
    {view.closedAt && <small>{t(view.state)} · {date(view.closedAt)}</small>}
    {view.reply && <p><strong>{t(view.reply.outcome)}</strong> · {date(view.reply.at)}<br /><bdi>{view.reply.text}</bdi></p>}
    {view.review ? <p>{t(view.review.accepted ? 'approved' : 'rework')} · {date(view.review.at)}<br /><bdi>{view.review.note}</bdi></p>
      : view.fetchedAt && <small>{t('noProof')}</small>}
    {view.state === 'review' && <p>{t('next')}</p>}
    {!historical && <>
      {view.canRelease && <p>{t('cost')}</p>}
      {(view.canRelease || view.canWithdraw) && <div>
        {view.canRelease && <>
          <button type="button" className="secondary-button small" disabled={busy}
            onClick={() => void send({ ...action, action: 'release' })}>{t('release')}</button>
          <button type="button" className="text-button" disabled={busy}
            onClick={() => void send({ ...action, action: 'decline' })}>{t('decline')}</button>
        </>}
        {view.canWithdraw && <button type="button" className="text-button" disabled={busy}
          onClick={() => void send({ ...action, action: 'withdraw' })}>{t('withdraw')}</button>}
      </div>}
      {view.evidence && <>
        <label>{t('evidence')}<input disabled={busy} value={note} maxLength={240} onChange={event => setNote(event.currentTarget.value)} /></label>
        <div><button type="button" className="secondary-button small" disabled={busy || !note.trim()} onClick={() => review(true)}>{t('accept')}</button>
          <button type="button" className="text-button" disabled={busy || !note.trim()} onClick={() => review(false)}>{t('rework')}</button></div>
      </>}
    </>}
  </section>;
}
