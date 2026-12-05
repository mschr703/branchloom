import { useRef, useState } from 'react';

const hidden = '[Sensitive planning text hidden]';

/** Canonical planning fields are read-only for members without direct approval rights. */
export function TeamCardPlanningControl({ workspaceId, projectId, card, canApply, onReload, onSaved }: {
  workspaceId: string; projectId: string;
  card: { id: string; planningArea: string | null; nextStep: string | null; revision: number };
  canApply: boolean; onReload: () => Promise<void>; onSaved?: () => void;
}) {
  const [area, setArea] = useState(card.planningArea ?? '');
  const [step, setStep] = useState(card.nextStep ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mutationId = useRef<string | null>(null);
  const protectedText = card.planningArea === hidden || card.nextStep === hidden;
  const changed = area.trim() !== (card.planningArea ?? '') || step.trim() !== (card.nextStep ?? '');
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canApply || protectedText || !changed || busy) return;
    setBusy(true); setError('');
    try {
      await window.studio.setTeamCardPlanning({ workspaceId, projectId, cardId: card.id,
        planningArea: area.trim() || null, nextStep: step.trim() || null,
        expectedRevision: card.revision, mutationId: mutationId.current ??= crypto.randomUUID() });
      mutationId.current = null;
      onSaved?.();
      try { await onReload(); }
      catch { setError('Planung gespeichert. Der aktuelle Teamstand konnte noch nicht neu geladen werden.'); }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message.includes('changed') ? 'Die Karte wurde geändert. Lade den aktuellen Stand und prüfe deine Eingaben erneut.' : message);
    } finally { setBusy(false); }
  }
  return <form className="team-card-planning" aria-label="Gemeinsame Kartenplanung" onSubmit={(event) => void save(event)}>
    <div className="team-card-planning-heading"><strong>Planung</strong><span>{canApply ? 'Verbindlich für das Team' : 'Bestätigter Stand'}</span></div>
    <div className="team-card-planning-fields">
      <label>Planungsbereich<input aria-label="Gemeinsamer Planungsbereich" value={area} maxLength={80}
        readOnly={!canApply || protectedText} disabled={busy}
        onChange={(event) => { setArea(event.currentTarget.value); mutationId.current = null; }} placeholder="Noch nicht festgelegt" /></label>
      <label>Nächster Schritt<input aria-label="Gemeinsamer nächster Schritt" value={step} maxLength={240}
        readOnly={!canApply || protectedText} disabled={busy}
        onChange={(event) => { setStep(event.currentTarget.value); mutationId.current = null; }} placeholder="Noch nicht festgelegt" /></label>
    </div>
    {canApply && !protectedText ? <div className="team-card-planning-actions"><button type="submit" className="secondary-button small"
      disabled={!changed || busy}>Planung speichern</button></div> : null}
    {protectedText ? <small>Diese Planung enthält vertraulichen Text. Bearbeite sie auf dem Host.</small> : null}
    {error ? <p role="alert" className="inline-error">{error} <button type="button" className="text-button"
      onClick={() => void onReload().then(() => { mutationId.current = null; setError(''); })}>Aktuellen Stand laden</button></p> : null}
  </form>;
}
