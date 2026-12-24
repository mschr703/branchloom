import { useEffect, useRef, useState } from 'react';
import type { CardPullRequest as Card, CardPullRequestReading, PullRequestStatus } from '../../shared/card-pull-request';
import { languageLocale } from '../language';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { pullRequestText, type PullRequestCopy } from './card-pull-request-language';
import { messageOf } from './git-defaults-language';
import './card-pull-request.css';

const EVERY_MS = 2 * 60_000, SHOWN = 5;
const tones = { merged: 'done', ready: 'done', closed: 'open', draft: 'open', checksRunning: 'open', checking: 'open', conflict: 'stop', checksFailed: 'stop', changesRequested: 'stop', reviewMissing: 'wait', behind: 'wait', blocked: 'wait' } as const;

function reason(status: PullRequestStatus, t: PullRequestCopy, list: (names: string[]) => string): string | null {
  switch (status.headline) {
    case 'conflict': return t('conflictHint');
    case 'checksFailed': return t('about', list(status.checks.failed));
    case 'changesRequested': return t('wantedBy', list(status.changesRequested));
    case 'draft': return t('draftHint');
    case 'reviewMissing': return status.latestMissing ? t('approvalsLatest') : status.required === null ? t('approvalsHidden') : status.required === 0 ? t('approvalsNone') : t('approvals', String(status.approvals.length), String(status.required));
    case 'checksRunning': return t('about', list(status.checks.running));
    case 'checking': return t('checkingHint');
    case 'behind': return t('behindHint', status.base);
    case 'blocked': return t('blockedHint');
    case 'ready': return t('readyHint');
    default: return null;
  }
}

