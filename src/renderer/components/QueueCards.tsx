import { useState } from 'react';
import { PROJECT_CAPACITIES } from '../../shared/parallel-runs';
import { RotateCcw } from 'lucide-react';
import { queueRetry, queueWorkflowIds, triesAgain, waitsForALook, type QueueCardWait, type QueueOutlook, type QueueWaiting, type QueueWidth } from '../../shared/queue-cards';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { INBOX_CHANGED_EVENT } from '../decision-navigation';
import { queueReason } from '../queue-reason';
import { openRefusal } from '../review-refusal';
import { cardWaitsText } from './card-waits-language';
import { deviceRunCopy } from './device-runs-language';
import { ListGlide } from './ListGlide';
import { queueCardsText } from './queue-cards-language';
import type { Mutate } from './shared';
import { workflowLabels } from './workflow-language';
import { workflowPauseDescription } from './workflow-pause';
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
        {PROJECT_CAPACITIES.map(value => <option key={value} value={value}>{value}</option>)}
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
  material: 'Es fehlt noch: „{0}“',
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

/** To Do has cards, but none for the queue. */
export const leftOutText = (count: number, language: LanguagePreference): string =>
  count === 1 ? queueCardsText.text(language, 'Eine Karte in To Do hat einen eigenen Ablauf oder wurde übersprungen. Die Automatik nimmt sie nicht.')
    : queueCardsText.text(language, '{0} Karten in To Do haben einen eigenen Ablauf oder wurden übersprungen. Die Automatik nimmt sie nicht.', count);

/** Says why a split card does not stand among the next ones. */
export function QueueDividedCards({ divided, language }: { divided: QueueOutlook['divided']; language: LanguagePreference }) {
  if (!divided.length) return null;
  return <p className="section-copy" data-queue="divided">{divided.length === 1
    ? queueCardsText.text(language, '„{0}“ ist in Teilkarten aufgeteilt. Die Automatik baut nur die Teile.', divided[0]!.title)
    : queueCardsText.text(language, '{0} Karten in To Do sind in Teilkarten aufgeteilt. Die Automatik baut nur die Teile.', divided.length)}</p>;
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
            : <p className="section-copy">{outlook.leftOut ? leftOutText(outlook.leftOut, language) : t('emptyQueue')}</p>}
      {outlook ? <QueueDividedCards divided={outlook.divided} language={language} /> : null}
      <p className="section-copy">{t('previewHint')}</p>
    </div>
    {outlook ? <QueueWaitingCards waiting={outlook.waiting} language={language} /> : null}
  </>;
}

/** The run ended with a question. Its answer goes into the next run, which begins at once. */
function RunQuestion({ workflow, title, language, disabled, onAnswer }: {
  workflow: Workflow; title: string; language: LanguagePreference; disabled: boolean; onAnswer: (workflow: Workflow, answer: string) => Promise<void>;
}) {
  const t = queueCardsText.speak(language);
  const [open, setOpen] = useState(false), [answer, setAnswer] = useState('');
  if (!open) return <button type="button" className="secondary-button small" disabled={disabled} aria-label={`${t('Antworten')}: ${title}`} onClick={() => setOpen(true)}>{t('Antworten')}</button>;
  // Not a form of its own: the list also stands inside the form of the window that switches the queue.
  return <div className="queue-card-answer">
    <label><span>{t('Deine Antwort')}</span>
      <textarea autoFocus rows={3} maxLength={4000} value={answer} disabled={disabled} onChange={event => setAnswer(event.target.value)} /></label>
    <small>{t('Mit deiner Antwort macht der Agent an dieser Karte weiter.')}</small>
    <div className="queue-card-actions">
      <button type="button" className="primary-button small" disabled={disabled || !answer.trim()} onClick={() => void onAnswer(workflow, answer.trim())}>{t('Antwort senden')}</button>
      <button type="button" className="text-button" disabled={disabled} onClick={() => { setOpen(false); setAnswer(''); }}>{t('Abbrechen')}</button>
    </div>
  </div>;
}

