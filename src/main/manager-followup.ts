import { createHash, randomUUID } from 'node:crypto';
import { deviceManagerErrors as errors, type DeviceManagerSettings } from '../shared/device-manager';
import { remainingDelegations } from '../shared/manager-delegation';
import { automaticDailyLimit, followupMinutes, type FollowupOpinion, type FollowupRequest, type FollowupRole,
  type FollowupScope, type FollowupSource, type FollowupView } from '../shared/manager-followup';
import type { TeamManagerCoordinationOverview } from '../shared/team-manager-coordination';
import type { TeamManagerDeputy } from '../shared/team-manager-deputy';
import type { TeamSpecialistTask } from '../shared/team-manager-specialists';
import type { AgentPreset } from '../shared/types';
import type { TeamMemberRunEvent } from './team-workspace';
import type { CollaborativeTeamBoard, TeamProjectMember } from './team-remote-client';
import { completionFocus } from './team-manager-specialists';
import { validManagerId } from '../shared/team-manager-check-validation';
import { checkedReviewCommand, checkedReviewFields, checkedReviewSource, reviewRecipient, reviewTaskNotSent, type ManagerReviewTaskRequest,
  type ReviewTaskCommand, type ReviewTaskCreate, type ReviewTaskPreview, type ReviewTaskReceipt } from '../shared/manager-review-task';
import { safeTaskText } from './team-review-task';

const duration = followupMinutes * 60_000;
const topics = { keyboard: 'Tastatur und Fokus', legibility: 'Lesbarkeit und Kontrast',
  data: 'Sichtbarkeit persönlicher Daten', access: 'Zugriffsgrenzen' } as const;
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const stale = (): never => { throw Error(errors.changed); };
type Profile = { role: FollowupRole; agent: AgentPreset; criteria: string[]; guidance?: string };
export type FollowupFacts = {
  identity: string; settings: DeviceManagerSettings; deputy?: TeamManagerDeputy; connection: string;
  board: CollaborativeTeamBoard; overview: TeamManagerCoordinationOverview; roster: TeamProjectMember[];
  muted: Array<string | null>; events: TeamMemberRunEvent[]; hasMore: boolean; profiles: Profile[];
  automaticAttempts: number; used: Set<string>; mask: (text: string) => string;
};
type Candidate = { source: FollowupSource; seal: string; profile: Profile };
type Advice = Pick<FollowupOpinion, 'tokens' | 'question' | 'observation'>;
type Host = {
  facts: (scope: FollowupScope) => Promise<FollowupFacts>;
  submit: (command: ReviewTaskCommand, current: () => boolean, connection: string) => Promise<ReviewTaskReceipt | null>;
  invoke: (facts: FollowupFacts, signal: AbortController, agent: AgentPreset, task: TeamSpecialistTask,
    runId: string, automatic: boolean, stillCurrent: () => Promise<boolean>) => Promise<Advice>;
};
type Window = NonNullable<FollowupView['window']> & {
  cursor: number; after: number; last: number; timer: ReturnType<typeof setTimeout>;
};
type Session = {
  scope: FollowupScope; control: AbortController; visible: () => boolean; busy: boolean;
  identity?: string; approval?: string; until: number; window?: Window; suspended?: boolean;
  pending: Map<string, string>; opinions: Array<{ opinion: FollowupOpinion; seal: string }>;
  task?: { approval: string; until: number; command: ReviewTaskCreate };
  issued?: { mutationId: string; runId: string; digest: string };
};

export const followupRunKey = (team: string, runId: string) => digest([team, runId]);

