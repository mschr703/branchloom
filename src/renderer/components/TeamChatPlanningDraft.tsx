import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { AgentIdentity } from './AgentIdentity';

export type PlanningSource = {
  messageId: string;
  managerReplyId: string | null;
  topicCardId: string | null;
  author: string;
  body: string;
};

const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const hidden = '[Sensitive planning text hidden]';

/** Chat text is evidence for a human draft, never an instruction to change the canonical card. */
export function TeamChatPlanningDraft({ workspaceId, projectId, expectedMemberId, source, onClose }: {
  workspaceId: string; projectId: string; expectedMemberId: string; source: PlanningSource; onClose: () => void;
}) {
  const [cards, setCards] = useState<CollaborativeTeamBoard['cards']>([]);
  const [cardId, setCardId] = useState(source.topicCardId ?? '');
  const [area, setArea] = useState('');
  const [step, setStep] = useState('');
  const [rationale, setRationale] = useState('');
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [freshCard, setFreshCard] = useState<CollaborativeTeamBoard['cards'][number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<string | null>(null);
  const mutation = useRef<string | null>(null);
  const selected = cards.find((card) => card.id === cardId);
  const protectedCard = selected?.planningArea === hidden || selected?.nextStep === hidden;
  const managerAnswer = source.managerReplyId ? source.body.trim() : '';
  // Keep the entire cited answer intact. Longer or multi-line answers need a
  // person to choose one concrete next step instead of silently truncating AI text.
  const usableManagerStep = managerAnswer && managerAnswer.length <= 240 && !/[\r\n]/.test(managerAnswer)
    ? managerAnswer : null;

  useEffect(() => {
    let active = true;
    setCards([]); setLoading(true); setError(''); setFreshCard(null);
    void window.studio.teamBoard({ workspaceId, projectId, expectedMemberId }).then((board) => {
      if (!active) return;
      const available = source.topicCardId ? board.cards.filter((card) => card.id === source.topicCardId) : board.cards;
      setCards(available);
      const first = available.find((card) => card.id === source.topicCardId) ?? available[0];
      setCardId(first?.id ?? '');
      setArea(first?.planningArea ?? ''); setStep(first?.nextStep ?? '');
      setBaseRevision(first?.revision ?? null);
      setLoading(false);
    }).catch((reason) => { if (active) { setLoading(false); setError(`Planung nicht verfügbar: ${errorText(reason)}`); } });
    return () => { active = false; };
  }, [workspaceId, projectId, expectedMemberId, source.messageId, source.managerReplyId, source.topicCardId]);

  const chooseCard = (id: string) => {
    const card = cards.find((item) => item.id === id);
    setCardId(id); setArea(card?.planningArea ?? ''); setStep(card?.nextStep ?? '');
    setBaseRevision(card?.revision ?? null); setFreshCard(null); setError(''); mutation.current = null;
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || loading || !selected || protectedCard || freshCard || baseRevision === null || !rationale.trim()) return;
    setBusy(true); setError('');
    try {
      // The card may have changed while this draft was open. Do not silently
      // retarget a proposal to a newer plan or another card.
      const board = await window.studio.teamBoard({ workspaceId, projectId, expectedMemberId });
      const current = board.cards.find((card) => card.id === cardId);
      if (!current) throw new Error('Die Karte ist nicht mehr verfügbar.');
      if (current.revision !== baseRevision) {
        setFreshCard(current);
        setError('Die Karte hat sich geändert. Vergleiche den neuen Stand, bevor du den Entwurf einreichst.');
        return;
      }
      const result = await window.studio.proposeTeamCardPlanning({ workspaceId, projectId, expectedMemberId, cardId,
        planningArea: area.trim() || null, nextStep: step.trim() || null, rationale: rationale.trim(),
        baseRevision, sourceMessageId: source.messageId, sourceManagerReplyId: source.managerReplyId,
        mutationId: mutation.current ??= crypto.randomUUID() });
      if (result.request.cardId !== cardId || result.request.sourceMessageId !== source.messageId ||
        result.request.sourceManagerReplyId !== source.managerReplyId)
        throw new Error('The coordinator confirmed a different planning source.');
      setSubmitted(result.request.id);
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  return <section className="team-chat-planning-draft" aria-label="Planung aus Teamgespräch vorschlagen">
    <header><div><strong>Planung vorschlagen</strong><span>Entwurf aus {source.managerReplyId ? 'Manager-Antwort' : 'Teamnachricht'} von {source.managerReplyId
      ? <>Manager · <AgentIdentity name={source.author} kind="codex" role="management" /></> : source.author}</span></div>
      <button type="button" onClick={onClose} disabled={busy}>Schließen</button></header>
    <blockquote>{source.body}</blockquote>
    {submitted ? <p role="status">Vorschlag eingereicht (#{submitted.slice(0, 8)}). Die Karte bleibt bis zur Prüfung durch Owner oder Projekt-Admin unverändert.</p>
      : <form onSubmit={(event) => void submit(event)}>
        {loading ? <p role="status">Lade aktuelle Karten…</p> : cards.length === 0 ? <p>Für diese Quelle ist keine bestehende Karte verfügbar.</p> : <>
          <label>Karte<select aria-label="Karte für Planungsvorschlag" value={cardId} disabled={busy || Boolean(source.topicCardId)}
            onChange={(event) => chooseCard(event.currentTarget.value)}>
            {cards.map((card) => <option key={card.id} value={card.id}>{card.title}</option>)}
          </select></label>
          {protectedCard ? <p role="alert">Diese Karte enthält ausgeblendete Planungsdaten. Bitte mit einem Admin direkt an der Karte prüfen.</p> : null}
          {source.managerReplyId ? <div className="team-chat-planning-source-action">
            {usableManagerStep ? <button type="button" disabled={busy || protectedCard || Boolean(freshCard)}
              onClick={() => { setStep(usableManagerStep); mutation.current = null; setError(''); }}>
              Antwort als nächsten Schritt in Entwurf setzen</button>
              : <p>Die Manager-Antwort ist länger als ein Schritt oder mehrzeilig. Formuliere den konkreten nächsten Schritt selbst.</p>}
          </div> : null}
          {freshCard ? <div className="team-chat-planning-stale" role="status">
            <strong>Neuer Kartenstand</strong>
            <p>Planungsbereich: {freshCard.planningArea ?? 'ohne'} · Nächster Schritt: {freshCard.nextStep ?? 'ohne'}</p>
            <button type="button" onClick={() => { setArea(freshCard.planningArea ?? '');
              setStep(freshCard.nextStep ?? ''); setBaseRevision(freshCard.revision);
              setCards((current) => current.map((card) => card.id === freshCard.id ? freshCard : card));
              setFreshCard(null); setError(''); mutation.current = null;
            }}>Aktuellen Kartenstand als Entwurf laden</button>
          </div> : null}
          <label>Planungsbereich<input aria-label="Planungsbereich aus Gespräch" value={area} maxLength={80} disabled={busy}
            onChange={(event) => { setArea(event.currentTarget.value); mutation.current = null; }} /></label>
          <label>Nächster Schritt<input aria-label="Nächster Schritt aus Gespräch" value={step} maxLength={240} disabled={busy}
            onChange={(event) => { setStep(event.currentTarget.value); mutation.current = null; }} /></label>
          <label>Warum passt die Änderung?<textarea aria-label="Begründung aus Gespräch" value={rationale} maxLength={500} disabled={busy}
            onChange={(event) => { setRationale(event.currentTarget.value); mutation.current = null; }} /></label>
          <p>Du formulierst den Plan selbst. Die Nachricht ist nur eine nachvollziehbare Quelle; kein Agent startet dadurch. Erst Owner oder Projekt-Admin kann den Antrag annehmen.</p>
          <button type="submit" disabled={busy || protectedCard || Boolean(freshCard) || !rationale.trim()}>{busy ? 'Prüfe…' : 'Zur Prüfung einreichen'}</button>
        </>}
      </form>}
    {error ? <p className="team-discussion-error" role="alert">{error}</p> : null}
  </section>;
}