/** Shows what GitHub says about the pull request of this card. It can neither approve nor merge anything. Give it the card as its key, so that nothing of one card shows up on another. */
export function CardPullRequest({ cardId }: { cardId: string }) {
  const language = useUiLanguage(), t = pullRequestText(language);
  const [card, setCard] = useState<Card | null>(null);
  const [reading, setReading] = useState<CardPullRequestReading | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const last = useRef(0), pending = useRef(false), left = useRef(false), section = useRef<HTMLElement>(null), inside = useRef(false);

  useEffect(() => {
    void window.studio.cardPullRequest?.(cardId).then(setCard, reason => setError(messageOf(reason)));
  }, [cardId]);

  async function run(action: () => Promise<CardPullRequestReading>, keep = false) {
    if (pending.current) return;
    pending.current = true; inside.current = Boolean(section.current?.contains(document.activeElement)); setBusy(true); setError('');
    try {
      const next = await action();
      setCard(next.card); setReading(next); setDraft(null);
    } catch (reason) {
      // An old state could show a right that is gone by now. So nothing stays if GitHub did not answer.
      setError(messageOf(reason)); if (!keep) setReading(null);
    } finally {
      pending.current = false; last.current = Date.now();
      setBusy(false);
    }
  }
  // Buttons stay focusable while busy, and if the one that was used is gone afterwards, the focus stays in this part of the card.
  useEffect(() => {
    if (busy || !inside.current) return;
    inside.current = false;
    if (!section.current?.contains(document.activeElement)) section.current?.focus();
  }, [busy]);
  const read = () => run(() => window.studio.readCardPullRequest(cardId));
  const leave = () => { if (pending.current) return; left.current = true; setDraft(null); setError(''); };
  const link = (pull: string | null) => run(() => window.studio.linkCardPullRequest({ cardId, pull }), true);

  const automatic = Boolean(card?.refresh && card.repository && (card.branch || card.linked)), again = useRef(read);
  again.current = async () => { if (draft === null) await read(); };
  useEffect(() => {
    if (!automatic) return;
    const tick = () => { if (document.visibilityState === 'visible' && Date.now() - last.current >= EVERY_MS) void again.current(); };
    tick();
    const timer = setInterval(tick, 15_000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [automatic]);

  const list = (names: string[]) => names.length > SHOWN ? t('more', names.slice(0, SHOWN).join(', '), String(names.length - SHOWN)) : names.join(', ');
  const status = reading?.status ?? null, why = status && reason(status, t, list), known = card?.branch || card?.linked;
  // Without a repository on GitHub there is no pull request to talk about.
  if (!error && !card?.repository) return null;
  return <section ref={section} tabIndex={-1} className="card-pull-request" aria-label={t('title')} aria-busy={busy || undefined}>
    <div className="section-heading"><h3>{t('title')}</h3></div>
    <p className="section-copy">{t('hint')}</p>
    {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    {!card ? <div><button type="button" className="secondary-button" aria-disabled={busy || undefined} onClick={() => void read()}>{t(busy ? 'reading' : 'again')}</button></div> : null}
    {card?.repository ? <>
      {!known && !status ? <p>{t('noBranch')}</p> : null}
      {card.linked && !status ? <p>{t('linked', String(card.linked))}</p> : null}
      {reading && !status && known ? <p>{t('none', card.repository)}</p> : null}
      {status ? <div className="card-pull-request-state">
        <p className="card-pull-request-headline" data-tone={tones[status.headline]}><strong>{t(status.headline, status.base)}</strong></p>
        {why ? <p>{why}</p> : null}
        {status.exception === 'possible' ? <p className="card-pull-request-exception"><b>{t('possible')}</b> {t('possibleHint', status.account ?? '')}</p>
          : status.exception ? <p>{t(status.exception === 'no' ? 'impossible' : 'hidden', status.account ?? '')}</p> : null}
        <p className="card-pull-request-title"><b>{status.title}</b><br />{t('by', String(status.number), status.author, status.branch, status.base)}</p>
        <ul>
          {status.fork ? <li>{t('fork', status.fork)}</li> : null}
          {status.approvals.length ? <li>{t('approved', list(status.approvals))}</li> : null}
          {status.checks.passed ? <li>{t('passed', String(status.checks.passed))}</li> : null}
          {status.checks.optionalFailed.length ? <li>{t('optional', list(status.checks.optionalFailed))}</li> : null}
          {status.local ? <li>{t(`local-${status.local}`)}</li> : null}
          {status.unsaved ? <li>{t('unsaved')}</li> : null}
          <li>{t('at', new Date(status.readAt).toLocaleString(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' }))}{automatic ? ` · ${t('auto')}` : ''}</li>
        </ul>
      </div> : null}
      {draft !== null ? <form onSubmit={event => { event.preventDefault(); if (draft.trim()) void link(draft); }}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); leave(); } }}>
        <label htmlFor={`pull-${cardId}`}>{t('field')}</label>
        <input id={`pull-${cardId}`} autoFocus autoComplete="off" spellCheck={false} value={draft} readOnly={busy} onChange={event => setDraft(event.target.value)} />
        <div><button type="submit" className="secondary-button" aria-disabled={busy || undefined} disabled={!busy && !draft.trim()}>{t(busy ? 'reading' : 'save')}</button>
          <button type="button" className="secondary-button" aria-disabled={busy || undefined} onClick={leave}>{t('cancel')}</button></div>
      </form> : <div>
        {known ? <button type="button" className="secondary-button" aria-disabled={busy || undefined} onClick={() => void read()}>{t(busy ? 'reading' : reading ? 'again' : 'read')}</button> : null}
        {status ? <button type="button" className="secondary-button" onClick={() => void window.studio.openCardPullRequest({ cardId, repository: card.repository!, number: status.number }).catch(reason => setError(messageOf(reason)))}>{t('open')}</button> : null}
        {card.linked ? <button type="button" className="secondary-button" aria-disabled={busy || undefined} onClick={() => void link(null)}>{t('release')}</button>
          : <button type="button" className="secondary-button" ref={node => { if (node && left.current) { left.current = false; node.focus(); } }} aria-disabled={busy || undefined} onClick={() => { if (!busy) { setError(''); setDraft(''); } }}>{t('assign')}</button>}
      </div>}
    </> : null}
  </section>;
}
