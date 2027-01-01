import { agentProgramMessage } from '../shared/agent-program-message';
import { TEAM_BASE_OWN_FOLDER } from '../shared/team-card-base';
import { cardWorkspace } from './card-workspace';
import { queueKeepsAlone } from './queue-width';
import { startSkills } from './agent-skills';
import { startBlocks } from './building-blocks';
import { startPictures } from './card-feedback';
import { NEEDS_FOUND, type BuiltNeed, type FoundNeed } from '../shared/creations';
import type { FoundRule } from '../shared/rule-suggestions';
import { beginCardModels, cardModelsNote, cardModelsWay, keepCardModels, mayOpenCardModels, takeCardModels } from './card-models';
import { reportRun } from './card-needs';
import { startCardCreations } from './creation-files';
import { readNeeds } from './need-report';
import { cardRoleContext } from './custom-roles';
import { resultModelHint } from './result-model-hint';
import { spawn } from 'node:child_process';
import { recordUnstartedSession, rejectedBeforeLaunch, requireExitedTerminal } from './local-launch-observations';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { checkCodexReserve } from './usage-reserve';
import { codexPackagedArgs, resolveAgentLauncher, type AgentLauncher } from './agent-launcher';
import { agentProbeEnvironment, cardAgentEnvironment } from './agent-run-environment';
import { localPrograms } from './agent-availability';
import { spawn as spawnPty } from './pty-process';
import { takeProof } from '../shared/run-proof';
import type { AgentCapability, AgentDetection, AgentPreset, Card, Column, ColumnEffort, Session, SessionEvent } from '../shared/types';
import type { CardStartRequest, StartPackagePreview, StartPartId } from '../shared/start-package';
import { bindDecisionSources, managerDecisionStale } from './manager-run-decisions';
import { assertConversationSources, bindRunSources, runSourceLost } from './run-source-access';
import { resolveCardMemory } from './card-memory';
import { assertMemoryCheckout, type MemoryGitInspection } from './card-memory-git';
import { checkAgentLevel, columnSettings } from '../shared/column-settings';
import { StudioStore } from './store';
import { ensureCardWorktree, requireWorktreeRepository } from './git-worktree';
import { sharedFolders } from './worktree-extras';
import { assertBasisResume } from './worktree-basis-receipts';
import { assertNoWorkflowRound } from './workflow-round-ledger';
import { cardRunGate, reserveCardSession } from './parallel-runs';
import { buildAntigravityArgs } from './antigravity';
import { codexWorkflowProfileArgs, projectCodexWorkflowAccess } from './project-agent-rights';
import type { CodexWorkflowAccessMode } from '../shared/project-agent-rights';
import { assertClaudeCardProfile, claudeRunArgs, runRights } from '../shared/agent-run-rights';
import { canOnlyRead } from '../shared/phase-rules';
import { refuseDuringSetup } from './claude-terminal';
import { claudeCommands, commandAgent, COMMANDS_NOTE, lacksCommands, SHARED_COMMANDS_NOTE, sharedFoldersNote, withoutPush } from './claude-commands';
import { checkStudioRepository, checkStudioTarget, studioNote, studioPlace, studioReport, usesStudio } from './roblox-studio';
import { NO_STUDIO_ACCESS, studioCodexArgs, studioCodexProfile, type RobloxStudioBridge } from './roblox-studio-bridge';
import type { CodexUsageLimit } from './codex-usage-limit';
import { assertConversationRules, conversationFileParts, conversationMessage, recordTold } from './claude-conversation';
import { noteClaudeRun } from './setup-hints';
import { claudeReadsOnly } from './claude-call';
import { ClaudeJsonlOutput, claudeStreamArgs, keepsClaudeConversation, streamsClaude } from './claude-jsonl';
import { CODEX_PATCH_INCOMPLETE, CodexJsonlOutput } from './codex-jsonl';
import { CommandEvidence, type RunSign } from './open-commands';
import { recordFinalReport } from './local-session-report';
import { FINAL_ANSWER, handoffRequests, leavesFinalMessage, readHandoff, recordFinalHandoff } from './run-handoff';
import { cardCorrections, provenCorrection, readRules, ruleRequests, startCorrects, suggestRules } from './rule-suggestions';
import { askedPoints, proofRequest, recordClaims, rememberAsked, rememberReader, settleProof } from './run-proof';
import { batchIsEmpty, recordCodexObservedEvents } from './codex-observed-events';
import { recordGitCaptureSettled, recordProcessExited, recordStopRequested, sessionFinalization } from './session-finalization';
import { reserveDirectAutoReview, settleDirectAutoReview } from './direct-auto-review';
import { recordSessionProcess } from './session-processes';
import { launchSettings } from './card-agent-choice';
import { CodexPipeProcess, type AgentProcess } from './codex-pipe-process';
import { codexReadOnlyArgs, codexWithoutHelpers, codexWithoutPersonalStudio, readOnlyAgent, readOnlyNote } from './phase-access';
import { phaseRules } from './phase-rules';
import { approvedCardWireframeContext } from './card-wireframe';
import { approvedDesignContext, launchDesign } from './design-guide';
import { styleContext } from './project-style';
import type { DesignProofCollector } from './design-proofs';
import { assertSkillAccess, cardStartParts, composeStart, includedFileArgs, openFindings, projectRulePart, type StartPart, type StartRequest } from './start-package';
import { assertCardComponentChoiceResume, cardComponentChoiceContext, recordSessionComponentChoices } from './card-component-choice';
import { assertCardApiContractResume, cardApiContractContext, recordSessionApiContract } from './api-contract';
import { assertCardWireframeReady } from './card-wireframe-gate';
import { holdAnswers, requireConfirmedAnswers, waitingAnswers } from './agent-questions';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch, recordSessionPromptWrite, recordSessionStartPackage, recordSessionVersion } from './session-evidence';
import { currentTaskRevision, recordTaskRevisionInLaunch } from './task-revisions';
import type { PromptDelivery, RunSource } from '../shared/session-evidence';
import { assertSafeModelContext } from './sensitive-content';
import { assertNoTeamMemberRun } from './team-workspace';
import type { AgentCardMetadataBridge } from './agent-card-metadata-bridge';
import type { AgentBrowserBridge } from './agent-browser-bridge';
import { removeFolder } from './remove-folder';
import { signInCommand } from './sign-in-command';
import { NO_TEAM_AGENT_ACCESS, teamAgentLaunch, teamCodexArgs, type TeamAgentBridge } from './team-agent-bridge';
import { commandLineSurplus } from './windows-command-line';
import { coordinationForCard, postLocalCoordination, readLocalCoordination, recordTeamCoordinationLaunch } from './team-coordination';

export { DONE_MARKER } from './run-markers';

/** One card start. `prompt` is only what the person adds for this run, an empty one starts without any text. */
export interface CardStart extends CardStartRequest, Pick<StartRequest, 'stage' | 'earlier' | 'handoff' | 'review' | 'rework'> {
  readOnly?: boolean; directCardStart?: boolean; memoryGit?: MemoryGitInspection;
  overrides?: { model: string | null; effort: ColumnEffort | null };
  handoffSource?: string;
  beforeRoundSpawn?: () => void; beforePlanSpawn?: (sessionId: string) => void;
  /**
   * Only for one run of Codex or Claude Code. It keeps its conversation, so that it can go on after a usage limit. With an `id` it goes
   * on there with a short message, or with the whole task again if the card has `changed` since then. With `message` the person wrote
   * `prompt` into it. `moved`: the folder holds a newer version of the project than the conversation knows. `cutOff`: the app was closed during its last run.
   */
  conversation?: { id: string | null; changed?: boolean; message?: true; moved?: boolean; cutOff?: boolean };
}

export { savedCardPlanningContext } from '../shared/card-planning-context';

export { codexPackagedArgs, resolveAgentLauncher, resolveExecutable, type AgentLauncher } from './agent-launcher';

