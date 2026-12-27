import { agentOfCard } from '../../shared/card-agent-choice';
import { queueTakesFrom } from '../../shared/queue-route';
import type { ProjectSnapshot } from '../../shared/types';
import { awaitsWork, shownWaitStage } from '../card-waits';
import { phraseBook } from '../phrase-book';

export const nextCardCopy = phraseBook({
  'Als Nächstes „{0}“ öffnen': ['Open “{0}” next', 'Ouvrir « {0} » ensuite', '接下来打开“{0}”', 'Далее открыть «{0}»'],
});

/** Take only IDs from the confirmed transaction. A newer board can already have started one. */
export function nextPlannedCard(snapshot: ProjectSnapshot, ids: readonly string[]) {
  if (snapshot.team || snapshot.runPause && snapshot.runPause.state !== 'active' || !snapshot.agents.some(agent => agent.enabled)) return;
  for (const id of ids) {
    const card = snapshot.cards.find(row => row.id === id && row.projectId === snapshot.project.id);
    if (!card || !awaitsWork(snapshot, card) || shownWaitStage(snapshot, card) === 'waiting') continue;
    const column = snapshot.columns.find(row => row.id === card.columnId);
    if (!column || column.autoStart || queueTakesFrom(snapshot.queue.state, column)) continue;
    if (snapshot.managerCards?.[id]?.held || snapshot.phaseWaits?.[id] || snapshot.phaseBusy?.includes(id) || snapshot.cardQuestions?.[id]) continue;
    if (snapshot.sessions.some(session => session.cardId === id) || agentOfCard(snapshot, card)?.problem) continue;
    return card;
  }
}

/** Navigation only. The card still checks the current agent, folder and start conditions. */
export function NextPlannedCard({ snapshot, ids, onOpenCard }: { snapshot: ProjectSnapshot; ids: readonly string[]; onOpenCard?: (id: string) => void }) {
  const t = nextCardCopy.useText();
  const next = onOpenCard && nextPlannedCard(snapshot, ids);
  return next ? <button className="text-button" type="button" onClick={() => onOpenCard!(next.id)}>{t('Als Nächstes „{0}“ öffnen', next.title)}</button> : null;
}
