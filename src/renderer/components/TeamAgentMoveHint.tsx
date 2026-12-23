import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { LanguagePreference } from '../language';
import { teamAgentName, teamAgentOf } from '../team-card-agent-view';
import { cardAgentCopy } from './card-agent-language';
import './card-agent-choice.css';

type Card = Pick<CollaborativeTeamBoard['cards'][number], 'agent' | 'columnId'>;
type Column = Pick<CollaborativeTeamBoard['columns'][number], 'id' | 'name' | 'startsAgent' | 'agent'>;

/** The server refuses this move, because it would have to start an agent that the owner of the host has not released. */
export const hostBlocksMove = (card: Card, column: Pick<Column, 'startsAgent'>, reference = false): boolean =>
  !reference && column.startsAgent === true && card.agent?.hostReady === false;

/** Before a move: the fixed agent goes along and takes the place of the one in the target column. */
export function TeamAgentMoveHint({ language, columns, card, columnId, reference }: {
  language: LanguagePreference; columns: Column[]; card: Card; columnId: string; reference?: boolean;
}) {
  const t = cardAgentCopy(language);
  const column = columns.find(item => item.id === columnId);
  if (!card.agent || !column) return null;
  const agent = teamAgentName(language, card.agent);
  if (hostBlocksMove(card, column, reference)) return <p className="card-agent-move-hint" role="status">{t('hostBlocks', { agent })}</p>;
  const view = teamAgentOf({ columns }, card, columnId);
  return view?.replaces ? <p className="card-agent-move-hint" role="status">{t('willReplace', { agent, other: teamAgentName(language, view.replaces), column: column.name })}</p> : null;
}
