import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { deviceManagerErrors as errors } from '../shared/device-manager';
import type {
  DeviceManagerAnswer, DeviceManagerPreview, DeviceManagerRequest, DeviceManagerScope, DeviceManagerSettings,
  SaveDeviceManager, StartDeviceManager,
} from '../shared/device-manager';
import type { DeviceManagerCard, DeviceManagerResult } from '../shared/device-manager-cli';
import { memberRunFreshness } from '../shared/member-run-freshness';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { TeamManagerCoordinationOverview, TeamManagerProposal } from '../shared/team-manager-coordination';
import type { AgentPreset } from '../shared/types';
import { cloudAccountOrigin } from './cloud-account-origin';
import { checkedDeviceManagerField, checkedDeviceManagerResult, deviceManagerPromptSize, runDeviceManager } from './device-manager-cli';
import { projectPauseRequested } from './project-pause';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import type { TeamConnectionStore } from './team-connection-store';
import type { CollaborativeTeamBoard, TeamRemoteClient } from './team-remote-client';
import { isVisualReviewer } from './visual-review-cli';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'projectMembers' | 'board' | 'teamManagerCoordination' | 'teamManagerSettings'>;
type Code = typeof errors[keyof typeof errors];
type Target = { id: string; revision: number; available: boolean };
type Pending = { scope: DeviceManagerScope; agentId: string; digest: string; approval: string; expires: number };
type Active = Pending & { controller: AbortController };
const limit = 5;
const day = 86_400_000;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fail(code: Code): never { throw new Error(code); }
function safeFailure(reason: unknown): Error {
  if (reason instanceof Error) {
    const code = Object.values(errors).find(value => reason.message === value);
    if (code) return new Error(code);
    if (reason.name === 'TeamRemoteAccessDeniedError' || reason.message === 'Team access was revoked or is unavailable.')
      return new Error(errors.denied);
  }
  return new Error(errors.unavailable);
}

function scopeOf(input: DeviceManagerScope): DeviceManagerScope {
  if (!input || ![input.workspaceId, input.projectId, input.memberId].every(validManagerId)) fail(errors.input);
  return { workspaceId: input.workspaceId, projectId: input.projectId, memberId: input.memberId };
}
const matches = (a: DeviceManagerScope, b: DeviceManagerScope) =>
  a.workspaceId === b.workspaceId && a.projectId === b.projectId && a.memberId === b.memberId;

/** Free-form model output never becomes a shared instruction. Only a manual save can create an agreement. */
const suggestions = {
  order: ['Die zweite Aufgabe könnte ein Ergebnis der ersten benötigen.',
    'Haltet die Übergabe mit den genauen Feldnamen, Formaten oder Schnittstellen fest. Prüft beide Ergebnisse zusammen.'],
  interface: ['Die Karten könnten dieselbe Schnittstelle verwenden.',
    'Stimmt die Eingaben, die Rückgabe und die Behandlung von Fehlern ab. Prüft beide Seiten mit demselben Beispiel.'],
  storage: ['Die Karten könnten dieselben gespeicherten Daten benötigen.',
    'Klärt, welche Daten jede Karte liest oder ändert. Prüft gemeinsam das Speichern und erneute Öffnen.'],
  presentation: ['Die Karten könnten verschiedene Teile derselben Ansicht betreffen.',
    'Legt das Zusammenspiel der sichtbaren Elemente fest. Prüft gemeinsam die Darstellung auf schmalen und breiten Ansichten.'],
  tests: ['Ein gemeinsamer Test könnte das Zusammenspiel dieser Karten prüfen.',
    'Legt einen gemeinsamen Testfall und das erwartete Ergebnis fest. Haltet fest, wer den Test ausführt und das Ergebnis dokumentiert.'],
  shared: ['Die Karten könnten voneinander abhängen.',
    'Klärt, welches Ergebnis jede Karte liefert und wie ihr die Übergabe gemeinsam prüft.'],
} as const;