function sourceCandidates(facts: FollowupFacts): Candidate[] {
  const { board, overview, muted, events, settings, profiles } = facts;
  const observed = Date.parse(board.observedAt);
  const claims = new Set<string>();
  const result: Candidate[] = [];
  const verified = new Map<string, { event: TeamMemberRunEvent; seal: string }>();
  for (const event of [...events].reverse()) {
    if (claims.has(event.cardId)) continue;
    claims.add(event.cardId); // A later reservation, failure or stop disqualifies this card.
    const move = event.reviewMove;
    const when = Date.parse(event.occurredAt);
    if (event.kind !== 'succeeded' || !move || muted.includes(event.cardId) || !Number.isFinite(when) ||
      !Number.isFinite(Date.parse(move.movedAt)) || when > observed || observed - when > duration ||
      Date.parse(move.movedAt) < when || Date.parse(move.movedAt) > observed) continue;
    if (board.recentMemberRuns.some(row => row.cardId === event.cardId && (row.runId === event.runId
      ? row.state !== 'succeeded' || row.actorId !== event.actorId || row.exitCode !== 0 || Date.parse(row.updatedAt) !== when
      : Date.parse(row.updatedAt) >= when))) continue;
    const chain = events.filter(row => row.runId === event.runId);
    if (chain.map(row => row.kind).join() !== 'reserved,dispatching,running,succeeded' || chain.some((row, i) =>
      row.actorId !== event.actorId || row.projectId !== settings.projectId || row.cardId !== event.cardId ||
      row.cardTitle !== event.cardTitle || (i > 0 && (row.sequence <= chain[i - 1]!.sequence ||
        Date.parse(row.occurredAt) < Date.parse(chain[i - 1]!.occurredAt))))) continue;
    const actor = facts.roster.find(person => person.id === event.actorId);
    const card = board.cards.find(item => item.id === event.cardId);
    const column = board.columns.find(c => c.id === card?.columnId);
    if (!actor?.canStartAgent || actor.role === 'viewer' || actor.projectAccess !== 'edit' ||
      !card || card.revision !== move.committedRevision || card.title !== event.cardTitle || card.title === '[Sensitive title hidden]' ||
      !column || column.startsAgent || column.name.trim().toLowerCase() !== 'review' || card.completedAt || card.memberRun ||
      card.runningSince || card.assigneeMemberId && card.assigneeMemberId !== actor.id ||
      card.supplement && !['approved', 'withdrawn', 'declined'].includes(card.supplement.state) ||
      card.runGate?.dependencies.some(dep => muted.includes(dep.prerequisiteCardId))) continue;
    const group = overview.groups.find(g => g.cardIds.includes(card.id));
    if (!!card.coordination !== move.afterGroupCheck || !!group !== move.afterGroupCheck) continue;
    if (group && (group.groupId !== card.coordination?.id || group.stale || group.locked || group.state !== 'passed' ||
      group.cardIds.length !== 2 ||
      !group.runs.some(run => run.cardId === card.id && run.runId === event.runId && run.state === 'finished') ||
      group.cardIds.some(id => muted.includes(id) || !board.cards.some(peer => peer.id === id &&
        peer.revision === group.expectedCards[id] && peer.coordination?.id === group.groupId)))) continue;
    verified.set(card.id, { event, seal: digest([chain, card, column, group]) });
  }
  for (const [cardId, { event, seal }] of verified) {
    const card = board.cards.find(item => item.id === cardId)!;
    const group = overview.groups.find(g => g.cardIds.includes(cardId));
    const peer = group && verified.get(group.cardIds.find(id => id !== cardId)!);
    if (group && (!peer || peer.event.reviewMove?.movedAt !== event.reviewMove?.movedAt)) continue;
    for (const profile of profiles) {
      const match = completionFocus(profile.role, card.title, card.labels);
      if (!match) continue;
      const source: FollowupSource = { role: profile.role, ...match, cardId: card.id, title: card.title,
        revision: card.revision, sequence: event.sequence, runId: event.runId, occurredAt: event.occurredAt, grouped: !!group };
      result.push({ source, profile, seal: digest([source, seal, peer?.seal]) });
    }
  }
  return result;
}

function requestValid(input: FollowupRequest) {
  const keys = ['action', 'workspaceId', 'projectId', 'memberId', 'viewId'];
  const exact = (...extra: string[]) => Object.keys(input).every(key => keys.includes(key) || extra.includes(key));
  const uuid = (value: string) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
  if (!uuid(input.viewId)) return false;
  switch (input.action) {
    case 'inspect': case 'stop': case 'suspend': return exact();
    case 'ask': return exact('approval', 'confirmed') && input.confirmed === true && uuid(input.approval);
    case 'arm': return exact('approval', 'confirmed', 'role', 'minutes', 'attempts') && input.confirmed === true &&
      uuid(input.approval) && (input.role === 'design' || input.role === 'disclosure') &&
      (input.attempts === 1 || input.attempts === 2) && input.minutes === followupMinutes;
    case 'poll': return exact('permit') && uuid(input.permit);
    default: return false;
  }
}

