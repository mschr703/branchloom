import type { Card, ProjectSnapshot } from '../../shared/types';
import { StartManagerCard } from './ManagerReport';
import { managerWatchText } from './manager-watch-language';

/** On a card that the manager created: where that came from, and the start that waits for the person. */
export function ManagerCardNotice({ snapshot, card, blocked, onStarted }: { snapshot: ProjectSnapshot; card: Card; blocked: boolean; onStarted: () => unknown }) {
  const t = managerWatchText.useText(), mark = snapshot.managerCards?.[card.id];
  if (!mark) return null;
  const agent = snapshot.agents.find(({ id }) => id === mark.agentId)?.name, queued = snapshot.queue.state === 'running';
  const from = mark.because ? t('Vom Manager angelegt, aufgefallen bei „{0}“.', mark.because) : t('Vom Manager angelegt.');
  if (!mark.held || card.archivedAt) return <p className="field-help">{from}</p>;
  return <div className="phase-start"><p role="status">{from} {queued ? t('Danach nimmt die Automatik sie in ihrer Reihenfolge.') : null}</p>
    <StartManagerCard cardId={card.id} title={card.title} primary disabled={blocked || (!queued && !agent)} label={queued ? t('Freigeben') : agent ? t('Mit {0} starten', agent) : t('Starten')} onStarted={onStarted} /></div>;
}
