import { agentVoices, endsRun, readAgentPost, type CardVoice } from '../shared/agent-post';
import { answerLanguage } from '../shared/answer-language';
import { SILENT_MINUTES } from '../shared/event-notices';
import { MAX_POST_CARDS, readCards, readManagerPost } from '../shared/manager-post';
import { WATCH_HOURS } from '../shared/manager-watch';
import { lastEndedRun, withOlderRuns } from '../shared/older-member-runs';
import { queueTakesFrom } from '../shared/queue-route';
import { finishedColumnName } from '../shared/review-destination';
import { lookText, TEAM_FINDINGS, type TeamFinding, type TeamFindingKind, type TeamWatchView } from '../shared/team-chat-watch';
import type { TeamProjectMessage } from '../shared/team-project-discussion';
import type { StudioStore } from './store';
import type { CollaborativeTeamBoard, TeamRemoteClient } from './team-remote-client';

type Remote = Pick<TeamRemoteClient, 'board' | 'memberRunEvents' | 'discussionPage'>;
type Target = { workspaceId: string; projectId: string; expectedMemberId: string };
/** `key` changes with every new occasion, `at` is when it began. */
type Found = TeamFinding & { key: string; at: number };
interface Row { scope: string; every_hours: number | null; next_at: number; last_at: number | null; told: string; order_id: string | null; unseen_at: string | null }

const HOUR = 3_600_000;
/** People get this long to answer before the manager reminds them. */
const PATIENCE = HOUR;
/** The server was away or the project rested. */
const AGAIN = 5 * 60_000;
/** So long after this computer slept its own runs may not have reported again yet. */
const WAKING = 2 * 60_000;

/** Which cards need somebody, one reason each. Everything here is on the shared board or in the chat already, and nothing names a person. */
export function teamFindings(board: CollaborativeTeamBoard, messages: readonly TeamProjectMessage[]): Found[] {
  const now = Date.parse(board.observedAt), voices = agentVoices(messages);
  const column = new Map(board.columns.map(item => [item.id, item]));
  /** The agent stopped with a question, and its run is still the last one. */
  const question = (voice: CardVoice | undefined, ended: number) => voice?.post.kind === 'question' && Date.parse(voice.post.at) >= ended ? voice : undefined;

  return board.cards.flatMap((card): Found[] => {
    const place = column.get(card.columnId), found = (kind: TeamFindingKind, key: string, at: number): Found[] => [{ kind, cardId: card.id, title: card.title, key: `${card.id}:${key}`, at }];
    if (card.completedAt || finishedColumnName(place?.name ?? '')) return [];
    if (card.memberRun) {
      const { runId, state, updatedAt, stopRequestedAt } = card.memberRun, heard = Date.parse(updatedAt);
      return state === 'running' && !stopRequestedAt && now - heard > SILENT_MINUTES * 60_000 ? found('silent', runId, heard) : [];
    }
    if (card.runningSince) return [];
    const run = lastEndedRun(board, card), ended = run ? Date.parse(run.updatedAt) : 0, asked = question(voices.get(card.id.slice(0, 8)), ended);
    if (asked) {
      const { id } = asked.answer ?? asked.post, at = Date.parse(messages.find(message => message.id === id)!.createdAt);
      return now - at >= PATIENCE ? found('needs', id, at) : [];
    }
    if (card.coordination?.openQuestions) return found('needs', `questions:${card.coordination.id}:${card.coordination.openQuestions}`, now);
    if (card.phase?.wait) return found('needs', `${card.phase.wait}:${card.phase.since ?? card.phase.runId ?? ''}`, card.phase.since ? Date.parse(card.phase.since) : now);
    if (run) return run.stopped ? [] : found(run.state === 'failed' ? 'failed' : 'done', run.runId, ended);
    // Nothing starts it by itself, and nobody was told that it is free now.
    const free = card.runGate?.canStart && card.runGate.dependencies.length > 0 && place && !place.startsAgent && !queueTakesFrom(board.queueState, place);
    return free ? found('ready', 'ready', now) : [];
  });
}

/** When the chat last heard about each card, from its agent or from the manager. A question is what people are reminded of, so it does not count. */
function heard(messages: readonly TeamProjectMessage[]): Map<string, number> {
  const said = new Map<string, number>();
  for (const message of messages) {
    const agent = readAgentPost(message.protectedBody ?? message.body), manager = agent ? null : readManagerPost(message.body);
    for (const { id } of agent ? agent.kind === 'question' || !endsRun(agent.kind) ? [] : [agent.card] : manager ? readCards(manager.text).cards : []) said.set(id, Date.parse(message.createdAt));
  }
  return said;
}

