import { AgentIdentity } from './AgentIdentity';
import { managerReplyLabel } from './manager-reply-language';
import { useUiLanguage } from '../ui-language';
import { useEffect, useRef, useState } from 'react';
import type { TeamCardPlanningRequest, TeamCardPlanningSource } from '../../main/team-card-planning-requests';
import { validCalendarDate } from '../../shared/card-schedule';
import './team-card-planning-requests.css';

const hidden = '[Sensitive planning text hidden]';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Proposal history is separate from the canonical planning fields and never starts work. */
export function TeamCardPlanningRequests({ workspaceId, projectId, card, canPropose, canDecide, offline, onReload,
  focusProposal, focusRequestId, focusToken = 0 }: {
  workspaceId: string; projectId: string;
  card: { id: string; planningArea: string | null; nextStep: string | null;
    plannedDueDate?: string | null; revision: number };
  canPropose: boolean; canDecide: boolean; offline: boolean; onReload: () => Promise<void>;
  focusProposal?: boolean; focusRequestId?: string | null; focusToken?: number;
}) {
  const language = useUiLanguage();
  const [requests, setRequests] = useState<TeamCardPlanningRequest[]>([]);
  const [listState, setListState] = useState<'loading' | 'current' | 'stale'>('loading');
  const [hasConfirmedList, setHasConfirmedList] = useState(false);
  const [area, setArea] = useState(card.planningArea ?? '');
  const [step, setStep] = useState(card.nextStep ?? '');
  const [date, setDate] = useState(card.plannedDueDate ?? '');
  const [rationale, setRationale] = useState('');
  const [baseRevision, setBaseRevision] = useState(card.revision);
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
  const staleDraft = card.revision !== baseRevision;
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
        if (active && generation === currentGeneration) { setRequests([]); setHasConfirmedList(false); setListState('stale'); setSourceReview(null); setError(`Anträge nicht verfügbar: ${message(reason)}`); }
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
    if (date && !validCalendarDate(date)) { setError('Bitte einen gültigen Kalendertag wählen.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await window.studio.proposeTeamCardPlanning({ workspaceId, projectId, cardId: card.id,
        planningArea: area.trim() || null, nextStep: step.trim() || null,
        ...(date === (card.plannedDueDate ?? '') ? {} : { plannedDueDate: date || null }),
        rationale: rationale.trim(),
        baseRevision, mutationId: proposalMutation.current ??= crypto.randomUUID() });
      proposalMutation.current = null;
      setRationale(''); setNotice('Vorschlag eingereicht. Die bestätigte Karte bleibt unverändert.');
      setRefresh((value) => value + 1);
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function inspectSource(request: TeamCardPlanningRequest): Promise<TeamCardPlanningSource> {
    const source = await window.studio.teamCardPlanningSource({ workspaceId, projectId,
      cardId: card.id, requestId: request.id });
    if (source.requestId !== request.id || source.sourceMessageId !== request.sourceMessageId ||
      source.sourceManagerReplyId !== request.sourceManagerReplyId)
      throw new Error('Der Host lieferte eine andere Quelle.');
    return source;
  }

  async function openSource(request: TeamCardPlanningRequest) {
    if (offline || sourceLoadingId) return;
    setSourceLoadingId(request.id); setError(''); setSourceReview(null);
    try { setSourceReview(await inspectSource(request)); }
    catch (reason) { setError(`Quelle nicht abrufbar: ${message(reason)}`); }
    finally { setSourceLoadingId(null); }
  }

  async function decide(request: TeamCardPlanningRequest, decision: 'accept' | 'reject') {
    if (!canDecide || offline || listState !== 'current' || busy || request.status !== 'pending') return;
    const reason = (decisionReason[request.id] ?? '').trim();
    if (decision === 'reject' && !reason) { setError('Für eine Ablehnung ist eine Begründung nötig.'); return; }
    const key = `${request.id}:${decision}`;
    const retained = decisionMutations.current.get(key);
    const mutationId = retained?.reason === reason ? retained.id : crypto.randomUUID();
    decisionMutations.current.set(key, { id: mutationId, reason });
    setBusy(true); setError(''); setNotice('');
    try {
      if (decision === 'accept' && request.sourceMessageId) {
        const source = await inspectSource(request);
        if (!source.available) throw new Error('Die Quelle ist nicht mehr verfügbar. Der Vorschlag kann nur abgelehnt werden.');
        setSourceReview(source);
      }
      await window.studio.decideTeamCardPlanning({ workspaceId, projectId, cardId: card.id,
        requestId: request.id, decision, reason, expectedRevision: request.baseRevision, mutationId });
      decisionMutations.current.delete(key);
      if (request.id === focusRequestId) setDecidedFocus(focusKey);
      setSourceReview(null);
      setNotice(decision === 'accept' ? 'Vorschlag übernommen.' : 'Vorschlag mit Begründung abgelehnt.');
      setRefresh((value) => value + 1);
      if (decision === 'accept') {
        try { await onReload(); }
        catch { setError('Vorschlag übernommen. Der aktuelle Board-Stand konnte noch nicht geladen werden.'); }
      }
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  const pending = requests.filter((request) => request.status === 'pending');
  return <section className="team-planning-requests" aria-label="Planungsvorschläge">
    <div className="team-card-planning-heading"><strong>Vorschläge</strong><span role="status">{listState === 'current' ? `${pending.length} offen` : listState === 'loading' ? 'Host-Stand wird geprüft…' : hasConfirmedList ? `${pending.length} offen · letzter bestätigter Stand` : 'Host-Stand nicht verfügbar'}</span></div>
    {canPropose && !canDecide && !protectedText ? <form onSubmit={(event) => void submit(event)}>
      <p>Schlag eine Änderung vor. Owner oder Projekt-Admin prüft sie vor der Übernahme.</p>
      <div className="team-card-planning-fields">
        <label>Planungsbereich<input id={`team-proposal-area-${card.id}`} aria-label="Vorgeschlagener Planungsbereich" value={area} maxLength={80}
          disabled={busy || offline} onChange={(event) => { setArea(event.currentTarget.value); proposalMutation.current = null; }} /></label>
        <label>Nächster Schritt<input aria-label="Vorgeschlagener nächster Schritt" value={step} maxLength={240}
          disabled={busy || offline} onChange={(event) => { setStep(event.currentTarget.value); proposalMutation.current = null; }} /></label>
        <label>Termin<input type="date" aria-label="Vorgeschlagener Termin" value={date}
          disabled={busy || offline} onChange={(event) => { setDate(event.currentTarget.value); proposalMutation.current = null; }} /></label>
        <label>Warum diese Änderung?<textarea aria-label="Begründung des Planungsvorschlags" value={rationale} maxLength={500}
          disabled={busy || offline} onChange={(event) => { setRationale(event.currentTarget.value); proposalMutation.current = null; }} /></label>
      </div>
      {staleDraft ? <p role="status">Die Karte hat sich geändert. Dein Entwurf bleibt erhalten. Prüfe den neuen Stand, bevor du ihn einreichst.
        <button type="button" className="text-button" onClick={() => {
          setArea(card.planningArea ?? ''); setStep(card.nextStep ?? ''); setDate(card.plannedDueDate ?? '');
          setBaseRevision(card.revision);
          proposalMutation.current = null;
        }}>Entwurf auf aktuellen Stand zurücksetzen</button></p> : null}
      <button type="submit" className="secondary-button small" disabled={busy || offline || staleDraft || !rationale.trim()}>Zur Prüfung einreichen</button>
    </form> : null}
    {pending.map((request) => <article className="team-planning-request" id={`team-planning-request-${request.id}`}
      data-focused={focusRequestId === request.id || undefined} key={request.id}>
      <div><strong>{request.authorName}</strong><time dateTime={request.createdAt}>{new Date(request.createdAt).toLocaleString('de-DE',
        { dateStyle: 'short', timeStyle: 'short' })}</time></div>
      <dl className="team-planning-change">
        <dt>Bereich</dt><dd>{request.planningArea || 'Ohne Bereich'}</dd>
        <dt>Nächster Schritt</dt><dd>{request.nextStep || 'Ohne nächsten Schritt'}</dd>
        {request.updatesPlannedDueDate && <><dt>Termin</dt><dd>{request.plannedDueDate ?? 'Kein Termin'}</dd></>}
        <dt>Grund</dt><dd>{request.rationale}</dd>
      </dl>
      {request.sourceMessageId ? <p className="inline-note" title={request.sourceMessageId}>
        Quelle: {request.sourceManagerReplyId ? 'Manager-Antwort' : 'Teamnachricht'} · Nachricht #{request.sourceMessageId.slice(0, 8)}
        {request.sourceManagerReplyId ? ` · Antwort #${request.sourceManagerReplyId.slice(0, 8)}` : ''}
      </p> : null}
      {request.sourceMessageId ? <button type="button" className="text-button" disabled={offline || listState !== 'current' || Boolean(sourceLoadingId)}
        onClick={() => void openSource(request)}>{sourceLoadingId === request.id ? 'Lade Quelle…' : 'Quelle prüfen'}</button> : null}
      {sourceReview?.requestId === request.id ? <div className="team-planning-source" aria-label="Gespeicherte Planungsquelle">
        {sourceReview.available ? <>
          <strong>Gespeicherte Teamnachricht</strong>
          <small>{sourceReview.message!.authorName} · {new Date(sourceReview.message!.createdAt).toLocaleString('de-DE')}</small>
          <p>{sourceReview.message!.body}</p>
          {sourceReview.managerReply ? <><strong>Manager-Antwort · <AgentIdentity name={sourceReview.managerReply.agentName} kind="codex" role="management" /></strong>
            <small>{new Date(sourceReview.managerReply.createdAt).toLocaleString('de-DE')}</small>
            <p className="team-decision-question">{sourceReview.managerReply.question}</p>
            <p>{sourceReview.managerReply.restricted ? managerReplyLabel(language)('restricted') : sourceReview.managerReply.body}</p></> : null}
        </> : <p role="alert">Die verknüpfte Nachricht oder Manager-Antwort ist nicht mehr verfügbar. Nicht übernehmen; bei Bedarf mit Grund ablehnen.</p>}
      </div> : null}
      {request.baseRevision !== card.revision ? <small>Die Karte hat sich seither geändert. Erst den aktuellen Stand prüfen.</small> : null}
      {canDecide ? <div className="team-planning-request-actions">
        <p>Übernehmen aktualisiert die Kartenplanung. Ablehnen speichert deinen Grund und lässt die Karte unverändert. Kein Agent startet.</p>
        <input aria-label={`Entscheidungsgrund für ${request.authorName}`} placeholder="Grund für Ablehnung" maxLength={500}
          value={decisionReason[request.id] ?? ''} disabled={busy || offline || listState !== 'current'}
          onChange={(event) => { const reason = event.currentTarget.value;
            setDecisionReason((current) => ({ ...current, [request.id]: reason }));
            decisionMutations.current.delete(`${request.id}:reject`); }} />
        <button type="button" className="secondary-button small" disabled={busy || offline || listState !== 'current' || request.baseRevision !== card.revision ||
          Boolean(request.sourceMessageId && (sourceReview?.requestId !== request.id || !sourceReview.available))}
          onClick={() => void decide(request, 'accept')}>Übernehmen</button>
        <button type="button" className="text-button" disabled={busy || offline || listState !== 'current' || !decisionReason[request.id]?.trim()}
          onClick={() => void decide(request, 'reject')}>Ablehnen</button>
      </div> : null}
    </article>)}
    {requests.some((request) => request.status !== 'pending') ? <details><summary>Frühere Entscheidungen</summary>
      {requests.filter((request) => request.status !== 'pending').map((request) => <p key={request.id}>
        {request.status === 'accepted' ? 'Übernommen' : 'Abgelehnt'} · {request.authorName} · {request.rationale}
        {request.decisionReason ? ` · ${request.decisionReason}` : ''}</p>)}
    </details> : null}
    {focusRequestId && decidedFocus !== focusKey && listState === 'current' && !pending.some((request) => request.id === focusRequestId) ?
      <p role="status" className="inline-note">Der verknüpfte Antrag ist nicht mehr offen oder liegt außerhalb der geladenen 100 Kartenanträge. Prüfe den aktuellen Kartenstand.</p> : null}
    {offline ? <p className="inline-note">Verbindung unterbrochen. Vorschläge und Entscheidungen warten auf den Koordinator.</p> : null}
    {notice ? <p role="status" className="inline-note">{notice}</p> : null}
    {error ? <p role="alert" className="inline-error">{error}</p> : null}
  </section>;
}
