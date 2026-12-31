import { createHash, randomUUID } from 'node:crypto';
import { deviceManagerErrors as errors, deviceManagerFailure, type DeviceManagerScope } from '../shared/device-manager';
import { agentVoices, readAgentAnswer, readAgentPost, type PostProof, type PostTrouble } from '../shared/agent-post';
import { AGREEMENT_MS, readGoalAgreement, readGoalAnswer, readGoalDraft, readGoalStep, withGoalDraft, withGoalStep, type GoalStep } from '../shared/goal-post';
import type { GoalPart, GoalProposal } from '../shared/project-goal';
import { MAX_POST_CARDS, managerPost, readCards, readChoices, readManagerPost, withCards, withChoices } from '../shared/manager-post';
import { lastEndedRun, withOlderRuns } from '../shared/older-member-runs';
import { finishedColumnName } from '../shared/review-destination';
import { CARD_DETAILS_INVALID, CARD_DETAILS_PROTECTED, CARD_DETAILS_TOO_LARGE } from '../shared/new-card';
import { isTodoColumn, queueTakesFrom } from '../shared/queue-route';
import type { DecideTeamRuleSuggestion, RuleSuggestion } from '../shared/rule-suggestions';
import { readDecisionPost, type DecideForTeam, type TeamDecisions, type TeamDecisionScope } from '../shared/team-decision';
import type { AgentRules } from '../shared/team-agent-context';
import type { TeamChatGoal, TeamChatManagerRequest, TeamChatManagerView } from '../shared/team-chat-manager';
import { chatWatchOrder, orderText } from '../shared/team-chat-watch';
import { answerLanguage, type AnswerLanguage } from '../shared/answer-language';
import { isManagerQuestion, managerReadOnlyMessage, type TeamProjectMessage } from '../shared/team-project-discussion';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { ProjectChatInput } from '../shared/project-chat';
import type { AgentPreset } from '../shared/types';
import { awakeTime } from './awake-time';
import { checkedClaim, privateBoard } from './cloud-private-chat';
import { MANUAL_CARD_UNSUPPORTED, MANUAL_COLUMN_REQUIRED } from './manual-card-column';
import { meantDecisions, teamDecisionContext } from './chat-decisions';
import { correctionFor } from './manager-prompt';
import { cardReferences } from './chat-card-split';
import { asksToSplit } from '../shared/chat-split-request';
import { TEAM_MESSAGE_LIMIT } from '../shared/team-message';
import type { CollaborativeTeamBoard, TeamRemoteClient } from './team-remote-client';
import type { StudioStore } from './store';
import { linkTeamCards } from './team-card-order';
import { agreedParts, chatGoalView, goalLinks, partText, readChatGoal, TeamChatGoals, type ChatGoal, type ChatGoalWish } from './team-chat-goals';
import { goalOutcome, goalRefusal, type GoalRefusal } from './team-chat-goal-words';
import { CALENDAR_SOURCE, calendarPrompt, calendarState, readManagerCalendar, sameCalendar } from './manager-calendar';
import { chatTurnPrompt, type ChatLine, type ChatTurn, type NewChatLine } from './team-chat-prompt';
import { TeamChatWatch } from './team-chat-watch';
import { decideForTeam, readTeamDecisions, suggestTeamDecisions, teamDecisionScope } from './team-decisions';
import { patiently } from './team-patience';
import { decideTeamRule, installTeamRuleSuggestions, openTeamRules, suggestTeamRules } from './team-rule-suggestions';
import { scanModelContext } from './sensitive-content';

