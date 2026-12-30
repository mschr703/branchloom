import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import { memberRunFreshness } from '../shared/member-run-freshness';
import type { CardVoice, TroubleVoice } from '../shared/agent-post';
import type { OwnChatRun } from '../shared/team-chat-agent';
import { lastEndedRun } from '../shared/older-member-runs';
import { finishedColumnName } from '../shared/review-destination';
import { ownResultText } from './components/own-result-language';
import type { chatManagerText } from './components/team-chat-manager-language';
import { teamResultText } from './components/team-result-language';
import { adoptedRun, missingCorrectionReceipt, sentResult } from './sent-results';
import { shownResult } from './team-ended-runs';

type Card = CollaborativeTeamBoard['cards'][number];
type Speak = ReturnType<typeof chatManagerText.speak>;
export interface ChatCardState {
  kind: 'gone' | 'done' | 'running' | 'stuck' | 'silent' | 'needs' | 'ended' | 'result' | 'failed' | 'stopped' | 'waits' | 'rests';
  label: string;
  /** What the label leaves open about the way of the result. */
  note?: string;
  /** An agent of this person may take the card right away. */
  open: boolean;
  /** What this person can do about a question or a result of an agent. */
  act?: 'answer' | 'continue' | 'adopt' | 'send' | 'again';
  /** The result or the run whose changes the card opens with. */
  result?: string;
}
/** How a result gets from a member to the owner of this project. */
export interface ResultWay {
  people: readonly { id: string; name: string; owner?: boolean }[];
  /** Only a cloud project says it: whether its owner can fetch what a member sends. */
  pickup?: 'open' | 'closed';
  /** This person may send results. */
  maySend?: boolean;
  /** The service and this member's permissions allow a fresh individual handover. */
  memberCorrections?: boolean;
}
/** What was said about a card in the chat, and what this device knows of it. */
export interface CardTalk { voice?: CardVoice; trouble?: TroubleVoice; own?: OwnChatRun; way?: ResultWay }

/** What became of a result that a member handed over. */
function handedOver({ transferId, memberId, decision }: NonNullable<Card['lastResult']>, me: string, t: Speak, { people, pickup }: ResultWay): ChatCardState {
  const r = teamResultText.speak(t.language), mine = memberId === me, owner = people.find(person => person.owner);
  const by = people.find(person => person.id === memberId)?.name ?? r('Ein Mitglied'), to = owner?.name ?? ownResultText.speak(t.language)('Owner');
  if (decision === null && !mine && owner?.id === me) return { kind: 'result', label: r('Ergebnis von {0} wartet auf dich', by), open: false, ...(pickup && { act: 'adopt' as const, result: transferId }) };
  if (decision === null) return { kind: 'waits', label: mine ? t('Dein Ergebnis wartet auf {0}', to) : r('Ergebnis von {0} wartet auf {1}', by, to), open: false, result: transferId };
  const [own, other] = decision === 'adopted' ? ['{0} hat dein Ergebnis übernommen.', 'Ergebnis von {0} übernommen'] as const : ['{0} hat dein Ergebnis nicht übernommen.', 'Ergebnis von {0} nicht übernommen'] as const;
  return { kind: decision === 'adopted' ? 'ended' : 'stopped', label: mine ? r(own, to).replace(/[.。]$/u, '') : r(other, by), open: false, result: transferId };
}

/** What comes after a run that ended well and whose result nobody has received. */
function nextStep(run: { runId: string; mine: boolean; byId: string; by: string }, me: string, t: Speak, { people, pickup, maySend }: ResultWay): Partial<ChatCardState> {
  const owner = people.find(person => person.owner), o = ownResultText.speak(t.language);
  if (!run.mine) return !owner || owner.id === run.byId || !pickup ? {} : { note: pickup === 'closed' ? o('In diesem Cloud-Projekt kann noch niemand Ergebnisse abholen.') : t('{0} hat das Ergebnis noch nicht geschickt.', run.by) };
  // An own run reaches the project folder without the team server. Elsewhere it still goes through the window of the team.
  if (owner?.id === me) return !pickup ? {} : adoptedRun(run.runId) ? { label: teamResultText.speak(t.language)('Übernommen'), result: run.runId } : { act: 'adopt', result: run.runId };
  if (pickup === 'closed') return { note: o('In diesem Cloud-Projekt kann noch niemand Ergebnisse abholen.'), result: run.runId };
  if (!owner || !maySend) return { result: run.runId };
  return sentResult(run.runId) ? { label: o('Ergebnis an {0} gesendet', owner.name), result: run.runId } : { note: t('Schick das Ergebnis an {0}.', owner.name), act: 'send', result: run.runId };
}

/** Nothing holds the card back from an agent of this person. */
const free = (board: CollaborativeTeamBoard, card: Card, me: string) =>
  board.projectPauseState === 'active' && (!card.assigneeMemberId || card.assigneeMemberId === me) && card.runGate?.canStart !== false;