/** Never pass a command through a shell. Timeout and output bounds keep a broken CLI from blocking Electron. */
export function readVersion(launcher: AgentLauncher, timeoutMs = 8_000, env: NodeJS.ProcessEnv = process.env, args = ['--version']): Promise<{ status: 'ready' | 'timeout' | 'error'; version: string | null }> {
  return new Promise((resolveResult) => {
    let settled = false;
    let output = '';
    let child: ReturnType<typeof spawn>;
    const settle = (status: 'ready' | 'timeout' | 'error', version: string | null = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveResult({ status, version });
    };
    try {
      child = spawn(launcher.executable, [...launcher.prefixArgs, ...args], { shell: false, windowsHide: true,
        env: agentProbeEnvironment('custom', env), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      resolveResult({ status: 'error', version: null });
      return;
    }
    const timer = setTimeout(() => { child.kill(); settle('timeout'); }, timeoutMs);
    const collect = (chunk: Buffer) => { if (output.length < 4_096) output += chunk.toString('utf8').slice(0, 4_096 - output.length); };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', () => settle('error'));
    child.on('close', (code) => {
      const firstLine = output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
      settle(code === 0 ? 'ready' : 'error', code === 0 ? firstLine.slice(0, 160) || null : null);
    });
  });
}

async function inspectAgent(kind: AgentPreset['kind'], command: string, env: NodeJS.ProcessEnv, profileId?: string): Promise<AgentDetection> {
  const launcher = resolveAgentLauncher(command, env);
  if (!launcher) return { kind, command, profileId, available: false, version: null, status: 'missing' };
  const login = signInCommand(kind, command, env);
  // Custom programs and renamed executables are only resolved. Running arbitrary user-configured code just to draw this screen would be surprising.
  const binary = kind === 'antigravity' ? 'agy' : kind;
  if (kind === 'custom' || !new RegExp(`^${binary}(?:\\.(?:exe|cmd))?$`, 'i').test(basename(command))) return { kind, command, profileId, available: true, version: null, status: 'found', login };
  // On Windows, agy 1.5.13 can take over 12 seconds to answer --version.
  const result = await readVersion(launcher, kind === 'antigravity' ? 20_000 : 8_000, env);
  return { kind, command, profileId, available: result.status === 'ready', login, ...result };
}

export async function detectAgents(profiles: AgentPreset[] = [], env: NodeJS.ProcessEnv = process.env,
  input?: { profileIds: string[] }): Promise<AgentDetection[]> {
  // Only an explicit version check reaches this path. Preserve the separate
  // rows for standard and saved profiles, but do not probe the same CLI twice.
  const checks = new Map<string, Promise<AgentDetection>>();
  if (input !== undefined && !Array.isArray(input?.profileIds)) throw new Error('Invalid agent selection.');
  return Promise.all(localPrograms(profiles, input).map(async item => {
    const key = JSON.stringify([item.kind, item.command]);
    let check = checks.get(key);
    if (!check) {
      check = inspectAgent(item.kind, item.command, env).catch(() => ({
        ...item, available: false, status: 'error' as const, version: null,
      }));
      checks.set(key, check);
    }
    return { ...await check, ...item };
  }));
}

export function buildAgentArgs(agent: AgentPreset, prompt: string, mode: 'interactive' | 'one-shot', finalMessagePath?: string,
  column?: { model: string | null; effort: ColumnEffort | null }, codexAccess: CodexWorkflowAccessMode = 'workspace', readOnly = false,
  conversation?: CardStart['conversation']): string[] {
  if (readOnly && (mode !== 'one-shot' || !canOnlyRead(agent.kind))) throw new Error('Independent review requires a one-shot run of Codex or Claude Code.');
  if (agent.kind === 'antigravity') return buildAntigravityArgs(agent.args, prompt, mode, column?.model ?? agent.model, column?.effort ?? null);
  const profileArgs = agent.kind === 'codex' && mode === 'one-shot' ? codexWorkflowProfileArgs(agent.args) : [];
  const args = mode === 'one-shot' && agent.kind === 'codex'
    ? [...(readOnly ? ['-a', 'never'] : []), 'exec', '--json', ...(conversation ? [] : ['--ephemeral']), ...(readOnly ? ['--sandbox', 'read-only', '--ignore-user-config', '--ignore-rules', '-c', 'project_doc_max_bytes=0']
      : [codexAccess === 'full' ? '--dangerously-bypass-approvals-and-sandbox' : '--approve-for-me']),
      ...(finalMessagePath ? ['--output-last-message', finalMessagePath] : []),
      ...profileArgs.filter((arg) => !readOnly || arg !== '--ignore-user-config')]
    : mode === 'one-shot' && agent.kind === 'claude' ? claudeStreamArgs(readOnly ? claudeReadsOnly : claudeRunArgs(agent.args)) : [...agent.args];
  const model = column?.model ?? agent.model;
  if (model) {
    if (agent.kind === 'codex' || agent.kind === 'gemini') args.push('-m', model);
    else if (agent.kind === 'claude') args.push('--model', model);
  }
  if (column?.effort) {
    checkAgentLevel(agent.kind, column.effort);
    if (agent.kind === 'claude') args.push('--effort', column.effort);
    else args.push('-c', `model_reasoning_effort=${JSON.stringify(column.effort)}`);
  }
  // codex exec takes its options only in front of this word.
  if (mode === 'one-shot' && agent.kind === 'codex' && conversation?.id) args.push('resume', conversation.id);
  // These CLIs accept a positional or -p prompt in one-shot mode and exit when
  // the turn ends. A custom adapter can place {prompt} in one of its args.
  if (mode === 'one-shot' && agent.kind === 'claude' && conversation?.id) args.push('--resume', conversation.id);
  if (mode === 'one-shot' && (agent.kind === 'claude' || agent.kind === 'gemini') && prompt) args.push('-p', prompt);
  else if (agent.kind === 'codex' && prompt) args.push(prompt);
  // In a terminal Claude Code keeps the task until its setup is done and the folder is trusted.
  else if (agent.kind === 'claude' && prompt) args.push('--', prompt);
  else if (mode === 'one-shot' && agent.kind === 'custom') {
    const index = args.findIndex((arg) => arg.includes('{prompt}'));
    if (index >= 0) args[index] = args[index]!.replace('{prompt}', () => prompt);
  }
  return args;
}

/** An explicit card/workflow agent only inherits column overrides when it is that column's agent. */
export function columnLaunchOverrides(column: Pick<Column, 'agentId' | 'model' | 'effort'>, agent: AgentPreset) {
  return agent.id === column.agentId ? columnSettings(agent.kind, column.model, column.effort) : { model: null, effort: null };
}

/** A step replaces only the explicitly set field; null inherits the column/profile default. */
export function stepLaunchOverrides(
  column: Pick<Column, 'agentId' | 'model' | 'effort'>,
  agent: AgentPreset,
  step?: { model: string | null; effort: ColumnEffort | null },
) {
  const inherited = columnLaunchOverrides(column, agent);
  return { model: step?.model ?? inherited.model, effort: step?.effort ?? inherited.effort };
}

/** What somebody set for this one start comes before the choice of the card and its column. */
export function runLaunchSettings(agent: AgentPreset, saved: { model: string | null; effort: ColumnEffort | null }, input: Pick<CardStartRequest, 'model' | 'effort'>) {
  const own = columnSettings(agent.kind, input.model, input.effort);
  return { model: own.model ?? saved.model, effort: own.effort ?? saved.effort };
}

function refuseSurplus(surplus: number): void {
  if (surplus) throw new Error(`Der Startauftrag ist um ${surplus} Zeichen zu lang. Kürze Beschreibung, eigenen Auftrag, Kriterien oder ausgewähltes Wissen.`);
}

/** A synchronous PTY spawn exception before a process handle exists. */
export class AgentSpawnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentSpawnError';
  }
}

/** The conversation already holds the task and everything done so far. Rights, model and level stay those of the conversation. */
const CONTINUE_MESSAGE = 'The usage limit has reset. Continue where you left off, in the language of this conversation.';
const CHANGED_TASK = 'The task has changed since your last turn. Keep what still fits. This is the current task:\n\n';

/** Codex joins keys that arrive within 120 ms. The rest is reserve for a busy computer. */
const SUBMIT_PAUSE = 250;

/** The text left on the input line after these keys. Null when they say nothing about it. */
function typedText(data: string): string | null {
  const keys = data
    // Line breaks inside a paste are part of the text.
    .replace(/\u001b\[200~([\s\S]*?)\u001b\[201~/g, (_, text: string) => text.replace(/[\r\n]/g, ' '))
    // Focus, cursor and colour reports come from the terminal itself. Arrows and shortcuts add no text.
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|[\]P_^X][^\u0007\u001b]*(?:\u0007|\u001b\\)|O[ -~]|[ -~])/g, '');
  const sent = Math.max(keys.lastIndexOf('\r'), keys.lastIndexOf('\u0003'), keys.lastIndexOf('\u0015'));
  const text = keys.slice(sent + 1).replace(/[\u0000-\u001f\u007f]/g, '');
  return text || (sent >= 0 ? '' : null);
}

/** A single explicit user-triggered agent run. No shell string or implicit restart. */
export class SessionRunner {
  private readonly processes = new Map<string, AgentProcess>();
  /** Runs whose stream of events this app reads, and when the last of them came. */
  private readonly streams = new Map<string, { at: number; decoder: ClaudeJsonlOutput | CodexJsonlOutput }>();
  private readonly sourceChecks = new Map<string, ReturnType<typeof setInterval>>();
  private readonly pendingFirstTurn = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly unsentInput = new Set<string>();
  private readonly submissions = new Map<string, string[]>();
  /** Structured CLI failures, available only to observers of the closing session. */
  private readonly limits = new Map<string, CodexUsageLimit>();
  private readonly finalMessageFiles = new Map<string, { directory: string; path: string }>();
  private readonly stopAwaitingExit = new Set<string>();
  private readonly pendingGitCaptures = new Map<string, number>();
  private readonly pendingCaptureForSession = new Map<string, string>();
  private readonly sessionCheckoutKeys = new Map<string, string>();
  /** What a run got for something that was missing, and what it says is still missing. */
  private readonly material = new Map<string, { found: FoundNeed[]; built: BuiltNeed[] }>();
  /** Runs that were asked for rules, with the text of the person that began them. */
  private readonly corrected = new Map<string, string>();
  /** Where a run describes the 3D models that it builds. */
  private readonly modelsIn = new Map<string, string>();
  private disposed = false;
  constructor(
    private readonly store: StudioStore,
    private readonly emit: (event: SessionEvent) => void,
    private readonly onFinished: (session: Session, finalMessage: string | null) => void | Promise<void>,
    private readonly metadataBridge?: AgentCardMetadataBridge | null,
    private readonly browserBridge?: AgentBrowserBridge | null,
    private readonly recordGitResult: typeof recordSessionGitResult = recordSessionGitResult,
    private readonly teamBridge?: TeamAgentBridge | null,
    private readonly proofs?: DesignProofCollector,
    /** After the process and its Git capture have ended, also for a requested stop. */
    private readonly onReleased?: (sessionId: string) => void,
    private readonly studioBridge?: RobloxStudioBridge | null,
    /** The project uses skills this device has not loaded yet. The next start has them. */
    private readonly loadSkills?: (projectId: string) => void,
    /** A run brought 3D models into Create. */
    private readonly onModels?: () => void,
  ) {}

