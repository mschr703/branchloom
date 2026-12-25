import { createHash, randomUUID } from 'node:crypto';
import { deviceManagerErrors as errors, deviceManagerFailure, type DeviceManagerScope } from '../shared/device-manager';
import { agentVoices, readAgentAnswer, readAgentPost, type PostProof, type PostTrouble } from '../shared/agent-post';
import { MAX_POST_CARDS, managerPost, readCards, readManagerPost, withCards } from '../shared/manager-post';
import { lastEndedRun, withOlderRuns } from '../shared/older-member-runs';
import { finishedColumnName } from '../shared/review-destination';
import { CARD_DETAILS_INVALID, CARD_DETAILS_PROTECTED, CARD_DETAILS_TOO_LARGE } from '../shared/new-card';
import { isTodoColumn, queueTakesFrom } from '../shared/queue-route';
import type { DecideTeamRuleSuggestion, RuleSuggestion } from '../shared/rule-suggestions';
import type { AgentRules } from '../shared/team-agent-context';
import type { TeamChatManagerRequest, TeamChatManagerView } from '../shared/team-chat-manager';
import { chatWatchOrder, orderText } from '../shared/team-chat-watch';
import { answerLanguage } from '../shared/answer-language';
import { isManagerQuestion, type TeamProjectMessage } from '../shared/team-project-discussion';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { ProjectChatInput } from '../shared/project-chat';
import type { AgentPreset } from '../shared/types';
import { checkedClaim, privateBoard } from './cloud-private-chat';
import { correctionFor } from './manager-prompt';
import type { CollaborativeTeamBoard, TeamRemoteClient } from './team-remote-client';
import type { StudioStore } from './store';
import { chatTurnPrompt, type ChatLine, type ChatTurn, type NewChatLine } from './team-chat-prompt';
import { TeamChatWatch } from './team-chat-watch';
import { decideTeamRule, installTeamRuleSuggestions, openTeamRules, suggestTeamRules } from './team-rule-suggestions';
import { scanModelContext } from './sensitive-content';

type Remote = Pick<TeamRemoteClient, 'board' | 'memberRunEvents' | 'projectMembers' | 'discussionPage' | 'createCard' | 'postProjectMessage' | 'listManagerQuestions' | 'answerManagerQuestion' | 'agentRules' | 'setAgentRules'>;
/** What the device lets the manager do. Every call checks the account, the role and the pause of the project again. */
export interface TeamChatDevice {
  /** Refuses everyone who does not speak for the team here. `proof` changes with any right, choice or account. */
  lead(scope: DeviceManagerScope): Promise<{ agentId: string | null; proof: string; grant?: { assignmentId: string; assignmentRevision: number } }>;
  /** The saved choice, without asking the server. */
  chosen(scope: DeviceManagerScope): Promise<string | null>;
  choose(scope: DeviceManagerScope, agentId: string): Promise<void>;
  agent(agentId: string): AgentPreset | undefined;
  ask(scope: DeviceManagerScope, agent: AgentPreset, check: () => Promise<boolean>, prompts: (ask: (prompt: string) => Promise<ChatTurn>) => Promise<ChatTurn | null>): Promise<ChatTurn | null>;
  paused(projectId: string): boolean;
  cancel(projectId: string): void;
  deputy: Parameters<TeamRemoteClient['answerManagerQuestion']>[1]['deputy'];
}

interface Row { scope: string; workspace_id: string; project_id: string; member_id: string; since_at: string; since_id: string | null; language: string | null; failure: string | null; retry_at: number }
interface PlannedCard { mutationId: string; columnId: string; title: string; description: string; cardId?: string }
/** Everything that follows from one answer of the model. It is saved before the first step, so a restart ends it without asking again. */
interface Plan { agent: string; reply: string; cards: PlannedCard[]; cited: { id: string; title: string }[]; mutationId: string; question: string | null; grant?: { assignmentId: string; assignmentRevision: number } }
/** The server understood the command and does not want it. Repeating it changes nothing. */
export const refused = (reason: unknown) => reason instanceof Error && (/\(HTTP (?:400|404|409|413|422)\)/.test(reason.message) || [CARD_DETAILS_INVALID, CARD_DETAILS_PROTECTED, CARD_DETAILS_TOO_LARGE].includes(reason.message));

