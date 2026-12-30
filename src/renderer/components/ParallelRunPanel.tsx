import { useEffect, useRef, useState } from 'react';
import type { CardWait } from '../../shared/card-waits';
import { PROJECT_CAPACITIES, type CardRunGate } from '../../shared/parallel-runs';
import type { Card } from '../../shared/types';
import type { Mutate } from './shared';
import { useCardText } from './card-phrases-language';
import { useTypedText } from '../typed-text';

export function ParallelRunPanel({ card, waits, mutate, onGate }: { card: Card; waits?: CardWait[]; mutate: Mutate; onGate: (gate: CardRunGate | null) => void }) {
  const t = useCardText();
  const [gate, setGate] = useState<CardRunGate | null>(null);
  const [error, setError] = useState('');
  const [reportId, setReportId] = useState('');
  const [dependencyId, setDependencyId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useRef<() => void>(undefined);

  function accept(next: CardRunGate) {
    setGate(next);
    onGate(next);
  }

  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const next = await window.studio.cardRunGate(card.id);
        if (active) { accept(next); setError(''); }
      } catch (reason) {
        if (active) { setGate(null); onGate(null); setError(t.message(reason)); }
      }
    };
    setGate(null); onGate(null); setReportId(''); setDependencyId(''); setNote('');
    refresh.current = () => void read();
    void read();
    const timer = window.setInterval(() => void read(), 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [card.id, onGate]);

  // The field „Wartet auf“ decides whether the card may start. The button must not lag behind it.
  const links = JSON.stringify(waits?.map((wait) => [wait.cardId, wait.state]));
  const known = useRef(links);
  useEffect(() => {
    if (known.current === links) return;
    known.current = links;
    refresh.current?.();
  }, [links]);

  async function changeCapacity(capacity: number) {
    setBusy(true); setError('');
    try {
      const updated = await mutate(() => window.studio.setProjectRunCapacity({ projectId: card.projectId, capacity }));
      if (updated !== null) accept(await window.studio.cardRunGate(card.id));
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  const blockedWithQa = gate?.dependencies.filter((item) => item.status === 'blocked' && item.reports.length) ?? [];
  const selected = blockedWithQa.find((item) => item.prerequisiteCardId === dependencyId) ?? blockedWithQa[0];
  useTypedText(!!selected && !!note.trim());

  async function approve(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true); setError('');
    try {
      const next = await mutate(() => window.studio.approveCardDependency({ cardId: card.id, prerequisiteCardId: selected.prerequisiteCardId, qaReportId: reportId, note }));
      if (next) { accept(next); setNote(''); setReportId(''); }
    } catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }

  return <section className="stacked-form" aria-label={t('Parallele Kartenläufe')}>
    <div className="section-heading"><h3>{t('Parallele Läufe')}</h3></div>
    {gate ? <>
      <label className="field-label">{t('Agenten gleichzeitig im Projekt')}
        <select value={gate.capacity} disabled={busy} onChange={(event) => void changeCapacity(Number(event.target.value))}>
          {PROJECT_CAPACITIES.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <p className="run-meta" role="status">{t('{0} von {1} Plätzen belegt.', gate.runningCount, gate.capacity)}</p>
      {gate.device?.limit ? <p className="field-help">{t('Auf diesem Gerät laufen höchstens {0} gleichzeitig, über alle Projekte. Es gilt der kleinere Wert.', gate.device.limit)}</p> : null}
      {gate.running.length ? <ul>{gate.running.map((run) => <li key={run.sessionId}>{run.title} · {run.worktreePath ? t('eigener Worktree') : t('Projektordner')}</li>)}</ul> : null}
      {selected ? <form className="stacked-form" onSubmit={(event) => void approve(event)}>
        {blockedWithQa.length > 1 ? <label className="field-label">{t('Vorgänger')}<select value={selected.prerequisiteCardId} onChange={(event) => { setDependencyId(event.target.value); setReportId(''); }}>
          {blockedWithQa.map((item) => <option key={item.prerequisiteCardId} value={item.prerequisiteCardId}>{item.prerequisiteTitle}</option>)}
        </select></label> : null}
        <label className="field-label">{t('Bestandenen QA-Bericht auswählen')}<select required value={reportId} onChange={(event) => setReportId(event.target.value)}><option value="">{t('Bericht wählen')}</option>{selected.reports.map((report) => <option key={report.id} value={report.id}>{t.date(report.endedAt)} · {report.id.slice(0, 8)}</option>)}</select></label>
        <label className="field-label">{t('Warum darf die nächste Karte starten?')}<textarea required minLength={10} maxLength={1000} rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <button className="secondary-button" type="submit" disabled={busy || !reportId || note.trim().length < 10}>{t('Vorgänger freigeben')}</button>
      </form> : null}
      {gate.blockers.map((blocker) => <p className="inline-note" key={blocker}>{t.message(blocker)}</p>)}
      <p className="field-help">{t('Parallele Agenten brauchen getrennte Git-Worktrees. Eine Freigabe startet keinen Agenten.')}</p>
    </> : <p role="status" className="inline-note">{t('Startbedingungen werden geprüft…')}</p>}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;
}
