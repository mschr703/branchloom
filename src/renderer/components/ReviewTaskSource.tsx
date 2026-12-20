import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { ReviewSource } from '../../shared/manager-review-task';
import { languageLocale } from '../language';
import { boardLabels } from '../board-language';
import { useUiLanguage } from '../ui-language';
import { followupLabels } from './manager-followup-language';
import { taskLabels } from './review-task-language';

export function ReviewTaskSource({ source, board, openCard, nextStep }: {
  source: ReviewSource; board: CollaborativeTeamBoard; openCard?: (id: string) => void; nextStep?: string | null;
}) {
  const language = useUiLanguage();
  const t = taskLabels(language);
  const label = followupLabels(language);
  const card = board.cards.find(c => c.id === source.cardId);
  const time = new Date(source.occurredAt).toLocaleString(languageLocale(language));
  return <div className="review-task-source">
    {nextStep && <div><strong>{boardLabels(language)('nextStep')}</strong> · <bdi>{nextStep}</bdi></div>}
    <strong>{t('source')}</strong>{' · '}
    {card && openCard ? <button className="text-button" type="button" onClick={() => openCard(source.cardId)}>
      <bdi>{card.title}</bdi></button> : <bdi>{card?.title ?? t('missing')}</bdi>}
    <div>{label('revision')} {source.revision} · #{source.sequence} · {time}
      {source.grouped && ' · ' + label('group')} · <bdi>{source.runId}</bdi></div>
    {card && card.revision !== source.revision && <small>{t('changed')}</small>}
  </div>;
}
