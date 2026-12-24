import { useUiLanguage } from '../ui-language';
import { teamFailure } from '../team-failure';
import { decisionCopy } from './decision-language';
import { useDecisionPart } from './DecisionParts';
import { focusTeamRequest, TeamRequestGroup } from './TeamRequestGroup';
import { languageLocale } from '../language';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamPlanRequest, TeamWhiteboardPromotionPreview } from '../../shared/team-whiteboard';
import './team-plan-request-inbox.css';


export function TeamPlanRequestInbox({ workspaceId, projectId, board, canDecide, focusRequestId, onOpenNode }: {
  workspaceId: string; projectId: string; board: CollaborativeTeamBoard | null; canDecide: boolean;
  focusRequestId?: string | null; onOpenNode: (nodeId: string) => void;
}) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const locale = languageLocale(language);
  const [requests, setRequests] = useState<TeamPlanRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reason, setReason] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [confirmId, setConfirmId] = useState('');
  const [linkReview, setLinkReview] = useState<{ requestId: string; preview: TeamWhiteboardPromotionPreview | null;
    busy: boolean; error: string } | null>(null);
  const mutation = useRef<{ requestId: string; decision: 'approve' | 'reject'; reason: string; id: string } | null>(null);
  const generation = useRef(0);
  const reviewSequence = useRef(0);
  const openedReview = useRef('');
  const fetchSequence = useRef(0);
  const polling = useRef(false);
  const focused = useRef('');

  async function reload() {
    const scope = generation.current;
    const sequence = ++fetchSequence.current;
    try {
      const next = await window.studio.listTeamPlanRequests({ workspaceId, projectId });
      if (generation.current !== scope || fetchSequence.current !== sequence) return;
      setRequests(next); setLoading(false); setError('');
      setLinkReview((current) => current && next.some((item) => item.id === current.requestId && item.status === 'pending')
        ? current : null);
    } catch (failure) {
      if (generation.current !== scope || fetchSequence.current !== sequence) return;
      setRequests([]); setLinkReview(null); setLoading(false); setError(`${t.requestsError}: ${teamFailure(failure, language)}`);
    }
  }

  useEffect(() => {
    generation.current += 1;
    reviewSequence.current++; openedReview.current = '';
    setRequests([]); setLinkReview(null); setLoading(true); setError(''); setNotice(''); setBusy(''); setConfirmId(''); mutation.current = null;
    polling.current = true; void reload().finally(() => { polling.current = false; });
    const timer = setInterval(() => { if (!document.hidden && !polling.current) {
      polling.current = true; void reload().finally(() => { polling.current = false; });
    } }, 5_000);
    return () => { generation.current += 1; reviewSequence.current++; clearInterval(timer); };
  }, [workspaceId, projectId]);

  useEffect(() => {
    if (!focusRequestId || focused.current === `${workspaceId}:${projectId}:${focusRequestId}`) return;
    const target = document.getElementById(`team-plan-request-${focusRequestId}`);
    if (target) { focused.current = `${workspaceId}:${projectId}:${focusRequestId}`; focusTeamRequest(target); }
  }, [focusRequestId, requests, workspaceId, projectId]);

  async function reviewLink(request: TeamPlanRequest) {
    if (!request.existingCardId) return;
    const scope = generation.current;
    const sequence = ++reviewSequence.current;
    setLinkReview({ requestId: request.id, preview: null, busy: true, error: '' });
    try {
      const preview = await window.studio.previewTeamWhiteboardPromotion({ workspaceId, projectId,
        nodeId: request.nodeId, targetColumnId: request.targetColumnId,
        existingCardId: request.existingCardId });
      if (scope !== generation.current || sequence !== reviewSequence.current) return;
      if (preview.previewToken !== request.previewToken || preview.sourceRevision !== request.sourceRevision ||
        preview.cardId !== request.existingCardId || preview.mode !== 'link')
        throw new Error(t.outdatedRequest);
      setLinkReview({ requestId: request.id, preview, busy: false, error: '' });
    } catch (failure) {
      if (scope === generation.current && sequence === reviewSequence.current)
        setLinkReview({ requestId: request.id, preview: null, busy: false,
          error: `${t.noPreview}: ${teamFailure(failure, language)}` });
    }
  }

  async function decide(request: TeamPlanRequest, decision: 'approve' | 'reject') {
    if (!canDecide || request.status !== 'pending' || busy) return;
    const explanation = decision === 'reject' ? reason[request.id]?.trim() ?? '' : '';
    if (decision === 'reject' && !explanation) { setError(t.needReason); return; }
    const previous = mutation.current;
    const attempt = previous?.requestId === request.id && previous.decision === decision && previous.reason === explanation
      ? previous : { requestId: request.id, decision, reason: explanation, id: crypto.randomUUID() };
    mutation.current = attempt; setBusy(request.id); setError(''); setNotice('');
    try {
      if (decision === 'approve' && request.existingCardId) {
        if (linkReview?.requestId !== request.id || !linkReview.preview)
          throw new Error(t.needPreview);
        const fresh = await window.studio.previewTeamWhiteboardPromotion({ workspaceId, projectId,
          nodeId: request.nodeId, targetColumnId: request.targetColumnId,
          existingCardId: request.existingCardId });
        if (fresh.previewToken !== request.previewToken || fresh.cardId !== request.existingCardId)
          throw new Error(t.oldPreview);
      }
      const result = await window.studio.decideTeamPlanRequest({ workspaceId, projectId, requestId: request.id,
        decision, reason: explanation, mutationId: attempt.id });
      if (result.request.id !== request.id) throw new Error(t.wrongRequest);
      mutation.current = null; setConfirmId('');
      setNotice(decision === 'approve' ? (result.request.existingCardId ? t.approvedLink : t.approvedNew).replace('{id}', result.request.cardId?.slice(0, 8) ?? t.unknown) : t.rejectedReason);
      await reload();
    } catch (failure) {
      if (decision === 'approve' && request.existingCardId) {
        setLinkReview({ requestId: request.id, preview: null, busy: false,
          error: `${t.recheck}: ${teamFailure(failure, language)}` });
      }
      setError(`${teamFailure(failure, language)} ${t.unconfirmed}`);
    } finally { setBusy(''); }
  }

  const pending = requests.filter((request) => request.status === 'pending');
  const recent = requests.filter((request) => request.status !== 'pending').slice(0, 8);
  const visibleCard = (cardId: string | null | undefined) => board?.cards.find((card) => card.id === cardId);
  const spokenFor = useDecisionPart(pending.length || error ? 'open' : loading ? 'loading' : 'quiet');
  return <section className="team-plan-requests" aria-label={t.planRequests} data-empty={!loading && !pending.length && !error || undefined}
    data-spoken-for={spokenFor || undefined} hidden={spokenFor && !notice && !recent.length}>
    {error ? <p className="team-plan-error" role="alert">{error}</p> : null}
    {notice ? <p className="team-plan-notice" role="status">{notice}</p> : null}
    {!spokenFor && <TeamRequestGroup title={canDecide ? t.whiteboard : t.myWhiteboard} canDecide={canDecide} count={pending.length}
      refresh={<button type="button" className="team-plan-reload" onClick={() => void reload()} aria-label={t.refreshRequests}><RefreshCw size={16} aria-hidden="true" /></button>}>
      {loading && <p className="team-plan-muted" role="status">{t.loadingRequests}</p>}
      {!loading && !error && !requests.length && <p className="team-plan-muted">{t.noPending}</p>}
      {pending.length ? <ul className="team-plan-list">{pending.map((request) => <li key={request.id} tabIndex={-1} id={`team-plan-request-${request.id}`}>
        <div className="team-plan-row"><div><span className="team-plan-meta">{request.requesterName} · <time dateTime={request.createdAt}>{new Date(request.createdAt).toLocaleString(locale,
          { dateStyle: 'short', timeStyle: 'short' })}</time></span><strong>{request.title}</strong>
          <p>{t.whiteboardText}: {request.description || t.noText}</p><small>{t.revision} {request.sourceRevision} · {request.existingCardId ? `${t.card} #${request.existingCardId.slice(0, 8)} · ` : `${t.new} · `}{t.target}: {board?.columns.find((column) => column.id === request.targetColumnId)?.name ?? t.targetGone}</small>
          {request.existingCardId ? <p>{visibleCard(request.existingCardId)
            ? `${t.lastBoard}: ${visibleCard(request.existingCardId)!.title} · ${board?.columns.find((column) => column.id === visibleCard(request.existingCardId)!.columnId)?.name ?? t.unknownColumn} · ${t.onBoard}`
            : t.unseen}</p> : null}</div>
          <button type="button" className="team-plan-open" onClick={() => onOpenNode(request.nodeId)}>{t.sketch} <ArrowRight size={15} /></button></div>
        {canDecide ? <details className="team-plan-decision" open={confirmId === request.id} onToggle={(event) => { if (event.currentTarget.open) {
          setConfirmId(request.id);
          if (request.existingCardId && openedReview.current !== request.id) {
            openedReview.current = request.id; void reviewLink(request);
          }
        } else {
          if (openedReview.current === request.id) openedReview.current = '';
          if (confirmId === request.id) setConfirmId('');
        } }}>
          <summary>{t.preview}</summary><p>{request.existingCardId ? <>{t.existingBoard} <strong>#{request.existingCardId.slice(0, 8)}</strong>{t.linkSuffix}</> : <>{t.newCard}: <strong>{request.title}</strong>.</>} {t.approveHint}</p>
          {request.existingCardId ? <div className="team-plan-link-review">
            {linkReview?.requestId === request.id && linkReview.preview ? <p>{t.fresh}: <strong>{linkReview.preview.cardTitle}</strong> · {t.card} #{linkReview.preview.cardId?.slice(0, 8)} · {linkReview.preview.columnName}{linkReview.preview.archived ? t.archived : t.active}. {t.separate}</p>
              : <p role={linkReview?.requestId === request.id && linkReview.error ? 'alert' : 'status'}>{linkReview?.requestId === request.id && linkReview.error ? linkReview.error : t.previewing}</p>}
            <button type="button" className="team-plan-link-refresh" disabled={busy === request.id || linkReview?.busy} onClick={() => void reviewLink(request)}>{t.recheck}</button>
          </div> : null}
          <label>{t.rejectReason}<textarea value={reason[request.id] ?? ''} maxLength={500} disabled={busy === request.id}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setReason((current) => ({ ...current, [request.id]: value }));
              mutation.current = null;
            }} placeholder={t.revisionHint} /></label>
          <div className="team-plan-decision-actions"><button type="button" disabled={Boolean(busy) || Boolean(request.existingCardId && (linkReview?.requestId !== request.id || !linkReview.preview))} onClick={() => void decide(request, 'approve')}>{busy === request.id ? t.verifying : request.existingCardId ? t.approveLink : t.approveCard}</button>
            <button type="button" disabled={Boolean(busy) || !(reason[request.id] ?? '').trim()} onClick={() => void decide(request, 'reject')}>{t.reasonedReject}</button></div>
        </details> : null}
      </li>)}</ul> : null}
    </TeamRequestGroup>}
    {recent.length ? <details className="team-plan-history"><summary>{t.latest} ({recent.length})</summary><ul>{recent.map((request) => <li key={request.id}>
        <strong>{request.title}</strong><span>{request.status === 'approved' ? t.approved : t.rejected}{request.decidedByName ? ` ${t.by} ${request.decidedByName}` : ''}</span>
        {request.reason ? <small>{request.reason}</small> : null}</li>)}</ul></details> : null}
  </section>;
}
