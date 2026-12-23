import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamMemberRunEvent } from '../main/team-workspace';
import type { TeamManagerInitiative } from '../main/team-manager-settings';
import type { TeamCoordinationGroup, TeamCoordinationMessage } from '../shared/team-coordination';
import { activityText, type ActivityText } from './components/team-activity-language';
import { teamManagerUpdates } from './team-manager-updates';

type BoardCard = CollaborativeTeamBoard['cards'][number];
export type ActivityCard = Pick<BoardCard, 'id' | 'coordination'> & Partial<Pick<BoardCard, 'memberRun' | 'runningSince'>>;
const DAY = 24 * 60 * 60_000;
const MAX_GROUPS = 4;
const german = activityText.speak('de');

export const activityAccessDenied = (reason: unknown) =>
  /Team access was revoked|Team action is not permitted|Team account changed|team workspace is not saved/i.test(String(reason));

/** One ordinary card read per agreement. Prefer open questions, then active and recent work. */
export function activityTargets(cards: ActivityCard[], events: TeamMemberRunEvent[]) {
  const recent = new Map(events.map(event => [event.cardId, event.sequence]));
  const groups = new Map<string, { groupId: string; cardId: string; openQuestions: number; active: boolean; latest: number }>();
  for (const card of cards) {
    const link = card.coordination;
    if (!link) continue;
    const group = groups.get(link.id) ?? { groupId: link.id, cardId: card.id, openQuestions: link.openQuestions,
      active: false, latest: 0 };
    // Keep the lookup card stable when another run in the same group reports an event.
    if (card.id < group.cardId) group.cardId = card.id;
    group.active ||= Boolean(card.memberRun || card.runningSince);
    group.latest = Math.max(group.latest, recent.get(card.id) ?? 0);
    groups.set(link.id, group);
  }
  const selected = [...groups.values()].sort((a, b) => Number(Boolean(b.openQuestions)) - Number(Boolean(a.openQuestions)) ||
    Number(b.active) - Number(a.active) || b.latest - a.latest || a.groupId.localeCompare(b.groupId)).slice(0, MAX_GROUPS);
  return { targets: selected.map(({ groupId, cardId, openQuestions }) => ({ groupId, cardId, openQuestions })),
    total: groups.size, fast: selected.some(group => group.active || group.openQuestions) };
}

interface ActivitySource {
  actorName: string;
  cardId: string;
  cardTitle: string;
  runId: string;
  memberRun: boolean;
  at: string;
}

export interface ActivityRow extends ActivitySource {
  id: string;
  sequence?: number;
  kind: TeamMemberRunEvent['kind'] | 'question' | 'answer';
  action: string;
  source: string;
  reviewMove?: TeamMemberRunEvent['reviewMove'];
  message?: string;
  question?: ActivitySource & { message: string };
  receipt?: string;
}

/** One row per exchange. A later answer carries the original question as its source. */
export function activityTimeline(events: TeamMemberRunEvent[], initiative: TeamManagerInitiative,
  cards: ActivityCard[], groups: TeamCoordinationGroup[], now = Date.now(), t: ActivityText = german): ActivityRow[] {
  const rows = new Map<string, ActivityRow>();
  for (const update of teamManagerUpdates(events, initiative, now, { limit: events.length })) {
    const last = update.sources.at(-1)!;
    const move = last.kind === 'succeeded' ? last.reviewMove : undefined;
    rows.set(update.id, { id: update.id, sequence: last.sequence, actorName: update.actorName, cardId: update.cardId, cardTitle: update.cardTitle,
      runId: last.runId, memberRun: true, at: last.occurredAt, kind: last.kind, action: t(update.text),
      reviewMove: move && Date.parse(move.movedAt) <= now && Date.parse(move.movedAt) >= Date.parse(last.occurredAt)
        ? move : undefined,
      source: t('Quelle {0}', update.sources.map(item => '#' + item.sequence).join(', ')) });
  }
  const board = new Map(cards.map(card => [card.id, card]));
  // An admin requesting a stop or resolving a run is not evidence of who ran the agent.
  const workers = new Map(events.filter(event => event.kind !== 'stop_requested' && event.kind !== 'owner_resolved')
    .map(event => [event.runId, event]));
  for (const group of groups) {
    if (group.stale) continue;
    const source = (message: TeamCoordinationMessage) => {
      const { cardId, runId } = message;
      const card = board.get(cardId);
      const shared = group.cards.find(item => item.id === cardId && item.active && !item.changed);
      if (!shared || card?.coordination?.id !== group.id) return;
      const worker = workers.get(runId);
      const name = worker?.cardId === cardId ? worker.actorName :
        card.memberRun?.runId === runId ? card.memberRun.actorName : null;
      return { cardId, cardTitle: shared.title, runId, at: message.createdAt, memberRun: Boolean(name),
        actorName: name ? t('Agent von {0}', name) : t('Agent'), message: message.text };
    };
    const answers = new Map(group.messages.filter(item => item.kind === 'answer').map(item => [item.replyTo, item]));
    for (const question of group.messages) {
      if (question.kind !== 'question') continue;
      const answer = answers.get(question.id);
      const when = Date.parse((answer ?? question).createdAt);
      if (!Number.isFinite(when) || when < now - DAY || when > now) continue;
      const asked = source(question);
      const latest = answer ? source(answer) : asked;
      if (!asked || !latest) continue;
      const id = 'question:' + question.id;
      const receipt = answer?.fetchedAt ? t('Vom fragenden Lauf abgerufen')
        : answer?.fetchedAt === null ? question.askingRunEnded
          ? t('Fragender Lauf beendet · Abruf nicht belegt') : t('Abruf durch den fragenden Lauf offen')
        : undefined;
      rows.set(id, { ...latest, id, kind: answer ? 'answer' : 'question',
        action: answer ? t('Antwort') : t('Offene Frage'), source: t('Lauf {0}', latest.runId.slice(0, 8)),
        question: answer ? asked : undefined, receipt });
    }
  }
  // A routine update may be published after its source. A group can move after the first run ended.
  const latest = (row: ActivityRow) => Date.parse(row.reviewMove?.movedAt ?? row.at);
  return [...rows.values()].sort((a, b) => latest(b) - latest(a) || (b.sequence ?? 0) - (a.sequence ?? 0));
}
