import { boardLabels } from '../board-language';
import { useUiLanguage } from '../ui-language';
import { useCardChoice } from '../use-card-choice';
import type { CardPriority } from '../../shared/types';
import { cardFieldLabels } from './team-card-fields-language';

const choices: CardPriority[] = ['none', 'low', 'medium', 'high', 'urgent'];

/** Authoritative metadata stays separate from the shared text document. */
export function TeamCardPriorityControl({ workspaceId, projectId, expectedMemberId, card, onReload, onSaved }: {
  workspaceId: string;
  projectId: string;
  expectedMemberId?: string;
  card: { id: string; priority: CardPriority; revision: number };
  onReload: () => Promise<void>;
  onSaved?: () => void;
}) {
  const language = useUiLanguage(), t = cardFieldLabels(language), level = boardLabels(language);
  const choice = useCardChoice({ cardId: card.id, revision: card.revision, current: card.priority, reload: onReload, onSaved,
    send: (priority, request) => window.studio.setTeamCardPriority({ workspaceId, projectId, cardId: card.id,
      ...(expectedMemberId && { expectedMemberId }), priority, ...request }) });

  return <div className="team-card-priority">
    <label>{t('priority')} <select ref={choice.field} aria-label={t('priorityField')} value={choice.value} disabled={choice.busy}
      onChange={event => void choice.pick(event.currentTarget.value as CardPriority)}>
      {choices.map(value => <option key={value} value={value}>{level(value)}</option>)}
    </select></label>
    {choice.pending && !choice.busy && <button type="button" className="secondary-button"
      onClick={() => void choice.apply()}>{t(choice.uncertain ? 'resend' : 'apply')}</button>}
    {choice.moved && !choice.busy && <p className="inline-note" role="status">{t('priorityMoved', level(card.priority))}</p>}
    {choice.problem && !choice.moved && <p className="inline-error" role="alert">{choice.problem} <button type="button" className="text-button"
      onClick={() => void choice.refresh()}>{t('reload')}</button></p>}
  </div>;
}
