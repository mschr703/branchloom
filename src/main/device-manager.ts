import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { answerTime, deviceManagerEfforts, deviceManagerErrors as errors, deviceManagerFailure as safeFailure,
  type DeviceManagerEffort } from '../shared/device-manager';
import { checkedDeputy, validDeputyCommand, type DeputyCommand, type DeviceDeputy,
  type TeamManagerDeputy } from '../shared/team-manager-deputy';
import type { MissingSetting } from '../shared/setup-hints';
import type {
  DeviceManagerAnswer, DeviceManagerPreview, DeviceManagerRequest, DeviceManagerScope, DeviceManagerSettings,
  SaveDeviceManager, StartDeviceManager, ManagerFocus,
} from '../shared/device-manager';
import { MAX_DEVICE_MANAGER_CARDS, usesDescriptions, type DeviceManagerCard, type DeviceManagerDescription, type DeviceManagerResult, type DeviceManagerInput } from '../shared/device-manager-cli';
import { validAgentAdvice, questionEvidence, type AgentQuestionAdvice } from '../shared/manager-agent-question';
import type { CodexTokenUsage } from '../shared/usage';
import { memberRunFreshness } from '../shared/member-run-freshness';
import { validCalendarDate } from '../shared/card-schedule';
import { recentFailure } from '../shared/manager-recent-run';
import { deviceManagerMemory } from './device-manager-memory';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { isTeamSilence } from '../shared/team-outage';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { TeamManagerCoordinationOverview, TeamManagerProposal } from '../shared/team-manager-coordination';
import { cloudAccountOrigin } from './cloud-account-origin';
import { CloudPrivateChat, runPrivateChat } from './cloud-private-chat';
import { suggestedAdvisor } from './suggested-advisor';
import type { PrivateChatRequest } from '../shared/cloud-private-chat';
import { approvedDescription, cardsToOpen, OpenedCards } from './cloud-private-descriptions';
import { checkedDeviceManagerField, checkedDeviceManagerResult, deviceManagerPromptSize, runDeviceManager, runIsolatedTextReview } from './device-manager-cli';
import { withModelCalls, withSpecialistCall } from './model-calls';
import { projectPauseRequested } from './project-pause';
import { TeamChatManager } from './team-chat-manager';
import { chatTurnSchema, checkedChatTurn, type ChatTurn } from './team-chat-prompt';
import { managerReadingOrder } from './manager-reading';
import { boardCardStates } from './project-card-states';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import type { TeamConnectionStore } from './team-connection-store';
import { patiently } from './team-patience';
import type { CollaborativeTeamBoard, TeamRemoteClient } from './team-remote-client';
import type { TeamMemberRunEventKind } from './team-workspace';
import { managerProposal } from './team-manager-proposal';
import { advisorLevels, isTextAdvisor } from './text-advisor';
import type { AgentPreset } from '../shared/types';
import { planTeamSpecialists, specialistStep } from './team-manager-specialists';
import { reviewSkills } from './review-skills';
import { managerRoleContext } from './custom-roles';
import { checkedTeamSpecialistReply, runTeamSpecialist } from './team-manager-specialist-cli';
import type { TeamSpecialistNote, TeamSpecialistReply } from '../shared/team-manager-specialists';
import { automaticDailyLimit, type FollowupRequest } from '../shared/manager-followup';
import { ManagerFollowups, followupRunKey, type FollowupFacts } from './manager-followup';
import { ManagerDelegations, type AdviceRequest } from './manager-delegation';
import { reviewTaskNotSent, type ManagerReviewTaskRequest } from '../shared/manager-review-task';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'projectMembers' | 'board' | 'teamManagerCoordination' | 'teamManagerSettings'>
  & Partial<Pick<TeamRemoteClient, 'teamManagerDeputy' | 'memberRunEvents' | 'cardRunEvents' | 'listTeamTopicMutes' | 'managerReviewTask' | 'checkoutSession' | 'teamCoordination' | 'cardBrief'>>;
type Code = typeof errors[keyof typeof errors];
type Target = { id: string; revision: number; available: boolean };
type Pending = { scope: DeviceManagerScope; agentId: string; digest: string; approval: string; expires: number;
  deputy?: TeamManagerDeputy; specialistDecision?: string; offers: Array<{ approval: string; agentId: string }> };
type Active = Pick<Pending, 'scope' | 'agentId' | 'offers' | 'deputy'> & {
  controller: AbortController; followup?: () => Promise<boolean>;
  personal?: { ticket: string; check: () => Promise<boolean> };
};
const limit = 5;
const chatLimit = 60;
const day = 86_400_000;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fail(code: Code): never { throw new Error(code); }

function scopeOf(input: DeviceManagerScope): DeviceManagerScope {
  if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) fail(errors.input);
  return { workspaceId: input.workspaceId, projectId: input.projectId, memberId: input.memberId };
}
const matches = (a: DeviceManagerScope, b: DeviceManagerScope) =>
  a.workspaceId === b.workspaceId && a.projectId === b.projectId && a.memberId === b.memberId;

/** Match what the reviewer actually saw, including titles made identical by masking.
 * The expanded choices are not citations. Keep their order independent of the model's preference. */
function targetChoices(preview: Pick<DeviceManagerPreview, 'cards' | 'truncated'>, sources: number[], targets: Target[]) {
  if (!sources.length) return;
  const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
  const names = new Set(sources.map(number => normalize(preview.cards[number - 1]!.title)));
  const choices = preview.cards.filter(card => names.has(normalize(card.title)));
  if (choices.length === 1 && !preview.truncated) return;
  return choices.map(card => {
    const { id, revision } = targets[card.number - 1]!;
    return { cardId: id, revision };
  });
}

function authorizedProject(scope: DeviceManagerScope, workspace: Awaited<ReturnType<Remote['workspace']>>, deputy = false) {
  const { member, projects } = workspace;
  const matches = projects.filter(project => project.id === scope.projectId);
  const project = matches[0];
  if (member.workspaceId !== scope.workspaceId || member.id !== scope.memberId || member.role !== (deputy ? 'admin' : 'owner')
    || member.revokedAt !== null || matches.length !== 1 || !project || project.archived || project.canAcceptPlan !== true
    || project.canStartAgent !== true || project.canManageTask !== true) fail(errors.denied);
  return project;
}

function proposals(result: DeviceManagerResult, targets: Target[]): TeamManagerProposal[] {
  return result.proposals.flatMap(({ cards, relation }) => {
    const selected = cards.map(number => targets[number - 1]!);
    if (!selected.every(card => card.available)) return [];
    return [managerProposal(selected, relation)];
  });
}

function activity(card: CollaborativeTeamBoard['cards'][number], observedAt: string, staleAgreement: boolean): string {
  if (card.memberRun?.stopRequestedAt) return 'Stopp angefordert';
  if (card.memberRun?.state === 'reserved') return 'Lauf reserviert';
  if (card.memberRun?.state === 'dispatching') return 'Start angefordert';
  if (card.memberRun?.state === 'running') return memberRunFreshness('running', card.memberRun.updatedAt, observedAt) === 'fresh'
    ? 'Laufend gemeldet' : 'Status ungewiss';
  if (card.runningSince) return 'Laufend gemeldet';
  if (card.completedAt) return 'Als erledigt markiert';
  if (staleAgreement) return 'Absprache veraltet';
  if (card.coordination?.openQuestions) return 'Offene Rückfragen in der Absprache';
  return 'Kein aktiver Lauf gemeldet';
}

