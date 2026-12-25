import type { Card, ProjectSnapshot } from '../../shared/types';
import { cardQuestionText } from './card-questions-language';
import { StartManagerCard } from './ManagerReport';
import { managerWatchText } from './manager-watch-language';
import { goalText } from './project-goal-language';

/** On a card that the manager created or that belongs to a goal: where that came from, and the start that waits for the person. */
export function ManagerCardNotice({ snapshot, card, blocked, onStarted }: { snapshot: ProjectSnapshot; card: Card; blocked: boolean; onStarted: () => unknown }) {
  const t = managerWatchText.useText(), mark = snapshot.managerCards?.[card.id];
  const goal = !snapshot.team && !mark?.because && snapshot.goals?.find(item => !item.reachedAt && item.cards.some(({ cardId }) => cardId === card.id));
  if (!mark || goal && (!mark.held || card.archivedAt)) return goal ? <p className="field-help">{goalText.text(t.language, 'Gehört zum Ziel „{0}“', goal.title)}.</p> : null;
  const agent = snapshot.agents.find(({ id }) => id === mark.agentId)?.name, queued = snapshot.queue.state === 'running';
  const from = mark.because ? t('Vom Manager angelegt, aufgefallen bei „{0}“.', mark.because) : goal ? `${goalText.text(t.language, 'Gehört zum Ziel „{0}“', goal.title)}.` : t('Vom Manager angelegt.');
  if (!mark.held || card.archivedAt) return <p className="field-help">{from}</p>;
  const asks = snapshot.cardQuestions?.[card.id];
  return <div className="phase-start"><p role="status">{from} {queued ? t('Danach nimmt die Automatik sie in ihrer Reihenfolge.') : null}
    {asks ? ` ${cardQuestionText.text(t.language, 'Unten {0|steht|stehen} noch {0} {0|kurze Frage|kurze Fragen} dazu.', asks)}` : null}</p>
    <StartManagerCard cardId={card.id} title={card.title} primary={!asks} disabled={blocked || (!queued && !agent)} label={queued ? t('Freigeben') : agent ? t('Mit {0} starten', agent) : t('Starten')} onStarted={onStarted} /></div>;
}
