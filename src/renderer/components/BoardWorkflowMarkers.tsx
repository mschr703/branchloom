import type { LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import type { BoardWorkflowSignal } from '../board-workflow-signals';
import { reviewRefusalText } from './review-refusal-language';

const MAX_VISIBLE_STEPS = 8;

export function BoardWorkflowMarkers({ language = 'de', cardId, signal }: { language?: LanguagePreference; cardId: string; signal: BoardWorkflowSignal }) {
  const t = boardLabels(language);
  const complete = signal.states.filter((state) => state === 'complete').length;
  const attentionState = signal.states.includes('needs_review') ? 'needs_review'
    : signal.states.includes('manual_wait') ? 'manual_wait'
      : signal.states.includes('running') ? 'running' : signal.states.includes('limit') ? 'limit' : null;
  const attentionIndex = attentionState ? signal.states.indexOf(attentionState) : -1;
  const attentionLabel = attentionState === 'needs_review' ? signal.refused ? reviewRefusalText.text(language, 'Nicht freigegeben') : t(signal.failed ? 'notFinished' : 'reviewNeeded')
    : attentionState === 'manual_wait' ? t('waitingForYou')
      : attentionState === 'running' ? t('agentActive') : null;
  return <span className="board-workflow-signal" data-attention={attentionState ?? undefined} title={signal.summary}>
    <span className="board-workflow-name" aria-hidden="true">{signal.workflowName}</span>
    <span className="board-workflow-steps" aria-hidden="true">{signal.states.slice(0, MAX_VISIBLE_STEPS).map((state, index) => <span key={index} className={`board-workflow-step ${state}${index === attentionIndex ? ' is-current' : ''}`} />)}{signal.states.length > MAX_VISIBLE_STEPS ? <span className="board-workflow-overflow">+{signal.states.length - MAX_VISIBLE_STEPS}</span> : null}</span>
    {attentionLabel ? <span className="board-workflow-attention" aria-hidden="true">{attentionLabel}</span> : null}
    <span className="board-workflow-count" aria-hidden="true">{complete}/{signal.states.length}</span>
    <span className="sr-only" id={`board-card-workflow-${cardId}`}>{signal.summary}</span>
  </span>;
}
