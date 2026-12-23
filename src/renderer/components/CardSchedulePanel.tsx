import { useEffect, useState } from 'react';
import type { Card } from '../../shared/types';
import type { CardScheduleEvent } from '../../shared/card-schedule';
import type { Mutate } from './shared';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { cardPanelCopy } from './card-panel-language';
import './card-schedule-panel.css';

function eventDescription(event: CardScheduleEvent, language: LanguagePreference): string {
  const t = cardPanelCopy[language];
  if (event.kind === 'completion') return event.after ? t.marked : t.undone;
  if (!event.after) return t.removedDate.replace('{before}', event.before ?? '');
  return event.before ? t.changedDate.replace('{before}', event.before).replace('{after}', event.after)
    : t.planned.replace('{after}', event.after);
}

export function CardSchedulePanel({ card, mutate }: { card: Card; mutate: Mutate }) {
  const language = useUiLanguage();
  const t = cardPanelCopy[language];
  const locale = languageLocale(language);
  const [draft, setDraft] = useState(card.plannedDueDate ?? '');
  const [events, setEvents] = useState<CardScheduleEvent[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { setDraft(card.plannedDueDate ?? ''); setError(''); }, [card.id, card.plannedDueDate]);
  useEffect(() => { setEvents([]); }, [card.id]);
  useEffect(() => {
    if (!expanded) return;
    let live = true;
    void window.studio.cardScheduleEvents(card.id).then((next) => { if (live) setEvents(next); })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { live = false; };
  }, [card.id, expanded]);

  async function refresh() {
    try { setEvents(await window.studio.cardScheduleEvents(card.id)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }

  async function saveDate() {
    setBusy(true); setError('');
    try {
      const saved = await mutate(() => window.studio.updateCard({ id: card.id, plannedDueDate: draft || null }));
      if (saved) await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  async function changeCompletion() {
    setBusy(true); setError('');
    try {
      const saved = await mutate(() => window.studio.setCardCompleted({ id: card.id, completed: !card.completedAt }));
      if (saved) await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  return <details className="card-detail-group card-schedule-panel" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{t.schedule}{card.completedAt ? ` · ${t.done}` : card.plannedDueDate ? ` · ${card.plannedDueDate}` : ''}</summary>
    <div className="card-detail-group-content">
      <p className="field-help">{t.scheduleHint}</p>
      <div className="card-schedule-controls">
        <label>{t.due}<input type="date" value={draft} disabled={busy || Boolean(card.archivedAt)} onChange={(event) => setDraft(event.target.value)} /></label>
        <button type="button" className="secondary-button small" disabled={busy || Boolean(card.archivedAt) || draft === (card.plannedDueDate ?? '')} onClick={() => void saveDate()}>{t.saveDate}</button>
      </div>
      <div className="card-schedule-completion">
        <span>{card.completedAt ? t.completedAt.replace('{date}', new Date(card.completedAt).toLocaleString(locale)) : t.open}</span>
        <button type="button" className="secondary-button small" disabled={busy || Boolean(card.archivedAt)} onClick={() => void changeCompletion()}>{card.completedAt ? t.reopen : t.mark}</button>
      </div>
      {events.length ? <details className="card-schedule-history"><summary>{t.history} · {events.length}{events.length === 100 ? '+' : ''}</summary><ol>{events.map((event) => <li key={event.id}><time dateTime={event.recordedAt}>{new Date(event.recordedAt).toLocaleString(locale)}</time><span>{eventDescription(event, language)}</span></li>)}</ol></details> : null}
      {error ? <p className="inline-error" role="alert">{shownFailure(language, error)}</p> : null}
    </div>
  </details>;
}
