import { useEffect, useState } from 'react';
import type { Card } from '../../shared/types';
import type { Mutate } from './shared';
import './card-planning-editor.css';

/** Planning text is saved independently from agent/run state and does not launch work. */
export function CardPlanningEditor({ card, mutate }: { card: Card; mutate: Mutate }) {
  const savedArea = card.planningArea ?? '';
  const savedStep = card.nextStep ?? '';
  const [areaDraft, setAreaDraft] = useState<{ value: string; base: string } | null>(null);
  const [stepDraft, setStepDraft] = useState<{ value: string; base: string } | null>(null);
  const area = areaDraft?.value ?? savedArea;
  const nextStep = stepDraft?.value ?? savedStep;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setAreaDraft(null); setStepDraft(null);
    setError(''); setNotice('');
  }, [card.id]);

  // Untouched fields follow the canonical card. Keep personal edits across a team approval.
  const areaChanged = area.trim() !== savedArea;
  const stepChanged = nextStep.trim() !== savedStep;
  const changed = areaChanged || stepChanged;
  const areaConflict = areaChanged && areaDraft && areaDraft.base !== savedArea;
  const stepConflict = stepChanged && stepDraft && stepDraft.base !== savedStep;
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || busy || card.archivedAt) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await mutate(() => window.studio.updateCard({
        id: card.id,
        ...(areaChanged ? { planningArea: area.trim() || null } : {}),
        ...(stepChanged ? { nextStep: nextStep.trim() || null } : {}),
      }));
      if (saved) {
        setAreaDraft(null); setStepDraft(null);
        setNotice('Planung gespeichert.');
      } else setError('Planung wurde nicht gespeichert.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  return <form className="card-planning-editor" aria-label="Kartenplanung" onSubmit={(event) => void save(event)}>
    <div className="card-planning-editor-heading"><strong>Planung</strong><span>Manuelle Richtung für diese Karte</span></div>
    <div className="card-planning-editor-fields">
      <label>Planungsbereich<input value={area} maxLength={80} disabled={busy || Boolean(card.archivedAt)}
        onChange={(event) => {
          const value = event.currentTarget.value;
          setAreaDraft(value === savedArea ? null : { value, base: areaDraft?.base ?? savedArea });
          setNotice('');
        }} placeholder="z. B. Anmeldung" /></label>
      <label>Nächster Schritt<input value={nextStep} maxLength={240} disabled={busy || Boolean(card.archivedAt)}
        onChange={(event) => {
          const value = event.currentTarget.value;
          setStepDraft(value === savedStep ? null : { value, base: stepDraft?.base ?? savedStep });
          setNotice('');
        }} placeholder="Was sollte als Nächstes passieren?" /></label>
    </div>
    {areaConflict || stepConflict ? <p className="card-planning-editor-notice" role="status">
      Die Planung wurde inzwischen geändert. {areaConflict ? `Gespeicherter Bereich: ${savedArea || 'ohne Bereich'}. ` : ''}
      {stepConflict ? `Gespeicherter nächster Schritt: ${savedStep || 'keiner'}. ` : ''}
      Mit „Planung speichern“ übernimmst du deine Eingabe.
    </p> : null}
    <div className="card-planning-editor-actions"><small>Die Angabe startet keinen Agenten und ersetzt keinen Laufstatus.</small>
      {changed ? <button type="button" className="text-button" disabled={busy} onClick={() => {
        setAreaDraft(null); setStepDraft(null); setError(''); setNotice('');
      }}>Verwerfen</button> : null}
      <button type="submit" className="secondary-button small" disabled={!changed || busy || Boolean(card.archivedAt)}>Planung speichern</button>
    </div>
    {notice ? <p className="card-planning-editor-notice" role="status">{notice}</p> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </form>;
}
