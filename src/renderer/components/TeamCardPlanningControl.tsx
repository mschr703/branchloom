import { useEffect, useState } from 'react';

const hidden = '[Sensitive planning text hidden]';
type Plan = { planningArea: string | null; nextStep: string | null; revision: number };
type Props = {
  workspaceId: string; projectId: string; expectedMemberId?: string; card: Plan & { id: string };
  canApply: boolean; offline?: boolean; onReload: () => Promise<void>; onSaved?: () => void;
  onEditing?: (dirty: boolean) => void;
};

/** Canonical planning fields are read-only for members without direct approval rights. */
export function TeamCardPlanningControl(props: Props) {
  const { workspaceId, projectId, card } = props;
  const protectedText = card.planningArea === hidden || card.nextStep === hidden;
  return <PlanningFields key={JSON.stringify([workspaceId, projectId, props.expectedMemberId, card.id, props.canApply, protectedText])}
    {...props} protectedText={protectedText} />;
}

function PlanningFields({ workspaceId, projectId, expectedMemberId, card, canApply, offline, onReload, onSaved, onEditing, protectedText }: Props & { protectedText: boolean }) {
  const [draft, setDraft] = useState<{ area: string; step: string; base: Plan } | null>(null);
  const [saved, setSaved] = useState<Plan | null>(null);
  const [operation, setOperation] = useState<'saving' | 'loading' | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<{ mutationId: string; uncertain: boolean } | null>(null);
  const editable = canApply && !protectedText;
  const locked = operation !== null || Boolean(offline);
  // A successful write can arrive before the next board snapshot.
  const current = saved && saved.revision > card.revision ? saved : card;
  const base = draft?.base ?? current;
  const area = draft?.area ?? current.planningArea ?? '';
  const step = draft?.step ?? current.nextStep ?? '';
  const areaChanged = area.trim() !== (base.planningArea ?? '');
  const stepChanged = step.trim() !== (base.nextStep ?? '');
  const stale = current.revision !== base.revision;
  const canSave = editable && !locked && (areaChanged || stepChanged) && (!stale || retry?.uncertain);
  const dirty = editable && (areaChanged || stepChanged || retry?.uncertain || operation === 'saving');
  useEffect(() => { onEditing?.(dirty); }, [dirty, onEditing]);
  useEffect(() => () => onEditing?.(false), [onEditing]);

  function edit(values: { area?: string; step?: string }, against?: Plan) {
    if (!editable || locked) return;
    setDraft(previous => {
      const base = against ?? previous?.base ?? current;
      const area = values.area ?? previous?.area ?? base.planningArea ?? '';
      const step = values.step ?? previous?.step ?? base.nextStep ?? '';
      return area === (base.planningArea ?? '') && step === (base.nextStep ?? '') ? null : { area, step, base };
    });
    setRetry(null); setError('');
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    const mutationId = retry?.mutationId ?? crypto.randomUUID();
    setOperation('saving'); setError('');
    try {
      const result = await window.studio.setTeamCardPlanning({ workspaceId, projectId, cardId: card.id,
        ...(expectedMemberId && { expectedMemberId }),
        planningArea: area.trim() || null, nextStep: step.trim() || null,
        expectedRevision: base.revision, mutationId });
      setSaved(result); setDraft(null); setRetry(null);
      setOperation('loading');
      onSaved?.();
      try { await onReload(); }
      catch { setError('Planung gespeichert. Der aktuelle Teamstand konnte noch nicht neu geladen werden.'); }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      const uncertain = message.includes('Coordinator is unavailable');
      setRetry({ mutationId, uncertain });
      setError(uncertain ? 'Verbindung unterbrochen. Die Änderung kann bereits gespeichert sein.' :
        message.includes('changed') ? 'Die Karte wurde geändert. Lade den aktuellen Stand und prüfe deine Eingaben erneut.' : message);
    } finally { setOperation(null); }
  }
  return <form className="team-card-planning" aria-label="Gemeinsame Kartenplanung" onSubmit={(event) => void save(event)}>
    <div className="team-card-planning-heading"><strong>Planung</strong><span>{editable ? 'Verbindlich für das Team' : 'Bestätigter Stand'}</span></div>
    <div className="team-card-planning-fields">
      <label>Planungsbereich<input aria-label="Gemeinsamer Planungsbereich" value={editable ? area : card.planningArea ?? ''} maxLength={80}
        readOnly={!editable} disabled={locked}
        onChange={(event) => edit({ area: event.currentTarget.value })} placeholder="Noch nicht festgelegt" /></label>
      <label>Nächster Schritt<input aria-label="Gemeinsamer nächster Schritt" value={editable ? step : card.nextStep ?? ''} maxLength={240}
        readOnly={!editable} disabled={locked}
        onChange={(event) => edit({ step: event.currentTarget.value })} placeholder="Noch nicht festgelegt" /></label>
    </div>
    {editable && stale && !retry?.uncertain && <div className="inline-note" role="status">
      Die Karte hat sich geändert. Prüfe deine Eingaben vor dem Speichern.
      <div>Planungsbereich im Team · <bdi>{current.planningArea || 'Noch nicht festgelegt'}</bdi></div>
      <div>Nächster Schritt im Team · <bdi>{current.nextStep || 'Noch nicht festgelegt'}</bdi></div>
      <button type="button" className="text-button" disabled={locked} onClick={() => edit({
        area: areaChanged ? area : current.planningArea ?? '', step: stepChanged ? step : current.nextStep ?? '',
      }, current)}>Meine Änderungen behalten</button>
      <button type="button" className="text-button" disabled={locked}
        onClick={() => edit({ area: current.planningArea ?? '', step: current.nextStep ?? '' }, current)}>Meine Eingaben verwerfen</button>
    </div>}
    {editable ? <div className="team-card-planning-actions"><button type="submit" className="secondary-button small"
      disabled={!canSave}>{retry?.uncertain ? 'Dieselbe Änderung prüfen' : 'Planung speichern'}</button></div> : null}
    {protectedText ? <small>Diese Planung enthält vertraulichen Text. Bearbeite sie auf dem Host.</small> : null}
    {editable && error ? <p role="alert" className="inline-error">{error} <button type="button" className="text-button" disabled={locked}
      onClick={() => void onReload().then(() => setError('')).catch(() => setError('Der Teamstand ist noch nicht erreichbar.'))}>Aktuellen Stand laden</button></p> : null}
  </form>;
}
