import { useEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamPlanBundleRequest } from '../../shared/team-whiteboard';
import './team-plan-bundle-inbox.css';

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);

export function TeamPlanBundleInbox({ workspaceId, projectId, board, canDecide, focusRequestId, onOpenNode }: {
  workspaceId: string; projectId: string; board: CollaborativeTeamBoard | null; canDecide: boolean;
  focusRequestId?: string | null; onOpenNode: (nodeId: string) => void;
}) {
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
      } catch (failure) { if (active) { setRequests([]); setError(messageOf(failure)); setLoading(false); } }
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
    if (row) { focused.current = `${workspaceId}:${projectId}:${focusRequestId}`; row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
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
        throw new Error('Die Antwort gehört nicht zu dieser Entscheidung.');
      mutationIds.current.delete(key);
      setRequests((current) => current.map((item) => item.id === request.id ? result.request : item));
      setNotice(decision === 'approve' ? 'Plan übernommen. Die Aufgaben wurden nicht gestartet.' : 'Plan abgelehnt.');
    } catch (failure) { setError(`${messageOf(failure)} Entscheidung möglicherweise gespeichert; mit derselben Anfrage-ID erneut versuchen.`); }
    finally { setBusyId(''); }
  }

  const pending = requests.filter((item) => item.status === 'pending');
  const decided = requests.filter((item) => item.status !== 'pending');
  const columnName = (id: string) => board?.columns.find((column) => column.id === id)?.name ?? 'Spalte nicht verfügbar';
  return <section className="team-plan-bundle-inbox" aria-label="Gemeinsame Planvorschläge" data-empty={!loading && !pending.length && !error || undefined}>
    <header><h3>Verknüpfte Aufgaben</h3>{pending.length > 0 && <small>{pending.length} offen</small>}</header>
    {error ? <p role="alert" className="inline-error">{error}</p> : null}
    {notice ? <p role="status" className="inline-note">{notice}</p> : null}
    {loading ? <p role="status">Planvorschläge werden geladen…</p> : pending.length ? <ul>{pending.map((request) => <li key={request.id} tabIndex={-1} id={`team-plan-bundle-request-${request.id}`}>
      <div className="team-plan-bundle-inbox-heading"><strong>{request.preview.source.title} → {request.preview.target.title}</strong><span>{request.requesterName} · <time dateTime={request.createdAt}>
        {new Date(request.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></span></div>
      <p><b>{request.preview.source.cardTitle ?? request.preview.source.title}</b> · {request.preview.source.cardId ? `Vorhandene Karte ${request.preview.source.cardId}` : 'Neue Board-Karte'} · Revision {request.preview.source.revision} · {columnName(request.preview.sourceColumnId)}
        {request.preview.source.description ? <span className="team-plan-bundle-source-detail">{request.preview.source.cardId ? 'Plantext: ' : ''}{request.preview.source.description}</span> : null}</p>
      <p><b>{request.preview.target.cardTitle ?? request.preview.target.title}</b> · {request.preview.target.cardId ? `Vorhandene Karte ${request.preview.target.cardId}` : 'Neue Board-Karte'} · Revision {request.preview.target.revision} · {columnName(request.preview.targetColumnId)}
        {request.preview.target.description ? <span className="team-plan-bundle-source-detail">{request.preview.target.cardId ? 'Plantext: ' : ''}{request.preview.target.description}</span> : null}</p>
      <p>Verbindung Revision {request.preview.edge.revision}{request.preview.edge.label ? ` · ${request.preview.edge.label}` : ''} · {request.preview.dependency === 'none' ? 'nur visuell' :
        request.preview.dependency === 'source-before-target' ? `${request.preview.source.title} zuerst` : `${request.preview.target.title} zuerst`}</p>
      <div className="team-plan-bundle-inbox-actions"><button type="button" onClick={() => onOpenNode(request.preview.sourceNodeId)}>Erste Box ansehen</button>
        <button type="button" onClick={() => onOpenNode(request.preview.targetNodeId)}>Zweite Box ansehen</button></div>
      {canDecide ? <div className="team-plan-bundle-inbox-decision">
        <p>Übernehmen verbindet beide Aufgaben wie vorgeschlagen. Ablehnen lässt das Board unverändert. Kein Agent startet.</p>
        <label>Begründung bei Ablehnung erforderlich<input value={reason[request.id] ?? ''} maxLength={1000}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setReason((current) => ({ ...current, [request.id]: value }));
          }} /></label>
        <button type="button" disabled={Boolean(busyId) || Boolean(error)} onClick={() => void decide(request, 'approve')}>Plan übernehmen</button>
        <button type="button" disabled={Boolean(busyId) || Boolean(error) || !(reason[request.id] ?? '').trim()} onClick={() => void decide(request, 'reject')}>Ablehnen</button></div> : <small>Wartet auf Projekt-Admin.</small>}
    </li>)}</ul> : <p className="team-workspace-muted">Keine offenen Vorschläge.</p>}
    {decided.length ? <details><summary>{decided.length} entschiedene Vorschläge</summary><ul>{decided.map((request) => <li key={request.id}>
      <strong>{request.preview.source.title} → {request.preview.target.title}</strong> · {request.status === 'approved' ? 'Übernommen' : 'Abgelehnt'}
      {request.decidedByName ? ` von ${request.decidedByName}` : ''}
    </li>)}</ul></details> : null}
  </section>;
}
