import { useState } from 'react';
import { queueWorkflowIds, type QueueCardWait, type QueueOutlook, type QueueWaiting, type QueueWidth } from '../../shared/queue-cards';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { cardWaitsText } from './card-waits-language';
import { deviceRunCopy } from './device-runs-language';
import { queueCardsText } from './queue-cards-language';
import type { Mutate } from './shared';
import { workflowLabels } from './workflow-language';
import './queue-cards.css';

const SHOWN = 5;

/** How many cards the queue really keeps running, and why it is not the number that was set. */
export function QueueWidthNote({ width, deviceLimit, language }: { width: QueueWidth; deviceLimit: number | null; language: LanguagePreference }) {
  const t = queueCardsText.speak(language);
  return <>
    {width.cards > 1 ? <>{t('Bis zu {0} Karten gleichzeitig, jede in ihrem eigenen Arbeitsordner.', width.cards)} {t('Eigene Arbeitsordner beginnen beim letzten Commit. Was im Projektordner noch nicht committet ist, fehlt dort.')}</>
      : width.reason === 'no-git' ? t('Zurzeit nur eine Karte nach der anderen. Das Projekt hat noch keinen Commit, bei dem eigene Arbeitsordner beginnen könnten.')
        : width.reason === 'integrates' ? t('Zurzeit nur eine Karte nach der anderen. Fertige Karten werden automatisch in das Projekt übernommen, und die nächste baut darauf auf.')
          : t('Eine Karte nach der anderen.')}
    {deviceLimit !== null && deviceLimit < width.cards ? <> {t('Dieser Computer lässt insgesamt höchstens {0} {0|Lauf|Läufe} gleichzeitig zu.', deviceLimit)}</> : null}
  </>;
}

/** The number also limits the agents that a person starts in the project, so it can change while the queue runs. */
export function QueueWidthField({ projectId, outlook, language, mutate }: { projectId: string; outlook: QueueOutlook | null; language: LanguagePreference; mutate: Mutate }) {
  const t = queueCardsText.speak(language);
  const [busy, setBusy] = useState(false);
  async function change(capacity: number) {
    setBusy(true);
    try { await mutate(() => window.studio.setProjectRunCapacity({ projectId, capacity })); }
    finally { setBusy(false); }
  }
  return <div className="queue-width" data-queue="width">
    <label className="field-label">{t('Karten gleichzeitig')}
      <select value={outlook?.width.set ?? ''} disabled={!outlook || busy} aria-describedby="queue-width-note" onChange={event => void change(Number(event.target.value))}>
        {outlook ? null : <option value="">…</option>}
        {[1, 2, 3, 4].map(value => <option key={value} value={value}>{value}</option>)}
      </select>
    </label>
    <p className="section-copy" id="queue-width-note">
      {outlook ? <><QueueWidthNote width={outlook.width} deviceLimit={outlook.deviceLimit} language={language} /> {t('Agenten, die du selbst startest, zählen mit.')}</> : null}
    </p>
  </div>;
}

const missingCode = {
  result: 'Das Ergebnis von „{0}“ ist noch nicht übernommen',
  project: 'Die Änderungen aus „{0}“ liegen ohne Commit im Projektordner',
  behind: 'Der Arbeitsordner dieser Karte ist älter als das Ergebnis von „{0}“',
  unknown: 'Git kann nicht prüfen, ob das Ergebnis von „{0}“ schon da ist',
} as const satisfies Record<Exclude<QueueCardWait['state'], 'open' | 'release'>, string>;

function waitText(language: LanguagePreference, { title, state }: QueueCardWait): string {
  return state === 'open' ? cardWaitsText.text(language, 'Wartet auf „{0}“', title)
    : state === 'release' ? cardWaitsText.text(language, 'Freigabe offen: „{0}“ ist erledigt', title)
      : queueCardsText.text(language, missingCode[state], title);
}

export function QueueWaitingCards({ waiting, language }: { waiting: QueueWaiting; language: LanguagePreference }) {
  const t = queueCardsText.speak(language);
  if (!waiting.cards.length) return null;
  return <div className="queue-cards" data-queue="waiting">
    <strong>{t('Wartet noch')}</strong>
    <ul>{waiting.cards.map(card => <li key={card.id}><span>{card.title}</span><small>{card.waitsFor.map(wait => waitText(language, wait)).join(' · ')}</small></li>)}</ul>
    {waiting.more ? <p className="section-copy">{t('Weitere Karten warten ebenfalls.')}</p> : null}
  </div>;
}

/** What the queue takes next. Nothing is claimed by looking at it. */
export function QueueNextCards({ outlook, error, language }: { outlook: QueueOutlook | null; error: string | null; language: LanguagePreference }) {
  const t = workflowLabels(language);
  return <>
    <div className="queue-preview" data-queue="next" aria-label={t('candidates')}>
      <strong>{t('candidates')}</strong>
      {error ? <p className="inline-note" role="status">{shownFailure(language, error)}</p>
        : !outlook ? <p className="section-copy" role="status">{t('loading')}</p>
          : outlook.next.length ? <ol>{outlook.next.map(card => <li key={card.id}>{card.title}</li>)}</ol>
            : <p className="section-copy">{t('emptyQueue')}</p>}
      <p className="section-copy">{t('previewHint')}</p>
    </div>
    {outlook ? <QueueWaitingCards waiting={outlook.waiting} language={language} /> : null}
  </>;
}

