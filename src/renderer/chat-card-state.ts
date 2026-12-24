import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { memberRunFreshness } from '../shared/member-run-freshness';
import { finishedColumnName } from '../shared/review-destination';
import type { chatManagerText } from './components/team-chat-manager-language';

type Card = CollaborativeTeamBoard['cards'][number];
type Speak = ReturnType<typeof chatManagerText.speak>;
export interface ChatCardState {
  kind: 'gone' | 'done' | 'running' | 'silent' | 'needs' | 'ended' | 'failed' | 'waits' | 'rests';
  label: string;
  /** An agent of this person may take the card right away. */
  open: boolean;
}

/** The latest ended run that the team server still names. */
export const endedRun = (board: Pick<CollaborativeTeamBoard, 'recentMemberRuns'>, cardId: string) =>
  (board.recentMemberRuns ?? []).filter(run => run.cardId === cardId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

/** One short fact about a card, in the order in which it matters to somebody who reads the chat. */
export function chatCardState(board: CollaborativeTeamBoard, card: Card | undefined, me: string, t: Speak): ChatCardState {
  if (!card) return { kind: 'gone', label: t('Nicht mehr am Board'), open: false };
  const column = board.columns.find(item => item.id === card.columnId)?.name ?? '', run = card.memberRun;
  if (card.completedAt || finishedColumnName(column)) return { kind: 'done', label: t('Erledigt'), open: false };
  if (run) {
    if (run.stopRequestedAt) return { kind: 'silent', label: t('Agent wird bei {0} gestoppt', run.actorName), open: false };
    if (run.state === 'reserved') return { kind: 'silent', label: t('Agent startet bei {0}', run.actorName), open: false };
    return memberRunFreshness(run.state, run.updatedAt, board.observedAt) === 'fresh'
      ? { kind: 'running', label: t(run.state === 'running' ? 'Agent arbeitet bei {0}' : 'Agent startet bei {0}', run.actorName), open: false }
      : { kind: 'silent', label: t('Keine aktuelle Meldung von {0}', run.actorName), open: false };
  }
  if (card.runningSince) return { kind: 'running', label: t('Agent arbeitet'), open: false };
  if (card.coordination?.openQuestions) return { kind: 'needs', label: t('Eine Frage ist offen'), open: false };
  const ended = endedRun(board, card.id);
  if (ended) return ended.state === 'failed' ? { kind: 'failed', label: t('Lauf von {0} ist fehlgeschlagen', ended.actorName), open: false }
    : { kind: 'ended', label: t('Agent von {0} ist fertig', ended.actorName), open: false };
  if (card.phase?.wait) return { kind: 'needs', label: t('Wartet auf eine Freigabe'), open: false };
  if (card.runGate?.canStart === false) {
    const first = card.runGate.dependencies.find(item => item.status === 'blocked');
    const title = board.cards.find(item => item.id === first?.prerequisiteCardId)?.title;
    return { kind: 'waits', label: title ? t('Wartet auf „{0}“', title) : t('Wartet auf eine andere Karte'), open: false };
  }
  return { kind: 'rests', label: column, open: board.projectPauseState === 'active' && (!card.assigneeMemberId || card.assigneeMemberId === me) };
}