/** A card discussion can narrow the source set, never supply new cards or arbitrary model context. */
function focusBoard(board: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview, focus: ManagerFocus, runId?: string) {
  if (!focus || !validManagerId(focus.cardId) || !Number.isSafeInteger(focus.revision) || focus.revision < 0 ||
    Object.keys(focus).length !== 2) fail(errors.input);
  const card = board.cards.find(item => item.id === focus.cardId);
  if (!card || card.revision !== focus.revision ||
    new Set(board.cards.map(item => item.id.toLowerCase())).size !== board.cards.length) fail(errors.changed);
  if (runId) {
    if (card.memberRun && card.memberRun.runId !== runId) fail(errors.changed);
    return { ...board, cards: [card], truncated: false };
  }
  const group = overview.groups.find(item => item.cardIds.includes(card.id));
  const selected = new Set([...(group?.cardIds ?? []),
    ...(card.runGate?.dependencies.map(dependency => dependency.prerequisiteCardId) ?? [])]);
  selected.delete(card.id);
  const peers = board.cards.filter(item => selected.has(item.id));
  if (peers.length > 15) fail(errors.changed);
  return { ...board, cards: [card, ...peers], truncated: board.truncated || peers.length !== selected.size };
}

// Coordinator event kinds are reports. They contain no explanation, diff or verification of integration.
const runReport: Record<TeamMemberRunEventKind, string> = {
  reserved: 'Reservierung gemeldet', dispatching: 'Start angefordert', running: 'Laufend gemeldet',
  succeeded: 'Erfolg gemeldet', failed: 'Fehler gemeldet', cancelled: 'Vor dem Start abgebrochen',
  expired: 'Reservierung beendet', stop_requested: 'Stopp angefordert, Ende offen',
  owner_resolved: 'Ungewisser Lauf durch Eigentümer aufgelöst',
};

const topicState = {
  prerequisite: 'Vorgänger nicht bereit', question: 'Offene Rückfrage', changed: 'Absprache veraltet',
  failed: 'Lauf oder Prüfung fehlgeschlagen', blocked: 'Absprache blockiert', running: 'Auftrag vorgemerkt oder aktiv',
  unverified: 'Gemeinsame Prüfung offen', planning: '',
};