function proposals(result: DeviceManagerResult, targets: Target[]): TeamManagerProposal[] {
  return result.proposals.flatMap(({ cards, relation }) => {
    const selected = cards.map(number => targets[number - 1]!);
    if (!selected.every(card => card.available)) return [];
    const [reason, agreement] = suggestions[relation];
    return [{ cardIds: selected.map(card => card.id),
      ...(relation === 'order' && selected.length === 2 ? { suggestedPredecessorId: selected[0]!.id } : {}),
      expectedCards: Object.fromEntries(selected.map(card => [card.id, card.revision])), reason, agreement, source: 'manager' as const }];
  });
}

function activity(card: CollaborativeTeamBoard['cards'][number], observedAt: string): string {
  if (card.memberRun?.stopRequestedAt) return 'Stopp angefordert';
  if (card.memberRun?.state === 'reserved') return 'Lauf reserviert';
  if (card.memberRun?.state === 'dispatching') return 'Start angefordert';
  if (card.memberRun?.state === 'running') return memberRunFreshness('running', card.memberRun.updatedAt, observedAt) === 'fresh'
    ? 'Laufend gemeldet' : 'Status ungewiss';
  if (card.runningSince) return 'Laufend gemeldet';
  if (card.completedAt) return 'Als erledigt markiert';
  if (card.coordination?.openQuestions) return 'Offene Rückfragen in der Absprache';
  return 'Kein aktiver Lauf gemeldet';
}

