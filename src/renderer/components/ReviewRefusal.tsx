import { queueRetry } from '../../shared/queue-cards';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import { languageLocale, type LanguagePreference } from '../language';
import { goesBackToQueue, type OpenRefusal, type RefusalWay } from '../review-refusal';
import { ResultReport } from './ResultReport';
import { reviewRefusalText } from './review-refusal-language';
import type { Mutate } from './shared';
import { reviewedStep } from './WorkflowManualReview';
import './review-refusal.css';

/** What the independent review said about the version it did not release. */
export function ReviewRefusal({ refusal, snapshot, language, cardId, onOpenCard }: {
  refusal: OpenRefusal; snapshot: ProjectSnapshot; language: LanguagePreference;
  /** On its own page a card shows only what concerns it. */ cardId?: string; onOpenCard?: (id: string) => void;
}) {
  const t = reviewRefusalText.speak(language);
  const cards = refusal.cards.filter(card => !cardId || card.cardId === cardId);
  const reviewer = snapshot.agents.find(agent => agent.id === refusal.reviewerId)?.name;
  const locale = languageLocale(language);
  return <section className="review-refusal" aria-label={t('Antwort der unabhängigen Prüfung')}>
    <p className="review-refusal-head" role="status"><strong>{reviewer ? t('{0} hat diese Fassung nicht freigegeben.', reviewer)
      : t('Die unabhängige Prüfung hat diese Fassung nicht freigegeben.')}</strong>
      {cards[0] && <time dateTime={cards[0].at}>{new Date(cards[0].at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</time>}</p>
    {cards.map(({ cardId: id, sessionId, text }) => {
      const title = refusal.cards.length > 1 && !cardId ? snapshot.cards.find(card => card.id === id)?.title : undefined;
      return <div key={sessionId}>
        {title && (onOpenCard ? <button type="button" className="text-button" onClick={() => onOpenCard(id)}>{title}</button> : <h4>{title}</h4>)}
        <ResultReport text={text} language={language} />
      </div>;
    })}
  </section>;
}

/** The same on the page of one card, where its result could be adopted all the same. */
export function CardRefusal(props: { refusal: OpenRefusal; workflow: Workflow; snapshot: ProjectSnapshot; cardId: string; language: LanguagePreference; mutate: Mutate }) {
  return <>
    <ReviewRefusal refusal={props.refusal} snapshot={props.snapshot} cardId={props.cardId} language={props.language} />
    <div className="review-refusal-ways"><p>{props.refusal.note}</p><RefusalWays refusal={props.refusal} workflow={props.workflow} snapshot={props.snapshot} mutate={props.mutate} /></div>
  </>;
}

/** Corrects the refused version or has it reviewed again. */
export function goOnAfterRefusal(snapshot: ProjectSnapshot, workflow: Workflow, { correct }: RefusalWay): Promise<Workflow> {
  const more = correct ? { correct } : {};
  return goesBackToQueue(snapshot, workflow) ? window.studio.retryQueueCard({ ...queueRetry(workflow), ...more })
    : window.studio.setWorkflowState({ id: workflow.id, state: 'running', expected: reviewedStep(workflow), ...more });
}

export function RefusalWays({ refusal, workflow, snapshot, mutate, disabled }: { refusal: OpenRefusal; workflow: Workflow; snapshot: ProjectSnapshot; mutate: Mutate; disabled?: boolean }) {
  return refusal.ways.map((way, index) => <button key={way.label} type="button" className={index ? 'secondary-button small' : 'primary-button small'} disabled={disabled}
    onClick={() => void mutate(() => goOnAfterRefusal(snapshot, workflow, way))}>{way.label}</button>);
}
