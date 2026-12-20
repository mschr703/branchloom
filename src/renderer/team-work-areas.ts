import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { AreaList, AreaRequest, TeamWorkAreas } from '../shared/team-work-areas';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { areaText } from './components/team-work-area-language';
import type { LanguagePreference } from './language';

type Card = CollaborativeTeamBoard['cards'][number];
export function currentAreaCard(board: CollaborativeTeamBoard, request: AreaRequest) {
  const card = board.cards.find(c => c.id === request.cardId && c.revision === request.cardRevision);
  const column = board.columns.find(c => c.id === card?.columnId);
  return card && !card.completedAt && column && !obviousTerminalColumnName(column.name) ? card : undefined;
}

export function areaConflict(list: AreaList, board: CollaborativeTeamBoard, language: LanguagePreference,
  canManage: boolean, now = Date.now()) {
  if (list.muted || board.projectPauseState !== 'active') return;
  const entries = list.requests.flatMap(item => {
    const card = currentAreaCard(board, item);
    return card && item.expiresAt > now && (item.state === 'requested' || item.state === 'coordinating') ? [{ item, card }] : [];
  });
  if (entries.length < 2) return;
  const t = areaText(language);
  const cards = entries.map(e => e.card);
  const holder = entries.find(e => e.item.state === 'coordinating')?.card;
  const busy = cards.some(c => c.runningSince || c.memberRun) || board.queueState === 'running' ||
    board.projectPauseState !== 'active';
  const next = holder ? t('settled') : busy || !canManage ? t('split') : t('order');
  const label = (card: Card) => '#' + card.id.slice(0, 6);
  return { cards, target: entries.find(e => e.item.state === 'requested')!.card.id, title: t(list.area) + ' · ' + t('notice'),
    reason: [holder && t('coordinating') + ' ' + label(holder), t('hint')].filter(Boolean).join(' '), next };
}

export function areasForMember(data: TeamWorkAreas | undefined, scope: { workspaceId: string; projectId: string; memberId: string }) {
  return data?.workspaceId === scope.workspaceId && data.projectId === scope.projectId && data.memberId === scope.memberId
    ? data : undefined;
}