/** The model gets only numbered public board facts. IDs, assignments, names, drafts and receipts stay in Main. */
function projectCards(board: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview, question: string, names: string[]) {
  // A genuinely empty project is valid. An incomplete read must never masquerade as one.
  if (!board.cards.length && (board.truncated || overview.truncated || overview.groups.length)) fail(errors.empty);
  const columns = new Map(board.columns.map(c => [c.id, c.name]));
  const linked = new Set(overview.groups.flatMap(group => group.cardIds.map(id => id.toLowerCase())));
  const targets: Target[] = [];
  const cards: DeviceManagerCard[] = [];
  let truncated = board.truncated || overview.truncated;
  let size = Buffer.byteLength(JSON.stringify({ question, cards }));
  const known = [...new Set(names.map(s => s.normalize('NFKC').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length).map(s => s.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&'));
  // Keep the expressions bounded even for a workspace with hundreds of long names.
  const patterns: RegExp[] = [];
  for (let i = 0; i < known.length; i += 100) {
    patterns.push(new RegExp('(?<![\\p{L}\\p{N}])(?:' + known.slice(i, i + 100).join('|') + ')(?![\\p{L}\\p{N}])', 'giu'));
  }
  const mask = (text: string) => patterns.reduce((s, pattern) => s.replace(pattern, '[…]'), text);
  const field = (value: string, max: number) => {
    if (value === '[Sensitive title hidden]') fail(errors.input);
    const text = mask(checkedDeviceManagerField(value, 200).normalize('NFKC'));
    if (text.length <= max) return text;
    truncated = true;
    return text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '') + '…';
  };
  if (columns.size !== board.columns.length || new Set(board.cards.map(c => c.id.toLowerCase())).size !== board.cards.length)
    fail(errors.changed);
  try {
    const normalized = question.normalize('NFKC');
    if (mask(normalized) !== normalized) fail(errors.input);
    for (const card of board.cards) {
      const column = columns.get(card.columnId);
      if (!column || !validManagerId(card.id) || !Number.isSafeInteger(card.revision) || card.revision < 0) fail(errors.input);
      const fact = { number: cards.length + 1, title: field(card.title, 160), column: field(column, 80),
        activity: activity(card, board.observedAt), linked: Boolean(card.coordination) || linked.has(card.id.toLowerCase()) };
      size += Buffer.byteLength(JSON.stringify(fact)) + Number(cards.length > 0);
      if (cards.length >= 200 || size > 65_536) { truncated = true; break; }
      cards.push(fact);
      targets.push({ id: card.id, revision: card.revision, available: !fact.linked && !card.memberRun && !card.runningSince
        && !card.completedAt && !obviousTerminalColumnName(column) });
    }
    return { cards, targets, truncated, bytes: deviceManagerPromptSize(question, cards), mask };
  } catch { fail(errors.input); }
}

/** Windows owner fallback for the configured cloud service. The remote interface contains only authenticated reads. */
export class DeviceManagerService {
  private readonly secret = randomBytes(32);
  private preparing?: DeviceManagerScope;
  private pending?: Pending;
  private active?: Active;
  private generation = 0;

  constructor(private readonly store: StudioStore, private readonly connections: Pick<TeamConnectionStore, 'get'>,
    private readonly remote: Remote, private readonly origin: string | null, private readonly run = runDeviceManager,
    private readonly platform: NodeJS.Platform = process.platform) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS device_manager_profiles (
      scope TEXT PRIMARY KEY, agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL, revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS device_manager_attempts (
      id TEXT PRIMARY KEY, workspace TEXT NOT NULL, started_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS device_manager_budget ON device_manager_attempts(workspace, started_at);`);
  }

  private key(scope: DeviceManagerScope) { return hash([this.origin, scope.workspaceId, scope.memberId]); }
  private budget(scope: DeviceManagerScope) {
    const workspace = hash([this.origin, scope.workspaceId]);
    const attempts = this.store.db.prepare('SELECT count(*) FROM device_manager_attempts WHERE workspace = ? AND started_at > ?')
      .pluck().get(workspace, Date.now() - day) as number;
    return { attempts, limit };
  }
  private local(scope: DeviceManagerScope): DeviceManagerSettings {
    const selected = this.store.db.prepare('SELECT agent_id agentId, revision FROM device_manager_profiles WHERE scope = ?')
      .get(this.key(scope)) as { agentId: string | null; revision: number } | undefined;
    const profiles = this.store.agents().filter(isVisualReviewer).map(({ id, name, model }) => ({ id, name, model }));
    return { ...scope, agentId: selected?.agentId ?? null, revision: selected?.revision ?? 0, profiles, ...this.budget(scope) };
  }

  private async connection(scope: DeviceManagerScope) {
    if (this.platform !== 'win32' || !cloudAccountOrigin(this.origin)) fail(errors.denied);
    const current = await this.connections.get(scope.workspaceId);
    if (!current || current.workspaceId !== scope.workspaceId || current.memberId !== scope.memberId
      || current.role !== 'owner' || current.coordinatorUrl !== this.origin + '/cloud'
      || !/^[A-Za-z0-9_-]{43}$/.test(current.credential)) fail(errors.denied);
    return createHmac('sha256', this.secret).update(JSON.stringify([
      current.coordinatorUrl, current.workspaceId, current.memberId, current.credential,
    ])).digest('hex');
  }

  private async authorized(scope: DeviceManagerScope) {
    const generation = this.generation;
    const connection = await this.connection(scope);
    const { workspaceId, projectId, memberId } = scope;
    const target = { workspaceId, projectId };
    const [workspace, roster, board, manager, overview] = await Promise.all([
      this.remote.workspace(workspaceId), this.remote.projectMembers(target), this.remote.board(target),
      this.remote.teamManagerSettings(workspaceId), this.remote.teamManagerCoordination(target),
    ]);
    if (await this.connection(scope) !== connection || generation !== this.generation) fail(errors.changed);
    const project = workspace.projects.filter(p => p.id === projectId);
    const actor = roster.find(m => m.id === memberId);
    if (workspace.member.workspaceId !== workspaceId || workspace.member.id !== memberId || workspace.member.role !== 'owner'
      || workspace.member.revokedAt !== null || project.length !== 1 || project[0]!.canAcceptPlan !== true
      || project[0]!.canStartAgent !== true || project[0]!.canManageTask !== true
      || !actor || actor.role !== 'owner' || actor.projectAccess !== 'edit' || !actor.canManageTask || !actor.canStartAgent
      || overview.workspaceId !== workspaceId || overview.projectId !== projectId || overview.canManage !== true
      || overview.canAnalyze !== false || manager.workspaceId !== workspaceId || manager.repliesSupported !== false
      || board.projectName !== sharedTeamTitle(project[0]!.name) || board.projectPauseState !== 'active'
      || projectPauseRequested(this.store, projectId)) fail(errors.denied);
    const names = [workspace.member.displayName, workspace.workspaceName ?? '', board.projectName,
      ...workspace.projects.map(p => p.name), ...roster.map(m => m.displayName),
      ...board.cards.flatMap(c => c.memberRun ? [c.memberRun.actorName] : []), ...board.recentMemberRuns.map(r => r.actorName)];
    const members = roster.map(m => [m.id, m.role, m.roleRevision, m.projectAccess, m.canManageTask, m.canStartAgent])
      .sort(([a], [b]) => String(a).localeCompare(String(b)));
    return { connection, board, overview, names, membership: hash([scope, connection, project[0], members, manager.revision]) };
  }

  async settings(input: DeviceManagerScope): Promise<DeviceManagerSettings> {
    try {
      const scope = scopeOf(input);
      await this.authorized(scope);
      return this.local(scope);
    } catch (reason) { throw safeFailure(reason); }
  }

  async save(input: SaveDeviceManager): Promise<DeviceManagerSettings> {
    try {
      const scope = scopeOf(input);
      const { agentId, expectedRevision } = input;
      if ((agentId !== null && !validManagerId(agentId)) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
        fail(errors.input);
      await this.authorized(scope);
      const saved = this.store.db.transaction(() => {
        const current = this.local(scope);
        if (current.revision !== expectedRevision) fail(errors.changed);
        if (agentId && !current.profiles.some(p => p.id === agentId)) fail(errors.profile);
        this.store.db.prepare(`INSERT INTO device_manager_profiles(scope,agent_id,revision) VALUES (?, ?, ?)
          ON CONFLICT(scope) DO UPDATE SET agent_id=excluded.agent_id, revision=excluded.revision`)
          .run(this.key(scope), agentId, expectedRevision + 1);
        return this.local(scope);
      }).immediate();
      this.cancel(scope.workspaceId);
      return saved;
    } catch (reason) { throw safeFailure(reason); }
  }

  private async prepare(scope: DeviceManagerScope, question: string) {
    if (typeof question !== 'string' || !question.trim() || question.length > 600) fail(errors.input);
    const { connection, board, overview, names, membership } = await this.authorized(scope);
    const settings = this.local(scope);
    const agent = this.store.agents().find(a => a.id === settings.agentId && isVisualReviewer(a));
    if (!agent) fail(errors.profile);
    const { cards, targets, truncated, bytes, mask } = projectCards(board, overview, question, names);
    const bindings = board.cards.slice(0, cards.length).map(c => [c.columnId, c.coordination?.id, c.memberRun?.runId,
      c.runningSince, c.completedAt, c.assigneeMemberId]);
    const digest = hash([membership, settings.revision, agent, question, cards, targets, truncated, bindings]);
    return { agent, connection, digest, targets, mask, preview: { ...settings, cards, question, truncated, bytes } };
  }

  async preview(input: DeviceManagerRequest): Promise<DeviceManagerPreview> {
    const scope = scopeOf(input);
    if (this.active) fail(errors.busy);
    this.pending = undefined;
    this.preparing = scope;
    try {
      const { digest, preview, agent } = await this.prepare(scope, input.question);
      if (this.preparing !== scope) fail(errors.changed);
      if (preview.attempts >= limit) fail(errors.limit);
      const approval = createHmac('sha256', this.secret).update(digest).update(randomUUID()).digest('hex');
      this.pending = { scope, approval, digest, agentId: agent.id, expires: Date.now() + 600_000 };
      return { ...preview, approval };
    } catch (reason) { throw safeFailure(reason); }
    finally { if (this.preparing === scope) this.preparing = undefined; }
  }

  private charge(scope: DeviceManagerScope) {
    return this.store.db.transaction(() => {
      if (this.budget(scope).attempts >= limit) fail(errors.limit);
      const now = Date.now();
      this.store.db.prepare('DELETE FROM device_manager_attempts WHERE started_at <= ?').run(now - day);
      this.store.db.prepare('INSERT INTO device_manager_attempts VALUES (?, ?, ?)')
        .run(randomUUID(), hash([this.origin, scope.workspaceId]), now);
      return this.budget(scope);
    }).immediate();
  }

  private async invoke(active: Active, agent: AgentPreset, connection: string, question: string, cards: DeviceManagerCard[]) {
    const { controller, scope } = active;
    const { signal } = controller;
    let checking = false;
    const monitor = setInterval(async () => {
      if (checking || signal.aborted) return;
      checking = true;
      try {
        if (projectPauseRequested(this.store, scope.projectId)) controller.abort(errors.cancelled);
        else if (await this.connection(scope) !== connection) controller.abort(errors.changed);
      } catch { controller.abort(errors.changed); }
      finally { checking = false; }
    }, 2_000);
    // The CLI has its own 90 s deadline. Retain the lock until process cleanup or a reported unconfirmed stop.
    const timeout = setTimeout(() => controller.abort(errors.timeout), 95_000);
    let grace: ReturnType<typeof setTimeout> | undefined;
    let rejectStop!: (reason: Error) => void;
    const stopped = new Promise<never>((_, reject) => { rejectStop = reject; });
    const onAbort = () => { grace = setTimeout(() => rejectStop(new Error(errors.stop)), 4_000); };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await Promise.race([this.run({ agent, question, cards, signal }), stopped]);
    } finally {
      signal.removeEventListener('abort', onAbort);
      clearInterval(monitor); clearTimeout(timeout); clearTimeout(grace);
    }
  }

  async start(input: StartDeviceManager): Promise<DeviceManagerAnswer> {
    const scope = scopeOf(input);
    if (this.active) fail(errors.busy);
    const pending = this.pending;
    if (input.confirmed !== true || typeof input.approval !== 'string' ||
      Object.keys(input).some(k => !['workspaceId', 'projectId', 'memberId', 'question', 'approval', 'confirmed'].includes(k)))
      fail(errors.input);
    if (!pending || !matches(pending.scope, scope) || pending.approval !== input.approval || pending.expires <= Date.now())
      fail(errors.changed);
    this.pending = undefined;
    const active = this.active = { ...pending, controller: new AbortController() };
    const { signal } = active.controller;
    const question = input.question;
    try {
      const before = await this.prepare(scope, question);
      if (signal.aborted || before.digest !== pending.digest || pending.expires <= Date.now()) fail(errors.changed);
      const budget = this.charge(scope);
      const result = await this.invoke(active, before.agent, before.connection, question, before.preview.cards);
      if (signal.aborted) fail(errors.cancelled);
      const after = await this.prepare(scope, question);
      if (signal.aborted || after.digest !== pending.digest) fail(errors.changed);
      let checked: DeviceManagerResult;
      try { checked = checkedDeviceManagerResult(result, after.preview.cards); }
      catch { fail(errors.invalidAnswer); }
      if (after.mask(checked.answer) !== checked.answer) fail(errors.invalidAnswer);
      return { ...scope, answer: checked.answer, references: checked.references.map(n => after.targets[n - 1]!.id),
        proposals: proposals(checked, after.targets), ...budget };
    } catch (reason) {
      const sanitized = safeFailure(reason);
      if (signal.aborted && sanitized.message !== errors.stop && sanitized.message !== errors.cleanup) fail(signal.reason);
      throw sanitized;
    } finally { this.active = undefined; }
  }

  stop(input: DeviceManagerScope): void {
    const scope = scopeOf(input);
    if (this.preparing && matches(this.preparing, scope)) this.preparing = undefined;
    if (this.active && matches(this.active.scope, scope)) this.active.controller.abort(errors.cancelled);
    if (this.pending && matches(this.pending.scope, scope)) this.pending = undefined;
  }
  cancelProject(projectId: string): void {
    if (this.preparing?.projectId === projectId) this.preparing = undefined;
    if (this.active?.scope.projectId === projectId) this.active.controller.abort(errors.cancelled);
    if (this.pending?.scope.projectId === projectId) this.pending = undefined;
  }
  cancelReviewer(id: string): void {
    this.preparing = undefined;
    if (this.active?.agentId === id) this.active.controller.abort(errors.changed);
    if (this.pending?.agentId === id) this.pending = undefined;
  }
  cancel(workspaceId?: string): void {
    this.generation++;
    if (!workspaceId || this.preparing?.workspaceId === workspaceId) this.preparing = undefined;
    if (!workspaceId || this.active?.scope.workspaceId === workspaceId) this.active?.controller.abort(errors.cancelled);
    if (!workspaceId || this.pending?.scope.workspaceId === workspaceId) this.pending = undefined;
  }
  dispose(): void { this.cancel(); }
}