/** The cards the queue has taken, by what they need: nothing, a look, or a new try. */
export function QueueTakenCards({ snapshot, language, mutate, beforeRetry, onOpenCard, onSkip }: {
  snapshot: ProjectSnapshot; language: LanguagePreference; mutate: Mutate;
  /** Saves what the new try needs. With `false` there is no try. */
  beforeRetry?: () => Promise<boolean>;
  onOpenCard?: (cardId: string) => void;
  /** Without it the list only shows where the cards are. */
  onSkip?: (workflowId: string) => void;
}) {
  const t = queueCardsText.speak(language), w = workflowLabels(language);
  const [all, setAll] = useState(false), [allFinished, setAllFinished] = useState(false);
  const [busy, setBusy] = useState(false);
  const activeIds = queueWorkflowIds(snapshot.queue);
  const isActive = (workflow: Workflow) => activeIds.includes(workflow.id);
  const taken = [...activeIds.flatMap(id => snapshot.workflows.find(workflow => workflow.id === id) ?? []),
    ...snapshot.workflows.filter(workflow => workflow.queueHold && !workflow.queueSkip && !isActive(workflow))
      .sort((a, b) => b.queueHold!.at.localeCompare(a.queueHold!.at))].filter(workflow => !workflow.queueReturned
    // A paused queue keeps the place of a card that is finished. Only a queue with a test still does something with it.
    && !(workflow.state === 'done' && snapshot.queue.state !== 'running' && !snapshot.queue.autoTest
      && !snapshot.sessions.some(session => session.state === 'running' && workflow.cardIds.includes(session.cardId))));
  // The agent did its part and nothing went wrong. Only a look is missing.
  const finished = taken.filter(waitsForALook);
  const held = taken.filter(workflow => !waitsForALook(workflow) && (triesAgain(workflow) || !isActive(workflow)));
  const active = taken.filter(workflow => !finished.includes(workflow) && !held.includes(workflow));
  // Without the answer the next run would only ask again.
  const again = held.filter(workflow => triesAgain(workflow) && !workflow.question);
  const works = snapshot.queue.state === 'running' || active.some(workflow => workflow.state === 'running');
  const skips = (workflow: Workflow) => workflow.state === 'paused' && (!isActive(workflow) || snapshot.queue.state !== 'running');

  /** A version the review did not release does not get better by another look. */
  const refusalWay = (workflow: Workflow) => openRefusal(workflow, snapshot.columns, language)?.ways[0];
  async function retry(workflows: Workflow[]) {
    setBusy(true);
    try {
      if (beforeRetry && !await beforeRetry()) return;
      for (const workflow of workflows) {
        const correct = refusalWay(workflow)?.correct;
        await mutate(() => window.studio.retryQueueCard({ ...queueRetry(workflow), ...(correct && { correct }) }));
      }
    } finally { setBusy(false); }
  }
  async function answerRun(workflow: Workflow, answer: string) {
    const { id, revision } = workflow.question!;
    setBusy(true);
    try {
      if (beforeRetry && !await beforeRetry()) return;
      await mutate(() => window.studio.answerAgentQuestions({ projectId: workflow.projectId, questionIds: [id], expectedRevisions: { [id]: revision }, answer }));
      window.dispatchEvent(new Event(INBOX_CHANGED_EVENT));
    } finally { setBusy(false); }
  }
  const state = (workflow: Workflow): string => {
    if (workflow.state === 'done') return t(snapshot.sessions.some(session => session.state === 'running' && workflow.cardIds.includes(session.cardId))
      ? 'Nach der Prüfung wird nachgebessert.' : 'Das Ergebnis wird geprüft.');
    if (workflow.state !== 'running') return workflowPauseDescription(workflow, language);
    const step = workflow.steps[workflow.currentStep];
    const place = t('Schritt {0} von {1} · {2}', Math.min(workflow.currentStep + 1, workflow.steps.length), workflow.steps.length,
      snapshot.columns.find(column => column.id === step?.columnId)?.name ?? w('removedColumn'));
    return workflow.slotWait ? `${deviceRunCopy(language).reasons[workflow.slotWait]} · ${place}` : place;
  };
  const row = (workflow: Workflow, text: string) => {
    const card = snapshot.cards.find(item => item.id === workflow.cardIds[0]);
    const title = card?.title ?? workflow.name, tries = again.includes(workflow), asks = held.includes(workflow) && workflow.question;
    const label = refusalWay(workflow)?.label ?? t('Noch einmal versuchen');
    return <li key={workflow.id} data-glide>
      <div>{card && onOpenCard ? <button type="button" className="queue-card-link" onClick={() => onOpenCard(card.id)}>{title}</button> : <span>{title}</span>}<small>{text}</small></div>
      {onSkip || tries || asks ? <div className="queue-card-actions">
        {onSkip ? <a href={`#workflow-${workflow.id}`} aria-label={`${t('Ablauf ansehen')}: ${title}`}>{t('Ablauf ansehen')}</a> : null}
        {onSkip && skips(workflow) ? <button type="button" className="text-button" aria-label={`${t('Endgültig überspringen')}: ${title}`} onClick={() => onSkip(workflow.id)}>{t('Endgültig überspringen')}</button> : null}
        {tries ? <button type="button" className="secondary-button small" disabled={busy} aria-label={`${label}: ${title}`}
          onClick={() => void retry([workflow])}><RotateCcw size={14} aria-hidden="true" />{label}</button> : null}
        {asks ? <RunQuestion key={asks.id} workflow={workflow} title={title} language={language} disabled={busy} onAnswer={answerRun} /> : null}
      </div> : null}
    </li>;
  };
  const hint = [works && held.some(workflow => !isActive(workflow)) && t('Die Warteschlange macht ohne diese Karten weiter.'),
    again.some(workflow => !refusalWay(workflow)) && t('Ein neuer Versuch kann wiederholen, was der Agent schon getan hat.')].filter(Boolean).join(' ');
  return <div className="queue-taken" hidden={!taken.length}>
    {active.length ? <div className="queue-cards" data-queue="active" data-glide>
      <strong>{t(works ? 'In Arbeit' : 'Schon begonnen')}</strong>
      <ul>{active.map(workflow => row(workflow, state(workflow)))}</ul>
    </div> : null}
    {finished.length ? <div className="queue-cards" data-queue="finished" data-glide>
      <strong>{t('Fertig, wartet auf dich')}</strong>
      <p className="section-copy">{t('Passt das Ergebnis, zieh die Karte in die nächste Spalte.')}</p>
      <ul>{finished.slice(0, allFinished ? undefined : SHOWN).map(workflow => {
        const card = snapshot.cards.find(item => item.id === workflow.cardIds[0]);
        return row(workflow, snapshot.columns.find(column => column.id === card?.columnId)?.name ?? '');
      })}</ul>
      {finished.length > SHOWN && !allFinished ? <button type="button" className="secondary-button small queue-cards-more" onClick={() => setAllFinished(true)}>{t('Alle {0} zeigen', finished.length)}</button> : null}
    </div> : null}
    {held.length ? <div className="queue-cards" data-queue="held" data-glide>
      <div className="queue-cards-heading"><strong>{t('Nicht fertig geworden')}</strong>
        {again.length > 1 ? <button type="button" className="text-button queue-cards-again" disabled={busy} onClick={() => void retry(again)}>{t('Alle {0} noch einmal versuchen', again.length)}</button> : null}</div>
      {hint ? <p className="section-copy">{hint}</p> : null}
      <ul>{held.slice(0, all ? undefined : SHOWN).map(workflow => row(workflow, [queueReason(workflow, snapshot.sessions, language),
        workflow.state === 'done' && t('Erledigt, sobald du die Karte verschiebst, archivierst oder ihr Ergebnis übernimmst.')].filter(Boolean).join(' ')))}</ul>
      {held.length > SHOWN && !all ? <button type="button" className="secondary-button small queue-cards-more" onClick={() => setAll(true)}>{t('Alle {0} zeigen', held.length)}</button> : null}
    </div> : null}
    <ListGlide within=".queue-taken" on={[active, finished, held].map(list => list.map(workflow => workflow.id).join()).join('|')} />
  </div>;
}
