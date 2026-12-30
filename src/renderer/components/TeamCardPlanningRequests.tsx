import { AgentIdentity } from './AgentIdentity';
import { managerReplyLabel } from './manager-reply-language';
import { useUiLanguage } from '../ui-language';
import { useEffect, useRef, useState } from 'react';
import type { TeamCardPlanningRequest, TeamCardPlanningSource } from '../../main/team-card-planning-requests';
import { validCalendarDate } from '../../shared/card-schedule';
import { teamFailure } from '../team-failure';
import { languageLocale } from '../language';
import { cardProposalLabels } from './team-card-proposal-language';
import { useTypedText } from '../typed-text';
import './team-card-planning-requests.css';

const hidden = '[Sensitive planning text hidden]';

/** Proposal history is separate from the canonical planning fields and never starts work. */
export function TeamCardPlanningRequests({ workspaceId, projectId, card, canPropose, canDecide, offline, onReload,
  focusProposal, focusRequestId, focusToken = 0 }: {
  workspaceId: string; projectId: string;
  card: { id: string; planningArea: string | null; nextStep: string | null;
    plannedDueDate?: string | null; revision: number };
  canPropose: boolean; canDecide: boolean; offline: boolean; onReload: () => Promise<void>;
  focusProposal?: boolean; focusRequestId?: string | null; focusToken?: number;
}) {
  const language = useUiLanguage(), t = cardProposalLabels(language);
  const at = (value: string) => new Date(value).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' });
  const [requests, setRequests] = useState<TeamCardPlanningRequest[]>([]);
  const [listState, setListState] = useState<'loading' | 'current' | 'stale'>('loading');
  const [hasConfirmedList, setHasConfirmedList] = useState(false);
  const [area, setArea] = useState(card.planningArea ?? '');
  const [step, setStep] = useState(card.nextStep ?? '');
  const [date, setDate] = useState(card.plannedDueDate ?? '');
  const [rationale, setRationale] = useState('');
  const [base, setBase] = useState(card);
  const [decisionReason, setDecisionReason] = useState<Record<string, string>>({});
  const [sourceReview, setSourceReview] = useState<TeamCardPlanningSource | null>(null);
  const [sourceLoadingId, setSourceLoadingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const focusKey = `${workspaceId}:${projectId}:${card.id}:${focusRequestId ?? ''}:${focusToken}`;
  const [decidedFocus, setDecidedFocus] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ focus: string; text: string } | null>(null);
  const notice = feedback?.focus === focusKey ? feedback.text : '';
  const setNotice = (text: string) => setFeedback(text ? { focus: focusKey, text } : null);
  const [refresh, setRefresh] = useState(0);
  const proposalMutation = useRef<string | null>(null);
  const decisionMutations = useRef(new Map<string, { id: string; reason: string }>());
  const lastFocused = useRef('');
  const protectedText = card.planningArea === hidden || card.nextStep === hidden;
  const started = area !== (base.planningArea ?? '') || step !== (base.nextStep ?? '') || date !== (base.plannedDueDate ?? '') || !!rationale;
  const staleDraft = card.revision !== base.revision && started;
  // A sent proposal stays in its fields, although nothing of it can be lost any more.
  const [sent, setSent] = useState('');
  const proposal = JSON.stringify([area, step, date]);
  useTypedText(!!rationale.trim() || started && proposal !== sent
    || requests.some((request) => request.status === 'pending' && !!decisionReason[request.id]?.trim()));
  const follow = () => {
    setArea(card.planningArea ?? ''); setStep(card.nextStep ?? ''); setDate(card.plannedDueDate ?? '');
    setBase(card); proposalMutation.current = null;
  };
  // Only a started draft needs a decision about a newer team version.
  useEffect(() => {
    if (card.id !== base.id) { setRationale(''); follow(); }
    else if (!started && card.revision !== base.revision) follow();
  }, [started, card.id, card.revision, base]);
  useEffect(() => { setRequests([]); setHasConfirmedList(false); setSourceReview(null); }, [workspaceId, projectId, card.id]);
  useEffect(() => {
    if (focusProposal && canPropose && !canDecide) {
      document.getElementById(`team-proposal-area-${card.id}`)?.focus();
    }
  }, [focusProposal, canPropose, canDecide, card.id]);
  useEffect(() => {
    if (!focusRequestId || listState !== 'current' || !requests.some((request) =>
      request.id === focusRequestId && request.status === 'pending')) return;
    if (lastFocused.current === focusKey) return;
    const row = document.getElementById(`team-planning-request-${focusRequestId}`);
    if (row) { lastFocused.current = focusKey; row.scrollIntoView?.({ block: 'center' }); }
  }, [focusKey, focusRequestId, requests, listState]);
  useEffect(() => {
    let active = true;
    let pending = false;
    let generation = 0;
    let rerunWhenIdle = false;
    setListState(offline ? 'stale' : 'loading');
    const load = async (initial = false) => {
      if (!active || (!initial && document.hidden) || offline) return;
      if (pending) { if (initial) rerunWhenIdle = true; return; }
      pending = true;
      const currentGeneration = generation;
      try {
        const next = await window.studio.teamCardPlanningRequests({ workspaceId, projectId, cardId: card.id });
        if (active && generation === currentGeneration) { setRequests(next); setHasConfirmedList(true); setListState('current'); setError('');
          setSourceReview((current) => current && next.some((request) => request.id === current.requestId) ? current : null); }
      } catch (reason) {
        if (active && generation === currentGeneration) { setRequests([]); setHasConfirmedList(false); setListState('stale'); setSourceReview(null); setError(t('listFailed', teamFailure(reason, language))); }
      } finally {
        pending = false;
        if (active && rerunWhenIdle && !offline && !document.hidden) { rerunWhenIdle = false; void load(true); }
      }
    };
    // A card opened from a backgrounded window still needs its first review
    // read; only periodic refreshes should pause while the window is hidden.
    void load(true);
    const onVisibilityChange = () => {
      generation++;
      if (document.hidden || offline) { setListState('stale'); return; }
      setListState('loading');
      void load(true);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    const timer = setInterval(() => { void load(); }, 5_000);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibilityChange); };
  }, [workspaceId, projectId, card.id, refresh, offline]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canPropose || offline || protectedText || busy || staleDraft || !rationale.trim()) return;
    if (date && !validCalendarDate(date)) { setError(t('badDate')); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.proposeTeamCardPlanning({ workspaceId, projectId, cardId: card.id,
        planningArea: area.trim() || null, nextStep: step.trim() || null,
        ...(date === (card.plannedDueDate ?? '') ? {} : { plannedDueDate: date || null }),
        rationale: rationale.trim(),
        baseRevision: base.revision, mutationId: proposalMutation.current ??= crypto.randomUUID() });
      proposalMutation.current = null;
      setRationale(''); setSent(proposal); setNotice(t('submitted'));
      setRefresh((value) => value + 1);
    } catch (reason) { setError(teamFailure(reason, language)); }
    finally { setBusy(false); }
  }

  async function inspectSource(request: TeamCardPlanningRequest): Promise<TeamCardPlanningSource> {
    const source = await window.studio.teamCardPlanningSource({ workspaceId, projectId,
      cardId: card.id, requestId: request.id });
    if (source.requestId !== request.id || source.sourceMessageId !== request.sourceMessageId ||
      source.sourceManagerReplyId !== request.sourceManagerReplyId)
      throw new Error(t('sourceMismatch'));
    return source;
  }

  async function openSource(request: TeamCardPlanningRequest) {
    if (offline || sourceLoadingId) return;
    setSourceLoadingId(request.id); setError(''); setSourceReview(null);
    try { setSourceReview(await inspectSource(request)); }
    catch (reason) { setError(t('sourceFailed', teamFailure(reason, language))); }
    finally { setSourceLoadingId(null); }
  }

  async function decide(request: TeamCardPlanningRequest, decision: 'accept' | 'reject') {
    if (!canDecide || offline || listState !== 'current' || busy || request.status !== 'pending') return;
    const reason = (decisionReason[request.id] ?? '').trim();
    if (decision === 'reject' && !reason) { setError(t('reasonNeeded')); return; }
    const key = `${request.id}:${decision}`;
    const retained = decisionMutations.current.get(key);
    const mutationId = retained?.reason === reason ? retained.id : crypto.randomUUID();
    decisionMutations.current.set(key, { id: mutationId, reason });
    setBusy(true); setError(''); setNotice('');
    try {
      if (decision === 'accept' && request.sourceMessageId) {
        const source = await inspectSource(request);
        if (!source.available) throw new Error(t('sourceUnusable'));
        setSourceReview(source);
      }
      await window.studio.decideTeamCardPlanning({ workspaceId, projectId, cardId: card.id,
        requestId: request.id, decision, reason, expectedRevision: request.baseRevision, mutationId });
      decisionMutations.current.delete(key);
      if (request.id === focusRequestId) setDecidedFocus(focusKey);
      setSourceReview(null);
      setNotice(t(decision === 'accept' ? 'accepted' : 'rejected'));
      setRefresh((value) => value + 1);
      if (decision === 'accept') {
        try { await onReload(); }
        catch { setError(t('acceptedNotLoaded')); }
      }
    } catch (reason) { setError(teamFailure(reason, language)); }
    finally { setBusy(false); }
  }

  const pending = requests.filter((request) => request.status === 'pending');
  return <section className="team-planning-requests" aria-label={t('section')}>
    <div className="team-card-planning-heading"><strong>{t('heading')}</strong><span role="status">{listState === 'current' ? t('open', pending.length) : listState === 'loading' ? t('checking') : hasConfirmedList ? t('openStale', pending.length) : t('unavailable')}</span></div>
    {canPropose && !canDecide && !protectedText ? <form onSubmit={(event) => void submit(event)}>
      <p>{t('intro')}</p>
      <div className="team-card-planning-fields">
        <label>{t('area')}<input id={`team-proposal-area-${card.id}`} aria-label={t('areaField')} value={area} maxLength={80}
          disabled={busy || offline} onChange={(event) => { setArea(event.currentTarget.value); proposalMutation.current = null; }} /></label>
        <label>{t('step')}<input aria-label={t('stepField')} value={step} maxLength={240}
          disabled={busy || offline} onChange={(event) => { setStep(event.currentTarget.value); proposalMutation.current = null; }} /></label>
        <label>{t('date')}<input type="date" aria-label={t('dateField')} value={date}
          disabled={busy || offline} onChange={(event) => { setDate(event.currentTarget.value); proposalMutation.current = null; }} /></label>
        <label>{t('why')}<textarea aria-label={t('whyField')} value={rationale} maxLength={500}
          disabled={busy || offline} onChange={(event) => { setRationale(event.currentTarget.value); proposalMutation.current = null; }} /></label>
      </div>
      {staleDraft ? <p role="status">{t('stale')}{' '}
        <button type="button" className="text-button" onClick={() => {
          follow();
        }}>{t('resetDraft')}</button></p> : null}
      <button type="submit" className="secondary-button small" disabled={busy || offline || staleDraft || !rationale.trim()}>{t('submit')}</button>
    </form> : null}
    {pending.map((request) => <article className="team-planning-request" id={`team-planning-request-${request.id}`}
      data-focused={focusRequestId === request.id || undefined} key={request.id}>
      <div><strong>{request.authorName}</strong><time dateTime={request.createdAt}>{at(request.createdAt)}</time></div>
      <dl className="team-planning-change">
        <dt>{t('area')}</dt><dd>{request.planningArea || t('noArea')}</dd>
        <dt>{t('step')}</dt><dd>{request.nextStep || t('noStep')}</dd>
        {request.updatesPlannedDueDate && <><dt>{t('date')}</dt><dd>{request.plannedDueDate ?? t('noDate')}</dd></>}
        <dt>{t('reason')}</dt><dd>{request.rationale}</dd>
      </dl>
      {request.sourceMessageId ? <p className="inline-note" title={request.sourceMessageId}>
        {request.sourceManagerReplyId ? t('sourceReply', request.sourceMessageId.slice(0, 8), request.sourceManagerReplyId.slice(0, 8))
          : t('sourceMessage', request.sourceMessageId.slice(0, 8))}
      </p> : null}
      {request.sourceMessageId ? <button type="button" className="text-button" disabled={offline || listState !== 'current' || Boolean(sourceLoadingId)}
        onClick={() => void openSource(request)}>{t(sourceLoadingId === request.id ? 'loadingSource' : 'checkSource')}</button> : null}
      {sourceReview?.requestId === request.id ? <div className="team-planning-source" aria-label={t('sourceSection')}>
        {sourceReview.available ? <>
          <strong>{t('savedMessage')}</strong>
          <small>{sourceReview.message!.authorName} · {at(sourceReview.message!.createdAt)}</small>
          <p>{sourceReview.message!.body}</p>
          {sourceReview.managerReply ? <><strong>{t('managerReply')} · <AgentIdentity name={sourceReview.managerReply.agentName} role="management" /></strong>
            <small>{at(sourceReview.managerReply.createdAt)}</small>
            <p className="team-decision-question">{sourceReview.managerReply.question}</p>
            <p>{sourceReview.managerReply.restricted ? managerReplyLabel(language)('restricted') : sourceReview.managerReply.body}</p></> : null}
        </> : <p role="alert">{t('sourceGone')}</p>}
      </div> : null}
      {request.baseRevision !== card.revision ? <small>{t('cardChanged')}</small> : null}
      {canDecide ? <div className="team-planning-request-actions">
        <p>{t('decideHint')}</p>
        <input aria-label={t('decisionField', request.authorName)} placeholder={t('decisionHint')} maxLength={500}
          value={decisionReason[request.id] ?? ''} disabled={busy || offline || listState !== 'current'}
          onChange={(event) => { const reason = event.currentTarget.value;
            setDecisionReason((current) => ({ ...current, [request.id]: reason }));
            decisionMutations.current.delete(`${request.id}:reject`); }} />
        <button type="button" className="secondary-button small" disabled={busy || offline || listState !== 'current' || request.baseRevision !== card.revision ||
          Boolean(request.sourceMessageId && (sourceReview?.requestId !== request.id || !sourceReview.available))}
          onClick={() => void decide(request, 'accept')}>{t('accept')}</button>
        <button type="button" className="text-button" disabled={busy || offline || listState !== 'current' || !decisionReason[request.id]?.trim()}
          onClick={() => void decide(request, 'reject')}>{t('reject')}</button>
      </div> : null}
    </article>)}
    {requests.some((request) => request.status !== 'pending') ? <details><summary>{t('earlier')}</summary>
      {requests.filter((request) => request.status !== 'pending').map((request) => <p key={request.id}>
        {t(request.status === 'accepted' ? 'wasAccepted' : 'wasRejected')} · {request.authorName} · {request.rationale}
        {request.decisionReason ? ` · ${request.decisionReason}` : ''}</p>)}
    </details> : null}
    {focusRequestId && decidedFocus !== focusKey && listState === 'current' && !pending.some((request) => request.id === focusRequestId) ?
      <p role="status" className="inline-note">{t('notOpen')}</p> : null}
    {offline ? <p className="inline-note">{t('offline')}</p> : null}
    {notice ? <p role="status" className="inline-note">{notice}</p> : null}
    {error ? <p role="alert" className="inline-error">{error}</p> : null}
  </section>;
}
