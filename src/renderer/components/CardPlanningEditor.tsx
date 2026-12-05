import { useEffect, useState } from 'react';
import type { Card } from '../../shared/types';
import type { Mutate } from './shared';
import './card-planning-editor.css';

/** Planning text is saved independently from agent/run state and does not launch work. */
export function CardPlanningEditor({ card, mutate }: { card: Card; mutate: Mutate }) {
  const [area, setArea] = useState(card.planningArea ?? '');
  const [nextStep, setNextStep] = useState(card.nextStep ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setArea(card.planningArea ?? ''); setNextStep(card.nextStep ?? '');
    setError(''); setNotice('');
  }, [card.id]);

  const changed = area.trim() !== (card.planningArea ?? '') || nextStep.trim() !== (card.nextStep ?? '');
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || busy || card.archivedAt) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const saved = await mutate(() => window.studio.updateCard({
        id: card.id, planningArea: area.trim() || null, nextStep: nextStep.trim() || null,
      }));
      if (saved) {
        setArea(saved.planningArea ?? ''); setNextStep(saved.nextStep ?? '');
        setNotice('Planung gespeichert.');
      } else setError('Planung wurde nicht gespeichert.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  return <form className="card-planning-editor" aria-label="Kartenplanung" onSubmit={(event) => void save(event)}>
    <div className="card-planning-editor-heading"><strong>Planung</strong><span>Manuelle Richtung für diese Karte</span></div>
    <div className="card-planning-editor-fields">
      <label>Planungsbereich<input value={area} maxLength={80} disabled={busy || Boolean(card.archivedAt)}
        onChange={(event) => { setArea(event.target.value); setNotice(''); }} placeholder="z. B. Anmeldung" /></label>
      <label>Nächster Schritt<input value={nextStep} maxLength={240} disabled={busy || Boolean(card.archivedAt)}
        onChange={(event) => { setNextStep(event.target.value); setNotice(''); }} placeholder="Was sollte als Nächstes passieren?" /></label>
    </div>
    <div className="card-planning-editor-actions"><small>Die Angabe startet keinen Agenten und ersetzt keinen Laufstatus.</small>
      {changed ? <button type="button" className="text-button" disabled={busy} onClick={() => {
        setArea(card.planningArea ?? ''); setNextStep(card.nextStep ?? ''); setError(''); setNotice('');
      }}>Verwerfen</button> : null}
      <button type="submit" className="secondary-button small" disabled={!changed || busy || Boolean(card.archivedAt)}>Planung speichern</button>
    </div>
    {notice ? <p className="card-planning-editor-notice" role="status">{notice}</p> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </form>;
}