/** Looks that found something and that the person at this device has not seen in the chat yet. */
export function teamLooks(store: Pick<StudioStore, 'db'>, since: string): { workspaceId: string; projectId: string; memberId: string; at: string }[] {
  // Only a device that ever knew a team has these tables.
  if (!store.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'team_chat_watch'").get()) return [];
  return store.db.prepare(`SELECT m.workspace_id AS workspaceId, m.project_id AS projectId, m.member_id AS memberId, w.unseen_at AS at
    FROM team_chat_watch w JOIN team_chat_manager m ON m.scope = w.scope WHERE w.unseen_at >= ? ORDER BY at DESC`).all(since) as ReturnType<typeof teamLooks>;
}

export interface TeamLook { text: string; cards: { id: string; title: string }[]; /** The same occasions always give the same look. */ occasion: string[] }

/** Looks at the shared board every few hours and says in the chat what is new. It asks no model, starts nothing and changes nothing. */
export class TeamChatWatch {
  constructor(private readonly store: StudioStore, private readonly remote: Remote, private readonly now: () => number, private readonly awake: () => number) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS team_chat_watch (
      scope TEXT PRIMARY KEY, every_hours INTEGER, next_at INTEGER NOT NULL DEFAULT 0, last_at INTEGER, told TEXT NOT NULL DEFAULT '[]', order_id TEXT, unseen_at TEXT
    )`);
  }

  private row(scope: string) { return this.store.db.prepare('SELECT * FROM team_chat_watch WHERE scope = ?').get(scope) as Row | undefined; }
  due(scope: string) { return this.store.db.prepare('SELECT 1 FROM team_chat_watch WHERE scope = ? AND every_hours IS NOT NULL AND next_at <= ?').get(scope, this.now()) !== undefined; }
  view(scope: string): TeamWatchView | undefined {
    const row = this.row(scope);
    return row?.every_hours ? { everyHours: row.every_hours, nextAt: new Date(Math.max(row.next_at, this.now())).toISOString() } : undefined;
  }
  static allows(everyHours: unknown): everyHours is number | null { return everyHours === null || (WATCH_HOURS as readonly unknown[]).includes(everyHours); }

  /** The first look follows at once, so nobody waits for hours to see whether it works. */
  set(scope: string, everyHours: number | null) {
    const last = this.row(scope)?.last_at ?? null, next = everyHours && last !== null ? last + everyHours * HOUR : 0;
    this.store.db.prepare(`INSERT INTO team_chat_watch(scope, every_hours, next_at) VALUES (?, ?, ?)
      ON CONFLICT(scope) DO UPDATE SET every_hours = excluded.every_hours, next_at = excluded.next_at`).run(scope, everyHours, next);
  }
  forget(scope: string) { this.store.db.prepare('DELETE FROM team_chat_watch WHERE scope = ?').run(scope); }
  seen(scope: string) { this.store.db.prepare('UPDATE team_chat_watch SET unseen_at = NULL WHERE scope = ? AND unseen_at IS NOT NULL').run(scope); }
  /** False for an order that was carried out before. */
  takes(scope: string, messageId: string) {
    return this.store.db.prepare('INSERT INTO team_chat_watch(scope, order_id) VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET order_id = excluded.order_id WHERE order_id IS NOT excluded.order_id').run(scope, messageId).changes === 1;
  }

  /** `say` saves the message together with what was told, so neither a restart nor a lost connection repeats or swallows it. */
  async look(scope: string, target: Target, language: unknown, say: (look: TeamLook) => void): Promise<void> {
    const before = this.row(scope);
    if (!before?.every_hours) return;
    const keep = (next: number, told: string, last: number | null) => this.store.db.prepare('UPDATE team_chat_watch SET next_at = ?, told = ?, last_at = ? WHERE scope = ? AND every_hours = ? AND next_at = ?')
      .run(next, told, last, scope, before.every_hours, before.next_at).changes === 1;
    try {
      const [plain, { messages }] = await Promise.all([this.remote.board({ ...target, cards: 'all' }), this.remote.discussionPage({ ...target, topicCardId: null }, true)]);
      if (plain.projectPauseState !== 'active') { keep(this.now() + AGAIN, before.told, before.last_at); return; }
      const found = teamFindings(await withOlderRuns(plain, () => this.remote.memberRunEvents(target)), messages);
      const own = (cardId: string) => plain.cards.find(card => card.id === cardId)?.memberRun?.actorId === target.expectedMemberId;
      // A little later it shows which of them are really silent, and then everything is said together.
      if (this.now() - this.awake() < WAKING && found.some(item => item.kind === 'silent' && own(item.cardId))) { keep(this.now() + WAKING, before.told, before.last_at); return; }
      const told = new Set(JSON.parse(before.told) as string[]), said = heard(messages);
      const news = found.filter(item => !told.has(item.key) && !((said.get(item.cardId.slice(0, 8)) ?? -Infinity) >= item.at)).sort((a, b) => TEAM_FINDINGS.indexOf(a.kind) - TEAM_FINDINGS.indexOf(b.kind));
      const now = this.now();
      this.store.db.transaction(() => {
        if (!keep(now + before.every_hours! * HOUR, JSON.stringify(found.map(item => item.key)), now) || !news.length) return;
        this.store.db.prepare('UPDATE team_chat_watch SET unseen_at = ? WHERE scope = ?').run(new Date(now).toISOString(), scope);
        const counts = Object.fromEntries(TEAM_FINDINGS.map(kind => [kind, news.filter(item => item.kind === kind).length])) as Record<TeamFindingKind, number>;
        say({ text: lookText(answerLanguage(language), counts, news.length > MAX_POST_CARDS), cards: news.slice(0, MAX_POST_CARDS).map(({ cardId, title }) => ({ id: cardId, title })), occasion: news.map(item => item.key).sort() });
      }).immediate();
    } catch { if (this.store.db.open) keep(this.now() + AGAIN, before.told, before.last_at); }
  }
}