type Remote = Pick<TeamRemoteClient, 'board' | 'memberRunEvents' | 'projectMembers' | 'discussionPage' | 'createCard' | 'postProjectMessage' | 'decideTopic' | 'listManagerQuestions' | 'answerManagerQuestion' | 'agentRules' | 'setAgentRules' | 'changeTeamRunOrder'> & Partial<Pick<TeamRemoteClient, 'calendarEvents'>>;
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
type Requester = import('./team-chat-card').ChatCardSource;
const requester = ({ authorId, id }: TeamProjectMessage): Requester => ({ memberId: authorId, messageId: id });
interface PlannedCard { onBehalfOf: Requester; mutationId: string; columnId: string; title: string; description: string; cardId?: string; /** Its part of the goal. */ key?: string; /** The team server does not want it. */ refused?: true }
/** What the answer does for a goal: it shows a draft, creates one, or says what became of it. */
interface PlannedGoal { onBehalfOf?: Requester; id: string; draft: number; title: string; show?: GoalProposal; step?: GoalStep; parts?: GoalPart[]; /** Whether the cards wait for each other as agreed. */ ordered?: boolean; /** The model has announced the cards in its own words. */ said?: true }
/** Everything that follows from one answer of the model. It is saved before the first step, so a restart ends it without asking again. */
interface ReplySources { decisions?: string[]; rulesRevision?: number; /** The appointments as of this time. */ calendar?: { at: number; state: string } }
interface Plan { sources?: ReplySources; agent: string; reply: string; cards: PlannedCard[]; cited: { id: string; title: string }[]; choices?: string[]; goal?: PlannedGoal; mutationId: string; question: string | null; grant?: { assignmentId: string; assignmentRevision: number } }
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

/** The device with the draft may answer first, if the owner uses two of them. */
const STRANGE_GOAL_MS = 60_000;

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

/** Who could add a card for everybody themselves. */
const mayAddCards = (members: Awaited<ReturnType<Remote['projectMembers']>>) =>
  new Set(members.filter(member => member.canManageTask && member.projectAccess === 'edit' && (member.role === 'owner' || member.role === 'admin')).map(member => member.id));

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
/** The goals come along on their own. Of a draft in the chat its name is enough. */
function ownWords(whole: string): string {
  const { text, choices } = readChoices(whole);
  if (choices.length) return `${text} (Below it people can tap: ${choices.join(' / ')})`;
  const { text: words, goal } = readGoalDraft(text);
  return goal ? `${words} (Below it stands the draft of the goal “${goal.title}”.)` : readGoalStep(text).text;
}
/** Where the newest draft of a goal stands in the chat, or -1 when it is older than what was read. */
const draftPlace = (messages: readonly TeamProjectMessage[], goals: readonly ChatGoal[], id: string) => messages.findIndex(({ body }) => {
  const own = readManagerPost(body), shown = own && readGoalDraft(readCards(own.text).text).goal;
  return !!shown && id.startsWith(shown.id) && goals.some(({ goal, draft }) => goal.id === id && draft === shown.draft);
});
/** Whoever keeps a decision tells the team, not the manager. It gets them all as a list. */
const decides = (message: TeamProjectMessage) => readDecisionPost(message.body) !== null;
const secret = (text: string) => scanModelContext([{ field: 'chat', text }]).length > 0;
function line(message: TeamProjectMessage): ChatLine | null {
  // An unapproved imitation of a decision is not evidence for the manager.
  if (message.decides === false && decides(message)) return null;
  // The text behind this notice rests on descriptions that not everyone may read.
  if (message.usesDescriptions) return null;
  // Whose agent it was is none of the model's business.
  const agent = readAgentPost(message.body), said = agent && `On the card “${agent.card.title}” the agent ${agentWords[agent.kind]}${agent.trouble ? `: ${troubleWords[agent.trouble.kind](agent.trouble.count)}` : agent.text && `: ${agent.text}`}${agent.proof ? (agent.text ? '' : '.') + lookedUp(agent.proof) : ''}`;
  if (said) return secret(said) ? null : { author: 'Agent', text: said.slice(0, LINE) };
  const answer = readAgentAnswer(message.body), agreed = readGoalAgreement(message.body), decision = readDecisionPost(message.body), chosen = readGoalAnswer(message.body);
  const own = readManagerPost(message.body), text = (own ? ownWords(readCards(own.text).text) : agreed ? `agrees to the draft of the goal “${agreed.title}”` : chosen ? `chooses “${chosen.answer}” for a question below the draft of the goal “${chosen.title}”` : decision ? decision.kind === 'decided' ? `Entschieden: ${decision.what}` : `Gilt nicht mehr: ${decision.old.what}` : answer ? `Answer to the agent on the card “${answer.card.title}”: ${answer.text}` : message.body).slice(0, LINE);
  return secret(text) || secret(message.authorName) ? null : own ? { author: 'Manager', text, manager: true } : { author: message.authorName, text };
}

