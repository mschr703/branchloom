import { useEffect, useRef, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamPlanRequest, TeamWhiteboardPromotionPreview } from '../../shared/team-whiteboard';
import './team-plan-request-inbox.css';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

export function TeamPlanRequestInbox({ workspaceId, projectId, board, canDecide, focusRequestId, onOpenNode }: {
  workspaceId: string; projectId: string; board: CollaborativeTeamBoard | null; canDecide: boolean;
  focusRequestId?: string | null; onOpenNode: (nodeId: string) => void;
}) {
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
      setRequests([]); setLinkReview(null); setLoading(false); setError(`Anträge nicht erreichbar: ${messageOf(failure)}`);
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
    if (target) { focused.current = `${workspaceId}:${projectId}:${focusRequestId}`; target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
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
        throw new Error('Der Antrag ist seit der Einreichung veraltet. Neu prüfen oder ablehnen.');
      setLinkReview({ requestId: request.id, preview, busy: false, error: '' });
    } catch (failure) {
      if (scope === generation.current && sequence === reviewSequence.current)
        setLinkReview({ requestId: request.id, preview: null, busy: false,
          error: `Keine aktuelle Hostvorschau: ${messageOf(failure)}` });
    }
  }

  async function decide(request: TeamPlanRequest, decision: 'approve' | 'reject') {
    if (!canDecide || request.status !== 'pending' || busy) return;
    const explanation = decision === 'reject' ? reason[request.id]?.trim() ?? '' : '';
    if (decision === 'reject' && !explanation) { setError('Für eine Ablehnung ist eine Begründung nötig.'); return; }
    const previous = mutation.current;
    const attempt = previous?.requestId === request.id && previous.decision === decision && previous.reason === explanation
      ? previous : { requestId: request.id, decision, reason: explanation, id: crypto.randomUUID() };
    mutation.current = attempt; setBusy(request.id); setError(''); setNotice('');
    try {
      if (decision === 'approve' && request.existingCardId) {
        if (linkReview?.requestId !== request.id || !linkReview.preview)
          throw new Error('Die Verknüpfung braucht eine aktuelle Hostvorschau.');
        const fresh = await window.studio.previewTeamWhiteboardPromotion({ workspaceId, projectId,
          nodeId: request.nodeId, targetColumnId: request.targetColumnId,
          existingCardId: request.existingCardId });
        if (fresh.previewToken !== request.previewToken || fresh.cardId !== request.existingCardId)
          throw new Error('Der Antrag ist seit der Vorschau veraltet.');
      }
      const result = await window.studio.decideTeamPlanRequest({ workspaceId, projectId, requestId: request.id,
        decision, reason: explanation, mutationId: attempt.id });
      if (result.request.id !== request.id) throw new Error('Die Antwort gehört zu einem anderen Antrag.');
      mutation.current = null; setConfirmId('');
      setNotice(decision === 'approve' ? `Antrag freigegeben. Karte #${result.request.cardId?.slice(0, 8) ?? 'unbekannt'} wurde ${result.request.existingCardId ? 'verknüpft' : 'angelegt'}; kein Agent startete.` : 'Antrag mit Begründung abgelehnt.');
      await reload();
    } catch (failure) {
      if (decision === 'approve' && request.existingCardId) {
        setLinkReview({ requestId: request.id, preview: null, busy: false,
          error: `Hostvorschau erneut prüfen: ${messageOf(failure)}` });
      }
      setError(`${messageOf(failure)} Der Antrag wurde nicht als entschieden markiert. Aktuellen Stand laden oder dieselbe Entscheidung erneut senden.`);
    } finally { setBusy(''); }
  }

  const pending = requests.filter((request) => request.status === 'pending');
  const recent = requests.filter((request) => request.status !== 'pending').slice(0, 8);
  const visibleCard = (cardId: string | null | undefined) => board?.cards.find((card) => card.id === cardId);
  return <section className="team-plan-requests" aria-label="Planungsanträge" data-empty={!loading && !pending.length && !error || undefined}>
    <header><h3>{canDecide ? 'Whiteboard-Anträge' : 'Deine Whiteboard-Anträge'}</h3>
      <button type="button" className="team-plan-reload" onClick={() => void reload()} aria-label="Planungsanträge aktualisieren"><RefreshCw size={16} /></button></header>
    {error ? <p className="team-plan-error" role="alert">{error}</p> : null}
    {notice ? <p className="team-plan-notice" role="status">{notice}</p> : null}
    {loading ? <p className="team-plan-muted" role="status">Anträge werden geladen…</p> : pending.length === 0 && recent.length === 0 ?
      <p className="team-plan-muted">Keine offenen Anträge.</p> : <>
      {pending.length ? <ul className="team-plan-list">{pending.map((request) => <li key={request.id} tabIndex={-1} id={`team-plan-request-${request.id}`}>
        <div className="team-plan-row"><div><span className="team-plan-meta">{request.requesterName} · <time dateTime={request.createdAt}>{new Date(request.createdAt).toLocaleString('de-DE',
          { dateStyle: 'short', timeStyle: 'short' })}</time></span><strong>{request.title}</strong>
          <p>Whiteboard-Plantext: {request.description || 'Kein Plantext'}</p><small>Revision {request.sourceRevision} · {request.existingCardId ? `Karte #${request.existingCardId.slice(0, 8)} · ` : 'Neue Karte · '}Ziel: {board?.columns.find((column) => column.id === request.targetColumnId)?.name ?? 'Zielspalte nicht mehr verfügbar'}</small>
          {request.existingCardId ? <p>{visibleCard(request.existingCardId)
            ? `Zuletzt gelesener Board-Ausschnitt: ${visibleCard(request.existingCardId)!.title} · ${board?.columns.find((column) => column.id === visibleCard(request.existingCardId)!.columnId)?.name ?? 'Spalte unbekannt'} · im Board sichtbar.`
            : 'Karte im Board-Ausschnitt nicht sichtbar; Archivstatus ungeklärt. Skizze öffnen und Hostprüfung bei Entscheidung abwarten.'}</p> : null}</div>
          <button type="button" className="team-plan-open" onClick={() => onOpenNode(request.nodeId)}>Skizze öffnen <ArrowRight size={15} /></button></div>
        {canDecide ? <details className="team-plan-decision" open={confirmId === request.id} onToggle={(event) => { if (event.currentTarget.open) {
          setConfirmId(request.id);
          if (request.existingCardId && openedReview.current !== request.id) {
            openedReview.current = request.id; void reviewLink(request);
          }
        } else {
          if (openedReview.current === request.id) openedReview.current = '';
          if (confirmId === request.id) setConfirmId('');
        } }}>
          <summary>Vorschau und Entscheidung</summary><p>{request.existingCardId ? <>Bestehende Board-Karte <strong>#{request.existingCardId.slice(0, 8)}</strong> verknüpfen. Ihr Kartentext wird nicht durch den Whiteboard-Plantext ersetzt.</> : <>Neue Board-Karte: <strong>{request.title}</strong>.</>} Die Freigabe prüft die gespeicherte Box und deine Rechte erneut. Ablehnen lässt das Board unverändert. Kein Agent startet.</p>
          {request.existingCardId ? <div className="team-plan-link-review">
            {linkReview?.requestId === request.id && linkReview.preview ? <p>Frische Hostvorschau: <strong>{linkReview.preview.cardTitle}</strong> · Karte #{linkReview.preview.cardId?.slice(0, 8)} · {linkReview.preview.columnName}{linkReview.preview.archived ? ' · archiviert' : ' · aktiv'}. Whiteboard-Plantext bleibt getrennt.</p>
              : <p role={linkReview?.requestId === request.id && linkReview.error ? 'alert' : 'status'}>{linkReview?.requestId === request.id && linkReview.error ? linkReview.error : 'Hostvorschau wird geprüft…'}</p>}
            <button type="button" className="team-plan-link-refresh" disabled={busy === request.id || linkReview?.busy} onClick={() => void reviewLink(request)}>Hostvorschau erneut prüfen</button>
          </div> : null}
          <label>Begründung für Ablehnung<textarea value={reason[request.id] ?? ''} maxLength={500} disabled={busy === request.id}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setReason((current) => ({ ...current, [request.id]: value }));
              mutation.current = null;
            }} placeholder="Was soll das Mitglied überarbeiten?" /></label>
          <div className="team-plan-decision-actions"><button type="button" disabled={Boolean(busy) || Boolean(request.existingCardId && (linkReview?.requestId !== request.id || !linkReview.preview))} onClick={() => void decide(request, 'approve')}>{busy === request.id ? 'Prüft…' : request.existingCardId ? 'Verknüpfung freigeben' : 'Karte freigeben'}</button>
            <button type="button" disabled={Boolean(busy) || !(reason[request.id] ?? '').trim()} onClick={() => void decide(request, 'reject')}>Mit Begründung ablehnen</button></div>
        </details> : null}
      </li>)}</ul> : <p className="team-plan-muted">Keine offenen Anträge.</p>}
      {recent.length ? <details className="team-plan-history"><summary>Letzte Entscheidungen ({recent.length})</summary><ul>{recent.map((request) => <li key={request.id}>
        <strong>{request.title}</strong><span>{request.status === 'approved' ? 'Freigegeben' : 'Abgelehnt'}{request.decidedByName ? ` von ${request.decidedByName}` : ''}</span>
        {request.reason ? <small>{request.reason}</small> : null}</li>)}</ul></details> : null}
    </>}
  </section>;
}
