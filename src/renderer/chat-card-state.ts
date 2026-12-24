import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { memberRunFreshness } from '../shared/member-run-freshness';
import type { CardVoice } from '../shared/agent-post';
import type { OwnChatRun } from '../shared/team-chat-agent';
import { finishedColumnName } from '../shared/review-destination';
import type { chatManagerText } from './components/team-chat-manager-language';

type Card = CollaborativeTeamBoard['cards'][number];
type Speak = ReturnType<typeof chatManagerText.speak>;
export interface ChatCardState {
  kind: 'gone' | 'done' | 'running' | 'silent' | 'needs' | 'ended' | 'failed' | 'waits' | 'rests';
  label: string;
  /** An agent of this person may take the card right away. */
  open: boolean;
  /** What this person can do about a question of an agent. */
  act?: 'answer' | 'continue';
}
/** What was said about a card in the chat, and what this device knows of it. */
export interface CardTalk { voice?: CardVoice; own?: OwnChatRun }

/** The latest ended run that the team server still names. */
export const endedRun = (board: Pick<CollaborativeTeamBoard, 'recentMemberRuns'>, cardId: string) =>
  (board.recentMemberRuns ?? []).filter(run => run.cardId === cardId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];

/** One short fact about a card, in the order in which it matters to somebody who reads the chat. */
export function chatCardState(board: CollaborativeTeamBoard, card: Card | undefined, me: string, t: Speak, { voice, own }: CardTalk = {}): ChatCardState {
  if (!card) return { kind: 'gone', label: t('Nicht mehr am Board'), open: false };
  const column = board.columns.find(item => item.id === card.columnId)?.name ?? '', run = card.memberRun;
  if (card.completedAt || finishedColumnName(column)) return { kind: 'done', label: t('Erledigt'), open: false };
  if (run) {
    if (run.stopRequestedAt) return { kind: 'silent', label: t('Agent wird bei {0} gestoppt', run.actorName), open: false };
    if (run.state === 'reserved') return { kind: 'silent', label: t('Agent startet bei {0}', run.actorName), open: false };
    return memberRunFreshness(run.state, run.updatedAt, board.observedAt) === 'fresh'
      ? { kind: 'running', label: run.state !== 'running' ? t('Agent startet bei {0}', run.actorName) : run.actorId === me ? t('Dein Agent arbeitet') : t('Agent arbeitet bei {0}', run.actorName), open: false }
      : { kind: 'silent', label: t('Keine aktuelle Meldung von {0}', run.actorName), open: false };
  }
  if (card.runningSince) return { kind: 'running', label: t('Agent arbeitet'), open: false };
  if (card.coordination?.openQuestions) return { kind: 'needs', label: t('Eine Frage ist offen'), open: false };
  const ended = endedRun(board, card.id);
  // A run that ended after the last message has not said anything here yet.
  const said = voice && (!ended || ended.updatedAt <= voice.post.at) ? voice : undefined;
  if (said?.post.kind === 'question') {
    const { post, answer } = said, mine = post.byId === me;
    if (!answer) return { kind: 'needs', label: mine ? t('Dein Agent wartet auf eine Antwort') : t('Agent von {0} wartet auf eine Antwort', post.by), open: false, ...((post.text || own?.waits) && { act: 'answer' as const }) };
    if (mine && own?.waits) return { kind: 'needs', label: answer.byId === me ? t('Deine Antwort ist da') : t('{0} hat geantwortet', answer.by), open: false, act: 'continue' };
    return { kind: 'waits', label: mine ? t('Die Antwort ist da') : t('Die Antwort ist da. Weiter geht es bei {0}', post.by), open: false };
  }
  const over = ended ? { failed: ended.state === 'failed', by: ended.actorName, mine: ended.actorId === me } : said && { failed: said.post.kind === 'failed', by: said.post.by, mine: said.post.byId === me };
  if (over) return over.failed ? { kind: 'failed', label: over.mine ? t('Dein Lauf ist fehlgeschlagen') : t('Lauf von {0} ist fehlgeschlagen', over.by), open: false }
    : { kind: 'ended', label: over.mine ? t('Dein Agent ist fertig') : t('Agent von {0} ist fertig', over.by), open: false };
  if (card.phase?.wait) return { kind: 'needs', label: t('Wartet auf eine Freigabe'), open: false };
  if (card.runGate?.canStart === false) {
    const first = card.runGate.dependencies.find(item => item.status === 'blocked');
    const title = board.cards.find(item => item.id === first?.prerequisiteCardId)?.title;
    return { kind: 'waits', label: title ? t('Wartet auf „{0}“', title) : t('Wartet auf eine andere Karte'), open: false };
  }
  return { kind: 'rests', label: column, open: board.projectPauseState === 'active' && (!card.assigneeMemberId || card.assigneeMemberId === me) };
}