/** The cards the queue has taken: those in work and those it went on without. */
export function QueueTakenCards({ snapshot, language, pauseDescription, onOpenCard, onSkip }: {
  snapshot: ProjectSnapshot; language: LanguagePreference; pauseDescription: (workflow: Workflow) => string;
  onOpenCard?: (cardId: string) => void;
  /** Without it the list only shows where the cards are. */
  onSkip?: (workflowId: string) => void;
}) {
  const t = queueCardsText.speak(language), w = workflowLabels(language);
  const [all, setAll] = useState(false), [allFinished, setAllFinished] = useState(false);
  const active = queueWorkflowIds(snapshot.queue).flatMap(id => snapshot.workflows.find(workflow => workflow.id === id) ?? []);
  const left = snapshot.workflows.filter(workflow => workflow.queueHold && !workflow.queueSkip)
    .sort((a, b) => b.queueHold!.at.localeCompare(a.queueHold!.at));
  // The agent did its part and nothing went wrong. Only a look is missing.
  const finished = left.filter(workflow => workflow.state === 'paused' && workflow.pauseReason === 'manual' && !workflow.startError && workflow.currentStep === workflow.steps.length - 1);
  const held = left.filter(workflow => !finished.includes(workflow));
  const skippable = Boolean(onSkip) && snapshot.queue.state !== 'running' && active.some(workflow => workflow.state === 'paused');

  const state = (workflow: Workflow): string => {
    if (workflow.state === 'done') return t(snapshot.sessions.some(session => session.state === 'running' && workflow.cardIds.includes(session.cardId))
      ? 'Nach der Prüfung wird nachgebessert.' : 'Das Ergebnis wird geprüft.');
    if (workflow.state !== 'running') return pauseDescription(workflow);
    const step = workflow.steps[workflow.currentStep];
    const place = t('Schritt {0} von {1} · {2}', Math.min(workflow.currentStep + 1, workflow.steps.length), workflow.steps.length,
      snapshot.columns.find(column => column.id === step?.columnId)?.name ?? w('removedColumn'));
    return workflow.slotWait ? `${deviceRunCopy(language).reasons[workflow.slotWait]} · ${place}` : place;
  };
  const row = (workflow: Workflow, text: string, skip: boolean) => {
    const card = snapshot.cards.find(item => item.id === workflow.cardIds[0]);
    const title = card?.title ?? workflow.name;
    return <li key={workflow.id}>
      <div>{card && onOpenCard ? <button type="button" className="queue-card-link" onClick={() => onOpenCard(card.id)}>{title}</button> : <span>{title}</span>}<small>{text}</small></div>
      {onSkip ? <div className="queue-card-actions"><a href={`#workflow-${workflow.id}`} aria-label={`${t('Ablauf ansehen')}: ${title}`}>{t('Ablauf ansehen')}</a>
        {skip ? <button type="button" className="secondary-button small" aria-label={`${t('Endgültig überspringen')}: ${title}`} onClick={() => onSkip(workflow.id)}>{t('Endgültig überspringen')}</button> : null}</div> : null}
    </li>;
  };
  return <>
    {active.length ? <div className="queue-cards" data-queue="active">
      <strong>{t('In Arbeit')}</strong>
      <ul>{active.map(workflow => row(workflow, state(workflow), skippable && workflow.state === 'paused'))}</ul>
      {skippable ? <p className="section-copy">{w('skipBlocked')}</p> : null}
    </div> : null}
    {finished.length ? <div className="queue-cards" data-queue="finished">
      <strong>{t('Fertig, wartet auf dich')}</strong>
      <p className="section-copy">{t('Passt das Ergebnis, zieh die Karte in die nächste Spalte.')}</p>
      <ul>{finished.slice(0, allFinished ? undefined : SHOWN).map(workflow => {
        const card = snapshot.cards.find(item => item.id === workflow.cardIds[0]);
        return row(workflow, snapshot.columns.find(column => column.id === card?.columnId)?.name ?? '', false);
      })}</ul>
      {finished.length > SHOWN && !allFinished ? <button type="button" className="secondary-button small queue-cards-more" onClick={() => setAllFinished(true)}>{t('Alle {0} zeigen', finished.length)}</button> : null}
    </div> : null}
    {held.length ? <div className="queue-cards" data-queue="held">
      <strong>{t('Zur Seite gelegt')}</strong>
      <p className="section-copy">{t('Die Warteschlange macht ohne diese Karten weiter.')}</p>
      <ul>{held.slice(0, all ? undefined : SHOWN).map(workflow => row(workflow, [shownFailure(language, workflow.queueHold!.reason),
        workflow.state === 'done' && t('Erledigt, sobald du die Karte verschiebst, archivierst oder ihr Ergebnis übernimmst.')].filter(Boolean).join(' '), workflow.state === 'paused'))}</ul>
      {held.length > SHOWN && !all ? <button type="button" className="secondary-button small queue-cards-more" onClick={() => setAll(true)}>{t('Alle {0} zeigen', held.length)}</button> : null}
    </div> : null}
  </>;
}