/** Reads the general channel of a hosted team on the device of its owner and takes part in it. */
export class TeamChatManager {
  private readonly working = new Set<string>();
  /** A server that does not answer must not collect one look after another. */
  private readonly looking = new Set<string>();
  private readonly seen = new Map<string, { last: string; at: number; first: number }>();
  private timer?: ReturnType<typeof setInterval>;
  private readonly awake: () => number;
  private readonly watch: TeamChatWatch;
  private readonly goals: TeamChatGoals;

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
    this.awake = awakeTime(() => this.now());
    this.watch = new TeamChatWatch(store, remote, () => this.now(), this.awake);
    this.goals = new TeamChatGoals(store.db);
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

  /** The whole text of drafts in the chat. Other devices only know what the message says. */
  goalDrafts(input: DeviceManagerScope): TeamChatGoal[] {
    if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) throw Error(errors.input);
    return this.goals.drafts(keyOf(input));
  }

  /** What the whole team decided, and what waits for the owner on this device. */
  decisions(input: TeamDecisionScope): Promise<TeamDecisions> {
    if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) throw Error(errors.input);
    return readTeamDecisions(this.store.db, this.remote, scopeOf(input));
  }

  async decide(input: DecideForTeam): Promise<TeamDecisions> {
    if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) throw Error(errors.input);
    return decideForTeam(this.store.db, this.remote, input);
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
    // Only who asks every time notices that the computer slept.
    this.awake();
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
    } catch (reason) {
      const failure = reason instanceof Error && [MANUAL_CARD_UNSUPPORTED, MANUAL_COLUMN_REQUIRED].includes(reason.message)
        ? reason.message : deviceManagerFailure(reason).message;
      this.failed(row, failure, open?.id);
    }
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

  /** Somebody chose an answer below a draft. No model is asked. It counts until the cards are there, and a later answer takes the place of an earlier one. */
  private async takeAnswers(scope: DeviceManagerScope, row: Row, messages: readonly TeamProjectMessage[]) {
    const fresh = ({ id, createdAt }: TeamProjectMessage) => Date.parse(createdAt) > this.now() - AGREEMENT_MS && !this.goals.taken(row.scope, id);
    // Whoever agrees has seen what was said before, not what comes after.
    const until = messages.findIndex(message => readGoalAgreement(message.body) && fresh(message));
    const given = (until < 0 ? messages : messages.slice(0, until)).flatMap(message => { const answer = readGoalAnswer(message.body); return answer && fresh(message) && this.goals.find(row.scope, answer.id) ? [{ message, answer }] : []; });
    if (!given.length) return;
    const may = mayAddCards(await this.remote.projectMembers({ workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId }));
    this.store.db.transaction(() => {
      for (const { message, answer: { id, draft, number, answer } } of given) {
        const known = this.goals.find(row.scope, id);
        if (this.goals.take(row.scope, message.id, this.now()) && known?.draft === draft && may.has(message.authorId) && !secret(answer)) this.goals.answer(row.scope, known, number, answer, this.now());
      }
    }).immediate();
  }

  /** Somebody agreed to a draft with the button below it. No model is asked, so the cards come at once. */
  private async takeAgreement(scope: DeviceManagerScope, row: Row, messages: readonly TeamProjectMessage[]) {
    const message = messages.find(({ id, body, createdAt }) => Date.parse(createdAt) > this.now() - AGREEMENT_MS && readGoalAgreement(body) && !this.goals.taken(row.scope, id));
    if (!message) return false;
    const { id, draft, title, without } = readGoalAgreement(message.body)!, known = this.goals.find(row.scope, id), take = () => this.goals.take(row.scope, message.id, this.now());
    if (!known) {
      if (messages.some(item => item.createdAt > message.createdAt && readManagerPost(item.body))) { take(); return false; }
      if (this.now() - Date.parse(message.createdAt) < STRANGE_GOAL_MS) return false;
    }
    const target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
    const { agentId } = await this.device.lead(scope), agent = agentId ? this.device.agent(agentId) : undefined, language = answerLanguage(row.language);
    if (!agent) throw Error(errors.profile);
    const [board, members] = await Promise.all([this.remote.board({ ...target, cards: 'all' }), this.remote.projectMembers(target)]);
    if (board.projectPauseState !== 'active') return false;
    const made = !known || known.draft !== draft ? 'outdated' : !known.goal.draft ? 'already' : !mayAddCards(members).has(message.authorId) ? 'denied' : this.creation(scope, known, without, board, language, requester(message));
    return this.store.db.transaction(() => {
      if (!take()) return false;
      this.say(row.scope, { agent: nameOf(agent), mutationId: commandId(scope.projectId, message.id, 'goal'), ...(typeof made === 'string' ? { reply: goalRefusal(language, made), goal: { id, draft, title, step: 'failed' as const } } : { reply: '', ...made }) });
      return true;
    }).immediate();
  }

  /** The commands behind a yes. Every card has a fixed one, so a second yes to the same draft creates nothing twice. */
  private creation({ projectId }: DeviceManagerScope, { goal: { id, draft: proposal }, draft }: ChatGoal, without: readonly number[], board: CollaborativeTeamBoard, language: AnswerLanguage, onBehalfOf: Requester): Pick<Plan, 'cards'> & { goal: PlannedGoal } | GoalRefusal {
    const parts = agreedParts(proposal!, without, board), columnId = restingColumn(board), fresh = parts.filter(part => !part.cardId);
    if (!parts.length) return 'outdated';
    if (fresh.length && !columnId) return 'noColumn';
    return { goal: { id, draft, title: proposal!.title, step: 'made', parts, onBehalfOf }, cards: fresh.map(part => ({ onBehalfOf, key: part.key, mutationId: commandId(projectId, id, draft, part.key), columnId: columnId!, title: part.title, description: partText(part, language) })) };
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
    await this.takeAnswers(scope, row, page.messages);
    if (await this.takeAgreement(scope, row, page.messages)) return;
    if (!last) return;
    const read = () => this.advance(row, last);
    const wishes = news.filter(message => !readManagerPost(message.body) && !withAgent(message) && !decides(message) && !readGoalAgreement(message.body) && !readGoalAnswer(message.body) && !message.managerQuestionId && !message.usesDescriptions).slice(-FRESH_LINES);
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
      const asOf = this.now();
      const [board, members, rules, decisions, dates] = await Promise.all([this.remote.board({ ...target, cards: 'all' }).then(board => withOlderRuns(board, () => this.remote.memberRunEvents(target))), this.remote.projectMembers(target),
        // An older team server has none. The answer matters more.
        this.remote.agentRules(target).catch(() => null),
        readTeamDecisions(this.store.db, this.remote, scope).catch(() => undefined), readManagerCalendar(this.remote, target, new Date(asOf))]);
      if (board.projectPauseState !== 'active') return;
      const mayAdd = mayAddCards(members);
      const fresh = asked.flatMap((message, index): (NewChatLine & { message: TeamProjectMessage })[] => {
        const said = line(message);
        const original = wishes.find(item => item.id === message.id)!;
        return said ? [{ id: `N${index + 1}`, author: said.author, text: said.text,
          mayAddCards: mayAdd.has(original.authorId) && !managerReadOnlyMessage(original.body), message: original }] : [];
      });
      // Every new message looks like it holds a secret. None of them leaves this device.
      if (!fresh.length) { read(); return; }
      const before = page.messages.slice(0, page.messages.findIndex(message => message.id === asked[0]!.id));
      const earlier = before.slice(-EARLIER_LINES).flatMap(message => !decisions && readDecisionPost(message.body) ? [] : line(message) ?? []);
      const question = fresh.map(item => item.text).join('\n');
      const splitting = fresh.some(item => asksToSplit(item.text));
      const parents = splitting ? cardReferences(question) : [];
      const goals = this.goals.list(row.scope), spoken = answerLanguage(row.language);
      const requested = board.cards.filter(card => parents.some(prefix => card.id.startsWith(prefix))).map(card => card.id);
      const context = privateBoard(board, question, [...requested, ...goals.flatMap(({ goal }) => goal.reachedAt ? [] : [...goal.cards, ...goal.draft?.parts ?? []].flatMap(card => card.cardId ?? []))]), view = chatGoalView(goals, board, context);
      const named = parents.map(prefix => [...context.hits].flatMap(([id, hit]) => hit.cardId?.startsWith(prefix) ? [id] : []));
      const language = (row.language ?? undefined) as ProjectChatInput['language'];
      const asking = askingCards(page.messages, context), over = (state: 'succeeded' | 'failed') => endedCards(board, context, state).filter(number => !asking.includes(number));
      // The reply is there for everyone, so it must not rest on rules that somebody in the chat may not read.
      const open = members.length && members.every(member => member.canStartAgent) ? (rules?.rules ?? []).filter(({ body, enabled }) => enabled && !secret(body)) : [];
      const keeps = members.some(member => member.id === scope.memberId && member.role === 'owner'), learns = rules !== null && keeps;
      const decided = teamDecisionContext(decisions ?? { current: [], replaced: [], drafts: [] }, [question, ...earlier.slice(-2).map(item => item.text)]);
      const prompt = chatTurnPrompt({ board: context, ended: over('succeeded'), failed: over('failed'), asking, earlier, language, fresh: fresh.map(({ message: _, ...rest }) => rest),
        rules: open.map(({ body }) => body), learns, decided, keeps: keeps && !!decisions, goals: view,
        calendar: calendarPrompt(dates, { names: new Map(members.map(({ id, displayName }) => [id, displayName])), numbers: new Map([...context.hits].map(([id, hit]) => [hit.cardId!, id])), now: new Date(asOf) }) })
        + (decisions ? '' : '\n\nTeam decisions could not be verified. Do not rely on previous decisions or propose replacements.')
        + (splitting ? '\n\nFor a split, only propose a goal or ask a question. Never create cards now. Cards matching each number in the request, in order: ' + JSON.stringify(named) : '');
      const started = this.store.db.prepare('INSERT INTO team_chat_turns(scope, started_at) VALUES (?, ?)').run(row.scope, this.now()).lastInsertRowid as number;
      this.store.db.prepare('DELETE FROM team_chat_turns WHERE started_at < ? AND plan IS NULL').run(this.now() - 2 * DAY);

      const claim = (turn: ChatTurn) => checkedClaim({ answer: turn.reply, basis: turn.basis, citedCards: turn.citedCards, organizeGoal: '', openCards: [] }, context, false, language, dates ? [CALENDAR_SOURCE] : [], decided);
      const goalOf = (turn: ChatTurn): ReturnType<typeof readChatGoal> => {
        // A request for a division is never permission to apply it, even from an owner.
        if (splitting && (turn.newCards.length || turn.goal && turn.goal.action !== 'propose'))
          return { problem: 'tried to apply a split before the team saw its draft. Use goalAction propose with newCards empty or ask for details' };
        if (turn.newCards.some(card => fresh.some(item => item.id === card.from && managerReadOnlyMessage(item.message.body))))
          return { problem: 'used a question as a work order. Answer the question without adding cards' };
        const result = readChatGoal(turn, view, context, board, spoken, id => fresh.some(item => item.id === id && item.mayAddCards));
        if (splitting && result.wish?.proposal) {
          if (result.wish.proposal.parts.filter(part => !part.cardId).length < 2) return { problem: 'gave fewer than two new cards for a split' };
          if (named.some(matches => matches.length !== 1 || !turn.citedCards.includes(matches[0]!)))
            return { problem: 'did not cite the exact source card of the split. Ask for its title if unclear' };
        }
        return result;
      };
      const turn = await this.device.ask(scope, agent, async () => (await this.device.lead(scope)).proof === proof, async ask => {
        const first = await ask(prompt);
        // Announcing new cards needs no source, they are the news.
        const problem = first.reply && (goalOf(first).problem || !first.goal && !first.newCards.length && claim(first).problem);
        return problem ? ask(prompt + correctionFor(problem, JSON.stringify(first))) : first;
      });
      if (!turn || (await this.device.lead(scope)).proof !== proof) throw Error(errors.changed);
      if (!turn.reply) { read(); this.settled(row.scope); return; }
      const dated = dates && turn.citedCards.includes(CALENDAR_SOURCE);
      // Asked again with the new time, instead of naming the old one. While the server is silent the paid reply waits.
      if (dated && !await patiently(() => sameCalendar(this.remote, target, new Date(asOf), calendarState(dates)))) throw Error(errors.changed);
      const { wish } = goalOf(turn);
      if ((turn.goal || splitting && turn.newCards.length) && !wish) throw Error(errors.invalidAnswer);
      // A yes counts for the draft that stood above it, not for one that was posted in the meantime.
      const early = wish?.action === 'create' && draftPlace(page.messages, goals, wish.goal!.id) > page.messages.findIndex(({ id }) => id === fresh.find(item => item.id === turn.goal!.from)?.message.id);
      const checked = claim(turn), answer = (turn.newCards.length || wish) && checked.finding.unproven ? turn.reply : checked.answer;
      // A wish counts only from somebody who could have added the card themselves.
      const wanted = turn.newCards.map(card => {
        const source = fresh.find(item => item.id === card.from && item.mayAddCards);
        if (!source) throw Error(errors.invalidAnswer);
        return { ...card, onBehalfOf: requester(source.message) };
      });
      const columnId = restingColumn(board);
      if (wanted.length && !columnId) throw Error(errors.invalidAnswer);
      const waiting = fresh.filter(item => item.message.authorId !== scope.memberId && isManagerQuestion(item.message.body) && item.message.managerAnswerId === null).at(-1);
      const sources: ReplySources = { ...(decided.ids.size && { decisions: [...decided.ids.values()] }),
        ...(rules && open.length && { rulesRevision: rules.revision }) };
      const goalAuthor = fresh.find(item => item.id === turn.goal?.from && item.mayAddCards)?.message;
      // The response can arrive minutes later. Validate before mutating local goal state, too.
      if (!await this.sourcesAvailable(scope, sources) || wish && wish.action !== 'propose' &&
          (!goalAuthor || !mayAddCards(await this.remote.projectMembers(target)).has(goalAuthor.authorId))) {
        read(); throw Error(errors.denied);
      }
      if ((await this.device.lead(scope)).proof !== proof || this.device.paused(scope.projectId) || !this.row(scope)) throw Error(errors.changed);
      const plan: Plan = { sources: { ...sources, ...(dated && { calendar: { at: asOf, state: calendarState(dates) } }) }, agent: nameOf(agent), reply: answer, mutationId: commandId(scope.projectId, last.id, 'reply'),
        cards: wanted.map((card, index) => ({ onBehalfOf: card.onBehalfOf, mutationId: commandId(scope.projectId, last.id, 'card', index), columnId: columnId!, title: card.title, description: card.description })),
        ...(turn.choices && { choices: turn.choices }), cited: (wish && !splitting ? [] : checked.finding.cards).slice(0, MAX_POST_CARDS).map(({ id, title }) => ({ id, title })), question: waiting?.message.id ?? null, ...(grant && { grant }) };
      // From here on the answer belongs to these messages, whatever happens to this device.
      const claimed = this.store.db.transaction(() => {
        if (!read()) return false;
        if (wish) Object.assign(plan, this.wished(scope, row.scope, last.id, wish, board, spoken, early, goalAuthor));
        if (!this.store.db.prepare('UPDATE team_chat_turns SET plan = ? WHERE id = ?').run(JSON.stringify(plan), started).changes) return false;
        const at = { answer: plan.mutationId, now: this.now() }, said = fresh.map(({ message }) => ({ text: message.body, ...(message.authorId !== scope.memberId && { author: message.authorName }) }));
        if (learns && turn.suggestedRules) suggestTeamRules(this.store.db, { scope: row.scope, ...at }, turn.suggestedRules, said, rules!.rules);
        if (keeps && decisions && turn.newDecisions) suggestTeamDecisions(this.store.db, { scope: teamDecisionScope(scope), ...at }, meantDecisions(turn.newDecisions, learns ? (turn.suggestedRules ?? []).map(({ rule: body, words }) => ({ body, words })) : [], decided, context.hits)
          .map(item => ({ ...item, cards: item.cards.flatMap(id => { const card = board.cards.find(card => card.id === id); return card ? [{ id, title: card.title }] : []; }) })), said, decisions);
        return true;
      }).immediate();
      if (claimed) await this.carryOut(scope, started, plan, true);
    });
  }

  /** Notes at once what people want with a goal, so the answer and the memory of the manager never differ. */
  private wished(scope: DeviceManagerScope, key: string, messageId: string, { action, goal, proposal, without }: ChatGoalWish, board: CollaborativeTeamBoard, language: AnswerLanguage, early: boolean, source?: TeamProjectMessage): Partial<Plan> {
    const now = this.now();
    if (action === 'propose') {
      const id = goal?.id ?? commandId(scope.projectId, messageId, 'goal'), draft = this.goals.propose(key, id, proposal!, now);
      // What the goal has already is known. Only what the new cards bring belongs into the message.
      const show = goal?.cards.length ? { ...proposal!, signs: proposal!.signs.filter((_, index) => proposal!.parts.some(part => part.signs.includes(index))) } : proposal!;
      return { goal: { id, draft, title: proposal!.title, show } };
    }
    const known = this.goals.find(key, goal!.id)!;
    if (action === 'create') {
      const made = early || !source ? 'outdated' : this.creation(scope, known, without, board, language, requester(source));
      return typeof made === 'string' ? { reply: goalRefusal(language, made), goal: { id: goal!.id, draft: known.draft, title: goal!.draft!.title, step: 'failed' } } : { ...made, goal: { ...made.goal, said: true } };
    }
    if (action === 'drop') this.goals.drop(key, goal!.id, now); else this.goals.reach(key, goal!.id, now);
    return { goal: { id: goal!.id, draft: known.draft, title: action === 'drop' ? goal!.draft!.title : goal!.title, step: action === 'drop' ? 'dropped' : 'reached' } };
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

  /** Recheck the real source IDs and the audience, even for an interrupted reply. */
  private async sourcesAvailable(scope: DeviceManagerScope, sources: ReplySources) {
    const target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
    if (sources.calendar && !await sameCalendar(this.remote, target, new Date(sources.calendar.at), sources.calendar.state)) return false;
    if (sources.decisions?.length) {
      const current = await readTeamDecisions(this.store.db, this.remote, scope);
      const active = new Set(current.current.map(item => item.id));
      if (!sources.decisions.every(id => active.has(id))) return false;
    }
    if (sources.rulesRevision !== undefined) {
      const [people, rules] = await Promise.all([this.remote.projectMembers(target), this.remote.agentRules(target)]);
      if (!people.length || !people.every(item => item.canStartAgent) || rules.revision !== sources.rulesRevision) return false;
    }
    return true;
  }

  /** First the cards, then the message about them. Both can be repeated without a second card or message. */
  private async carryOut(scope: DeviceManagerScope, turn: number, plan: Plan, justChecked = false) {
    const target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
    const save = () => this.store.db.prepare('UPDATE team_chat_turns SET plan = ? WHERE id = ? AND plan IS NOT NULL').run(JSON.stringify(plan), turn).changes === 1;
    const finish = () => this.store.db.prepare('UPDATE team_chat_turns SET plan = NULL WHERE id = ?').run(turn);
    const current = async () => {
      await this.device.lead(scope);
      if (this.device.paused(scope.projectId) || !this.row(scope)) throw Error(errors.cancelled);
    };
    // A reply may be persisted across a restart. Never reuse the manager's authority
    // for a revoked requester, or guess who asked for an unbound legacy command.
    const authorize = async (source: Requester | undefined) => {
      if (!source || !validManagerId(source.messageId) || !mayAddCards(await this.remote.projectMembers(target)).has(source.memberId)) {
        finish();
        throw Error(errors.denied);
      }
      await checkSources();
      await current();
    };
    const checkSources = async () => {
      if (plan.sources && !await this.sourcesAvailable(scope, plan.sources)) {
        finish(); throw Error(errors.denied);
      }
    };
    try {
      for (const card of plan.cards) {
        if (card.cardId) continue;
        if (card.refused) continue;
        await authorize(card.onBehalfOf);
        try {
          card.cardId = (await this.remote.createCard({ ...target, columnId: card.columnId, title: card.title, mutationId: card.mutationId, manualOnly: true, onBehalfOf: card.onBehalfOf,
            details: { description: card.description, priority: 'none' } }, false)).cardId;
        } catch (reason) {
          // People agreed to several cards. One that the server does not want must not cost them the others.
          if (!plan.goal || !refused(reason)) throw reason;
          card.refused = true;
        }
        if (!save()) return;
      }
      await current();
      if (plan.goal?.parts) {
        const permitted = () => authorize(plan.goal?.onBehalfOf);
        await permitted();
        if (!await this.joinGoal(scope, plan, save, permitted)) return;
      }
      if (!justChecked || plan.cards.length || plan.goal?.parts) {
        await checkSources();
        await current();
      }
      const body = managerPost(plan.agent, this.words(scope, plan), true);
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

  /** The new cards wait for each other and belong to the goal. False when the plan is gone. */
  private async joinGoal(scope: DeviceManagerScope, plan: Plan, save: () => boolean, permitted: () => Promise<void>): Promise<boolean> {
    const { id, parts = [] } = plan.goal!, target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
    const ids = new Map(plan.cards.flatMap(card => card.cardId ? [[card.key!, card.cardId] as const] : []));
    if (plan.goal!.ordered === undefined && ids.size) {
      const board = await this.remote.board({ ...target, cards: 'all' }), links = goalLinks(parts, ids, board, card => lastEndedRun(board, card)?.state === 'succeeded');
      try {
        await linkTeamCards(this.remote, target, links, permitted);
        if (links.length) plan.goal!.ordered = true;
      } catch (reason) {
        // A lost connection passes. Anything else is for a person, and the cards are there anyway.
        if (!refused(reason)) throw reason;
        plan.goal!.ordered = false;
      }
      if (!save()) return false;
    }
    const cards = parts.flatMap(part => { const cardId = part.cardId ?? ids.get(part.key); return cardId ? [{ cardId, signs: part.signs }] : []; });
    if (cards.length) this.goals.join(keyOf(scope), id, cards, this.now());
    return true;
  }

  private words(scope: DeviceManagerScope, { agent, reply, cards, cited, goal, choices = [] }: Plan): string {
    const made = cards.flatMap(card => card.cardId ? [{ id: card.cardId, title: card.title, key: card.key }] : []);
    if (goal?.show) {
      const draft = withGoalDraft(reply, goal, goal.show), linked = withCards(draft, cited);
      return managerPost(agent, linked, true).length <= TEAM_MESSAGE_LIMIT ? linked : draft;
    }
    if (!goal?.step) return withCards(withChoices(reply, choices), [...made, ...cited]);
    if (goal.step !== 'made') return withGoalStep(reply, goal, goal.step);
    const refusedTitles = cards.flatMap(card => card.refused ? [card.title] : []), language = answerLanguage(this.row(scope)?.language);
    const said = goalOutcome(language, { created: made.length, refused: refusedTitles, ordered: goal.ordered }, goal.said && reply);
    const all = goal.parts!.flatMap(part => part.cardId ? [{ id: part.cardId, title: part.title }] : made.filter(card => card.key === part.key));
    return withCards(withGoalStep(said || goalRefusal(language, 'already'), goal, all.length ? 'made' : 'failed'), all);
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