function privacyMask(names: string[]) {
  const known = [...new Set(names.map(s => s.normalize('NFKC').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length).map(s => s.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&'));
  // Keep the expressions bounded even for a workspace with hundreds of long names.
  const patterns: RegExp[] = [];
  for (let i = 0; i < known.length; i += 100) {
    patterns.push(new RegExp('(?<![\\p{L}\\p{N}])(?:' + known.slice(i, i + 100).join('|') + ')(?![\\p{L}\\p{N}])', 'giu'));
  }
  return (text: string) => patterns.reduce((s, pattern) => s.replace(pattern, '[…]'), text);
}

const WITHHELD_TITLE = '[Titel zurückgehalten]';

/** The model gets only numbered public board facts. IDs, assignments, names, drafts and receipts stay in Main. */
function projectCards(board: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview, question: string, names: string[], focused: boolean,
  runActivity?: string) {
  // A genuinely empty project is valid. An incomplete read must never masquerade as one.
  if (!board.cards.length && (board.truncated || overview.truncated || overview.groups.length)) fail(errors.empty);
  const columns = new Map(board.columns.map(c => [c.id, c.name]));
  const linked = new Set(overview.groups.flatMap(group => group.cardIds.map(id => id.toLowerCase())));
  const targets: Target[] = [];
  const cards: DeviceManagerCard[] = [];
  let truncated = !runActivity && (board.truncated || overview.truncated);
  let size = Buffer.byteLength(JSON.stringify({ question, cards }));
  const mask = privacyMask(names);
  const field = (value: string, max: number) => {
    if (value === '[Sensitive title hidden]') fail(errors.input);
    const text = mask(checkedDeviceManagerField(value, 200).normalize('NFKC'));
    if (text.length <= max) return text;
    truncated = true;
    return text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '') + '…';
  };
  const shared = (title: string, required: boolean) => {
    try { return field(title, 160); } catch (reason) {
      if (required) throw reason;
      truncated = true;
      return null;
    }
  };
  if (columns.size !== board.columns.length || new Set(board.cards.map(c => c.id.toLowerCase())).size !== board.cards.length)
    fail(errors.changed);
  try {
    const normalized = question.normalize('NFKC');
    if (mask(normalized) !== normalized) fail(errors.input);
    for (const card of board.cards) {
      const column = columns.get(card.columnId);
      if (!column || !validManagerId(card.id) || !Number.isSafeInteger(card.revision) || card.revision < 0) fail(errors.input);
      const group = runActivity ? undefined : overview.groups.find(item => item.cardIds.includes(card.id));
      const stale = !!group && (group.stale || group.expectedCards[card.id] !== card.revision);
      const selected = focused && cards.length === 0;
      const progress = runActivity ?? (selected && recentFailure(board, card) ? 'Zuletzt Fehler gemeldet' : activity(card, board.observedAt, stale));
      const extra = focused ? topicState[specialistStep(card, group)] : '';
      const due = card.plannedDueDate && validCalendarDate(card.plannedDueDate) ? 'Termin ' + card.plannedDueDate : '';
      // A title with a link, an address or a key stays here. That one card must not keep the manager from the others.
      const title = shared(card.title, focused || !!runActivity);
      const fact = { number: cards.length + 1, title: title ?? WITHHELD_TITLE, column: field(column, 80),
        activity: [progress, !progress.startsWith(extra) && extra, due].filter(Boolean).join(' · '),
        linked: Boolean(card.coordination) || linked.has(card.id.toLowerCase()) };
      size += Buffer.byteLength(JSON.stringify(fact)) + Number(cards.length > 0);
      // Reserve 6 KiB for two specialist opinions and 2 KiB for numbered project facts.
      if (cards.length >= MAX_DEVICE_MANAGER_CARDS || size > 56 * 1024) { truncated = true; break; }
      cards.push(fact);
      targets.push({ id: card.id, revision: card.revision, available: title !== null && !fact.linked && !card.memberRun && !card.runningSince
        && !card.completedAt && !obviousTerminalColumnName(column) });
    }
    const { memory, bindings } = runActivity ? { memory: undefined, bindings: [] } : deviceManagerMemory(board, overview, cards.length);
    return { cards, targets, truncated, bytes: deviceManagerPromptSize(question, cards, undefined, memory), mask, memory, bindings };
  } catch { fail(errors.input); }
}

const runChatTurn = (agent: AgentPreset, signal: AbortSignal, prompt: string): Promise<ChatTurn> => runIsolatedTextReview(agent, signal, chatTurnSchema, prompt, checkedChatTurn);

/** Advice uses authenticated reads. Only the separate deputy command can change the appointment on the server. */
export class DeviceManagerService {
  private readonly personalChat: CloudPrivateChat;
  /** The same conversation for questions from the team chat. A person reads every answer before it goes there. */
  private readonly teamAnswers: CloudPrivateChat;
  /** The manager inside the team chat. It answers beside everything else, so nobody waits for it. */
  readonly teamChat: TeamChatManager;
  private readonly chatTurns = new Set<Active>();
  private readonly permissions: ManagerDelegations;
  private readonly secret = randomBytes(32);
  private preparing?: DeviceManagerScope;
  private pending?: Pending;
  private active?: Active;
  get busy() { return !!(this.preparing || this.active); }
  private generation = 0;
  private readonly followups = new ManagerFollowups({
    facts: scope => this.followupFacts(scopeOf(scope)),
    submit: async (command, current, expected) => {
      if (!this.remote.managerReviewTask || !this.remote.checkoutSession || this.active || this.preparing)
        throw Error(reviewTaskNotSent);
      const { workspaceId, projectId, expectedMemberId: memberId } = command;
      const session = await this.remote.checkoutSession(workspaceId);
      if (session.memberId !== memberId || (await this.connection({ workspaceId, projectId, memberId })).token !== expected)
        throw Error(reviewTaskNotSent);
      return this.remote.managerReviewTask(command,
        () => current() && !this.active && !this.preparing && !projectPauseRequested(this.store, projectId), session);
    },
    invoke: async (facts, controller, agent, task, runId, automatic, stillCurrent) => {
      if (this.active || this.preparing) fail(errors.busy);
      const scope = scopeOf(facts.settings);
      const active: Active = { scope, controller, agentId: agent.id, offers: [], deputy: facts.deputy, followup: stillCurrent };
      this.active = active;
      const { delegation } = facts.settings;
      const currentCardId = facts.events.find(event => event.runId === runId)?.cardId;
      // Rechecks count against the same source and role as the first automatic consultation.
      const cardId = facts.board.cards.find(card => card.id === currentCardId)?.reviewSource?.cardId ?? currentCardId;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      let entry: string | undefined;
      try {
        if (automatic && (!cardId || !delegation?.policy || facts.deputy)) fail(errors.denied);
        if (automatic) timeout = setTimeout(() => controller.abort(errors.timeout), delegation!.policy!.seconds * 1000);
        entry = this.charge(scope, 1, { runId, automatic }, automatic
          ? { cardId: cardId!, role: task.role, action: 'handoff', revision: delegation!.revision } : undefined).entry;
        let tokens: CodexTokenUsage | undefined;
        const value = await this.invoke(active, facts.connection, () => withSpecialistCall(task.role, cardId, () =>
          this.review(agent, controller.signal, task, usage => { tokens = usage; })));
        if (controller.signal.aborted) fail(controller.signal.reason === errors.timeout ? errors.timeout : errors.cancelled);
        const { observation, question } = checkedTeamSpecialistReply(value, task);
        if (facts.mask(observation) !== observation || facts.mask(question) !== question) fail(errors.invalidAnswer);
        this.permissions.finish(entry, 'answered');
        return { observation, question, ...(tokens ? { tokens } : {}) };
      } catch (reason) {
        this.recordFailure(entry, controller.signal, reason);
        throw reason;
      } finally { clearTimeout(timeout); this.active = undefined; }
    },
  });

  /** What this device can prove about missing settings. Set once the services for it run. */
  missingSettings?: (scope: DeviceManagerScope) => Promise<MissingSetting[]>;

  constructor(private readonly store: StudioStore, private readonly connections: Pick<TeamConnectionStore, 'get'>,
    private readonly remote: Remote, private readonly origin: string | null, private readonly run = runDeviceManager,
    private readonly platform: NodeJS.Platform = process.platform, private readonly review = runTeamSpecialist,
    ask = runPrivateChat, suggest = suggestedAdvisor, chat = runChatTurn) {
    this.permissions = new ManagerDelegations(store, origin);
    const device: ConstructorParameters<typeof CloudPrivateChat>[3] = {
      suggest: (scope, agents) => suggest(agents, store.db.prepare('SELECT agent_id FROM device_manager_profiles WHERE scope = ?').pluck().get(this.key(scope)) as string | null | undefined),
      settings: async scope => await this.missingSettings?.(scope) ?? [],
      connection: async scope => (await this.connection(scope, true)).token,
      budget: scope => this.chatBudget(scope),
      cancel: ticket => {
        if (this.active?.personal?.ticket === ticket) this.active.controller.abort(errors.cancelled);
      },
      run: async (scope, ticket, connection, check, agent, work) => {
        if (this.busy) fail(errors.busy);
        const controller = new AbortController();
        const active: Active = { scope, agentId: agent.id, controller, offers: [], personal: { ticket, check } };
        this.active = active;
        try {
          this.chargeChat(scope);
          const answer = await this.invoke(active, connection, () => work(prompt =>
            this.paid(controller.signal, check, () => ask(agent, controller.signal, prompt))));
          if (controller.signal.aborted) fail(controller.signal.reason);
          return answer;
        } finally { this.active = undefined; }
      },
    };
    this.personalChat = new CloudPrivateChat(store, remote, origin, device);
    this.teamAnswers = new CloudPrivateChat(store, remote, origin, device, async scope => {
      const deputy = (await this.connection(scope)).owner ? undefined : await this.activeDeputy(scope);
      const { agentId, revision } = this.local(scope, deputy);
      return { agentId, proof: hash([deputy?.assignment?.id, deputy?.revision, agentId, revision]) };
    });
    this.teamChat = new TeamChatManager(store, remote as TeamRemoteClient, {
      lead: scope => this.speaker(scope),
      chosen: async scope => { await this.connection(scope); return store.db.prepare('SELECT agent_id FROM device_manager_profiles WHERE scope = ?').pluck().get(this.key(scope)) as string | null ?? null; },
      choose: async (scope, agentId) => {
        const { revision, deputy, assignmentRevision } = await this.settings(scope);
        await this.save({ ...scope, agentId, expectedRevision: revision, ...(deputy && { assignmentId: deputy.id, assignmentRevision }) });
      },
      agent: id => store.agents().find(agent => agent.id === id && isTextAdvisor(agent)),
      ask: async (scope, agent, check, work) => {
        const controller = new AbortController();
        const active: Active = { scope, agentId: agent.id, controller, offers: [], personal: { ticket: '', check } };
        this.chatTurns.add(active);
        try {
          const { token } = await this.connection(scope);
          const answer = await withModelCalls(store.db, 'cloudPrivateChat', scope, () => this.invoke(active, token, () => work(prompt =>
            this.paid(controller.signal, check, () => chat(agent, controller.signal, prompt)))));
          if (controller.signal.aborted) fail(controller.signal.reason);
          return answer;
        } finally { this.chatTurns.delete(active); }
      },
      paused: projectId => projectPauseRequested(store, projectId),
      cancel: projectId => this.endChatTurns(errors.cancelled, turn => turn.scope.projectId === projectId),
      deputy: input => this.deputy(input),
    });
    store.db.exec(`CREATE TABLE IF NOT EXISTS device_manager_profiles (
      scope TEXT PRIMARY KEY, agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL, revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS device_manager_attempts (
      id TEXT PRIMARY KEY, workspace TEXT NOT NULL, started_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS device_manager_budget ON device_manager_attempts(workspace, started_at);`);
    if (!store.db.prepare('PRAGMA table_info(device_manager_profiles)').all().some(column => (column as { name: string }).name === 'effort'))
      store.db.exec('ALTER TABLE device_manager_profiles ADD COLUMN effort TEXT');
  }

  private endChatTurns(reason: Code, which: (turn: Active) => boolean = () => true) {
    for (const turn of this.chatTurns) if (which(turn)) turn.controller.abort(reason);
  }

  /** The owner, or the deputy who accepted on this device. Everything that could change the answer is part of the proof. */
  private async speaker(scope: DeviceManagerScope) {
    const { owner, token } = await this.connection(scope);
    const [workspace, deputy] = await Promise.all([this.remote.workspace(scope.workspaceId), owner ? undefined : this.activeDeputy(scope)]);
    const project = authorizedProject(scope, workspace, !!deputy);
    if ((await this.connection(scope)).token !== token || projectPauseRequested(this.store, scope.projectId)) fail(errors.changed);
    const { agentId, revision } = this.local(scope, deputy);
    return { agentId, proof: hash([token, workspace.member.role, project, deputy, agentId, revision]),
      ...(deputy?.assignment && { grant: { assignmentId: deputy.assignment.id, assignmentRevision: deputy.revision } }) };
  }

  private recordFailure(entry: string | undefined, signal: AbortSignal, reason: unknown) {
    const code = safeFailure(reason).message;
    this.permissions.finish(entry, code === errors.stop || code === errors.cleanup ? 'unknown' : signal.aborted ? 'stopped' : 'failed');
  }

  private key(scope: DeviceManagerScope, deputy?: TeamManagerDeputy) {
    return deputy ? hash([this.origin, scope.workspaceId, scope.memberId, scope.projectId, deputy.assignment?.id, deputy.revision])
      : hash([this.origin, scope.workspaceId, scope.memberId]);
  }
  private budget(scope: DeviceManagerScope) {
    const workspace = hash([this.origin, scope.workspaceId]);
    const attempts = this.store.db.prepare("SELECT count(*) FROM device_manager_attempts WHERE workspace = ? AND started_at > ? AND id NOT LIKE 'chat:%'")
      .pluck().get(workspace, Date.now() - day) as number;
    return { attempts, limit };
  }
  /** A conversation needs more turns than a project review. Each one is a message that the person sent. */
  private chatBudget(scope: DeviceManagerScope) {
    const attempts = this.store.db.prepare("SELECT count(*) FROM device_manager_attempts WHERE workspace = ? AND started_at > ? AND id LIKE 'chat:%'")
      .pluck().get(hash([this.origin, scope.workspaceId]), Date.now() - day) as number;
    return { attempts, limit: chatLimit };
  }
  private chargeChat(scope: DeviceManagerScope) {
    this.store.db.transaction(() => {
      if (this.chatBudget(scope).attempts >= chatLimit) fail(errors.limit);
      const now = Date.now();
      this.store.db.prepare('DELETE FROM device_manager_attempts WHERE started_at <= ?').run(now - day);
      this.store.db.prepare('INSERT INTO device_manager_attempts VALUES (?, ?, ?)').run('chat:' + randomUUID(), hash([this.origin, scope.workspaceId]), now);
    }).immediate();
  }
  private local(scope: DeviceManagerScope, deputy?: TeamManagerDeputy): DeviceManagerSettings {
    const selected = this.store.db.prepare('SELECT agent_id agentId, revision, effort FROM device_manager_profiles WHERE scope = ?')
      .get(this.key(scope, deputy)) as Pick<DeviceManagerSettings, 'agentId' | 'revision' | 'effort'> | undefined;
    const levels = advisorLevels();
    const profiles = this.store.agents().filter(isTextAdvisor).map(({ id, name, kind, model, role }) => {
      const efforts = levels({ kind, model });
      return { id, name, kind, model, ...(role && { role }), ...(efforts && { efforts }) };
    });
    if (deputy && (!selected || !deputy.assignment?.active || deputy.assignment.expiresAt <= Date.now())) fail(errors.denied);
    const delegation = deputy ? undefined : this.permissions.read(scope, selected?.revision ?? 0);
    return { ...scope, agentId: selected?.agentId ?? null, revision: selected?.revision ?? 0, profiles,
      ...(selected?.agentId && selected.effort && { effort: selected.effort }),
      ...(delegation && { delegation }),
      ...(deputy?.assignment ? { deputy: deputy.assignment, assignmentRevision: deputy.revision } : {}), ...this.budget(scope) };
  }

  async cloudPrivateChat(input: PrivateChatRequest) {
    try { return await (input?.audience === 'team' ? this.teamAnswers : this.personalChat).handle(input); }
    catch (reason) { throw safeFailure(reason); }
  }

  private async connection(scope: DeviceManagerScope, personal = false) {
    if (this.platform !== 'win32' || !cloudAccountOrigin(this.origin)) fail(errors.denied);
    const current = await this.connections.get(scope.workspaceId);
    if (!current || current.workspaceId !== scope.workspaceId || current.memberId !== scope.memberId
      || (!personal && current.role !== 'owner' && !this.remote.teamManagerDeputy) || current.coordinatorUrl !== this.origin + '/cloud'
      || !/^[A-Za-z0-9_-]{43}$/.test(current.credential)) fail(errors.denied);
    return { owner: current.role === 'owner', token: createHmac('sha256', this.secret).update(JSON.stringify([
      current.coordinatorUrl, current.workspaceId, current.memberId, current.credential, current.role,
    ])).digest('hex') };
  }

  /** The server records the new revision. Only the accepting device binds it to a local profile. */
  async deputy(input: DeviceManagerScope, change?: DeputyCommand): Promise<DeviceDeputy> {
    const scope = scopeOf(input);
    if (!this.remote.teamManagerDeputy || change && !validDeputyCommand(change)) fail(errors.denied);
    const generation = this.generation;
    const { token, owner } = await this.connection(scope);
    if (change && change.action !== 'end') {
      if ((change.action === 'offer') !== owner) fail(errors.denied);
      authorizedProject(scope, await this.remote.workspace(scope.workspaceId), !owner);
      if ((await this.connection(scope)).token !== token || generation !== this.generation) fail(errors.changed);
    }
    const result = checkedDeputy(await this.remote.teamManagerDeputy(scope, change), scope, change);
    if ((await this.connection(scope)).token !== token || generation !== this.generation) fail(errors.changed);
    const { assignment } = result;
    if (assignment && ((assignment.ownerId === scope.memberId) !== owner || assignment.expiresAt <= Date.now())) fail(errors.denied);
    const key = this.key(scope, result);
    if (change && !owner) {
      this.cancelProject(scope.projectId);
      if (change.action === 'accept' && assignment?.active && assignment.deputyId === scope.memberId) {
        this.store.db.prepare('INSERT INTO device_manager_profiles(scope,agent_id,revision) VALUES (?,NULL,0)').run(key);
      }
    }
    return { ...result, acceptedHere: !owner && !!assignment?.active &&
      !!this.store.db.prepare('SELECT 1 FROM device_manager_profiles WHERE scope=?').get(key) };
  }

  private async activeDeputy(scope: DeviceManagerScope): Promise<TeamManagerDeputy> {
    if (!this.remote.teamManagerDeputy) fail(errors.denied);
    const grant = checkedDeputy(await this.remote.teamManagerDeputy(scope), scope);
    if (!grant.assignment?.active || grant.assignment.deputyId !== scope.memberId ||
      grant.assignment.expiresAt <= Date.now() ||
      !this.store.db.prepare('SELECT 1 FROM device_manager_profiles WHERE scope=?').get(this.key(scope, grant)))
      fail(errors.denied);
    return grant;
  }

  private async authorized(scope: DeviceManagerScope, focus?: ManagerFocus) {
    if (focus !== undefined && !validManagerId(focus?.cardId)) fail(errors.input);
    const generation = this.generation;
    const { token: connection, owner } = await this.connection(scope);
    const { workspaceId, projectId, memberId } = scope;
    const target = { workspaceId, projectId };
    const [workspace, roster, board, manager, overview, deputy] = await Promise.all([
      this.remote.workspace(workspaceId), this.remote.projectMembers(target),
      this.remote.board({ ...target, cards: 'all', ...(focus && { focusCardId: focus.cardId, expectedMemberId: memberId }) }),
      this.remote.teamManagerSettings(workspaceId), this.remote.teamManagerCoordination(target),
      owner ? undefined : this.activeDeputy(scope),
    ]);
    if ((await this.connection(scope)).token !== connection || generation !== this.generation) fail(errors.changed);
    const project = authorizedProject(scope, workspace, !!deputy);
    const actor = roster.find(m => m.id === memberId);
    if (!actor || actor.role !== (deputy ? 'admin' : 'owner') || actor.projectAccess !== 'edit' || !actor.canManageTask || !actor.canStartAgent
      || overview.workspaceId !== workspaceId || overview.projectId !== projectId || overview.canManage !== true
      || overview.canAnalyze !== false || manager.workspaceId !== workspaceId || manager.repliesSupported !== false
      || board.projectName !== sharedTeamTitle(project.name) || board.projectPauseState !== 'active'
      || projectPauseRequested(this.store, projectId)) fail(errors.denied);
    const names = [workspace.member.displayName, workspace.workspaceName ?? '', board.projectName,
      ...workspace.projects.map(p => p.name), ...roster.map(m => m.displayName),
      ...board.cards.flatMap(c => c.memberRun ? [c.memberRun.actorName] : []), ...board.recentMemberRuns.map(r => r.actorName)];
    const members = roster.map(m => [m.id, m.role, m.roleRevision, m.projectAccess, m.canManageTask, m.canStartAgent])
      .sort(([a], [b]) => String(a).localeCompare(String(b)));
    return { connection, board, overview, roster, names, deputy, initiative: manager.initiative,
      membership: hash([scope, connection, project, members, manager.revision, deputy]) };
  }

  async settings(input: DeviceManagerScope): Promise<DeviceManagerSettings> {
    try {
      const scope = scopeOf(input);
      const { deputy } = await this.authorized(scope);
      return this.local(scope, deputy);
    } catch (reason) { throw safeFailure(reason); }
  }

  private followupAttempts(workspace: string) {
    const ids = this.store.db.prepare("SELECT id FROM device_manager_attempts WHERE workspace=? AND started_at>? AND id LIKE 'follow:%'")
      .pluck().all(workspace, Date.now() - day) as string[];
    return { ids: new Set(ids.map(id => id.split(':')[2])), automaticAttempts: ids.filter(id => id.startsWith('follow:auto:')).length };
  }

  private async followupFacts(scope: DeviceManagerScope): Promise<FollowupFacts> {
    if (!this.remote.memberRunEvents || !this.remote.listTeamTopicMutes) fail(errors.unavailable);
    const before = await this.connection(scope);
    const target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
    const [page, muted] = await Promise.all([this.remote.memberRunEvents(target), this.remote.listTeamTopicMutes(target)]);
    const { board, overview, roster, names, membership, connection, deputy, initiative } = await this.authorized(scope);
    if (connection !== before.token || initiative === 'quiet' || projectPauseRequested(this.store, scope.projectId)) fail(errors.denied);
    const settings = this.local(scope, deputy);
    const agents = this.store.agents().filter(isTextAdvisor);
    const manager = agents.find(agent => agent.id === settings.agentId);
    if (!manager) fail(errors.profile);
    const mask = privacyMask(names);
    const skills = reviewSkills(this.store, { projectId: scope.projectId, assignmentId: deputy?.assignment?.id,
      assignmentRevision: deputy?.revision, team: { workspaceId: scope.workspaceId, expectedMemberId: scope.memberId } });
    const profiles = (['design', 'disclosure'] as const).flatMap(role => {
      const agent = agents.find(item => item.id !== manager.id && item.id === skills.reviewers?.[role] &&
        item.role === (role === 'design' ? 'design' : 'review'));
      const criteria = skills.active.find(item => item.role === role)?.criteria ?? [];
      if (!agent || criteria.some(line => mask(line) !== line)) return [];
      const guidance = deputy ? '' : managerRoleContext(this.store, scope, role, agent.id);
      if (guidance && mask(guidance.normalize('NFKC')) !== guidance.normalize('NFKC')) return [];
      return [{ agent, role, criteria, ...(guidance && { guidance }) }];
    });
    const identity = hash([membership, manager, settings.revision, settings.delegation?.revision, profiles, skills.revision, [...muted].sort(), initiative]);
    const workspace = hash([this.origin, scope.workspaceId]);
    const { ids, automaticAttempts } = this.followupAttempts(workspace);
    const used = new Set(page.events.filter(event => ids.has(followupRunKey(workspace, event.runId))).map(event => event.runId));
    return { identity, connection, settings, deputy, mask, profiles, board, overview, roster, muted, ...page, used, automaticAttempts };
  }

  async followup(input: FollowupRequest, visible: () => boolean) {
    try {
      scopeOf(input);
      return await this.followups.handle(input, visible);
    } catch (reason) { throw safeFailure(reason); }
  }

  leaveFollowup() { this.followups.suspend(); }

  async reviewTask(input: ManagerReviewTaskRequest) {
    try {
      scopeOf(input);
      return await this.followups.reviewTask(input);
    } catch (reason) {
      if (reason instanceof Error && reason.message === reviewTaskNotSent) throw Error(reviewTaskNotSent);
      throw safeFailure(reason);
    }
  }

  async save(input: SaveDeviceManager): Promise<DeviceManagerSettings> {
    try {
      const scope = scopeOf(input);
      const { agentId, expectedRevision } = input;
      if ((agentId !== null && !validManagerId(agentId)) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
        fail(errors.input);
      const { deputy } = await this.authorized(scope);
      const saved = this.store.db.transaction(() => {
        const current = this.local(scope, deputy);
        if (current.revision !== expectedRevision || current.deputy?.id !== input.assignmentId ||
          current.assignmentRevision !== input.assignmentRevision) fail(errors.changed);
        const profile = current.profiles.find(p => p.id === agentId);
        if (agentId && !profile) fail(errors.profile);
        if (input.delegation !== undefined) {
          if (!input.delegation || !agentId || current.agentId !== agentId || deputy || input.effort !== undefined) fail(errors.denied);
          this.permissions.save(scope, current.revision, input.delegation);
          return this.local(scope, deputy);
        }
        const effort = input.effort === undefined && current.agentId === agentId ? current.effort : input.effort;
        if (effort != null) {
          if (!profile || !deviceManagerEfforts.includes(effort)) fail(errors.input);
          if (!profile.efforts?.includes(effort) || (input.effort && (input.effortModel ?? null) !== profile.model)) fail(errors.changed);
        }
        this.store.db.prepare(`INSERT INTO device_manager_profiles(scope,agent_id,revision,effort) VALUES (?, ?, ?, ?)
          ON CONFLICT(scope) DO UPDATE SET agent_id=excluded.agent_id, revision=excluded.revision, effort=excluded.effort`)
          .run(this.key(scope, deputy), agentId, expectedRevision + 1, effort ?? null);
        return this.local(scope, deputy);
      }).immediate();
      if (input.delegation) this.cancelProject(scope.projectId);
      else this.cancel(scope.workspaceId, false);
      return saved;
    } catch (reason) { throw safeFailure(reason); }
  }

  /** The approved descriptions that fit the question, exactly as the agent gets them. */
  private async described(scope: DeviceManagerScope, connection: string, rows: CollaborativeTeamBoard['cards'], cards: DeviceManagerCard[], question: string,
    mask: (text: string) => string, deputy?: TeamManagerDeputy, focus?: ManagerFocus): Promise<Pick<DeviceManagerPreview, 'descriptions' | 'descriptionsUnavailable'>> {
    // A card whose title stays here keeps its text here as well.
    const shown = rows.slice(0, cards.length).filter((_, i) => cards[i]!.title !== WITHHELD_TITLE);
    const opened = new OpenedCards(shown, 'included', card => approvedDescription(this.remote, scope, card,
      async () => authorizedProject(scope, await this.remote.workspace(scope.workspaceId), !!deputy)));
    await opened.open(cardsToOpen(shown, question, '', focus?.cardId, []));
    if ((await this.connection(scope)).token !== connection || projectPauseRequested(this.store, scope.projectId) ||
      (deputy?.assignment && deputy.assignment.expiresAt <= Date.now())) fail(errors.denied);
    if (opened.access !== 'included') return { descriptionsUnavailable: true };
    const names = shown.map(card => [String(rows.indexOf(card) + 1), card.id] as const);
    return { descriptions: opened.rows(names, question, '').map(({ card, state, description }) =>
      ({ number: Number(card), state: state as DeviceManagerDescription['state'], ...(description && { text: mask(description.normalize('NFKC')) }) })) };
  }

  private async prepare(scope: DeviceManagerScope, { question, focus, agentQuestion, runId, descriptions }: Omit<DeviceManagerRequest, keyof DeviceManagerScope>) {
    if (typeof question !== 'string' || !question.trim() || question.length > 600) fail(errors.input);
    if (runId !== undefined && (!validManagerId(runId) || !focus || agentQuestion !== undefined)) fail(errors.input);
    if (agentQuestion !== undefined && !validAgentAdvice(agentQuestion, focus)) fail(errors.input);
    if (descriptions !== undefined && (descriptions !== true || runId !== undefined || agentQuestion !== undefined)) fail(errors.input);
    const { connection, board: allCards, overview, roster, names, membership, deputy } = await this.authorized(scope, focus);
    let board = focus === undefined ? allCards : focusBoard(allCards, overview, focus, runId);
    const settings = this.local(scope, deputy);
    const agents = this.store.agents();
    const agent = agents.find(a => a.id === settings.agentId && isTextAdvisor(a));
    if (!agent) fail(errors.profile);
    if (settings.effort && !settings.profiles.find(p => p.id === agent.id)?.efforts?.includes(settings.effort)) fail(errors.changed);
    let blocker: DeviceManagerInput['blocker'];
    let evidence: string | undefined;
    let runActivity: string | undefined;
    if (runId && focus) {
      if (!this.remote.cardRunEvents) fail(errors.unavailable);
      // Re-read the exact authenticated stream for preview, consent and receipt. Never substitute recentMemberRuns.
      const page = await this.remote.cardRunEvents({ workspaceId: scope.workspaceId, expectedMemberId: scope.memberId,
        projectId: scope.projectId, cardId: focus.cardId, runId });
      if ((await this.connection(scope)).token !== connection || projectPauseRequested(this.store, scope.projectId) ||
        (deputy?.assignment && deputy.assignment.expiresAt <= Date.now())) fail(errors.denied);
      const last = page.events.at(-1);
      if (!last || !Object.hasOwn(runReport, last.kind) || page.events.some(event =>
        event.projectId !== scope.projectId || event.cardId !== focus.cardId || event.runId !== runId) ||
        Date.parse(last.occurredAt) > Date.parse(page.observedAt)) fail(errors.changed);
      evidence = hash([runId, last.sequence, last.actorId, last.kind, last.occurredAt, last.reviewMove]);
      const move = last.kind === 'succeeded' && last.reviewMove &&
        (last.reviewMove.afterGroupCheck ? 'Nach gemeinsamer Prüfung in Review' : 'In Review verschoben');
      const at = new Date(last.occurredAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
      runActivity = [runReport[last.kind], at, move].filter(Boolean).join(' · ');
    }
    let projection = projectCards(board, overview, question, names, !!focus && !runId, runActivity);
    if (!focus && projection.cards.length < board.cards.length) {
      // Reorder the authenticated board itself, so specialist offers, targets and the
      // rechecked consent digest refer to exactly the same numbered rows as the preview.
      board = { ...board, cards: managerReadingOrder(board.cards, question, boardCardStates(board)) };
      projection = projectCards(board, overview, question, names, false);
    }
    const { cards, targets, truncated, bytes, mask, memory } = projection;
    const group = focus && !runId ? overview.groups.find(item => item.cardIds.includes(focus.cardId)) : undefined;
    if (agentQuestion) {
      const { ref, includeText, topic } = agentQuestion;
      const run = board.cards[0]?.memberRun;
      if (!run || run.runId !== ref.runId || !roster.some(person => person.id === run.actorId &&
        person.projectAccess === 'edit' && person.canStartAgent) || !group || group.groupId !== ref.groupId ||
        group.revision !== ref.revision || group.stale || !group.runs.some(item => item.cardId === ref.cardId &&
          item.runId === ref.runId && item.state === 'running')) fail(errors.changed);
      if (!this.remote.teamCoordination || !this.remote.listTeamTopicMutes) fail(errors.unavailable);
      const target = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId };
      // Human reads only. Worker-bound reads would wrongly record an answer fetch.
      const [snapshot, muted] = await Promise.all([
        this.remote.teamCoordination({ ...target, cardId: ref.cardId }), this.remote.listTeamTopicMutes(target),
      ]);
      if ((await this.connection(scope)).token !== connection || projectPauseRequested(this.store, scope.projectId) ||
        (deputy?.assignment && deputy.assignment.expiresAt <= Date.now())) fail(errors.denied);
      const live = questionEvidence(ref, scope, snapshot, board, muted);
      if (live?.status !== 'open' || !snapshot.group || group.expectedMessages !== snapshot.group.messages.length ||
        group.cardIds.length !== live.cards.length || live.cards.some(peer => !group.cardIds.includes(peer.id) ||
          peer.revision === undefined || peer.revision !== group.expectedCards[peer.id] ||
          !board.cards.some(card => card.id === peer.id && card.revision === peer.revision &&
            card.coordination?.id === group.groupId))) fail(errors.changed);
      evidence = hash([agentQuestion, live.question, live.cards, run.actorId, snapshot.group.updatedAt]);
      if (includeText) {
        let text: string;
        try { text = checkedDeviceManagerField(live.question.text, 480); }
        catch { fail(errors.input); }
        if (mask(text.normalize('NFKC')) !== text.normalize('NFKC')) fail(errors.input);
        blocker = { topic, text };
      } else blocker = { topic };
    }
    const texts = descriptions && cards.length ? await this.described(scope, connection, board.cards, cards, question, mask, deputy, focus) : {};
    const bindings = runId ? [] : board.cards.slice(0, cards.length).map(c => [c.columnId, c.coordination?.id, c.memberRun?.runId,
      c.runningSince, c.completedAt, c.assigneeMemberId, c.runGate, c.labels, c.coordination?.openQuestions,
      c.id === focus?.cardId ? recentFailure(board, c)?.runId : undefined]);
    const skills = reviewSkills(this.store, { projectId: scope.projectId, assignmentId: deputy?.assignment?.id, assignmentRevision: deputy?.revision,
      team: { workspaceId: scope.workspaceId, expectedMemberId: scope.memberId } });
    const specialists = runId ? [] : planTeamSpecialists(board, overview, roster, cards, question, agent, agents, truncated,
      focus?.cardId, skills.reviewers, agentQuestion?.topic);
    for (const { plan, agent: reviewer } of specialists) {
      const policy = settings.delegation?.policy;
      if (!policy?.roles.includes(plan.task.role) || !policy.actions.includes('question')) delete plan.automaticReason;
      const match = skills.active.find(item => item.role === plan.task.role);
      if (match) plan.task.criteria = match.criteria;
      if (!deputy && reviewer.id !== agent.id) {
        const guidance = managerRoleContext(this.store, scope, plan.task.role, reviewer.id);
        if (guidance && mask(guidance.normalize('NFKC')) !== guidance.normalize('NFKC')) fail(errors.input);
        if (guidance) plan.task.guidance = guidance;
      }
    }
    // A live member heartbeat updates "at" while the work, permissions and question stay unchanged.
    // State and freshness have already been checked and remain bound to the preview.
    const runs = group?.runs.map(run => agentQuestion && run.state === 'running' ? { ...run, at: null } : run);
    const digest = hash([membership, settings.revision, settings.effort, settings.delegation?.revision, agent, question, cards, targets, truncated, bindings, specialists, skills.revision,
      memory, projection.bindings, texts, evidence, focus, group && [group.groupId, group.revision, group.expectedMessages, group.state, runs]]);
    return { agent, connection, digest, targets, mask, specialists, deputy, blocker, preview: { ...settings, cards, question, truncated,
      bytes: blocker || texts.descriptions ? deviceManagerPromptSize(question, cards, blocker, memory, texts.descriptions) : bytes, ...texts,
      ...(memory && { memory }),
      ...(runId ? { runId } : {}),
      ...(agentQuestion ? { agentQuestion, ...(blocker?.text && { agentQuestionText: blocker.text }) } : {}),
      ...(focus ? { focus: { cardId: focus.cardId, revision: focus.revision },
        focusSources: targets.map(({ id, revision }) => ({ cardId: id, revision })) } : {}) } };
  }

  async preview(input: DeviceManagerRequest): Promise<DeviceManagerPreview> {
    const scope = scopeOf(input);
    if (this.active) fail(errors.busy);
    this.pending = undefined;
    this.preparing = scope;
    try {
      const { digest, preview, agent, specialists, deputy } = await this.prepare(scope, input);
      if (this.preparing !== scope) fail(errors.changed);
      if (preview.attempts >= limit) fail(errors.limit);
      const approval = createHmac('sha256', this.secret).update(digest).update(randomUUID()).digest('hex');
      const offers = specialists.map(({ agent }) => ({ approval: randomUUID(), agentId: agent.id }));
      const routed = specialists.flatMap(({ plan }) => plan.automaticReason ? [{ cardId: plan.cardId, role: plan.task.role }] : []);
      const automatic = routed.length ? { specialistDecision: randomUUID() } : {};
      const delegationBlocked = routed.length > 0 && !this.permissions.available(scope, preview.delegation, routed);
      this.pending = { scope, approval, digest, offers, deputy, ...automatic, agentId: agent.id,
        expires: Math.min(Date.now() + 600_000, deputy?.assignment?.expiresAt ?? Infinity) };
      return { ...preview, approval, ...automatic, ...(delegationBlocked && { delegationBlocked }),
        ...(offers.length ? { specialists: specialists.map(({ plan }, index) =>
        ({ ...plan, approval: offers[index]!.approval })) } : {}) };
    } catch (reason) { throw safeFailure(reason); }
    finally { if (this.preparing === scope) this.preparing = undefined; }
  }

  private charge(scope: DeviceManagerScope, remaining = 1, followup?: { runId: string; automatic: boolean }, delegated?: AdviceRequest) {
    return this.store.db.transaction(() => {
      if (this.budget(scope).attempts + remaining > limit) fail(errors.limit);
      const now = Date.now();
      this.store.db.prepare('DELETE FROM device_manager_attempts WHERE started_at <= ?').run(now - day);
      const workspace = hash([this.origin, scope.workspaceId]);
      let id: string = randomUUID();
      if (followup) {
        const key = followupRunKey(workspace, followup.runId);
        const { ids, automaticAttempts } = this.followupAttempts(workspace);
        if (ids.has(key)) fail(errors.changed);
        if (followup.automatic && automaticAttempts >= automaticDailyLimit) fail(errors.limit);
        id = 'follow:' + (followup.automatic ? 'auto:' : 'manual:') + key;
      }
      const entry = delegated && this.permissions.begin(scope, this.local(scope).delegation, delegated);
      this.store.db.prepare('INSERT INTO device_manager_attempts VALUES (?, ?, ?)').run(id, workspace, now);
      return { ...this.budget(scope), ...(entry && { entry }) };
    }).immediate();
  }

  /** One paid question in a conversation. Its answer waits while the team server is silent, and counts only for somebody who still may have it. */
  private async paid<T>(signal: AbortSignal, check: () => Promise<boolean>, call: () => Promise<T>): Promise<T> {
    const stopped = () => { if (signal.aborted) fail(signal.reason); };
    stopped();
    const answer = await call();
    if (!await patiently(check, signal).finally(stopped)) fail(errors.changed);
    return answer;
  }

  private async invoke<T>(active: Active, connection: string, request: () => Promise<T>, effort?: DeviceManagerEffort) {
    const { controller, scope } = active;
    const { signal } = controller;
    let finished = false;
    let checking = false;
    const monitor = setInterval(async () => {
      if (checking || signal.aborted) return;
      checking = true;
      try {
        if (projectPauseRequested(this.store, scope.projectId)) controller.abort(errors.cancelled);
        else if ((await this.connection(scope, !!active.personal)).token !== connection && !finished) controller.abort(errors.changed);
      } catch { if (!finished) controller.abort(errors.changed); }
      finally { checking = false; }
    }, 2_000);
    // Keep slow network reads off the local pause/sign-out path. Only fetch membership
    // and grants here. A fresh full snapshot is still mandatory before returning results.
    let probing = false;
    let missed = 0;
    let silent = false;
    const accessMonitor = setInterval(async () => {
      if (probing || signal.aborted) return;
      probing = true;
      try {
        const check = active.personal?.check ?? active.followup;
        if (check) {
          if (!await check() && !finished) controller.abort(errors.changed);
          missed = 0;
          silent = false;
          return;
        }
        const [workspace, grant] = await Promise.all([
          this.remote.workspace(scope.workspaceId), active.deputy ? this.activeDeputy(scope) : undefined,
        ]);
        if (finished || signal.aborted) return;
        authorizedProject(scope, workspace, !!active.deputy);
        if (active.deputy && hash(grant) !== hash(active.deputy)) fail(errors.denied);
        missed = 0;
        silent = false;
      } catch (reason) {
        if (finished || signal.aborted) return;
        // Silence says nothing about the access. What is paid goes on, and nothing of it is shown before the server has confirmed the access again.
        silent = !active.followup && isTeamSilence(reason);
        if (silent) return;
        if (active.followup || active.deputy || safeFailure(reason).message === errors.denied) controller.abort(errors.denied);
        else if (++missed >= 2) controller.abort(errors.unavailable);
      } finally { probing = false; }
    }, 6_000);
    // The CLI has its own deadline. Retain the lock until process cleanup or a reported unconfirmed stop.
    // A private question may need the board, further cards and one correction. Each call keeps its own limit.
    const deadline = answerTime(effort) * (active.personal ? 2 : 1) + 5_000;
    const timeout = setTimeout(() => controller.abort(silent ? errors.unavailable : errors.timeout), deadline);
    const expiry = active.deputy?.assignment ? setTimeout(() => controller.abort(errors.denied),
      Math.min(deadline, Math.max(0, active.deputy.assignment.expiresAt - Date.now()))) : undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let rejectStop!: (reason: Error) => void;
    const stopped = new Promise<never>((_, reject) => { rejectStop = reject; });
    const onAbort = () => { grace = setTimeout(() => rejectStop(new Error(errors.stop)), 4_000); };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await Promise.race([request(), stopped]);
    } finally {
      finished = true;
      signal.removeEventListener('abort', onAbort);
      clearInterval(accessMonitor); clearInterval(monitor); clearTimeout(timeout); clearTimeout(grace); clearTimeout(expiry);
    }
  }

  async start(input: StartDeviceManager): Promise<DeviceManagerAnswer> {
    const scope = scopeOf(input);
    if (this.active) fail(errors.busy);
    const pending = this.pending;
    if (input.confirmed !== true || typeof input.approval !== 'string' ||
      Object.keys(input).some(k => !['workspaceId', 'projectId', 'memberId', 'question', 'approval', 'confirmed', 'specialistApprovals', 'specialistDecision', 'focus', 'agentQuestion', 'runId', 'descriptions'].includes(k)))
      fail(errors.input);
    if (!pending || !matches(pending.scope, scope) || pending.approval !== input.approval || pending.expires <= Date.now())
      fail(errors.changed);
    const automatic = input.specialistDecision !== undefined;
    if (automatic && (!pending.specialistDecision || pending.specialistDecision !== input.specialistDecision ||
      input.specialistApprovals !== undefined)) fail(errors.input);
    const approvals = input.specialistApprovals === undefined ? [] : input.specialistApprovals;
    if (!Array.isArray(approvals) || approvals.length > pending.offers.length ||
      new Set(approvals).size !== approvals.length ||
      !Array.from(approvals).every(token => pending.offers.some(offer => offer.approval === token))) fail(errors.input);
    this.pending = undefined;
    const active = this.active = { ...pending, controller: new AbortController() };
    const { signal } = active.controller;
    const question = input.question;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let entry: string | undefined;
    try {
      const recheck = async () => {
        const current = await this.prepare(scope, input);
        if (signal.aborted || current.digest !== pending.digest || pending.expires <= Date.now()) fail(errors.changed);
        return current;
      };
      let before = await recheck();
      const selected = before.specialists.flatMap(({ plan }, index) =>
        (automatic ? plan.automaticReason : approvals.includes(pending.offers[index]!.approval)) ? [index] : []);
      const permission = before.preview.delegation;
      if (automatic) {
        if (!permission?.policy || !selected.length || before.deputy) fail(errors.denied);
        if (!this.permissions.available(scope, permission, selected.map(index => {
          const { plan } = before.specialists[index]!;
          return { cardId: plan.cardId, role: plan.task.role };
        }))) fail(errors.limit);
        timeout = setTimeout(() => active.controller.abort(errors.timeout), permission.policy.seconds * 1000);
      }
      const specialists: TeamSpecialistReply[] = [];
      const notes: TeamSpecialistNote[] = [];
      // A paid attempt never grants another one. Recheck the whole projection and access between calls.
      for (const index of selected) {
        const { agent, plan } = before.specialists[index]!;
        entry = this.charge(scope, selected.length - specialists.length + 1, undefined, automatic
          ? { cardId: plan.cardId, action: 'question', role: plan.task.role, revision: permission!.revision } : undefined).entry;
        const requestId = randomUUID();
        // Usage comes from the CLI event stream, never from the model's answer or the next prompt.
        let tokens: CodexTokenUsage | undefined;
        const value = await this.invoke(active, before.connection, () => withSpecialistCall(plan.task.role, plan.cardId, () =>
          this.review(agent, signal, plan.task, usage => { tokens = usage; })));
        if (signal.aborted) fail(errors.cancelled);
        const { role, observation, question: followUp } = checkedTeamSpecialistReply(value, plan.task);
        if (before.mask(observation) !== observation || before.mask(followUp) !== followUp) fail(errors.invalidAnswer);
        this.permissions.finish(entry, 'answered');
        entry = undefined;
        specialists.push({ ...plan, observation, question: followUp, requestId, finishedAt: new Date().toISOString(),
          ...(tokens ? { tokens } : {}) });
        notes.push({ number: plan.number, role, blocker: plan.task.blocker, observation, question: followUp });
        before = await patiently(recheck, signal);
      }
      const budget = this.charge(scope);
      let managerTokens: CodexTokenUsage | undefined;
      const result = await this.invoke(active, before.connection, () => this.run({ agent: before.agent, signal, question,
        ...(before.preview.effort && { effort: before.preview.effort }),
        cards: before.preview.cards, ...(before.preview.descriptions && { descriptions: before.preview.descriptions }), ...(before.preview.memory && { memory: before.preview.memory }),
        ...(input.focus ? { focused: true as const } : {}),
        ...(before.preview.truncated && { partial: true as const }),
        ...(before.preview.runId ? { runOnly: true as const } : {}),
        ...(before.blocker ? { blocker: before.blocker } : {}),
        ...(notes.length ? { advice: notes } : {}) }, usage => { managerTokens = usage; }), before.preview.effort);
      if (signal.aborted) fail(errors.cancelled);
      const after = await patiently(() => this.prepare(scope, input), signal);
      if (signal.aborted || after.digest !== pending.digest) fail(errors.changed);
      const described = usesDescriptions(after.preview.descriptions);
      let checked: DeviceManagerResult;
      try { checked = checkedDeviceManagerResult(result, after.preview.cards, described); }
      catch { fail(errors.invalidAnswer); }
      if (after.mask(checked.answer) !== checked.answer || (input.focus && !checked.references.includes(1)) ||
        notes.some(note => !checked.references.includes(note.number))) fail(errors.invalidAnswer);
      if ((after.blocker || after.preview.runId) && (checked.draft || checked.proposals.length)) fail(errors.invalidAnswer);
      const draft = checked.draft;
      if (draft && (after.mask(draft.text) !== draft.text || (input.focus && draft.target !== 1))) fail(errors.invalidAnswer);
      const choices = input.focus ? undefined : targetChoices(after.preview, checked.references, after.targets);
      const target = draft && !choices && after.targets[draft.target - 1];
      return { ...scope, answer: checked.answer, ...(described && { usesDescriptions: true as const }), references: checked.references.map(n => after.targets[n - 1]!.id),
        ...(after.preview.runId ? { runId: after.preview.runId } : {}),
        ...(choices && { targetChoices: choices }),
        ...(draft && { draft: target
          ? { kind: draft.kind, text: draft.text, cardId: target.id, revision: target.revision }
          : { kind: draft.kind, text: draft.text } }),
        proposals: proposals(checked, after.targets), ...(specialists.length ? { specialists } : {}),
        ...(managerTokens ? { managerTokens } : {}),
        ...(after.preview.delegation && { delegation: after.preview.delegation }), ...budget };
    } catch (reason) {
      this.recordFailure(entry, signal, reason);
      const sanitized = safeFailure(reason);
      if (signal.aborted && sanitized.message !== errors.stop && sanitized.message !== errors.cleanup) fail(signal.reason);
      throw sanitized;
    } finally { clearTimeout(timeout); this.active = undefined; }
  }

  stop(input: DeviceManagerScope): void {
    const scope = scopeOf(input);
    this.followups.stop(scope);
    if (this.preparing && matches(this.preparing, scope)) this.preparing = undefined;
    if (this.active && matches(this.active.scope, scope)) this.active.controller.abort(errors.cancelled);
    if (this.pending && matches(this.pending.scope, scope)) this.pending = undefined;
  }
  cancelProject(projectId: string): void {
    this.endChatTurns(errors.cancelled, turn => turn.scope.projectId === projectId);
    this.followups.stop({ projectId });
    if (this.preparing?.projectId === projectId) this.preparing = undefined;
    if (this.active?.scope.projectId === projectId) this.active.controller.abort(errors.cancelled);
    if (this.pending?.scope.projectId === projectId) this.pending = undefined;
  }
  cancelReviewer(id: string): void {
    this.endChatTurns(errors.changed, turn => turn.agentId === id);
    this.followups.stop();
    this.preparing = undefined;
    if (this.active && (this.active.agentId === id || this.active.offers.some(item => item.agentId === id)))
      this.active.controller.abort(errors.changed);
    if (this.pending && (this.pending.agentId === id || this.pending.offers.some(item => item.agentId === id)))
      this.pending = undefined;
  }
  /** `personal`: also ends the person's own conversation. Another team manager does not concern it. */
  cancel(workspaceId?: string, personal = true): void {
    if (personal) this.personalChat.clear(workspaceId);
    this.teamAnswers.clear(workspaceId);
    this.endChatTurns(errors.cancelled, turn => !workspaceId || turn.scope.workspaceId === workspaceId);
    this.followups.stop(workspaceId ? { workspaceId } : undefined);
    this.generation++;
    if (!workspaceId || this.preparing?.workspaceId === workspaceId) this.preparing = undefined;
    if ((personal || !this.active?.personal) && (!workspaceId || this.active?.scope.workspaceId === workspaceId)) this.active?.controller.abort(errors.cancelled);
    if (!workspaceId || this.pending?.scope.workspaceId === workspaceId) this.pending = undefined;
  }
  dispose(): void { this.teamChat.stop(); this.cancel(); }
}