  private checkoutKey(path: string): string {
    let canonical: string;
    try { canonical = realpathSync.native(path); }
    catch { canonical = resolve(path); }
    // A project may point to a subdirectory of the same Git checkout. The
    // nearest .git marker identifies a linked worktree too, without launching
    // another Git process in the exit/stop callback.
    let directory = canonical;
    while (true) {
      if (existsSync(join(directory, '.git'))) {
        canonical = directory;
        break;
      }
      const parent = dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
  }

  private assertCheckoutCaptureComplete(key: string): void {
    if (this.pendingGitCaptures.has(key))
      throw new Error('Die Git-Ergebnisaufnahme für diesen Checkout läuft noch. Bitte danach erneut starten.');
  }

  private beginCheckoutCapture(key: string): string {
    this.pendingGitCaptures.set(key, (this.pendingGitCaptures.get(key) ?? 0) + 1);
    return key;
  }

  private endCheckoutCapture(key: string): void {
    const remaining = (this.pendingGitCaptures.get(key) ?? 1) - 1;
    if (remaining > 0) this.pendingGitCaptures.set(key, remaining);
    else this.pendingGitCaptures.delete(key);
  }

  /** Exactly the text a start would hand over now. Reads only, nothing is created or reserved. */
  previewStart(input: CardStart): StartPackagePreview {
    const card = this.store.card(input.cardId);
    const agentId = input.agentId ?? this.store.column(card.columnId).agentId;
    if (!agentId) throw new Error('Choose an agent for this card or column');
    const onlyReads = !input.readOnly && phaseRules(this.store, card.columnId).access === 'read-only';
    // Asked for the same start again, something other than the text has changed.
    const asked = JSON.stringify(input);
    if (asked === this.lastPreview) this.recent.clear();
    this.lastPreview = asked;
    const { text, characters, parts, left, surplus, missingCode, points } = this.compose(input, card, this.store.agent(agentId), onlyReads, true);
    return { text, characters, parts, left, surplus, missingCode, attachments: this.store.cardAttachments(card.id).length, ...(points && !points.length && { settles: true as const }) };
  }

  /** Reuse open findings while someone types. A merge or an edit in another folder can change predecessor code at any time. */
  private readonly recent = new Map<string, { key: string; at: number; value: unknown }>();
  private lastPreview = '';
  private lately<T>(name: string, key: unknown[], seconds: number, read: () => T): T {
    const last = this.recent.get(name), now = JSON.stringify(key);
    if (last?.key === now && Date.now() - last.at <= seconds * 1_000) return last.value as T;
    const value = read();
    this.recent.set(name, { key: now, at: Date.now(), value });
    return value;
  }
  private readonly recentReads = {
    preview: true,
    findings: ((store, request) => this.lately('findings', [request.cardId, request.checkout,
      store.db.prepare(`SELECT (SELECT count(*) || max(created_at) FROM review_comments WHERE card_id = @id)
        || '/' || (SELECT max(rowid) FROM card_qa_reports WHERE card_id = @id) || '/' || (SELECT max(started_at) FROM sessions WHERE card_id = @id)`).pluck().get({ id: request.cardId })],
    15, () => openFindings(store, request))) as typeof openFindings,
  };

  /** The one place that decides what an agent receives. Every start and its preview come through here. */
  private compose(input: CardStart, card: Card, agent: AgentPreset, onlyReads: boolean, preview = false) {
    // Automatic column entry can also open a terminal. Only an explicit interactive start may use the profile's conversation.
    if (agent.kind === 'claude' && !(input.directCardStart === true && input.mode === 'interactive')) assertClaudeCardProfile(agent.args);
    const project = this.store.project(card.projectId);
    const ownTask = input.prompt?.trim() ?? '';
    const hasText = input.prompt === undefined || Boolean(ownTask);
    const withoutHelpers = input.readOnly || onlyReads;
    const rights = claudeCommands(this.store.db, card.projectId);
    const commands = input.mode === 'one-shot' && !withoutHelpers && runRights(agent, rights.allowed).type === 'commands' ? rights : null;
    const filesOnly = input.mode === 'one-shot' && !withoutHelpers && lacksCommands(this.store.db, card.projectId, agent);
    const passesText = agent.kind !== 'custom' || (input.mode === 'one-shot' && agent.args.some((arg) => arg.includes('{prompt}')));
    if (input.memory !== undefined && (!hasText || input.readOnly || input.directCardStart !== true || !passesText))
      throw new Error('Memory braucht einen direkten Kartenstart mit unterstützter Auftragsübergabe.');
    const memory = input.memory === undefined ? null : resolveCardMemory(this.store,
      { projectId: card.projectId, cardId: card.id, agentId: agent.id, prompt: input.prompt, useWorktree: input.useWorktree }, input.memory, input.memoryGit);
    const guide = hasText ? launchDesign(this.store, card.projectId) : null;
    const designContext = guide?.text ?? '';
    const canAttachPicture = !!(guide?.pictures && this.proofs && !withoutHelpers && !input.previewApproval);
    const wireframeContext = input.readOnly ? '' : approvedCardWireframeContext(this.store, { projectId: card.projectId, cardId: card.id });
    const componentContext = input.readOnly ? '' : cardComponentChoiceContext(this.store, card.id, project.path);
    const apiContractContext = input.readOnly ? '' : cardApiContractContext(this.store, card.id);
    if (input.readOnly !== undefined && typeof input.readOnly !== 'boolean') throw new Error('Invalid review mode.');
    const shared = coordinationForCard(this.store, card.id);
    if (shared && !input.readOnly && (!this.teamBridge?.available || !hasText || !passesText))
      throw new Error('Team-Memory braucht einen verfügbaren Teamzugang und einen Agenten mit Auftragsübergabe.');
    if (onlyReads && ((shared && agent.kind !== 'codex') || input.previewApproval !== undefined)) throw new Error('Diese Spalte erlaubt nur Lesen. Dieser Start braucht mehr Rechte.');
    const sharedLaunch = shared && teamAgentLaunch(shared, card.id, input.readOnly, agent.kind === 'codex');
    const directTask = input.directCardStart === true && !input.readOnly && hasText;
    const metadataInstructions = withoutHelpers ? '' : this.metadataBridge?.instructions(card.projectId, directTask ? agent : undefined, !leavesFinalMessage(agent.kind, input.mode)) ?? '';
    if (input.previewApproval !== undefined && (!directTask || shared || input.useWorktree !== true || !this.browserBridge))
      throw new Error('Offline preview requires a direct local card run.');
    const browserInstructions = input.previewApproval !== undefined
      ? this.browserBridge!.requirePreview(card.id, agent.id, input.previewApproval)
      : withoutHelpers ? '' : this.browserBridge?.instructions(card.projectId) ?? '';
    const studio = input.mode === 'one-shot' && !withoutHelpers && usesStudio(this.store, card.id, agent) ? studioPlace(this.store.db, card.projectId) : null;
    checkStudioTarget(input.expectedStudioKey, studio);
    const context = { reports: [] as string[], memory, shared, sharedLaunch, directTask, designContext, componentContext, commands, filesOnly, studio };
    if (!hasText) {
      // An empty task opens the program without a word. Its card still must not name credentials.
      assertSafeModelContext([{ field: 'Kartentitel', text: card.title }, { field: 'Kartenbeschreibung', text: card.description }]);
      return { ...context, pictures: null, fileSources: [], text: '', characters: 0, surplus: 0, parts: [], left: [], missingCode: [], drafts: [], points: null, material: null, models: false };
    }
    const proofInstructions = canAttachPicture && browserInstructions
      ? '\nFor a real screenshot of a visible change, use the approved browser GET with &proof=1 on the final route. The last capture is saved locally with this card.' : '';
    const roleContext = input.readOnly || input.previewApproval ? ''
      : cardRoleContext(this.store, { projectId: card.projectId }, agent.id, card.id, directTask);
    const tree = input.useWorktree === true ? this.store.cardWorktree(card.id) : null;
    const parts = cardStartParts(this.store, { cardId: card.id, ownTask,
      checkout: { path: tree?.path ?? project.path, ownFolder: Boolean(tree), ...(input.useWorktree === true && !tree && { creates: true }) },
      inGame: studio !== null, stage: input.stage, earlier: input.earlier, handoff: input.handoff, review: input.review, rework: input.rework, coordinated: Boolean(shared),
      answered: input.memory?.sources.map((source) => source.id) }, preview ? this.recentReads : {});
    const add = (id: StartPartId, text: string | undefined, field?: string, count?: number) => {
      if (text?.trim()) parts.push({ id, text: text.trim(), ...(field && { check: [{ field, text }] }), ...(count !== undefined && { count }) });
    };
    add('role', roleContext);
    const skills = input.readOnly || input.previewApproval ? null : startSkills(this.store, { projectId: card.projectId }, agent, !preview);
    if (skills?.part) parts.push(skills.part);
    const pictures = input.readOnly || input.previewApproval ? null : startPictures(this.store, { cardId: card.id }, agent.kind);
    if (pictures?.part) parts.push(pictures.part);
    const creations = input.readOnly || input.previewApproval ? null : startCardCreations(this.store, card, agent.kind, { look: preview, report: onlyReads ? null : leavesFinalMessage(agent.kind, input.mode) ? 'message' : metadataInstructions ? 'tool' : null });
    if (creations?.part) parts.push(creations.part);
    const blocks = input.readOnly || input.previewApproval ? null : startBlocks(this.store, { cardId: card.id }, agent.kind, { write: !preview, task: ownTask, inGame: studio !== null });
    if (blocks?.part) parts.push(blocks.part);
    if (skills?.absent) this.loadSkills?.(card.projectId);
    add('design', designContext);
    if (!passesText && input.mode === 'one-shot' && parts.some(part => part.id === 'rules' || part.id === 'design'))
      throw new Error('Dieses Profil kann die Pflichtregeln nicht übernehmen. Wähle einen Agenten mit Auftragsübergabe.');
    add('style', styleContext(this.store, card.projectId, card.id));
    add('wireframe', wireframeContext, 'freigegebener Wireframe');
    add('api-contract', apiContractContext, 'API contract');
    add('components', componentContext, 'component references');
    add('memory', memory?.text, undefined, memory?.receipt.length);
    add('team', sharedLaunch?.text);
    // Cards of a team agreement already pass their notes on through it.
    const way = shared || input.readOnly ? null : leavesFinalMessage(agent.kind, input.mode) ? 'message' : metadataInstructions ? 'tool' : null;
    // Points of its own make no sense for a mere message, a design preview or a run that only reads.
    const asked = way && !input.previewApproval && !onlyReads ? askedPoints(this.store, card.id) : [], points = asked.length || way && !input.previewApproval && !onlyReads && !input.earlier ? asked : null;
    const request = way ? [points && proofRequest(points, {
      tool: way === 'tool', studio: studio !== null, pictures: canAttachPicture,
      commands: input.mode === 'one-shot' && !filesOnly && (agent.kind === 'codex' || agent.kind === 'claude'),
    }), handoffRequests[way]].filter(Boolean).join('\n\n') : '';
    // Only a run that begins with a correction, and only the words of the person themselves. Points of a review are not theirs.
    const corrects = way && !input.stage && !input.review && !input.rework && (!input.conversation || input.conversation.message) && !onlyReads && !input.previewApproval && startCorrects(this.store, card.id, { own: Boolean(ownTask) && input.directCardStart === true, parts });
    if (corrects) add('corrections', ruleRequests[way]);
    const tools: StartPart = { id: 'tools', text: (metadataInstructions + browserInstructions + proofInstructions + (onlyReads ? `\n\n${readOnlyNote}` : commands ? `\n\n${commands.shared ? SHARED_COMMANDS_NOTE : COMMANDS_NOTE}${sharedFoldersNote(input.useWorktree === true ? sharedFolders(this.store, card.id, project.path) : [])}` : '') + (studio ? `\n\n${studioNote(studio.name)}` : '')
      + (request && `\n\n${request}`)).trim() };
    // A hint for new 3D files is worth less than anything else in the text.
    const words = [card.title, card.description, ownTask, input.stage?.instruction].join('\n');
    // In Roblox Studio the agent has a tool for its models.
    const root = tree?.path ?? project.path, models = onlyReads || studio || !mayOpenCardModels(root) ? '' : cardModelsNote(cardModelsWay(creations?.models, root), words);
    const hint = (input.readOnly || input.previewApproval ? '' : resultModelHint(words)) + (models && `\n${models}`);
    // The hint belongs to the words of this one start.
    const drafts = [...parts, tools];
    if (tools.text || hint) parts.push(hint ? { ...tools, text: (tools.text + hint).trim(), shorter: () => tools } : tools);
    return { ...context, pictures, fileSources: [skills, creations, blocks, pictures], ...composeStart(parts, input.leaveOut, input.expectedRules, context.reports), drafts, points, material: creations?.part && !onlyReads ? creations.built : null, models: Boolean(models) };
  }

  /** Resolve the actual profile without starting its command. The real start
   * checks the executable again since it can disappear after this read. */
  checkAgentProgram(agentId: string): void {
    const agent = this.store.agent(agentId);
    if (!agent.enabled || !resolveAgentLauncher(agent.command)) {
      throw new Error(agentProgramMessage(agent.name, agent.enabled));
    }
  }

  checkWorktreeBase(projectId: string): void {
    requireWorktreeRepository(this.store.project(projectId).path);
  }

  start(input: CardStart): Session {
    const card = this.store.card(input.cardId);
    if (!input.beforeRoundSpawn) assertNoWorkflowRound(this.store.db, card.projectId);
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    assertNoTeamMemberRun(this.store.db, card.id);
    assertCardWireframeReady(this.store, card.id);
    const project = this.store.project(card.projectId);
    const column = this.store.column(card.columnId);
    const agentId = input.agentId ?? column.agentId;
    if (!agentId) throw new Error('Choose an agent for this card or column');
    const agent = this.store.agent(agentId);
    if (!agent.enabled) throw new Error(`${agent.name} is disabled`);
    checkCodexReserve(agent.kind);
    if (input.readOnly && (!canOnlyRead(agent.kind) || input.mode !== 'one-shot' || input.useWorktree !== true || !input.review))
      throw new Error('Independent review requires an explicit one-shot prompt for Codex or Claude Code in a card worktree.');
    // The independent review has its own, equally narrow rights.
    const onlyReads = !input.readOnly && phaseRules(this.store, column.id).access === 'read-only';
    if (onlyReads) readOnlyAgent(agent);
    const withoutHelpers = input.readOnly || onlyReads;
    // A workflow step with its own agent decides for itself. Any other start uses what this card or its column says.
    const launchOverrides = input.overrides ? stepLaunchOverrides(column, agent, input.overrides)
      : runLaunchSettings(agent, launchSettings(this.store, card.id, agent), input);
    if (this.store.latestSession(card.id)?.state === 'running') throw new Error('An agent is already running for this card');
    if (queueKeepsAlone(this.store, project.id)) {
      throw new Error('Es arbeitet schon ein Agent, und die Automatik lässt immer nur einen laufen. Warte, bis er fertig ist, oder pausiere die Automatik.');
    }
    requireExitedTerminal(this.store.db, project.id, input.useWorktree === true ? card.id : null);
    if (input.useWorktree === true && this.store.activeCommandTerminalForCard(card.id)) throw new Error('Im Karten-Worktree läuft noch ein Befehlsterminal. Zuerst stoppen.');
    if (input.useWorktree !== true && cardWorkspace(this.store.db, card.id)?.team) throw new Error(TEAM_BASE_OWN_FOLDER);
    const launcher = resolveAgentLauncher(agent.command);
    if (!launcher) throw new Error(`Agent executable or supported Node shim not found: ${agent.command}`);
    if (input.conversation && (!['codex', 'claude'].includes(agent.kind) || input.mode !== 'one-shot' || input.readOnly)) throw new Error('Only a one-shot run of Codex or Claude Code keeps its conversation.');
    const start = this.compose(input, card, agent, onlyReads);
    const { memory, shared, sharedLaunch, directTask, designContext, componentContext, commands, filesOnly, studio } = start;
    if (studio && !shared && !input.useWorktree) checkStudioRepository(project.path, agent);
    const references = memory?.receipt.filter(source => source.kind === 'reference').map(source => source.id) ?? [];
    const assertCurrent = () => {
      assertSkillAccess(readable, start.fileSources.find(source => source?.part?.id === 'skills'));
      if (parts.some(part => part.id === 'pictures')) start.pictures?.assertCurrent?.();
      if (!start.text) return;
      if (references.length && input.memory) resolveCardMemory(this.store,
        { projectId: card.projectId, cardId: card.id, agentId: agent.id, prompt: input.prompt, useWorktree: input.useWorktree }, input.memory, input.memoryGit);
      if (projectRulePart(this.store, card.projectId)?.text !== start.drafts.find(part => part.id === 'rules')?.text ||
        approvedDesignContext(this.store, card.projectId) !== designContext)
        throw new Error('Die Regeln haben sich seit der Vorschau geändert. Prüfe den Auftrag erneut.');
    };
    // Claude Code saves every conversation. Remembered here, the person can go on writing on the card.
    const conversation = input.conversation ?? (agent.kind === 'claude' && input.mode === 'one-shot' && !shared && !input.readOnly && keepsClaudeConversation(agent.args) ? { id: null } : undefined);
    const known = input.conversation?.id, written = known && input.conversation!.message
      ? conversationMessage(this.store, { cardId: card.id, conversation: known, message: input.prompt?.trim() ?? '', moved: input.conversation!.moved, cutOff: input.conversation!.cutOff, drafts: start.drafts }) : null;
    const goesOn = Boolean(known) && !input.conversation!.changed && !input.conversation!.message;
    if (known && !input.conversation!.message) assertConversationRules(this.store, card.id, { threadId: known }, start.drafts);
    const { characters, parts, left, surplus } = goesOn ? { characters: 0, parts: [], left: [], surplus: 0 } : written ?? start;
    refuseSurplus(surplus);
    const resumingTask = !input.review && (input.stage || input.earlier || known);
    if (resumingTask) requireConfirmedAnswers(this.store.db, card.id);
    const pendingQuestions = start.drafts.find(part => part.id === 'answers')?.pendingQuestions ?? [];
    // A resumed workflow must not spend its next turn without the answer it waited for.
    if (resumingTask && pendingQuestions.length > (parts.find(part => part.id === 'answers')?.count ?? 0)) {
      const reason = left.find(part => part.id === 'answers')?.reason;
      holdAnswers(this.store.db, card.id, pendingQuestions, goesOn ? 'resume' : reason === 'sensitive' ? 'sensitive' : 'size');
    }
    const readable = agent.kind === 'claude' && known && (goesOn || written)
      ? conversationFileParts(this.store, card.id, agent.id, known, start, parts, left) : parts;
    const reports = goesOn ? [] : written?.reports ?? start.reports;
    if (input.handoffSource && parts.some(part => part.id === 'handoff')) reports.push(input.handoffSource);
    const prompt = goesOn ? CONTINUE_MESSAGE : written?.text ?? (known ? CHANGED_TASK + start.text : start.text);
    const taskRevision = prompt && !goesOn && (!written || parts.some((part) => part.id === 'title' || part.id === 'description')) && !input.readOnly && !left.some((part) => part.id === 'description') ? currentTaskRevision(this.store, card.id) : null;
    const preflight = cardRunGate(this.store, card.id, input.useWorktree === true ? undefined : null, studio !== null);
    if (!preflight.canStart) throw new Error(preflight.blockers[0]!);
    if (input.useWorktree === true && preflight.running.some((row) => !row.worktreePath)) {
      throw new Error('Parallele Kartenläufe brauchen für jede laufende Karte einen eigenen Git-Worktree.');
    }
    const worktree = input.useWorktree === true ? ensureCardWorktree(this.store, card.id) : null;
    const checkoutKey = this.checkoutKey(worktree?.path ?? project.path);
    this.assertCheckoutCaptureComplete(checkoutKey);
    if (worktree && componentContext) cardComponentChoiceContext(this.store, card.id, worktree.cwd);
    const runGit = captureRunGit(worktree?.path ?? project.path, worktree ? 'card-worktree' : 'project');
    if (memory?.target) assertMemoryCheckout(memory.target, worktree?.cwd ?? project.path, runGit.head);
    const cwd = worktree?.cwd ?? project.path;
    const oneShot = input.mode === 'one-shot';
    const codexNarrow = onlyReads && agent.kind === 'codex' ? codexWithoutHelpers(launcher, oneShot ? null : agent.args, cwd) : [];
    const studioOff = agent.kind === 'codex' && !studio && !withoutHelpers && !(oneShot && agent.args.includes('--ignore-user-config'))
      ? codexWithoutPersonalStudio(launcher, oneShot ? [] : agent.args, cwd) : [];
    // Interactive profiles may include their own -c switches. The per-run choice must follow them.
    const scopedAgent = !oneShot && studioOff.length ? { ...agent, args: [...agent.args, ...studioOff] } : agent;
    const row = reserveCardSession(this.store, { cardId: card.id, agentId, worktreePath: worktree?.path,
      codexEphemeral: input.mode === 'one-shot' && (agent.kind === 'codex' || Boolean(conversation) || input.readOnly === true), studio: studio !== null });
    let finalFile: { directory: string; path: string } | null = null;
    try {
      if (prompt) {
        recordSessionApiContract(this.store, card.id, row.id);
        recordSessionComponentChoices(this.store, card.id, row.id);
      }
      recordTeamCoordinationLaunch(this.store, card.id, row.id, shared, input.readOnly === true);
      if (input.mode === 'one-shot' && agent.kind === 'codex') {
        const directory = mkdtempSync(join(tmpdir(), 'jarvis-studio-final-'));
        finalFile = { directory, path: join(directory, 'last-message.txt') };
      }
    } catch (error) {
      recordUnstartedSession(this.store, row.id);
      throw error;
    }
    if (finalFile) this.finalMessageFiles.set(row.id, finalFile);
    if (start.material) this.material.set(row.id, { found: [], built: parts.some(({ id }) => id === 'creations') ? start.material : [] });
    if (start.drafts.some(({ id }) => id === 'corrections')) this.listenForRules(row.id, input.prompt ?? '');
    let args: string[];
    let metadataEnv: Record<string, string> = {};
    let browserEnv: Record<string, string> = {};
    let teamEnv = NO_TEAM_AGENT_ACCESS;
    let studioEnv = NO_STUDIO_ACCESS;
    try {
      if (shared && this.teamBridge && !input.readOnly) {
        const link = this.store.db.prepare('SELECT workspace_id AS workspaceId FROM team_projects WHERE project_id = ?')
          .get(card.projectId) as { workspaceId: string } | undefined;
        if (!link) throw new Error('Das Teamprojekt ist nicht mehr verfügbar.');
        const scope = { workspaceId: link.workspaceId, projectId: card.projectId, cardId: card.id,
          runId: row.id, groupId: shared.id, revision: shared.revision };
        teamEnv = this.teamBridge.authorize({ runId: row.id, cardId: card.id, group: shared,
          initialRead: sharedLaunch?.initialRead,
          read: async () => readLocalCoordination(this.store, scope),
          post: async (message) => postLocalCoordination(this.store, { ...scope, ...message }) });
      }
      if (studio) {
        if (!this.studioBridge) throw new Error('Die Verbindung zu Roblox Studio ist nicht verfügbar. Starte Branchloom neu.');
        studioEnv = this.studioBridge.begin({ id: row.id, projectId: project.id, title: card.title, cardId: card.id });
      }
      metadataEnv = withoutHelpers ? {} : this.metadataBridge?.environment(row.id, directTask) ?? {};
      browserEnv = withoutHelpers ? {} : this.browserBridge?.environment(row.id, input.previewApproval) ?? {};
      const codexAccess = input.mode === 'one-shot' && agent.kind === 'codex'
        ? projectCodexWorkflowAccess(this.store, project.id).mode : 'workspace';
      args = [...launcher.prefixArgs, ...codexPackagedArgs(launcher, agent), ...codexNarrow, ...(oneShot ? studioOff : []),
        ...includedFileArgs(readable, ...start.fileSources),
        ...(studio && agent.kind === 'codex' ? studioCodexArgs(studioEnv) : []),
        ...(teamEnv.BRANCHLOOM_TEAM_URL && agent.kind === 'codex' ? teamCodexArgs(teamEnv) : []),
        ...(onlyReads && !finalFile
          ? buildAgentArgs(readOnlyAgent(agent), prompt, input.mode ?? 'interactive', undefined, launchOverrides, undefined, false, conversation)
          : buildAgentArgs(commands ? commandAgent(agent, commands, this.store.worktreeBase, { studio: studio !== null, links: worktree ? sharedFolders(this.store, card.id, project.path) : [] })
            : studio ? studioCodexProfile(agent) : scopedAgent, input.readOnly ? '' : prompt, input.mode ?? 'interactive', finalFile?.path, launchOverrides, codexAccess, withoutHelpers, conversation)),
        // The evidence of a review can be longer than a command line. Both programs then read the order from standard input.
        ...(input.readOnly ? [agent.kind === 'claude' ? '-p' : '-'] : [])];
      // A terminal on Windows would only end with the number 206.
      refuseSurplus(commandLineSurplus(launcher.executable, args));
    } catch (error) {
      this.metadataBridge?.revoke(row.id);
      this.browserBridge?.revoke(row.id);
      this.teamBridge?.revoke(row.id);
      void this.studioBridge?.finish(row.id);
      this.readAndClearFinalMessage(row.id);
      recordUnstartedSession(this.store, row.id);
      throw error;
    }
    let child: AgentProcess;
    let attempted = false;
    let proofPath = '';
    if (designContext && !withoutHelpers) {
      try { proofPath = this.proofs?.open(row) ?? ''; }
      catch { this.store.appendOutput(row.id, '\n[Screenshot-Ablage nicht verfügbar.]\n'); }
    }
    try {
      const baseEnv = cardAgentEnvironment(agent.kind);
      const options = {
        cwd: worktree?.cwd ?? project.path,
        env: { ...baseEnv, BRANCHLOOM_DESIGN_SCREENSHOT: proofPath, BRANCHLOOM_CARD_METADATA_URL: '', BRANCHLOOM_CARD_METADATA_TOKEN: '',
          BRANCHLOOM_AGENT_QUESTION_URL: '', BRANCHLOOM_AGENT_QUESTION_TOKEN: '', BRANCHLOOM_AGENT_BROWSER_URL: '', BRANCHLOOM_AGENT_BROWSER_TOKEN: '',
          ...metadataEnv, ...browserEnv, ...teamEnv, ...studioEnv, ...(commands && withoutPush(baseEnv, worktree?.cwd ?? project.path)), TERM: 'xterm-256color' },
        cols: 100, rows: 30,
        name: 'xterm-256color',
      };
      // Worktree preparation can outlast the explicitly authorized window.
      input.beforeRoundSpawn?.();
      input.beforePlanSpawn?.(row.id);
      this.store.db.transaction(() => {
        assertCurrent();
        bindRunSources(this.store.db, row.id, card.id, known ?? null, references, reports);
        bindDecisionSources(this.store, row.id, known ?? null, parts.some(part => part.id === 'decisions')
          ? start.drafts.find(part => part.id === 'decisions')?.decisions ?? [] : [], written?.refreshedDecisions,
          { parts, left, styleWithdrawn: written?.styleWithdrawn });
      }).immediate();
      if (start.models && beginCardModels(this.store, { projectId: row.projectId }, options.cwd, row.cardId)) this.modelsIn.set(row.id, options.cwd);
      attempted = true;
      child = leavesFinalMessage(agent.kind, input.mode)
        ? new CodexPipeProcess(launcher.executable, args, input.readOnly ? { ...options, stdin: prompt } : options)
        : spawnPty(launcher.executable, args, options);
    } catch (error) {
      this.metadataBridge?.revoke(row.id);
      this.browserBridge?.revoke(row.id);
      this.teamBridge?.revoke(row.id);
      void this.studioBridge?.finish(row.id);
      this.readAndClearFinalMessage(row.id);
      this.takeModels(row, false);
      this.proofs?.finish(row.id, false);
      const failed = !attempted || rejectedBeforeLaunch(error)
        ? recordUnstartedSession(this.store, row.id) : this.store.finishSession(row.id, 'failed', null);
      this.emit({ sessionId: row.id, cardId: row.cardId, type: 'state', data: String(error), state: failed.state });
      // Only this synchronous spawn path proves that no PTY was returned.
      // Missing CLIs, nonzero exits and uncertain outcomes never enter retry.
      throw new AgentSpawnError(error instanceof Error ? error.message : String(error));
    }
    this.attachProcess(row, child, { executable: launcher.executable, cwd: worktree?.cwd ?? project.path },
      leavesFinalMessage(agent.kind, input.mode) ? agent.kind === 'codex' ? 'codex-json' : streamsClaude(args) ? 'claude-json' : 'answer' : 'terminal',
      { kept: Boolean(conversation), commands: Boolean(commands), round: Boolean(input.beforeRoundSpawn) });
    if (filesOnly) this.noteSetup(row.projectId, null, true);
    this.sessionCheckoutKeys.set(row.id, checkoutKey);
    const mode = input.mode ?? 'interactive';
    const savedOnly = input.prompt === undefined && !input.stage && !input.earlier && !input.handoff && !input.review;
    const has = (...ids: StartPartId[]) => parts.some((part) => ids.includes(part.id));
    const sources: RunSource[] = !prompt ? []
      : goesOn ? [agent.kind === 'claude' ? 'claude-resume-id' : 'codex-resume-id'] : written ? ['claude-resume-id', 'manual-prompt'] : [savedOnly ? 'card-text' : 'manual-prompt'];
    if (has('area', 'next-step')) sources.push('saved-card-plan');
    if (taskRevision) sources.push('task-revision');
    if (has('wireframe')) sources.push('approved-wireframe');
    if (has('whiteboard')) sources.push('linked-whiteboard');
    if (has('design')) sources.push('approved-design');
    if (has('api-contract')) sources.push('api-contract');
    if (has('components')) sources.push('component-reference');
    if (memory) sources.push('card-memory');
    if (sharedLaunch) sources.push('team-coordination');
    const promptDelivery: PromptDelivery = !prompt ? 'none' : child instanceof CodexPipeProcess && child.pid < 1 ? 'unknown'
      : ['codex', 'antigravity', 'claude'].includes(agent.kind) || (mode === 'one-shot' && agent.kind === 'gemini')
      || (mode === 'one-shot' && agent.kind === 'custom' && agent.args.some((arg) => arg.includes('{prompt}')))
      ? 'argv' : mode === 'interactive' ? 'pty-delayed' : 'unknown';
    if (taskRevision && promptDelivery === 'argv') {
      try { recordTaskRevisionInLaunch(this.store, { revisionId: taskRevision.id, cardId: card.id, sessionId: row.id }); }
      catch { this.store.appendOutput(row.id, '\n[Task revision launch evidence could not be saved; delivery is unverified.]\n'); }
    }
    try {
      recordSessionLaunch(this.store, { sessionId: row.id, agentName: agent.name, agentKind: agent.kind, mode,
        configuredModel: launchOverrides.model ?? agent.model, configuredEffort: launchOverrides.effort,
        profileArgumentCount: agent.args.length, sources, ...(memory ? { memory: memory.receipt } : {}), promptDelivery, git: runGit });
      if (prompt && !goesOn) {
        recordSessionStartPackage(this.store, row.id, { characters, parts, left }, pendingQuestions);
        if (conversation) recordTold(this.store, row.id, card.id, start.drafts, readable, left);
      }
      if (withoutHelpers) rememberReader(this.store, row.id);
      else if (prompt && start.points && !left.some(part => part.id === 'tools')) rememberAsked(this.store, row.id, start.points, goesOn || !written && !input.earlier);
      if (input.directCardStart === true && mode === 'one-shot' && agent.kind === 'codex' && !input.readOnly) {
        try { reserveDirectAutoReview(this.store, row.id); }
        catch { /* An optional route can fail closed without losing the real CLI launch. */ }
      }
      this.checkVersion(row.id, agent, launcher);
    } catch { this.store.appendOutput(row.id, '\n[Startbeleg konnte nicht gespeichert werden.]\n'); }
    if (promptDelivery === 'pty-delayed') {
      // The CLI may show a login/trust prompt. Delay only the initial turn;
      // users can inspect the terminal and send it manually if it did not land.
      this.pendingFirstTurn.set(row.id, setTimeout(() => {
        try {
          if (this.processes.has(row.id)) {
            try { assertCurrent(); }
            catch {
              this.store.appendOutput(row.id, '\n[Auftrag oder Freigabe geändert. Stopp angefordert.]\n');
              this.stop(row.id);
              return;
            }
            if (runSourceLost(this.store.db, row.id, false)) { this.stop(row.id); return; }
            this.submit(row.id, child, prompt);
            recordSessionPromptWrite(this.store, row.id);
            if (taskRevision) {
              try { recordTaskRevisionInLaunch(this.store, { revisionId: taskRevision.id, cardId: card.id, sessionId: row.id }); }
              catch { this.store.appendOutput(row.id, '\n[Task revision PTY evidence could not be saved; delivery is unverified.]\n'); }
            }
          }
        } catch { this.store.appendOutput(row.id, '\n[Verzögerte PTY-Eingabe konnte nicht belegt werden.]\n'); }
        finally { this.pendingFirstTurn.delete(row.id); }
      }, 1_500));
    }
    return row;
  }

  /** Resume a CLI-confirmed conversation ID, or open the cwd-scoped picker. Never replay the old prompt.
   * `continueTurn`: the last turn ended at the usage limit, so a short message asks the agent to go on. */
  resumeCodex(input: { sessionId: string; picker?: boolean; continueTurn?: boolean }): Session {
    const previous = this.store.session(input.sessionId);
    assertNoWorkflowRound(this.store.db, previous.projectId);
    if (previous.state === 'running') throw new Error('Laufende Sitzung kann nicht erneut geöffnet werden.');
    if (previous.codexEphemeral) throw new Error('Dieser Einzellauf lässt sich nicht als Gespräch öffnen. Starte für die Karte einen neuen Lauf.');
    const card = this.store.card(previous.cardId);
    if (coordinationForCard(this.store, card.id)) throw new Error('Für die aktuelle Team-Absprache bitte einen neuen Kartenlauf starten.');
    assertNoTeamMemberRun(this.store.db, card.id);
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    const project = this.store.project(card.projectId);
    const agent = this.store.agent(previous.agentId);
    checkCodexReserve(agent.kind);
    if (agent.kind !== 'codex' || !agent.enabled) throw new Error('Fortsetzen wird derzeit nur für einen aktivierten Codex-Agenten unterstützt.');
    if (this.store.latestSession(card.id)?.state === 'running') throw new Error('Auf dieser Karte läuft bereits ein Agent.');
    if (this.store.projectQueue(project.id).state === 'running') throw new Error('Die Projektwarteschlange zuerst pausieren, bevor ein Codex-Gespräch manuell fortgesetzt wird.');
    requireExitedTerminal(this.store.db, project.id, previous.worktreePath ? card.id : null);
    if (previous.worktreePath && this.store.activeCommandTerminalForCard(card.id)) throw new Error('Im Karten-Worktree läuft noch ein Befehlsterminal. Zuerst stoppen.');
    const onlyReads = phaseRules(this.store, card.columnId).access === 'read-only';
    const exactId = input.picker === true ? null : previous.codexThreadId ?? null;
    if (input.continueTurn && !exactId) throw new Error('Für diesen Lauf gibt es kein gespeichertes Codex-Gespräch. Wähle das Gespräch selbst aus.');
    if (input.continueTurn) {
      requireConfirmedAnswers(this.store.db, previous.cardId);
      const pending = waitingAnswers(this.store.db, previous.cardId);
      if (pending.length) holdAnswers(this.store.db, previous.cardId, pending, 'resume');
    }
    const checkRules = () => {
      if (!previous.worktreePath && cardWorkspace(this.store.db, card.id)?.team) throw new Error(TEAM_BASE_OWN_FOLDER);
      const current: StartPart[] = [];
      const rules = projectRulePart(this.store, card.projectId);
      const design = approvedDesignContext(this.store, card.projectId).trim();
      if (rules) current.push(rules);
      if (design) current.push({ id: 'design', text: design });
      assertConversationSources(this.store.db, card.id, exactId);
      if (!exactId && managerDecisionStale(this.store, previous.id)) throw new Error('Die Vorgaben haben sich geändert. Starte die Karte neu.');
      if (!exactId && current.length) throw new Error('Wähle für diese Regeln ein bestätigtes Gespräch oder starte die Karte neu.');
      assertConversationRules(this.store, card.id, { threadId: exactId, sessionId: previous.id }, current);
    };
    checkRules();
    assertBasisResume(this.store, previous, !exactId);
    assertCardApiContractResume(this.store, card.id, previous.id);
    assertCardComponentChoiceResume(this.store, card.id, previous.id, project.path);
    const launcher = resolveAgentLauncher(agent.command);
    if (!launcher) throw new Error(`Codex executable or supported Node shim not found: ${agent.command}`);
    if (previous.worktreePath && this.store.cardWorktree(card.id)?.path !== previous.worktreePath) throw new Error('Der ursprüngliche Karten-Worktree ist nicht mehr verknüpft.');
    const preflight = cardRunGate(this.store, card.id, previous.worktreePath ?? null);
    if (!preflight.canStart) throw new Error(preflight.blockers[0]!);
    const worktree = previous.worktreePath ? ensureCardWorktree(this.store, card.id) : null;
    const checkoutKey = this.checkoutKey(worktree?.path ?? project.path);
    this.assertCheckoutCaptureComplete(checkoutKey);
    if (worktree) cardComponentChoiceContext(this.store, card.id, worktree.cwd);
    if (previous.worktreePath && worktree?.path !== previous.worktreePath) throw new Error('Der ursprüngliche Karten-Worktree stimmt nicht mehr überein.');
    const runGit = captureRunGit(worktree?.path ?? project.path, worktree ? 'card-worktree' : 'project');
    const codexNarrow = (onlyReads ? codexWithoutHelpers : codexWithoutPersonalStudio)(launcher, [], worktree?.cwd ?? project.path);
    // Serialize the last receipt check with the session claim. Another connection may have
    // advanced the checkout while Git or the launcher was being inspected.
    const row = this.store.db.transaction(() => {
      checkRules();
      assertBasisResume(this.store, previous, !exactId);
      const reserved = reserveCardSession(this.store, { cardId: card.id, agentId: agent.id, worktreePath: worktree?.path, codexThreadId: exactId });
      bindRunSources(this.store.db, reserved.id, card.id, exactId, []);
      bindDecisionSources(this.store, reserved.id, exactId, []);
      return reserved;
    }).immediate();
    let child: AgentProcess;
    let attempted = false;
    try {
      recordSessionApiContract(this.store, card.id, row.id);
      recordSessionComponentChoices(this.store, card.id, row.id);
      const metadataEnv = onlyReads ? {} : this.metadataBridge?.environment(row.id) ?? {};
      const browserEnv = onlyReads ? {} : this.browserBridge?.environment(row.id) ?? {};
      // An exact ID is linked only from Codex's structured thread.started
      // event. The picker remains available when no ID is proven or the user
      // chooses it. Neither path selects --last or sends an old prompt.
      attempted = true;
      child = spawnPty(launcher.executable, [...launcher.prefixArgs, ...codexPackagedArgs(launcher, agent), ...codexNarrow, 'resume', ...(onlyReads ? codexReadOnlyArgs : []), ...(exactId ? [exactId] : ['--include-non-interactive']), ...(input.continueTurn ? [CONTINUE_MESSAGE] : [])], {
        cwd: worktree?.cwd ?? project.path,
        env: { ...cardAgentEnvironment(agent.kind), BRANCHLOOM_CARD_METADATA_URL: '', BRANCHLOOM_CARD_METADATA_TOKEN: '',
          BRANCHLOOM_AGENT_QUESTION_URL: '', BRANCHLOOM_AGENT_QUESTION_TOKEN: '', BRANCHLOOM_AGENT_BROWSER_URL: '', BRANCHLOOM_AGENT_BROWSER_TOKEN: '',
          ...metadataEnv, ...browserEnv, ...NO_TEAM_AGENT_ACCESS, ...NO_STUDIO_ACCESS, TERM: 'xterm-256color' },
        cols: 100, rows: 30,
        name: 'xterm-256color',
      });
    } catch (error) {
      this.metadataBridge?.revoke(row.id);
      this.browserBridge?.revoke(row.id);
      const failed = !attempted || rejectedBeforeLaunch(error)
        ? recordUnstartedSession(this.store, row.id) : this.store.finishSession(row.id, 'failed', null);
      this.emit({ sessionId: row.id, cardId: row.cardId, type: 'state', data: String(error), state: failed.state });
      throw error;
    }
    this.attachProcess(row, child, { executable: launcher.executable, cwd: worktree?.cwd ?? project.path });
    this.sessionCheckoutKeys.set(row.id, checkoutKey);
    this.recordCapability(row.id, 'resume');
    try {
      recordSessionLaunch(this.store, { sessionId: row.id, agentName: agent.name, agentKind: agent.kind, mode: 'resume',
        configuredModel: agent.model, configuredEffort: null, profileArgumentCount: agent.args.length,
        sources: [exactId ? 'codex-resume-id' : 'codex-resume-picker'], promptDelivery: 'resume', git: runGit });
      this.checkVersion(row.id, agent, launcher);
    } catch { this.store.appendOutput(row.id, '\n[Startbeleg konnte nicht gespeichert werden.]\n'); }
    return row;
  }

  private checkVersion(sessionId: string, agent: AgentPreset, launcher: AgentLauncher): void {
    const binary = agent.kind === 'antigravity' ? 'agy' : agent.kind;
    if (agent.kind === 'custom' || !new RegExp(`^${binary}(?:\\.(?:exe|cmd))?$`, 'i').test(basename(agent.command))) return;
    void readVersion(launcher, agent.kind === 'antigravity' ? 20_000 : 8_000).then((result) => {
      try { recordSessionVersion(this.store, sessionId, result.status, result.version); }
      catch { /* A closed profile cannot receive a late diagnostic result. */ }
    });
  }

  private recordCapability(sessionId: string, capability: AgentCapability): void {
    // A diagnostic write must not turn an already started agent into an IPC failure.
    try { this.store.recordAgentCapability(sessionId, capability); } catch { /* The operation remains visible in the session. */ }
  }

  /** What the manager may point out later. A run never fails because of it. */
  private noteSetup(projectId: string, signIn: ReturnType<ClaudeJsonlOutput['signIn']>, filesOnly = false): void {
    try { noteClaudeRun(this.store.db, { projectId, signIn, filesOnly }); } catch { /* Then there is no hint. */ }
  }

  private attachProcess(row: Session, child: AgentProcess, spawned: { executable: string; cwd: string },
    writes: 'terminal' | 'codex-json' | 'claude-json' | 'answer' = 'terminal', { kept = false, commands = false, round = false } = {}): void {
    const evidence = new CommandEvidence();
    const claude = writes === 'claude-json' ? new ClaudeJsonlOutput(kept, commands, evidence) : null;
    const decoder = writes === 'codex-json' ? new CodexJsonlOutput(row.codexEphemeral === true && !kept, undefined, evidence) : claude;
    let canPersistObservedEvents = true;
    const persistObservedEvents = () => {
      const events = decoder?.drainEvents() ?? [];
      if (batchIsEmpty(events) || !canPersistObservedEvents) return;
      try { recordCodexObservedEvents(this.store, row.id, events); }
      catch {
        canPersistObservedEvents = false;
        // Telemetry failure must not stop the actual CLI process.
        const notice = `[${claude ? 'Der Verbrauch dieses Laufs konnte' : 'Strukturierte Codex-Ereignisse konnten'} nicht gespeichert werden.]\r\n`;
        try {
          this.store.appendOutput(row.id, notice);
          this.emit({ sessionId: row.id, cardId: row.cardId, type: 'output', data: notice });
        } catch { /* A closed profile cannot receive the notice. */ }
      }
    };
    const show = (text: string) => {
      if (writes === 'terminal') this.store.collectOutput(row.id, text);
      else this.store.appendOutput(row.id, text);
      this.emit({ sessionId: row.id, cardId: row.cardId, type: 'output', data: text });
    };
    // A pipe ends its lines without the return to the beginning that a terminal needs.
    const terminalLines = (text: string) => text.replace(/\r?\n/g, '\r\n');
    let answer = '';
    if (decoder && !claude) this.store.startCodexRawLog(row.id);
    this.processes.set(row.id, child);
    if (this.store.db.prepare('SELECT 1 FROM run_reference_access WHERE run_id=? AND member=0').get(row.id)) {
      const check = setInterval(() => {
        if (this.disposed || !this.processes.has(row.id)) return;
        try {
          if (!runSourceLost(this.store.db, row.id, false)) return;
          this.store.appendOutput(row.id, '\n[Quelle nicht mehr freigegeben. Stopp angefordert.]\n');
          this.stop(row.id);
          clearInterval(check);
        } catch { /* Retry while we own the process. */ }
      }, 1_000);
      check.unref();
      this.sourceChecks.set(row.id, check);
    }
    if (decoder) this.streams.set(row.id, { at: Date.now(), decoder });
    // ConPTY can report the process ID only after the first output.
    const spawnedAt = new Date().toISOString();
    let identified = false;
    const identify = () => {
      if (identified) return;
      identified = child.pid > 0;
      try { recordSessionProcess(this.store.db, { sessionId: row.id, pid: child.pid, spawnedAt, ...spawned }); }
      catch { /* Without this record nothing is claimed about the process later. */ }
    };
    identify();
    this.emit({ sessionId: row.id, cardId: row.cardId, type: 'state', data: 'Agent started', state: 'running' });
    this.recordCapability(row.id, 'start');
    // Keep diagnostic stderr in the local raw log without treating telemetry,
    // CLI internals or potentially sensitive tool details as agent progress.
    child.onDiagnostic?.((data) => {
      if (this.disposed || this.store.sessionState(row.id) !== 'running') return;
      if (writes === 'answer' || claude) show(terminalLines(data));
      else this.store.appendCodexRawLog(row.id, data);
    });
    child.onData((data) => {
      if (this.disposed || this.store.sessionState(row.id) !== 'running') return;
      identify();
      if (decoder && !claude) this.store.appendCodexRawLog(row.id, data);
      const parsed = decoder?.feed(data);
      if (decoder) this.streams.set(row.id, { at: Date.now(), decoder });
      persistObservedEvents();
      if (parsed?.threadId) {
        try { this.store.linkCodexThread(row.id, parsed.threadId); }
        catch (reason) { parsed.display += `Das Gespräch konnte nicht zugeordnet werden: ${reason instanceof Error ? reason.message : String(reason)}\r\n`; }
      }
      if (writes === 'answer') answer = (answer + data).slice(-FINAL_ANSWER);
      const display = parsed?.display ?? (writes === 'answer' ? terminalLines(data) : data);
      if (display) show(display);
    });
    child.onExit(({ exitCode }) => {
      const tail = decoder?.flush();
      if (tail && !this.disposed && this.store.session(row.id).state === 'running') {
        persistObservedEvents();
        if (tail.threadId) {
          try { this.store.linkCodexThread(row.id, tail.threadId); }
          catch { /* The terminal still reports the CLI's event; stale or contradictory IDs are not linked. */ }
        }
        if (tail.display) {
          this.store.appendOutput(row.id, tail.display);
          this.emit({ sessionId: row.id, cardId: row.cardId, type: 'output', data: tail.display });
        }
      }
      const pending = this.pendingFirstTurn.get(row.id);
      if (pending) clearTimeout(pending);
      this.pendingFirstTurn.delete(row.id);
      clearInterval(this.sourceChecks.get(row.id));
      this.sourceChecks.delete(row.id);
      this.processes.delete(row.id);
      this.streams.delete(row.id);
      this.unsentInput.delete(row.id);
      this.metadataBridge?.revoke(row.id);
      this.browserBridge?.revoke(row.id);
      // Claude Code prints the reason of a failure in the same place as its answer.
      const finalMessage = this.readAndClearFinalMessage(row.id) ?? (exitCode !== 0 ? null : claude ? claude.finalMessage()?.slice(-FINAL_ANSWER) : answer.trim() ? answer : null) ?? null;
      this.teamBridge?.revoke(row.id);
      const material = this.material.get(row.id), corrected = this.corrected.get(row.id);
      // Every part of the last message has one reader, who hands the rest on to the next.
      const read = (message: string) => {
        const needs = material ? readNeeds(message) : { found: [], rest: message }, rules = corrected === undefined ? { found: [], rest: needs.rest } : readRules(needs.rest);
        return { needs: needs.found, rules: rules.found, rest: rules.rest };
      };
      const said = read(finalMessage ?? '');
      this.material.delete(row.id);
      this.corrected.delete(row.id);
      if (this.disposed) return;
      if (claude) this.noteSetup(row.projectId, claude.signIn());
      const current = this.store.session(row.id);
      if (this.stopAwaitingExit.delete(row.id) && current.state === 'stopped') this.recordCapability(row.id, 'stop');
      const checkoutPath = row.worktreePath ?? this.store.project(row.projectId).path;
      const captureKey = this.pendingCaptureForSession.get(row.id)
        ?? this.beginCheckoutCapture(this.sessionCheckoutKeys.get(row.id) ?? this.checkoutKey(checkoutPath));
      this.pendingCaptureForSession.delete(row.id);
      let finished: Session | null;
      let limit: CodexUsageLimit | null = null;
      try {
        recordProcessExited(this.store, row.id, Number.isInteger(exitCode) ? exitCode : null);
        const patchIncomplete = decoder?.incompleteFileChange() === true;
        if (current.state === 'running' && patchIncomplete) {
          const data = '\n[' + CODEX_PATCH_INCOMPLETE + ']\n';
          this.store.appendOutput(row.id, data);
          this.emit({ sessionId: row.id, cardId: row.cardId, type: 'output', data });
        }
        const denied = runSourceLost(this.store.db, row.id, false);
        finished = current.state === 'running'
          ? this.store.finishSession(row.id, exitCode === 0 && !patchIncomplete && !denied ? 'exited' : 'failed', exitCode) : null;
        if (finished && !denied && finalMessage) {
          // What is missing and the rules come out first, because an agent may name them in the middle of the list of its points.
          const full = claude && claude.report(), report = claude ? full && read(full).rest : said.rest, { claims, rest } = takeProof(said.rest);
          try {
            recordClaims(this.store, finished.id, claims);
            recordFinalHandoff(this.store, finished, rest);
            recordFinalReport(this.store, finished, report && (readHandoff(report)?.rest || takeProof(report).rest));
          } catch { /* Missing report must not prevent exit notification or workflow finalization. */ }
        }
        if (finished && !denied && material) reportRun(this.store, finished, { found: [...material.found, ...said.needs].slice(0, NEEDS_FOUND), built: finished.state === 'exited' ? material.built : [] });
        if (finished && !denied && said.rules.length) {
          try { suggestRules(this.store, { projectId: finished.projectId, cardId: finished.cardId, sessionId: finished.id }, said.rules, cardCorrections(this.store, finished.cardId, corrected)); }
          catch { /* A suggestion is an extra. The run has ended either way. */ }
        }
        // A work round must stop even when it deliberately has no conversation to resume.
        if (!denied && finished?.state === 'failed' && exitCode > 0)
          limit = (round ? decoder : kept ? claude : null)?.usageLimit() ?? null;
        try { this.proofs?.finish(row.id, finished?.state === 'exited'); }
        catch { this.store.appendOutput(row.id, '\n[Kein Screenshot gespeichert.]\n'); }
        if (finished) this.emit({ sessionId: row.id, cardId: row.cardId, type: 'state',
          data: `Agent exited (${exitCode})`, state: finished.state });
      } catch (error) {
        this.endCheckoutCapture(captureKey);
        throw error;
      }
      // Emit the terminal state now. Wait only to advance a workflow in this
      // checkout, so its next agent cannot contaminate the exiting run's Git snapshot.
      const finalize = async () => {
        let captured = false;
        // Its last changes are saved while Git looks at the folder. The next card gets Studio only after that.
        const studio = this.studioBridge?.finish(row.id).catch(() => null);
        // The folder with them is gone before anybody compares files.
        try {
          const models = this.takeModels(row, !runSourceLost(this.store.db, row.id, false));
          if (models) {
            const data = `\r\n[${models}]\r\n`;
            this.store.appendOutput(row.id, data);
            this.emit({ sessionId: row.id, cardId: row.cardId, type: 'output', data });
          }
        } catch { /* Models are an extra. The run ends either way, and its folder becomes free. */ }
        try {
          try {
            captured = await this.recordGitResult(this.store, row.id, checkoutPath);
            if (captured && !this.disposed) this.emit({ sessionId: row.id, cardId: row.cardId, type: 'evidence', data: 'Git result recorded' });
          } catch { /* A missing Git snapshot must not turn a finished process into a failed run. */ }
          const inStudio = await studio;
          if (inStudio && !this.disposed) {
            const data = `\n[${studioReport(inStudio)}]\n`.replaceAll('\n', '\r\n');
            this.store.appendOutput(row.id, data);
            this.emit({ sessionId: row.id, cardId: row.cardId, type: 'output', data });
          }
          // Hold the same checkout through the last asynchronous read of a quoted line.
          if (!this.disposed && await settleProof(this.store, row.id, decoder ? evidence.runs() : null, (inStudio?.plays ?? 0) > 0).catch(() => false))
            this.emit({ sessionId: row.id, cardId: row.cardId, type: 'evidence', data: 'Proof looked up' });
        } finally {
          try { recordGitCaptureSettled(this.store, row.id, captured); }
          catch { /* Leave the receipt pending and the manual Review gate closed if persistence fails. */ }
          finally { this.endCheckoutCapture(captureKey); this.sessionCheckoutKeys.delete(row.id); }
        }
        if (!this.disposed) {
          // A stopped process has no second state transition. Wake the view
          // when its checkout is released, even when there was no Git result.
          if (current.state === 'stopped') this.emit({ sessionId: row.id, cardId: row.cardId, type: 'evidence', data: 'Stopped process exited' });
          // The overview can already be showing the agent's reply. A failed
          // file comparison only becomes final after checkout capture settles.
          if (!captured && finished?.state === 'exited' && row.worktreePath)
            this.emit({ sessionId: row.id, cardId: row.cardId, type: 'evidence', data: 'File comparison unavailable' });
          const moved = settleDirectAutoReview(this.store, row.id);
          if (moved) this.emit({ sessionId: row.id, cardId: row.cardId, type: 'evidence', data: 'Card moved to configured Review column' });
        }
        try {
          if (!this.disposed && finished) {
            const withdrawn = runSourceLost(this.store.db, row.id, false);
            if (!withdrawn && limit) this.limits.set(row.id, limit);
            await this.onFinished(finished, withdrawn ? null : finalMessage);
          }
        } finally {
          this.limits.delete(row.id);
          if (!this.disposed) this.onReleased?.(row.id);
        }
      };
      void finalize().catch(() => { /* An observer error cannot leave an unhandled process-exit rejection. */ });
    });
  }

  /** What the run described comes into Create, unless it may leave nothing. Says so for its history. */
  private takeModels({ id, projectId, cardId }: Pick<Session, 'id' | 'projectId' | 'cardId'>, keep: boolean): string {
    const folder = this.modelsIn.get(id);
    if (folder === undefined || !this.modelsIn.delete(id)) return '';
    const taken = takeCardModels(folder, cardId), { fresh, line } = keep ? keepCardModels(this.store, { projectId }, cardId, taken) : { fresh: false, line: '' };
    if (fresh) this.onModels?.();
    return line;
  }

  /** The usage limit that ended this run, while its end is being reported. */
  usageLimit(sessionId: string): CodexUsageLimit | null { return this.limits.get(sessionId) ?? null; }

  writeRaw(input: { sessionId: string; data: string }): void {
    const child = this.processes.get(input.sessionId);
    if (!child || this.store.session(input.sessionId).state !== 'running' || runSourceLost(this.store.db, input.sessionId, false)) throw new Error('Sitzung läuft nicht mehr.');
    if (typeof input.data !== 'string' || !input.data || input.data.length > 4096) throw new Error('Terminaleingabe muss zwischen 1 und 4096 Zeichen lang sein.');
    child.write(input.data);
    const typed = typedText(input.data);
    if (typed !== null) this.unsentInput[typed ? 'add' : 'delete'](input.sessionId);
    this.recordCapability(input.sessionId, 'input');
  }

  send(input: { sessionId: string; text: string }): void {
    const child = this.processes.get(input.sessionId);
    if (!child || this.store.session(input.sessionId).state !== 'running' || runSourceLost(this.store.db, input.sessionId, false)) throw new Error('Session is not running');
    if (!input.text.trim() || input.text.length > 10_000 || /\0/.test(input.text)) throw new Error('Message must be 1-10000 characters');
    refuseDuringSetup(this.store, input.sessionId);
    this.submit(input.sessionId, child, input.text);
    this.unsentInput.delete(input.sessionId);
    this.recordCapability(input.sessionId, 'input');
  }

  /** An agent in full-screen mode takes text and Enter that arrive together for one paste and leaves it unsent. */
  private submit(sessionId: string, child: AgentProcess, text: string): void {
    const earlier = this.submissions.get(sessionId);
    if (earlier) { earlier.push(text); return; }
    const queue = [text];
    this.submissions.set(sessionId, queue);
    const alive = () => this.processes.get(sessionId) === child && !this.stopAwaitingExit.has(sessionId) && !runSourceLost(this.store.db, sessionId, false);
    const next = () => {
      if (!queue.length || !alive()) { this.submissions.delete(sessionId); return; }
      child.write(queue.shift()!);
      setTimeout(() => {
        if (alive()) child.write('\r');
        setTimeout(next, SUBMIT_PAUSE);
      }, SUBMIT_PAUSE);
    };
    // A run without a terminal refuses the text. The next message must hear that as well.
    try { next(); }
    catch (error) { this.submissions.delete(sessionId); throw error; }
  }

  resize(input: { sessionId: string; cols: number; rows: number }): void {
    if (!Number.isInteger(input.cols) || !Number.isInteger(input.rows) || input.cols < 20 || input.cols > 300 || input.rows < 5 || input.rows > 100) {
      throw new Error('Terminalgröße muss zwischen 20–300 Spalten und 5–100 Zeilen liegen.');
    }
    const child = this.processes.get(input.sessionId);
    if (!child || this.store.session(input.sessionId).state !== 'running' || runSourceLost(this.store.db, input.sessionId, false)) throw new Error('Sitzung läuft nicht mehr.');
    if (child.cols !== input.cols || child.rows !== input.rows) child.resize(input.cols, input.rows);
  }

  /** An in-memory PTY handle proves only that this app still owns the local process. */
  hasLiveProcess(sessionId: string): boolean { return this.processes.has(sessionId); }

  /** The last sign of a run that works on its own, also one that is not shown, and the command it is waiting for. Null for a terminal and for a program without events. */
  lastSign(sessionId: string): RunSign | null {
    const stream = this.streams.get(sessionId);
    return stream ? { at: stream.at, command: stream.decoder.openCommand() } : null;
  }

  /** Only a completed agent message in this live stream. Never read a terminal buffer for the overview. */
  currentCodexMessage(sessionId: string): string | null {
    if (this.disposed || !this.processes.has(sessionId) || this.stopAwaitingExit.has(sessionId)) return null;
    const decoder = this.streams.get(sessionId)?.decoder;
    if (!(decoder instanceof CodexJsonlOutput) || runSourceLost(this.store.db, sessionId, false)) return null;
    // The last update may already contain the proof table and handoff, before
    // process exit has replaced it with the saved, human-readable report.
    return readHandoff(decoder.finalMessage())?.rest || null;
  }

  /** Text that a person typed into the terminal and has not sent yet. */
  hasUnsentInput(sessionId: string): boolean { return this.unsentInput.has(sessionId); }

  /** Show the same short-lived checkout hold before a user confirms another turn. */
  hasPendingSessionCapture(sessionId: string): boolean {
    const checkout = this.sessionCheckoutKeys.get(sessionId);
    return checkout !== undefined && this.pendingGitCaptures.has(checkout);
  }

  stop(sessionId: string): void {
    const child = this.processes.get(sessionId);
    if (!child) throw new Error('Session is not running');
    const session = this.store.session(sessionId);
    if (session.state === 'stopped' && sessionFinalization(this.store, sessionId)?.stopRequestedAt) {
      // A still-attached PTY can be asked to stop again, without inventing an exit.
      if (child.stop) child.stop(); else child.kill();
      return;
    }
    if (session.state !== 'running') throw new Error('Session is not running');
    recordStopRequested(this.store, sessionId);
    // Reserve the checkout before the stop state is visible. The PTY may take
    // another event-loop turn to exit, so an immediate manual start must wait.
    if (!this.pendingCaptureForSession.has(sessionId))
      this.pendingCaptureForSession.set(sessionId, this.beginCheckoutCapture(this.sessionCheckoutKeys.get(sessionId)
        ?? this.checkoutKey(session.worktreePath ?? this.store.project(session.projectId).path)));
    this.store.finishSession(sessionId, 'stopped', null);
    this.proofs?.finish(sessionId, false);
    this.metadataBridge?.revoke(sessionId);
    this.browserBridge?.revoke(sessionId);
    this.teamBridge?.revoke(sessionId);
    const pending = this.pendingFirstTurn.get(sessionId);
    if (pending) clearTimeout(pending);
    this.pendingFirstTurn.delete(sessionId);
    this.stopAwaitingExit.add(sessionId);
    if (child.stop) child.stop(); else child.kill();
    this.emit({ sessionId, cardId: session.cardId, type: 'state', data: 'Stop requested; process exit not yet confirmed', state: 'stopped' });
  }

  /** From here on the run may suggest rules that rest on the words of the person. */
  listenForRules(sessionId: string, own: string): void { this.corrected.set(sessionId, own); }

  /** The agent of a running session suggests rules. It learns when the words are not those of the person. */
  noteRules(sessionId: string, found: readonly FoundRule[]): number {
    const own = this.corrected.get(sessionId), { projectId, cardId } = this.store.session(sessionId);
    if (own === undefined) throw new Error('Nobody asked for rules in this run.');
    const corrections = cardCorrections(this.store, cardId, own);
    if (!found.every(({ words }) => provenCorrection(words, corrections))) throw new Error('These words are not in what the user wrote on this card. Copy them exactly, or leave the rule out.');
    return suggestRules(this.store, { projectId, cardId, sessionId }, found, corrections).length;
  }

  /** The agent of a running session names what is missing. The last word counts, and it is noted when the run ends. */
  noteMissing(sessionId: string, found: FoundNeed[]): void { const material = this.material.get(sessionId); if (material) material.found = found; }

  dispose(): void {
    this.disposed = true;
    this.pendingCaptureForSession.clear();
    this.pendingGitCaptures.clear();
    this.sessionCheckoutKeys.clear();
    for (const [sessionId, child] of [...this.processes]) {
      const pending = this.pendingFirstTurn.get(sessionId);
      if (pending) clearTimeout(pending);
      this.pendingFirstTurn.delete(sessionId);
      clearInterval(this.sourceChecks.get(sessionId));
      this.sourceChecks.delete(sessionId);
      this.processes.delete(sessionId);
      this.streams.delete(sessionId);
      this.metadataBridge?.revoke(sessionId);
      this.browserBridge?.revoke(sessionId);
      this.teamBridge?.revoke(sessionId);
      this.stopAwaitingExit.delete(sessionId);
      this.proofs?.finish(sessionId, false);
      // Closing the app is not an explicit user stop of this card. The child
      // may already have made a change, so require review after the next start.
      try { this.store.interruptSessionOnShutdown(sessionId); }
      finally {
        child.kill();
        this.readAndClearFinalMessage(sessionId);
      }
    }
  }

  private readAndClearFinalMessage(sessionId: string): string | null {
    const record = this.finalMessageFiles.get(sessionId);
    if (!record) return null;
    this.finalMessageFiles.delete(sessionId);
    let message: string | null = null;
    try { message = readFileSync(record.path, 'utf8'); } catch { /* No final response was produced. */ }
    try { removeFolder(record.directory); } catch { /* Locked until the child exits. */ }
    return message;
  }
}