/** No background worker and no persisted authorization. Only an explicit visible view can advance the event cursor. */
export class ManagerFollowups {
  private session?: Session;

  constructor(private readonly host: Host) {}

  stop(filter?: Partial<FollowupScope>) {
    const current = this.session;
    if (!current || (filter && !Object.entries(filter).every(([key, value]) => current.scope[key as keyof FollowupScope] === value))) return;
    this.session = undefined;
    clearTimeout(current.window?.timer);
    current.control.abort(errors.cancelled);
  }

  /** Losing focus revokes all approvals. Only a fresh inspection in the same
   * view can recover a verified opinion and its last receipt lookup. */
  suspend(scope?: FollowupScope) {
    const previous = this.session;
    if (!previous || (scope && digest(scope) !== digest(previous.scope))) return;
    this.stop();
    if (previous.window || !previous.opinions.length || !previous.identity) return;
    this.session = { scope: previous.scope, visible: previous.visible, identity: previous.identity,
      control: new AbortController(), busy: false, pending: new Map(), until: 0, suspended: true,
      opinions: previous.opinions, issued: previous.issued };
  }

  private assert(session: Session) {
    if (this.session !== session || session.control.signal.aborted || !session.visible() ||
      (session.window && Date.now() >= session.window.expiresAt)) stale();
  }

  private async read(session: Session) {
    this.assert(session);
    const facts = await this.host.facts(session.scope);
    this.assert(session);
    const observed = Date.parse(facts.board.observedAt);
    if (!Number.isFinite(observed) || observed > Date.now() + 15_000 || observed < Date.now() - 30_000 ||
      facts.board.truncated || facts.overview.truncated || facts.board.queueState === 'running' ||
      facts.muted.includes(null) || (session.identity && session.identity !== facts.identity)) stale();
    session.identity = facts.identity;
    return { facts, observed, candidates: sourceCandidates(facts) };
  }

  /** Prepared fields stay in this visible session. Confirmation consumes a one-use approval, never new text. */
  async reviewTask(input: ManagerReviewTaskRequest): Promise<ReviewTaskPreview | ReviewTaskReceipt | null> {
    const { workspaceId, projectId, memberId, viewId } = input;
    const session = this.session;
    const extra = input.action === 'prepare' ? ['runId', 'fields'] : input.action === 'create'
      ? ['approval', 'confirmed'] : input.action === 'status' ? ['mutationId'] : [];
    if (!extra.length || !validManagerId(viewId) ||
      Object.keys(input).some(k => !['action', 'workspaceId', 'projectId', 'memberId', 'viewId', ...extra].includes(k)))
      throw Error(errors.input);
    if (session?.suspended && input.action === 'create') throw Error(reviewTaskNotSent);
    if (!session || session.suspended || session.window || session.busy || digest(session.scope) !== digest({ workspaceId, projectId, memberId, viewId }))
      throw Error(errors.changed);
    session.busy = true;
    let dispatched = false;
    try {
      const prepared = session.task;
      session.task = undefined;
      const issued = session.issued;
      const { facts, candidates } = await this.read(session);
      if (!facts.board.supportsReviewTasks) stale();
      const target = { workspaceId, projectId, expectedMemberId: memberId, assignmentId: facts.deputy?.assignment?.id ?? null,
        assignmentRevision: facts.deputy?.revision ?? null };
      const current = () => {
        this.assert(session);
        return !facts.deputy?.assignment || facts.deputy.assignment.expiresAt > Date.now();
      };
      if (input.action === 'status') {
        if (!issued || input.mutationId !== issued.mutationId) throw Error(errors.changed);
        const receipt = await this.host.submit({ ...target, action: 'status', mutationId: issued.mutationId }, current, facts.connection);
        if (!current() || receipt && (receipt.digest !== issued.digest || receipt.source.runId !== issued.runId)) stale();
        return receipt;
      }
      if (input.action === 'create' && (!prepared || prepared.approval !== input.approval ||
        input.confirmed !== true || Date.now() >= prepared.until)) stale();
      const runId = input.action === 'prepare' ? input.runId : prepared!.command.source.runId;
      const answer = session.opinions.find(row => row.opinion.runId === runId);
      const candidate = candidates.find(row => row.seal === answer?.seal);
      if (!candidate || facts.board.cards.some(card => card.reviewSource?.runId === runId)) throw Error(errors.changed);
      const fields = checkedReviewFields(input.action === 'prepare' ? input.fields : prepared!.command.fields);
      safeTaskText(fields.title, fields.nextStep);
      const { cardId, revision, sequence, occurredAt, grouped } = candidate.source;
      const source = checkedReviewSource({ cardId, revision, sequence, runId, occurredAt, grouped });
      const card = facts.board.cards.find(row => row.id === cardId)!;
      const columns = facts.board.columns;
      const index = columns.findIndex(c => c.id === fields.columnId && !c.startsAgent && c.name === fields.columnName);
      const member = facts.roster.find(person => person.id === fields.assigneeMemberId);
      if (index < 0 || index >= columns.findIndex(c => c.id === card.columnId) || !member || !reviewRecipient(member) ||
        member.displayName !== fields.assigneeName || member.roleRevision !== fields.roleRevision ||
        (member.profileRevision ?? 0) !== fields.profileRevision) stale();
      if (input.action === 'prepare') {
        const mutationId = randomUUID();
        const approval = randomUUID();
        const command: ReviewTaskCreate = { ...target, mutationId, action: 'create', confirmed: true, source, fields };
        session.task = { approval, until: Date.now() + 120_000, command };
        return { action: 'preview', approval, mutationId, source: { ...source }, fields: { ...fields } };
      }
      const command = prepared!.command;
      if (digest(source) !== digest(command.source) || prepared!.until <= Date.now() || !current()) stale();
      const expected = digest(checkedReviewCommand(command));
      session.issued = { mutationId: command.mutationId, runId, digest: expected };
      dispatched = true;
      const receipt = await this.host.submit(command, current, facts.connection);
      if (!current() || !receipt || receipt.digest !== expected || receipt.source.runId !== runId) stale();
      return receipt;
    } catch (reason) {
      if (input.action === 'create' && !dispatched) throw Error(reviewTaskNotSent);
      throw reason;
    } finally { session.busy = false; }
  }