export const CHAT_TURNS_PER_DAY = 150;
const DAY = 86_400_000;
const EARLIER_LINES = 12, LINE = 1_200;
/** People often write a thought in several messages. */
const QUIET_MS = 2_000, TYPING_MS = 20_000;
const FRESH_LINES = 20;
const GREETING = 400;
const RETRY_MS = [15_000, 60_000, 300_000];
/** A lost connection costs nothing to try again, and people are waiting for the answer. */
const RECONNECT_MS = [5_000, 15_000, 30_000];
/** A plan that could not be finished within a day would answer a conversation that has moved on. */
const PLAN_AGE = DAY;

const nameOf = (agent: AgentPreset) => [agent.name, agent.model].filter(Boolean).join(' · ');
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** The same message always leads to the same command, also after a restart and on a second device of the same person. */
function commandId(...parts: unknown[]): string {
  const value = hash(['team-chat-manager', ...parts]);
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-4${value.slice(13, 16)}-8${value.slice(17, 20)}-${value.slice(20, 32)}`;
}
const scopeOf = ({ workspaceId, projectId, memberId }: DeviceManagerScope): DeviceManagerScope => ({ workspaceId, projectId, memberId });
const keyOf = (scope: DeviceManagerScope) => hash([scope.workspaceId, scope.projectId, scope.memberId]);

/** Where a new card can lie without an agent taking it by itself. */
export function restingColumn(board: Pick<CollaborativeTeamBoard, 'columns' | 'queueState'>): string | undefined {
  const quiet = board.columns.filter(column => !column.startsAgent && !finishedColumnName(column.name) && !queueTakesFrom(board.queueState, column));
  return (quiet.find(isTodoColumn) ?? quiet[0])?.id;
}

/** Cards of this list whose last run ended like this and that nobody has decided about yet. Who ran them stays out of it. */
function endedCards(board: CollaborativeTeamBoard, context: ReturnType<typeof privateBoard>, state: 'succeeded' | 'failed'): string[] {
  const waiting = new Set(board.cards.filter(card => {
    const run = lastEndedRun(board, card);
    // A run that somebody stopped is no failure, and the decision of the owner settles a result.
    return run?.state === state && !run.stopped && !(card.lastResult?.runId === run.runId && card.lastResult.decision)
      && !card.completedAt && !card.memberRun && !card.runningSince && !finishedColumnName(board.columns.find(column => column.id === card.columnId)?.name ?? '');
  }).map(card => card.id));
  return [...context.hits].flatMap(([number, { cardId }]) => cardId && waiting.has(cardId) ? [number] : []);
}

/** Cards of this list whose agent stopped with a question that nobody has answered in the chat yet. */
function askingCards(messages: readonly TeamProjectMessage[], context: ReturnType<typeof privateBoard>): string[] {
  const asking = [...agentVoices(messages)].flatMap(([id, { post, answer }]) => post.kind === 'question' && !answer ? [id] : []);
  return [...context.hits].flatMap(([number, { cardId }]) => cardId && asking.some(id => cardId.startsWith(id)) ? [number] : []);
}

/** Words between an agent and the people. The manager reads them, but they are not meant for it. */
const withAgent = (message: TeamProjectMessage) => readAgentPost(message.body) !== null || readAgentAnswer(message.body) !== null;
const agentWords = { done: 'has ended its run', failed: 'has stopped without a result', question: 'asks the team', stuck: 'is still running but may not get on', moves: 'goes on again' };
const troubleWords: Record<PostTrouble['kind'], (count: number) => string> = { silent: count => `nothing new came from it for ${count} minutes`, command: count => `one command had been running for ${count} minutes`, repeat: count => `the same error came ${count} times in a row` };
const pointWords = { shown: 'found in its work', open: 'open', unproven: 'claimed by the agent, but not found in its work', silent: 'not mentioned by the agent' };
/** Branchloom looked this up on the device of the agent. */
const lookedUp = ({ shown, of, points }: PostProof) => ` Branchloom found ${shown} of ${of} points of the card in its work. ${points.map(({ state, text, words }) => `“${text}”: ${pointWords[state]}${words ? ` (${words})` : ''}`).join('; ')}.`;
const secret = (text: string) => scanModelContext([{ field: 'chat', text }]).length > 0;
function line(message: TeamProjectMessage): ChatLine | null {
  // The text behind this notice rests on descriptions that not everyone may read.
  if (message.usesDescriptions) return null;
  // Whose agent it was is none of the model's business.
  const agent = readAgentPost(message.body), said = agent && `On the card “${agent.card.title}” the agent ${agentWords[agent.kind]}${agent.trouble ? `: ${troubleWords[agent.trouble.kind](agent.trouble.count)}` : agent.text && `: ${agent.text}`}${agent.proof ? (agent.text ? '' : '.') + lookedUp(agent.proof) : ''}`;
  if (said) return secret(said) ? null : { author: 'Agent', text: said.slice(0, LINE) };
  const answer = readAgentAnswer(message.body);
  const own = readManagerPost(message.body), text = (own ? readCards(own.text).text : answer ? `Answer to the agent on the card “${answer.card.title}”: ${answer.text}` : message.body).slice(0, LINE);
  return secret(text) || secret(message.authorName) ? null : own ? { author: 'Manager', text, manager: true } : { author: message.authorName, text };
}

/** Reads the general channel of a hosted team on the device of its owner and takes part in it. */
export class TeamChatManager {
  private readonly working = new Set<string>();
  /** A server that does not answer must not collect one look after another. */
  private readonly looking = new Set<string>();
  private readonly seen = new Map<string, { last: string; at: number; first: number }>();
  private timer?: ReturnType<typeof setInterval>;
  private readonly watch: TeamChatWatch;

  constructor(private readonly store: StudioStore, private readonly remote: Remote, private readonly device: TeamChatDevice, private readonly now = Date.now) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS team_chat_manager (
      scope TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, member_id TEXT NOT NULL,
      since_at TEXT NOT NULL, since_id TEXT, language TEXT, failure TEXT, retry_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS team_chat_turns (
      id INTEGER PRIMARY KEY, scope TEXT NOT NULL, started_at INTEGER NOT NULL, plan TEXT, tries INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS team_chat_turns_recent ON team_chat_turns(scope, started_at);`);
    installTeamRuleSuggestions(store.db);
    this.watch = new TeamChatWatch(store, remote, () => this.now());
  }

  /** Reads the chat again and again while the app is open. Does nothing where nobody switched it on. */
  start(everyMs = 2_500) {
    // Whoever opens the app does not wait for a pause from before.
    if (!this.timer) this.store.db.prepare('UPDATE team_chat_manager SET retry_at = 0').run();
    this.timer ??= setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); this.timer = undefined; }

  private row(scope: DeviceManagerScope) { return this.store.db.prepare('SELECT * FROM team_chat_manager WHERE scope = ?').get(keyOf(scope)) as Row | undefined; }
  private turns(scope: string) {
    return this.store.db.prepare('SELECT count(*) FROM team_chat_turns WHERE scope = ? AND started_at > ?').pluck().get(scope, this.now() - DAY) as number;
  }

  async handle(input: TeamChatManagerRequest): Promise<TeamChatManagerView> {
    if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) throw Error(errors.input);
    const scope = scopeOf(input), key = keyOf(scope);
    try {
      if (input.action === 'off') {
        this.store.db.prepare('DELETE FROM team_chat_manager WHERE scope = ?').run(key);
        this.store.db.prepare('UPDATE team_chat_turns SET plan = NULL WHERE scope = ?').run(key);
        this.watch.forget(key);
        this.device.cancel(scope.projectId);
        return { state: 'off', agentId: null };
      }
      if (input.action === 'status' && input.seen) this.watch.seen(key);
      if (input.action === 'status') return this.view(scope, await this.device.chosen(scope));
      const lead = await this.device.lead(scope);
      if (input.action === 'on') {
        const agent = validManagerId(input.agentId) && this.device.agent(input.agentId), greeting = input.greeting?.trim();
        if (!agent) throw Error(errors.profile);
        if ((greeting && greeting.length > GREETING) || !TeamChatWatch.allows(input.everyHours ?? null)) throw Error(errors.input);
        if (lead.agentId !== input.agentId) await this.device.choose(scope, input.agentId);
        const { messages } = await this.remote.discussionPage({ workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId, topicCardId: null }, true);
        // What was said before stays between the people.
        const last = messages.at(-1), fresh = !this.row(scope);
        this.store.db.prepare(`INSERT INTO team_chat_manager(scope, workspace_id, project_id, member_id, since_at, since_id, language) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(scope) DO UPDATE SET language = excluded.language, failure = NULL, retry_at = 0`).run(key, scope.workspaceId, scope.projectId, scope.memberId, last?.createdAt ?? new Date(0).toISOString(), last?.id ?? null, input.language ?? null);
        if (fresh && greeting) this.say(key, { agent: nameOf(agent), reply: greeting, mutationId: randomUUID() });
        if (input.everyHours) this.watch.set(key, input.everyHours);
        return this.view(scope, input.agentId);
      }
      if (input.action === 'watch') {
        if (!TeamChatWatch.allows(input.everyHours) || !this.row(scope)) throw Error(errors.input);
        this.watch.set(key, input.everyHours);
      }
      if (input.action === 'retry') this.store.db.prepare('UPDATE team_chat_manager SET failure = NULL, retry_at = 0 WHERE scope = ?').run(key);
      return this.view(scope, lead.agentId);
    } catch (reason) { throw deviceManagerFailure(reason); }
  }

  /** Drafts that rest on what somebody wrote in the chat. Only this device has them. */
  ruleSuggestions(input: DeviceManagerScope): RuleSuggestion[] {
    if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) throw Error(errors.input);
    return openTeamRules(this.store.db, keyOf(input), input.projectId);
  }

  async decideRule(input: DecideTeamRuleSuggestion): Promise<AgentRules | null> {
    if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) throw Error(errors.input);
    return decideTeamRule(this.store.db, this.remote, keyOf(input), { workspaceId: input.workspaceId, projectId: input.projectId, expectedMemberId: input.memberId }, input);
  }

  /** Words that no model wrote. They wait like an answer until they are sent. */
  private say(key: string, words: Pick<Plan, 'agent' | 'reply' | 'mutationId'> & Partial<Plan>) {
    const plan: Plan = { cards: [], cited: [], question: null, ...words };
    this.store.db.prepare('INSERT INTO team_chat_turns(scope, started_at, plan) VALUES (?, ?, ?)').run(key, this.now(), JSON.stringify(plan));
  }

  private view(scope: DeviceManagerScope, agentId: string | null): TeamChatManagerView {
    const row = this.row(scope);
    if (!row) return { state: 'off', agentId };
    const state = this.device.paused(scope.projectId) ? 'paused' : this.working.has(row.scope) ? 'answering' : row.failure === errors.limit ? 'limit'
      : row.failure === errors.unavailable ? 'waiting' : row.failure ? 'failed' : 'reading';
    const watch = this.watch.view(row.scope);
    return { state, agentId, since: row.since_at, ...(row.failure && { failure: row.failure }), ...(watch && { watch }) };
  }

  /** One look at every chat that somebody switched on. */
  async tick(): Promise<void> {
    const rows = this.store.db.prepare('SELECT * FROM team_chat_manager WHERE retry_at <= ?').all(this.now()) as Row[];
    await Promise.all(rows.filter(row => !this.looking.has(row.scope) && !this.device.paused(row.project_id)).map(async row => {
      this.looking.add(row.scope);
      try { await this.look(row); } finally { this.looking.delete(row.scope); }
    }));
  }

  private async look(row: Row) {
    const scope: DeviceManagerScope = { workspaceId: row.workspace_id, projectId: row.project_id, memberId: row.member_id };
    const open = this.store.db.prepare('SELECT id, plan, tries, started_at FROM team_chat_turns WHERE scope = ? AND plan IS NOT NULL ORDER BY id LIMIT 1')
      .get(row.scope) as { id: number; plan: string; tries: number; started_at: number } | undefined;
    try {
      if (open) {
        if (open.started_at < this.now() - PLAN_AGE) this.store.db.prepare('UPDATE team_chat_turns SET plan = NULL WHERE id = ?').run(open.id);
        else await this.whileWorking(row.scope, () => this.carryOut(scope, open.id, JSON.parse(open.plan) as Plan));
      } else {
        let silent: unknown;
        try { await this.answer(scope, row); } catch (reason) { silent = reason; }
        // Nobody who waits for an answer hears something else first. A look asks no model, so it also comes while the model gives no answer.
        if (!this.seen.has(row.scope) && this.watch.due(row.scope)) await this.lookAround(scope, row);
        if (silent) throw silent;
        // The server answers again. Without news no answer would take the note away.
        if (row.failure === errors.unavailable) this.settled(row.scope);
      }
    } catch (reason) { this.failed(row, deviceManagerFailure(reason).message, open?.id); }
  }

  /** What it finds is said like an answer, but no model is asked. */
  private async lookAround(scope: DeviceManagerScope, row: Row) {
    const { agentId } = await this.device.lead(scope), agent = agentId ? this.device.agent(agentId) : undefined;
    if (!agent) throw Error(errors.profile);
    await this.watch.look(row.scope, { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId }, row.language,
      ({ text, cards, occasion }) => this.say(row.scope, { agent: nameOf(agent), reply: text, cited: cards, mutationId: commandId(scope.projectId, 'look', occasion) }));
  }

  /** The app itself carries out an order to look regularly, so the manager never promises it without doing it. */
  private async takeOrder(scope: DeviceManagerScope, row: Row, message: TeamProjectMessage, everyHours: number | null) {
    const { agentId, grant } = await this.device.lead(scope), agent = agentId ? this.device.agent(agentId) : undefined, own = message.authorId === scope.memberId;
    if (!agent) throw Error(errors.profile);
    return this.store.db.transaction(() => {
      if (!this.watch.takes(row.scope, message.id)) return false;
      if (own) this.watch.set(row.scope, everyHours);
      this.say(row.scope, { agent: nameOf(agent), reply: orderText(answerLanguage(row.language), own ? everyHours : 'refused'), mutationId: commandId(scope.projectId, message.id, 'order'),
        question: !own && isManagerQuestion(message.body) && message.managerAnswerId === null ? message.id : null, ...(grant && { grant }) });
      return true;
    }).immediate();
  }

  private async whileWorking<T>(key: string, work: () => Promise<T>): Promise<T> {
    this.working.add(key);
    try { return await work(); } finally { this.working.delete(key); }
  }

  /** Most reasons pass, so the manager tries again by itself, less and less often. */
  private failed(row: Row, code: string, turn?: number) {
    // The choice, the account or the project changed meanwhile. The next look starts afresh.
    if (code === errors.changed || code === errors.cancelled) return;
    const tries = this.tries(row.scope, code), waits = code === errors.unavailable ? RECONNECT_MS : RETRY_MS, wait = waits[Math.min(tries, waits.length) - 1]!;
    if (code === errors.invalidAnswer && tries >= RETRY_MS.length) {
      // These messages stay without an answer. The next ones get their chance.
      if (turn) this.store.db.prepare('UPDATE team_chat_turns SET plan = NULL WHERE id = ?').run(turn);
      else if (this.unanswered.has(row.scope)) this.advance(row, this.unanswered.get(row.scope)!);
      this.failures.delete(row.scope);
    }
    this.store.db.prepare('UPDATE team_chat_manager SET failure = ?, retry_at = ? WHERE scope = ?').run(code, this.now() + wait, row.scope);
  }
  /** The newest message that the manager was about to answer. */
  private readonly unanswered = new Map<string, Pick<TeamProjectMessage, 'id' | 'createdAt'>>();
  private advance(row: Row, last: Pick<TeamProjectMessage, 'id' | 'createdAt'>) {
    return this.store.db.prepare('UPDATE team_chat_manager SET since_at = ?, since_id = ? WHERE scope = ? AND since_id IS ?').run(last.createdAt, last.id, row.scope, row.since_id).changes === 1;
  }
  private readonly failures = new Map<string, { code: string; tries: number }>();
  private tries(key: string, code: string) {
    const last = this.failures.get(key), tries = last?.code === code ? last.tries + 1 : 1;
    this.failures.set(key, { code, tries });
    return tries;
  }

  private async answer(scope: DeviceManagerScope, row: Row) {
    const target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
    const page = await this.remote.discussionPage({ ...target, topicCardId: null }, true);
    const at = page.messages.findIndex(message => message.id === row.since_id);
    const news = at >= 0 ? page.messages.slice(at + 1) : page.messages.filter(message => message.createdAt > row.since_at);
    const last = news.at(-1);
    if (!last) return;
    const read = () => this.advance(row, last);
    const wishes = news.filter(message => !readManagerPost(message.body) && !withAgent(message) && !message.managerQuestionId && !message.usesDescriptions).slice(-FRESH_LINES);
    if (!wishes.length) { read(); return; }
    if (this.stillTalking(row.scope, last.id, (page.activity?.people.length ?? 0) > 0)) return;
    const orders = new Map(wishes.flatMap(message => { const order = chatWatchOrder(message.body); return order ? [[message.id, order] as const] : []; }));
    const given = wishes.filter(message => orders.has(message.id)), order = given.filter(message => message.authorId === scope.memberId).at(-1) ?? given.at(-1);
    // The model may need minutes for the rest. The confirmation does not wait for it.
    if (order && await this.takeOrder(scope, row, order, orders.get(order.id)!.everyHours)) return;
    const asked = wishes.flatMap(message => { const rest = orders.get(message.id)?.rest; return rest === '' ? [] : [rest === undefined ? message : { ...message, body: rest }]; });
    if (!asked.length) { read(); return; }

    const { agentId, proof, grant } = await this.device.lead(scope);
    const agent = agentId ? this.device.agent(agentId) : undefined;
    if (!agent) throw Error(errors.profile);
    if (this.turns(row.scope) >= CHAT_TURNS_PER_DAY) throw Error(errors.limit);
    this.unanswered.set(row.scope, last);
    await this.whileWorking(row.scope, async () => {
      const [board, members, rules] = await Promise.all([this.remote.board({ ...target, cards: 'all' }).then(board => withOlderRuns(board, () => this.remote.memberRunEvents(target))), this.remote.projectMembers(target),
        // An older team server has none. The answer matters more.
        this.remote.agentRules(target).then(({ rules }) => rules, () => null)]);
      if (board.projectPauseState !== 'active') return;
      const mayAdd = new Set(members.filter(member => member.canManageTask && member.projectAccess === 'edit' && (member.role === 'owner' || member.role === 'admin')).map(member => member.id));
      const fresh = asked.flatMap((message, index): (NewChatLine & { message: TeamProjectMessage })[] => {
        const said = line(message);
        return said ? [{ id: `N${index + 1}`, author: said.author, text: said.text, mayAddCards: mayAdd.has(message.authorId), message }] : [];
      });
      // Every new message looks like it holds a secret. None of them leaves this device.
      if (!fresh.length) { read(); return; }
      const before = page.messages.slice(0, page.messages.findIndex(message => message.id === asked[0]!.id));
      const earlier = before.slice(-EARLIER_LINES).flatMap(message => line(message) ?? []);
      const question = fresh.map(item => item.text).join('\n');
      const context = privateBoard(board, question, []);
      const language = (row.language ?? undefined) as ProjectChatInput['language'];
      const asking = askingCards(page.messages, context), over = (state: 'succeeded' | 'failed') => endedCards(board, context, state).filter(number => !asking.includes(number));
      // The reply is there for everyone, so it must not rest on rules that somebody in the chat may not read.
      const open = members.every(member => member.canStartAgent) ? (rules ?? []).filter(({ body, enabled }) => enabled && !secret(body)) : [];
      const learns = rules !== null && members.some(member => member.id === scope.memberId && member.role === 'owner');
      const prompt = chatTurnPrompt({ board: context, ended: over('succeeded'), failed: over('failed'), asking, earlier, language, fresh: fresh.map(({ message: _, ...rest }) => rest),
        rules: open.map(({ body }) => body), learns });
      const started = this.store.db.prepare('INSERT INTO team_chat_turns(scope, started_at) VALUES (?, ?)').run(row.scope, this.now()).lastInsertRowid as number;
      this.store.db.prepare('DELETE FROM team_chat_turns WHERE started_at < ? AND plan IS NULL').run(this.now() - 2 * DAY);

      const claim = (turn: ChatTurn) => checkedClaim({ answer: turn.reply, basis: turn.basis, citedCards: turn.citedCards, organizeGoal: '', openCards: [] }, context, false, language);
      const turn = await this.device.ask(scope, agent, async () => (await this.device.lead(scope)).proof === proof, async ask => {
        const first = await ask(prompt);
        // Announcing new cards needs no source, they are the news.
        const problem = first.reply && !first.newCards.length && claim(first).problem;
        return problem ? ask(prompt + correctionFor(problem, JSON.stringify(first))) : first;
      });
      if (!turn || (await this.device.lead(scope)).proof !== proof) throw Error(errors.changed);
      if (!turn.reply) { read(); this.settled(row.scope); return; }
      const checked = claim(turn), answer = turn.newCards.length && checked.finding.unproven ? turn.reply : checked.answer;
      // A wish counts only from somebody who could have added the card themselves.
      const wanted = turn.newCards.filter(card => fresh.some(item => item.id === card.from && item.mayAddCards));
      if (wanted.length < turn.newCards.length && !wanted.length) throw Error(errors.invalidAnswer);
      const columnId = restingColumn(board);
      if (wanted.length && !columnId) throw Error(errors.invalidAnswer);
      const waiting = fresh.filter(item => item.message.authorId !== scope.memberId && isManagerQuestion(item.message.body) && item.message.managerAnswerId === null).at(-1);
      const plan: Plan = { agent: nameOf(agent), reply: answer, mutationId: commandId(scope.projectId, last.id, 'reply'),
        cards: wanted.map((card, index) => ({ mutationId: commandId(scope.projectId, last.id, 'card', index), columnId: columnId!, title: card.title, description: card.description })),
        cited: checked.finding.cards.slice(0, MAX_POST_CARDS).map(({ id, title }) => ({ id, title })), question: waiting?.message.id ?? null, ...(grant && { grant }) };
      // From here on the answer belongs to these messages, whatever happens to this device.
      const claimed = this.store.db.transaction(() => {
        if (!read() || !this.store.db.prepare('UPDATE team_chat_turns SET plan = ? WHERE id = ?').run(JSON.stringify(plan), started).changes) return false;
        if (learns && turn.suggestedRules) suggestTeamRules(this.store.db, { scope: row.scope, answer: plan.mutationId, now: this.now() }, turn.suggestedRules,
          fresh.map(({ message }) => ({ text: message.body, ...(message.authorId !== scope.memberId && { author: message.authorName }) })), rules!);
        return true;
      }).immediate();
      if (claimed) await this.carryOut(scope, started, plan);
    });
  }

  private settled(key: string) {
    this.failures.delete(key); this.unanswered.delete(key);
    this.store.db.prepare('UPDATE team_chat_manager SET failure = NULL, retry_at = 0 WHERE scope = ?').run(key);
  }

  /** Waits until a thought is complete. Somebody who keeps typing does not hold the answer back for ever. */
  private stillTalking(key: string, last: string, typing: boolean) {
    const known = this.seen.get(key), now = this.now();
    if (known?.last !== last) this.seen.set(key, { last, at: now, first: known && now - known.at < TYPING_MS ? known.first : now });
    const { at, first } = this.seen.get(key)!;
    if (now - first >= TYPING_MS) { this.seen.delete(key); return false; }
    if (typing || now - at < QUIET_MS) return true;
    this.seen.delete(key);
    return false;
  }

  /** First the cards, then the message about them. Both can be repeated without a second card or message. */
  private async carryOut(scope: DeviceManagerScope, turn: number, plan: Plan) {
    const target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
    const save = () => this.store.db.prepare('UPDATE team_chat_turns SET plan = ? WHERE id = ? AND plan IS NOT NULL').run(JSON.stringify(plan), turn).changes === 1;
    const finish = () => this.store.db.prepare('UPDATE team_chat_turns SET plan = NULL WHERE id = ?').run(turn);
    const current = async () => {
      await this.device.lead(scope);
      if (this.device.paused(scope.projectId) || !this.row(scope)) throw Error(errors.cancelled);
    };
    try {
      for (const card of plan.cards) {
        if (card.cardId) continue;
        await current();
        card.cardId = (await this.remote.createCard({ ...target, columnId: card.columnId, title: card.title, mutationId: card.mutationId,
          details: { description: card.description, priority: 'none' } }, false)).cardId;
        if (!save()) return;
      }
      await current();
      const body = managerPost(plan.agent, withCards(plan.reply, [...plan.cards.map(card => ({ id: card.cardId!, title: card.title })), ...plan.cited]), true);
      if (!await this.answerQuestion(target, plan, body)) await this.remote.postProjectMessage({ ...target, mutationId: plan.mutationId, body, topicCardId: null }, false);
      finish(); this.settled(keyOf(scope));
    } catch (reason) {
      if (!refused(reason)) throw reason;
      // A second device of the same person, or the deputy, may have been faster with the same command.
      const { messages } = await this.remote.discussionPage({ ...target, topicCardId: null }, true);
      if (!messages.some(message => message.mutationId === plan.mutationId)) throw Error(errors.invalidAnswer);
      finish(); this.settled(keyOf(scope));
    }
  }

  /** The question of a colleague waits for a linked answer. Only without one it is an ordinary message. */
  private async answerQuestion(target: { workspaceId: string; projectId: string; expectedMemberId: string }, plan: Plan, body: string) {
    if (!plan.question) return false;
    const [item] = (await this.remote.listManagerQuestions({ ...target, ...plan.grant, source: plan.question }, this.device)).items;
    if (!item) return false;
    if (item.answer) return item.answer.mutationId === plan.mutationId;
    await this.remote.answerManagerQuestion({ ...target, ...plan.grant, sourceMessageId: item.source.id, sourceDigest: item.sourceDigest, topicCardId: item.source.topicCardId, body, mutationId: plan.mutationId }, this.device);
    return true;
  }
}