/** One short fact about a card, in the order in which it matters to somebody who reads the chat. */
export function chatCardState(board: CollaborativeTeamBoard, card: Card | undefined, me: string, t: Speak, { voice, trouble, own, way = { people: [] } }: CardTalk = {}): ChatCardState {
  if (!card) return { kind: 'gone', label: t('Nicht mehr am Board'), open: false };
  const column = board.columns.find(item => item.id === card.columnId)?.name ?? '', run = card.memberRun;
  const ended = lastEndedRun(board, card), result = shownResult(card, ended && { runId: ended.runId, at: ended.updatedAt });
  // Whoever finishes a card has not decided about a result that waits.
  if ((card.completedAt || finishedColumnName(column)) && result?.decision !== null) return { kind: 'done', label: t(card.lastResult?.decision === 'adopted' ? 'Übernommen und erledigt' : 'Erledigt'), open: false };
  if (run) {
    if (run.stopRequestedAt) return { kind: 'silent', label: t('Agent wird bei {0} gestoppt', run.actorName), open: false };
    if (run.state === 'reserved') return { kind: 'silent', label: t('Agent startet bei {0}', run.actorName), open: false };
    // Trouble of an earlier run says nothing about this one.
    if (trouble && run.state === 'running' && !(ended && ended.updatedAt > trouble.at) && memberRunFreshness(run.state, run.updatedAt, board.observedAt) === 'fresh')
      return { kind: 'stuck', label: run.actorId === me ? t('Dein Agent kommt vielleicht nicht weiter') : t('Agent bei {0} kommt vielleicht nicht weiter', run.actorName), open: false };
    return memberRunFreshness(run.state, run.updatedAt, board.observedAt) === 'fresh'
      ? { kind: 'running', label: run.state !== 'running' ? t('Agent startet bei {0}', run.actorName) : run.actorId === me ? t('Dein Agent arbeitet') : t('Agent arbeitet bei {0}', run.actorName), open: false }
      : { kind: 'silent', label: t('Keine aktuelle Meldung von {0}', run.actorName), open: false };
  }
  if (card.runningSince) return { kind: 'running', label: t('Agent arbeitet'), open: false };
  if (card.coordination?.openQuestions) return { kind: 'needs', label: t('Eine Frage ist offen'), open: false };
  // A run that ended after the last message has not said anything here yet.
  const said = voice && (!ended || ended.updatedAt <= voice.post.at) ? voice : undefined;
  if (said?.post.kind === 'question' && !(result && result.receivedAt > said.post.at)) {
    const { post, answer } = said, mine = post.byId === me;
    if (!answer) return { kind: 'needs', label: mine ? t('Dein Agent wartet auf eine Antwort') : t('Agent von {0} wartet auf eine Antwort', post.by), open: false, ...((post.text || own?.waits) && { act: 'answer' as const }) };
    if (mine && own?.waits) return { kind: 'needs', label: answer.byId === me ? t('Deine Antwort ist da') : t('{0} hat geantwortet', answer.by), open: false, act: 'continue' };
    return { kind: 'waits', label: mine ? t('Die Antwort ist da') : t('Die Antwort ist da. Weiter geht es bei {0}', post.by), open: false };
  }
  if (way.memberCorrections && way.pickup === 'open' && way.maySend && ended && missingCorrectionReceipt(board, card, me, ended.runId))
    return { kind: 'ended', label: ownResultText.speak(t.language)('Die frühere Sendung ist nicht mehr verfügbar.'), open: false, act: 'send', result: ended.runId };
  if (result) return handedOver(result, me, t, way);
  const again = free(board, card, me) && { act: 'again' as const };
  const availableWay = way.memberCorrections && (card.coordination || board.repositoryBases || card.base) ? { ...way, maySend: false } : way;
  if (ended?.stopped) return { kind: 'stopped', label: ended.actorId === me ? t('Dein Lauf wurde gestoppt') : t('Lauf von {0} wurde gestoppt', ended.actorName), open: false, ...again };
  const over = ended ? { failed: ended.state === 'failed', by: ended.actorName, mine: ended.actorId === me } : said && { failed: said.post.kind === 'failed', by: said.post.by, mine: said.post.byId === me };
  if (over) return over.failed ? { kind: 'failed', label: over.mine ? t('Dein Lauf ist fehlgeschlagen') : t('Lauf von {0} ist fehlgeschlagen', over.by), open: false, ...again }
    : { kind: 'ended', label: over.mine ? t('Dein Agent ist fertig') : t('Agent von {0} ist fertig', over.by), open: false, ...(ended && nextStep({ runId: ended.runId, byId: ended.actorId, by: ended.actorName, mine: over.mine }, me, t, availableWay)) };
  if (card.phase?.wait) return { kind: 'needs', label: t('Wartet auf eine Freigabe'), open: false };
  if (card.runGate?.canStart === false) {
    const first = card.runGate.dependencies.find(item => item.status === 'blocked');
    const title = board.cards.find(item => item.id === first?.prerequisiteCardId)?.title;
    return { kind: 'waits', label: title ? t('Wartet auf „{0}“', title) : t('Wartet auf eine andere Karte'), open: false };
  }
  return { kind: 'rests', label: column, open: free(board, card, me) };
}