  async handle(input: FollowupRequest, visible: () => boolean): Promise<FollowupView | null> {
    if (!requestValid(input)) throw Error(errors.input);
    const { workspaceId, projectId, memberId, viewId } = input;
    const scope = { workspaceId, projectId, memberId, viewId };
    if (input.action === 'stop') { this.stop(scope); return null; }
    if (input.action === 'suspend') { this.suspend(scope); return null; }
    if (!visible()) { this.stop(scope); throw Error(errors.denied); }
    if (this.session?.busy) throw Error(errors.busy);
    if (input.action === 'inspect' && (!this.session || digest(this.session.scope) !== digest(scope))) {
      this.stop();
      this.session = { scope, visible, control: new AbortController(), busy: false, pending: new Map(), opinions: [], until: 0 };
    }
    const session = this.session;
    if (!session || digest(scope) !== digest(session.scope) || (session.suspended && input.action !== 'inspect')) throw Error(errors.changed);
    session.busy = true;
    try {
      const automatic = input.action === 'poll';
      // Stopping a still-idle window only revokes the permit. Inspection reauthenticates
      // existing answers in this same view and cannot replay a paid question.
      if (input.action === 'inspect' && session.window) {
        clearTimeout(session.window.timer);
        session.window = undefined;
      }
      if (automatic) {
        if (!session.window || input.permit !== session.window.permit ||
          Date.now() - session.window.last > 35_000 || Date.now() < session.window.last) stale();
      } else if (session.window || (input.action !== 'inspect' && Date.now() >= session.until)) stale();
      let snapshot = await this.read(session);
      session.suspended = false;
      const { facts, observed } = snapshot;
      const cursor = facts.events.at(-1)?.sequence ?? 0;
      const { delegation } = facts.settings;
      const policy = delegation?.policy;
      const remaining = Math.min(automaticDailyLimit - facts.automaticAttempts, facts.settings.limit - facts.settings.attempts,
        policy?.actions.includes('handoff') ? remainingDelegations(delegation) : 0);
      let selected: Candidate[] = [];
      if (input.action === 'arm') {
        if (!policy?.roles.includes(input.role) || input.approval !== session.approval || !facts.profiles.some(p => p.role === input.role) ||
          input.attempts > remaining || session.until <= Date.now()) stale();
        const expiresAt = Math.min(Date.now() + duration, facts.settings.deputy?.expiresAt ?? Infinity);
        if (expiresAt - Date.now() < duration - 1000) stale();
        session.window = { permit: randomUUID(), role: input.role, expiresAt, remaining: input.attempts, cursor, after: observed,
          last: Date.now(), timer: setTimeout(() => {
            if (session !== this.session) return;
            if (session.busy || !session.opinions.length) this.stop(scope);
            else session.window = undefined;
          }, expiresAt - Date.now()) };
      } else if (automatic) {
        const window = session.window!;
        if (!policy?.roles.includes(window.role) || cursor < window.cursor || (facts.hasMore && !facts.events.some(e => e.sequence === window.cursor)) ||
          observed < window.after || remaining < window.remaining) stale();
        selected = snapshot.candidates.filter(({ source }) => source.role === window.role && source.sequence > window.cursor &&
          Date.parse(source.occurredAt) > window.after && !facts.used.has(source.runId)).slice(0, window.remaining);
        window.cursor = cursor;
      } else if (input.action === 'ask') {
        if (Date.now() >= session.until) stale();
        selected = snapshot.candidates.filter(candidate => session.pending.get(input.approval) === candidate.seal);
        if (selected.length !== 1) stale();
      }
      session.pending.clear();
      session.approval = undefined;
      for (const item of selected) {
        this.assert(session);
        const { source, profile, seal } = item;
        if (!snapshot.candidates.some(candidate => candidate.seal === seal) || snapshot.facts.used.has(source.runId)) stale();
        const task: TeamSpecialistTask = { role: source.role, trigger: source.trigger, focus: source.focus,
          title: topics[source.focus], handoff: true,
          activity: source.grouped ? 'Gemeinsamer Feldvergleich und Übergabe in Review gemeldet.' : 'Erfolgreicher Lauf und Übergabe in Review gemeldet.',
          blocker: 'planning', ...(profile.criteria.length ? { criteria: profile.criteria } : {}),
          ...(profile.guidance && { guidance: profile.guidance }) };
        const advice = await this.host.invoke(snapshot.facts, session.control, profile.agent, task, source.runId, automatic,
          async () => (await this.read(session)).candidates.some(candidate => candidate.seal === seal));
        snapshot = await this.read(session);
        if (!snapshot.candidates.some(candidate => candidate.seal === seal)) stale();
        if (session.window) session.window.remaining--;
        session.opinions.unshift({ seal, opinion: { ...source, ...advice, automatic, finishedAt: new Date().toISOString() } });
      }
      if (session.window && session.window.remaining === 0) {
        clearTimeout(session.window.timer);
        session.window = undefined;
      }
      const current = snapshot.facts;
      const settings = current.settings;
      // The three-offer display limit must not evict a still-current, already paid answer.
      session.opinions = session.opinions.filter(item => snapshot.candidates.some(c => c.seal === item.seal)).slice(0, settings.limit);
      if (session.window) session.window.last = Date.now();
      else {
        session.until = Date.now() + 60_000;
        session.approval = settings.delegation?.policy?.actions.includes('handoff') ? randomUUID() : undefined;
      }
      const offers = session.window ? [] : snapshot.candidates.filter(c => !current.used.has(c.source.runId)).slice(0, 3)
        .map(({ source, seal }) => {
          const approval = randomUUID();
          session.pending.set(approval, seal);
          return { ...source, approval };
        });
      return { ...scope, managerId: settings.agentId!, managerRevision: settings.revision,
        ...(settings.delegation && { delegation: settings.delegation }),
        ...(settings.deputy && { assignmentId: settings.deputy.id, assignmentRevision: settings.assignmentRevision }),
        attempts: settings.attempts, limit: settings.limit, automaticAttempts: current.automaticAttempts,
        profiles: current.profiles.map(({ role, agent, criteria, guidance }) =>
          ({ role, name: agent.name, model: agent.model, criteria, ...(guidance && { guidance }) })),
        offers, opinions: session.opinions.map(entry => entry.opinion), ...(session.approval && { approval: session.approval }),
        ...(session.window && { window: { role: session.window.role, remaining: session.window.remaining,
          expiresAt: session.window.expiresAt, permit: session.window.permit } }) };
    } catch (reason) {
      if (session === this.session) this.stop();
      throw reason;
    } finally { session.busy = false; }
  }
}
