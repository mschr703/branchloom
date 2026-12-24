import { useUiLanguage } from '../ui-language';
import { teamFailure } from '../team-failure';
import { decisionCopy } from './decision-language';
import { useDecisionPart } from './DecisionParts';
import { focusTeamRequest, TeamRequestGroup } from './TeamRequestGroup';
import { languageLocale } from '../language';
import { useEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamPlanBundleRequest } from '../../shared/team-whiteboard';
import './team-plan-bundle-inbox.css';


export function TeamPlanBundleInbox({ workspaceId, projectId, board, canDecide, focusRequestId, onOpenNode }: {
  workspaceId: string; projectId: string; board: CollaborativeTeamBoard | null; canDecide: boolean;
  focusRequestId?: string | null; onOpenNode: (nodeId: string) => void;
}) {
  const language = useUiLanguage();
  const t = decisionCopy[language];
  const locale = languageLocale(language);
  const [requests, setRequests] = useState<TeamPlanBundleRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reason, setReason] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const mutationIds = useRef(new Map<string, string>());
  const focused = useRef('');
  useEffect(() => {
    let active = true;
    let pending = false;
    const load = async () => {
      if (pending || !active || document.hidden) return;
      pending = true;
      try {
        const next = await window.studio.listTeamPlanBundles({ workspaceId, projectId });
        if (active) { setRequests(next.filter((item) => item.projectId === projectId)); setError(''); setLoading(false); }
      } catch (failure) { if (active) { setRequests([]); setError(teamFailure(failure, language)); setLoading(false); } }
      finally { pending = false; }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 5_000);
    const onVisibility = () => { void load(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [workspaceId, projectId]);
  useEffect(() => {
    if (!focusRequestId || focused.current === `${workspaceId}:${projectId}:${focusRequestId}`) return;
    if (!requests.some((request) => request.id === focusRequestId)) return;
    const row = document.getElementById(`team-plan-bundle-request-${focusRequestId}`);
    if (row) { focused.current = `${workspaceId}:${projectId}:${focusRequestId}`; focusTeamRequest(row); }
  }, [focusRequestId, requests, workspaceId, projectId]);

  async function decide(request: TeamPlanBundleRequest, decision: 'approve' | 'reject') {
    if (!canDecide || busyId || loading || error || request.status !== 'pending') return;
    const explanation = decision === 'reject' ? (reason[request.id] ?? '').trim() : '';
    if (decision === 'reject' && !explanation) return;
    const key = `${request.id}:${decision}:${explanation}`;
    const mutationId = mutationIds.current.get(key) ?? crypto.randomUUID();
    mutationIds.current.set(key, mutationId);
    setBusyId(request.id); setError(''); setNotice('');
    try {
      const result = await window.studio.decideTeamPlanBundle({ workspaceId, projectId, requestId: request.id,
        decision, reason: explanation, mutationId });
      if (result.request.id !== request.id || result.request.status !== (decision === 'approve' ? 'approved' : 'rejected'))
        throw new Error(t.wrongDecision);
      mutationIds.current.delete(key);
      setRequests((current) => current.map((item) => item.id === request.id ? result.request : item));
      setNotice(decision === 'approve' ? t.planAccepted : t.planRejected);
    } catch (failure) { setError(`${teamFailure(failure, language)} ${t.uncertain}`); }
    finally { setBusyId(''); }
  }

  const pending = requests.filter((item) => item.status === 'pending');
  const decided = requests.filter((item) => item.status !== 'pending');
  const columnName = (id: string) => board?.columns.find((column) => column.id === id)?.name ?? t.columnGone;
  const spokenFor = useDecisionPart(pending.length || error ? 'open' : loading ? 'loading' : 'quiet');
  return <section className="team-plan-bundle-inbox" aria-label={t.linked} data-empty={!loading && !pending.length && !error || undefined}
    data-spoken-for={spokenFor || undefined} hidden={spokenFor && !notice && !decided.length}>
    {error ? <p role="alert" className="inline-error">{error}</p> : null}
    {notice ? <p role="status" className="inline-note">{notice}</p> : null}
    {!spokenFor && <TeamRequestGroup title={t.linkedTasks} canDecide={canDecide} count={pending.length}>
    {loading ? <p role="status">{t.loadingLinked}</p> : pending.length ? <ul>{pending.map((request) => <li key={request.id} tabIndex={-1} id={`team-plan-bundle-request-${request.id}`}>
      <div className="team-plan-bundle-inbox-heading"><strong>{request.preview.source.title} → {request.preview.target.title}</strong><span>{request.requesterName} · <time dateTime={request.createdAt}>
        {new Date(request.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</time></span></div>
      <p><b>{request.preview.source.cardTitle ?? request.preview.source.title}</b> · {request.preview.source.cardId ? `${t.existing} ${request.preview.source.cardId}` : t.newCard} · {t.revision} {request.preview.source.revision} · {columnName(request.preview.sourceColumnId)}
        {request.preview.source.description ? <span className="team-plan-bundle-source-detail">{request.preview.source.cardId ? t.planText : ''}{request.preview.source.description}</span> : null}</p>
      <p><b>{request.preview.target.cardTitle ?? request.preview.target.title}</b> · {request.preview.target.cardId ? `${t.existing} ${request.preview.target.cardId}` : t.newCard} · {t.revision} {request.preview.target.revision} · {columnName(request.preview.targetColumnId)}
        {request.preview.target.description ? <span className="team-plan-bundle-source-detail">{request.preview.target.cardId ? t.planText : ''}{request.preview.target.description}</span> : null}</p>
      <p>{t.linkRevision} {request.preview.edge.revision}{request.preview.edge.label ? ` · ${request.preview.edge.label}` : ''} · {request.preview.dependency === 'none' ? t.visual :
        request.preview.dependency === 'source-before-target' ? `${request.preview.source.title} ${t.first}` : `${request.preview.target.title} ${t.first}`}</p>
      <div className="team-plan-bundle-inbox-actions"><button type="button" onClick={() => onOpenNode(request.preview.sourceNodeId)}>{t.firstBox}</button>
        <button type="button" onClick={() => onOpenNode(request.preview.targetNodeId)}>{t.secondBox}</button></div>
      {canDecide ? <div className="team-plan-bundle-inbox-decision">
        <p>{t.linkHint}</p>
        <label>{t.rejectionRequired}<input value={reason[request.id] ?? ''} maxLength={1000}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setReason((current) => ({ ...current, [request.id]: value }));
          }} /></label>
        <button type="button" disabled={Boolean(busyId) || Boolean(error)} onClick={() => void decide(request, 'approve')}>{t.acceptPlan}</button>
        <button type="button" disabled={Boolean(busyId) || Boolean(error) || !(reason[request.id] ?? '').trim()} onClick={() => void decide(request, 'reject')}>{t.reject}</button></div> : <small>{t.awaiting}</small>}
    </li>)}</ul> : !error && !decided.length ? <p className="team-workspace-muted">{t.noProposals}</p> : null}
    </TeamRequestGroup>}
    {decided.length ? <details><summary>{decided.length} {t.decided}</summary><ul>{decided.map((request) => <li key={request.id}>
      <strong>{request.preview.source.title} → {request.preview.target.title}</strong> · {request.status === 'approved' ? t.accepted : t.rejected}
      {request.decidedByName ? ` ${t.by} ${request.decidedByName}` : ''}
    </li>)}</ul></details> : null}
  </section>;
}
