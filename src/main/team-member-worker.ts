import { checkCodexReserve } from './usage-reserve';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative } from 'node:path';
import { memberWorktreeDestination } from './team-member-device';
import { createCheckout } from './worktree-space';
import { requireSelectedResults } from './team-result-checkout';
import { endRun, markRun } from './git-bash-processes';
import { StringDecoder } from 'node:string_decoder';
import { assertClaudeCardProfile, claudeRunArgs, runRights } from '../shared/agent-run-rights';
import { commandAgent, withoutPush } from './claude-commands';
import { studioReport } from './roblox-studio';
import { NO_STUDIO_ACCESS, studioCodexArgs, studioCodexProfile, type MemberStudio } from './roblox-studio-bridge';
import type { CodexTokenUsage, LocalRunLaunch, RunContextCounts, RunReceipt } from '../shared/usage';
import type { ReferenceChoice } from '../shared/card-reference';
import type { CardQuestion } from '../shared/card-questions';
import type { AgentPreset, ColumnEffort } from '../shared/types';
import type { TeamAgentSetting } from '../shared/team-card-agent';
import type { StartSkills } from './agent-skills';
import type { StartBlocks } from './building-blocks';
import type { StartPictures } from './card-feedback';
import { codexWithoutPersonalStudio } from './phase-access';
import { memberLaunchArgs, reportedRunAgent, requireReadableAgent } from './team-member-agent';
import type { TeamCoordinationPost, TeamCoordinationRef, TeamCoordinationSnapshot,
  TeamCoordinationTarget, TeamRunCoordinationTarget } from '../shared/team-coordination';
import { NO_TEAM_AGENT_ACCESS, TeamAgentBridge, requireCurrentGroup, teamAgentLaunch, teamCodexArgs } from './team-agent-bridge';
import { newSupplementProof, supplementDisplay, type RunSupplementChannels } from './team-run-supplement-channel';
import { isVisualReviewer } from './visual-review-cli';
import { resolveAgentLauncher } from './cli';
import { cardAgentEnvironment } from './agent-run-environment';
import { ClaudeJsonlOutput, streamsClaude } from './claude-jsonl';
import { CODEX_PATCH_INCOMPLETE, CodexJsonlOutput } from './codex-jsonl';
import { checkedWorkerStep, STEP_CHANGED, type WorkerStep } from '../shared/team-worker-step';
import { workflowStepDigest } from './workflow-step-digest';
import { checkedPolicy } from './project-repository-data';
import { publicResultPathsAllowed } from './project-git-local-preview';
import type { ProjectRepository } from '../shared/project-repositories';
import { MEMBER_CODE_REQUIRED, type StartPackageReceipt, type StartPartChoice } from '../shared/start-package';
import { assertSafeModelContext } from './sensitive-content';
import { assertSkillAccess, composeStart, includedFileArgs } from './start-package';
import { takeProof, type ProofPoint } from '../shared/run-proof';
import { folderWork } from './finished-work';
import { memberPoints } from './ready-points';
import { lookUpPoints, safeClaims } from './run-proof';
import { CommandEvidence, type RunSign } from './open-commands';
import type { RunLook } from './team-chat-agent';
import { checkTeamLaunchGit } from './session-evidence';
import { memberMaterialVersions, memberTaskStamp, missingTeamResult, PredecessorReportError, requirePredecessorReports, seenPredecessorCode } from './team-predecessor-code';
import { memberCardText, memberStartParts, showsPoints, type MemberStart } from './team-start-package';
import type { FoundNeed } from '../shared/creations';
import { CARD_MODELS, openCardModels, takeCardModels, type CardModelsWay, type TakenModels } from './card-models';
import { readNeeds } from './need-report';
import { FINAL_ANSWER, handoffQuestion, requestedHandoff } from './run-handoff';
import { QUESTION_LENGTH, RESULT_LENGTH } from '../shared/agent-post';
import { clip } from './memory-passage';
import { applyCorrectionReplay } from './team-replay-work';
import { REPLAY_CHANGED, type CheckedReplay, type ReadReplay } from './team-replay-selection';
import { MissingLfsObject, matchesEarlierWork, materializedWork, packEarlierWork, prepareEarlierWork, REWORK_BASE_MOVED, unpackEarlierWork, type MemberRework } from './team-rework';
import { handoffFields } from '../shared/run-handoff';
import type { TeamRunNotes } from '../shared/team-earlier-run';
import { fixedTask } from '../shared/team-card-task';
import { collectTeamMemberChangedPaths } from './team-member-changes';
import { memberGitEnvironment } from './team-member-content-scan';
import { disabledHooks, localGitEnvironment } from './worktree-inspection';
import { folderTooDeep, gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { collectManagerProof } from './team-manager-check';
import type { TeamManagerCheck, TeamManagerProof } from '../shared/team-manager-coordination';
import { isTeamSilence } from '../shared/team-outage';
import { TeamRemoteAccessDeniedError } from './team-remote-client';
import type { PendingTeamMemberReport, TeamMemberReportOutboxStore } from './team-member-report-outbox';
import type { MemberRunTrace } from './team-member-run-notes';
import type { TeamMemberRun } from './team-workspace';
import type { DesignProofCollector } from './design-proofs';
import { commandLineSurplus } from './windows-command-line';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{40,64}$/i;
const RUN_HEARTBEAT_MS = 10_000;
const MAX_PRINTED = 4_000_000;
const AGREEMENT_TOO_LONG = 'Agent nicht gestartet. Auftrag und Team-Absprache sind zusammen zu lang. Kürze die Beschreibung der Karte.';
const MEMBER_TASK_CHANGED = 'Agent nicht gestartet. Prüfe die Vorschau erneut. Auftrag, Vorgänger, Projektstand oder Programm ließen sich nicht bestätigen.';
const RUN_UNCONFIRMED = 'Agent nicht gestartet. Prüfe den aktuellen Lauf auf der Karte und deinen Teamzugriff.';

/** A late read-only reply must never release a stopped launch. */
async function whileStarting<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let stop: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
  });
  try { return await Promise.race([read(), cancelled]); }
  finally { signal.removeEventListener('abort', stop!); }
}

type WorkerTarget = { workspaceId: string; projectId: string; runId: string; deviceId: string };

/** The coordinator transport is injectable so the worker cannot access stored team credentials. */
type RunRepository = { id: string; revision: number; commit: string };
export interface TeamMemberRunRemote {
  teamRunSupplementWorker?: import('./team-remote-client').TeamRemoteClient['teamRunSupplementWorker'];
  cardBrief?: import('./team-remote-client').TeamRemoteClient['cardBrief'];
  checkoutSession?: import('./team-remote-client').TeamRemoteClient['checkoutSession'];
  memberRunForCard?: import('./team-remote-client').TeamRemoteClient['memberRunForCard'];
  reserveMemberRun(input: Omit<WorkerTarget, 'runId'> & { cardId: string; expectedRevision: number; expectedMemberId?: string;
    mutationId: string; coordinationVersion?: number; stepDigest?: string; repository?: RunRepository;
    replayOnly?: { runId: string; revision: number }; agent?: TeamAgentSetting; access?: 'read-only' }): Promise<{ run: TeamMemberRun; repeated: boolean; coordination?: TeamCoordinationRef; stepDigest?: string }>;
  claimMemberRun(input: WorkerTarget & { coordination?: TeamCoordinationRef; supplementDigest?: string; repository?: RunRepository;
    knowledge?: ReferenceChoice[] }): Promise<{ run: TeamMemberRun; claimed: boolean; stepDigest?: string;
    handoff?: import('../shared/team-run-handoff').TeamRunHandoff }>;
  teamCoordination?(input: TeamCoordinationTarget): Promise<TeamCoordinationSnapshot>;
  readTeamRunCoordination?(input: TeamRunCoordinationTarget): Promise<TeamCoordinationSnapshot>;
  postTeamCoordination?(input: TeamCoordinationPost): Promise<TeamCoordinationSnapshot>;
  reportMemberRun(input: WorkerTarget & { expectedMemberId?: string; state: 'running' | 'succeeded' | 'failed';
    exitCode?: number | null; changedPaths?: string[]; managerProof?: TeamManagerProof; handoff?: TeamRunNotes; stopped?: true }): Promise<TeamMemberRun>;
  cancelMemberRun(input: WorkerTarget): Promise<TeamMemberRun>;
}

/** Only the local, time-limited repair controller may supply this execution path. */
export interface MemberCorrection {
  localOnly: boolean;
  reporting: () => void;
  reserve: (mutationId: string) => ReturnType<TeamMemberRunRemote['reserveMemberRun']>;
  execute: (run: TeamMemberRun, path: string, signal: AbortSignal,
    onUsage: (tokens: CodexTokenUsage | null, promptCharacters: number) => void) => Promise<void>;
}

/** Chosen in the desktop app. A renderer cannot supply reservation or launch functions. */
export interface MemberFollow {
  reserve: MemberCorrection['reserve'];
  assertLocal: () => void;
  check: (run: TeamMemberRun, handoff?: import('../shared/team-run-handoff').TeamRunHandoff,
    group?: import('../shared/team-coordination').TeamCoordinationGroup) => Promise<void>;
  started: () => void;
  reporting: () => void;
}

/** The last words of an agent for the team chat. */
export interface ChatReport { result: string | null; question: string | null; /** What this device found for every point of the card, after the agent has ended well. */ points?: ProofPoint[] }

export interface TeamMemberWorkerInput {
  /** Device-selected guidance, never provided by the project coordinator. */
  roleContext?: string;
  skills?: Pick<StartSkills, 'part' | 'args'>;
  /** Pictures of a feedback round on this device. */
  pictures?: StartPictures;
  /** What the project made for this card. */
  creations?: StartPictures & { models?: CardModelsWay };
  /** The 3D models that the agent described. What comes back is for the history of the run. */
  onModels?: (taken: TakenModels) => string;
  /** Saved work the person gave to this card on this device. */
  blocks?: StartBlocks;
  /** What the team decided about the subject of a card. */
  decisions?: MemberStart['decisions'];
  /** What the agent says is still missing. */
  onMissing?: (found: FoundNeed[]) => void;
  /** Released project knowledge the person chose for this run, read again from the team right before the start. */
  knowledge?: string;
  /** The releases behind this text. The team server confirms them with the claim and names them in the evidence. */
  knowledgeSources?: ReferenceChoice[];
  /** Resolved by the device from the signed-in project, never a renderer-supplied path. */
  repository?: ProjectRepository;
  workflowStep?: WorkerStep;
  allowSupplements?: true;
  supplements?: RunSupplementChannels;
  designProofCollector?: DesignProofCollector;
  follow?: MemberFollow;
  correction?: MemberCorrection;
  /** Points of a review. The run begins with what the earlier one left. */
  rework?: MemberRework;
  /** The card comes from the team chat. `onReport` gets what the agent says at the end, whatever the team server keeps of it. */
  chat?: true;
  onReport?: (report: ChatReport) => void;
  /** Looks at the run of such a card as long as it goes on. What it returns ends that. */
  watch?: (runId: string, look: () => RunLook) => () => void;
  remote: TeamMemberRunRemote;
  onUsage?: (run: TeamMemberRun, usage: CodexTokenUsage | null, context?: RunContextCounts, launch?: LocalRunLaunch) => void;
  /** Whether the run proved that Claude Code is signed in on this device, or that it is not. */
  onClaudeSignIn?: (signIn: 'missing' | 'works') => void;
  /** What the manager asked this member about the card. */
  asked?: (words: { title: string; description: string }) => readonly CardQuestion[];
  /** Optional parts of the task the person took out for this start. */
  leaveOut?: StartPartChoice[];
  expectedRules?: string;
  expectedMemberTask?: string;
  readReplay?: ReadReplay;
  replayOnly?: true;
  /** Resolve the device profile once more after a potentially slow claim. */
  currentProgram?: () => { agent: AgentPreset | null; commands: boolean };
  /** What went along, by name and size and only on this device. */
  onStartPackage?: (run: TeamMemberRun, receipt: StartPackageReceipt) => void;
  /** Optional local protected store for terminal-report-only recovery. */
  reportOutbox?: Pick<TeamMemberReportOutboxStore, 'enqueue' | 'acknowledge'>;
  /** Writes down on this device what runs, so the card gets free again even if Branchloom is closed before the report. */
  trace?: MemberRunTrace;
  /** A device-only fingerprint of a completed, coordinated run. Does not publish any files. */
  onCoordinatedResult?: (run: TeamMemberRun, group: TeamCoordinationRef, paths: string[]) => void;
  workspaceId: string; projectId: string; cardId: string; expectedRevision: number;
  mutationId: string; deviceId: string;
  /** Explicitly selected on this member's device. Never sent to the coordinator. */
  checkoutPath: string;
  /** Supplied by desktop checkout setup. Reject a switched account before using its local path. */
  checkoutSession?: { memberId: string; fingerprint?: string; assertCurrent: () => Promise<void> };
  /** Local app-data worktree parent. Never sent to the coordinator. */
  worktreeBase: string;
  /** Read only from this device. The coordinator cannot choose paths for the member. */
  checkoutChoice?: (root: string) => { selected: string[]; running: number };
  agent: AgentPreset | null;
  /** Set for this run. Without it the program decides. */
  effort?: ColumnEffort | null;
  /** The column of the card only allows reading. The coordinator refuses a run that does not say so. */
  readOnly?: true;
  /** The person at this computer lets Claude Code run commands in this project. */
  commands?: boolean;
  /** Held for this run after the project and device grant has been checked. */
  studio?: MemberStudio;
  onEvent?: (event: { type: 'state' | 'output' | 'raw'; data: string; actorId: string; runId: string }) => void;
  signal?: AbortSignal;
}

export interface TeamMemberWorkerResult {
  runId: string; state: 'succeeded' | 'failed'; exitCode: number | null;
  worktreePath: string; changedPaths: string[]; reportConfirmed: boolean;
  startError?: string;
  /** Somebody ended the run on purpose, here or through the team, or its right was taken back. */
  stopped?: true;
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', disabledHooks, ...args], { cwd, encoding: 'utf8', timeout: 30_000,
    maxBuffer: 256 * 1024, windowsHide: true, env: args[0] === 'status' || args[0] === 'diff' ? localGitEnvironment() : memberGitEnvironment() });
  if (result.error || result.status !== 0) {
    if (process.platform === 'win32' && (folderTooDeep(result.stderr) || /filename too long/i.test(result.stderr ?? '')))
      throw new Error('Der Git-Pfad ist für Windows zu lang. Wähle einen kürzeren Projektpfad.');
    throw new Error('Local Git command failed. Inspect the selected checkout.');
  }
  requireCompleteGitPaths(args, result.stderr);
  return result.stdout.trim();
}

/** What a run that was cut off left in its folder. Nothing if that folder is gone. */
export function interruptedWork(path: string | null, base: string, { sharePaths, handoff }: { sharePaths: boolean; handoff: boolean }): Pick<PendingTeamMemberReport, 'changedPaths' | 'handoff'> {
  let changedPaths: string[] = [];
  try { if (path && sharePaths) changedPaths = collectTeamMemberChangedPaths(path, base); } catch { /* The card gets free without them. */ }
  return { changedPaths, ...(path && handoff && { handoff: { notes: null, git: runGit(path, base) } }) };
}

/** Null if Git cannot tell. */
function runGit(path: string, base: string): TeamRunNotes['git'] {
  try {
    const head = git(path, ['rev-parse', '--verify', 'HEAD']);
    const changes = git(path, ['status', '--porcelain=v2', '-z', '--untracked-files=normal']).split('\0').filter(Boolean);
    // Status can mark plain files as modified based on size alone after a CRLF
    // rewrite. Confirm these against the index using the checkout's conversion rules.
    // Keep staged, deleted, untracked, submodule and conflicted files dirty.
    const dirty = changes.some(line => !line.startsWith('1 .M N... ')) ||
      (changes.length > 0 && !!git(path, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', '--']));
    return { head, committed: head !== base, dirty };
  } catch { return null; }
}

function requireBase(root: string, commit: string, missing = 'Local checkout does not contain the fixed base of this card. Fetch its branch first.'): void {
  let found: string;
  try { found = git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', commit + '^{commit}']); } catch { found = ''; }
  if (found !== commit) throw new Error(missing);
}

function canonical(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

function within(parent: string, child: string): boolean {
  const part = relative(parent, child);
  return part === '' || part !== '..' && !part.startsWith('../') && !part.startsWith('..\\') && !isAbsolute(part);
}

function checkoutRoot(path: string): string {
  if (!isAbsolute(path) || !existsSync(path) || !statSync(path).isDirectory()) {
    throw new Error('Choose an existing local Git checkout.');
  }
  const selected = realpathSync.native(path);
  const root = realpathSync.native(git(selected, ['rev-parse', '--show-toplevel']));
  if (canonical(selected) !== canonical(root)) throw new Error('Choose the Git checkout root, not a subfolder.');
  return root;
}

function confirmedRun(run: TeamMemberRun, input: TeamMemberWorkerInput): void {
  if (!run || !UUID.test(run.id) || run.workspaceId !== input.workspaceId || run.projectId !== input.projectId ||
    run.cardId !== input.cardId || !UUID.test(run.actorId) || run.deviceId !== input.deviceId ||
    (input.checkoutSession && run.actorId !== input.checkoutSession.memberId) ||
    run.mutationId !== input.mutationId ||
    Boolean(run.readOnly) !== Boolean(input.readOnly) ||
    run.cardRevision !== input.expectedRevision || !HASH.test(run.baseCommit) ||
    typeof run.cardTitle !== 'string' || !run.cardTitle.trim() || run.cardTitle.length > 200 ||
    typeof run.cardBrief !== 'string' || run.cardBrief.length > 30_000 ||
    (run.designProofRevision !== undefined && (!Number.isSafeInteger(run.designProofRevision) || run.designProofRevision < 1)) ||
    (run.cardPlanningContext !== undefined &&
      (typeof run.cardPlanningContext !== 'string' || run.cardPlanningContext.length > 500))) {
    throw new Error('Coordinator returned an invalid member run.');
  }
}

class ProcessStopUnconfirmedError extends Error {
  constructor(reason?: string) {
    super(reason ? `Stopp des lokalen Prozessbaums nicht bestätigt. ${reason}`
      : 'The local agent process tree could not be confirmed stopped. Inspect it before resolving the member run.');
  }
}

const WINDOWS_TREE_STOP_MS = 30_000;
const WINDOWS_AGENT_CLOSE_MS = 10_000;

/** Without its parent a child often ends by itself before taskkill reaches it, which then counts as a failure. Its report is translated, only the IDs are not. */
function endedByThemselves(report: string, agent: number): boolean {
  const failed = report.split('\n').flatMap(line => /\d+/.exec(line) ?? []).map(Number);
  // Without the agent taskkill has not looked for its children.
  return failed.length > 0 && !failed.includes(agent) && failed.every(pid => {
    try { process.kill(pid, 0); return false; } catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
  });
}

function stopLocalProcessTree(child: ChildProcess, exited: boolean): Promise<void> {
  const pid = child.pid;
  if (process.platform !== 'win32') {
    if (!pid) return Promise.reject(new ProcessStopUnconfirmedError());
    try { process.kill(-pid, 'SIGKILL'); return Promise.resolve(); }
    catch { return Promise.reject(new ProcessStopUnconfirmedError()); }
  }
  // Descendants may keep the pipes open after the root has exited. Never retry by saved PID.
  if (!pid || exited || child.exitCode !== null || child.signalCode !== null)
    return Promise.reject(new ProcessStopUnconfirmedError('Der Startprozess ist nicht mehr eindeutig zugeordnet.'));

  return new Promise((resolveStop, rejectStop) => {
    let helper: ChildProcess;
    try {
      helper = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      });
    } catch {
      rejectStop(new ProcessStopUnconfirmedError('taskkill konnte nicht gestartet werden.'));
      return;
    }
    let report = '';
    helper.stderr?.on('data', (chunk: Buffer) => { report += chunk.toString('latin1'); });
    const timer = setTimeout(() => {
      rejectStop(new ProcessStopUnconfirmedError('Zeitlimit für taskkill erreicht.'));
      // Stop only this helper through its own handle. Its timeout proves nothing about the agent.
      if (helper.exitCode === null && helper.signalCode === null) {
        try { helper.kill(); } catch { /* The unconfirmed stop is already reported. */ }
      }
    }, WINDOWS_TREE_STOP_MS);
    helper.once('error', () => {
      clearTimeout(timer);
      rejectStop(new ProcessStopUnconfirmedError('Fehler beim Ausführen von taskkill.'));
    });
    helper.once('close', code => {
      clearTimeout(timer);
      if (code === 0 || code !== null && endedByThemselves(report, pid)) resolveStop();
      else rejectStop(new ProcessStopUnconfirmedError(code == null ? 'taskkill wurde abgebrochen.' : `taskkill meldete Exitcode ${code}.`));
    });
  });
}

export function runLocalMemberProcess(input: { executable: string; args: string[]; cwd: string;
  agentKind?: AgentPreset['kind'];
  designProofPath?: string;
  teamEnvironment?: typeof NO_TEAM_AGENT_ACCESS;
  protectSupplement?: boolean;
  /** The agent runs commands of its own, so Git keeps it from pushing. */
  commands?: boolean;
  studioEnvironment?: typeof NO_STUDIO_ACCESS;
  onIncompleteFileChange?: () => void;
  onUsage?: (usage: CodexTokenUsage | null, receipt?: RunReceipt) => void;
  /** The last words of the agent: from its event stream, otherwise what a one-shot program printed. */
  onFinalMessage?: (text: string) => void;
  onClaudeSignIn?: (signIn: 'missing' | 'works') => void;
  evidence?: CommandEvidence;
  /** Everything it shows, also what no longer fits into the local log. */
  onPrinted?: (text: string) => void;
  /** Its last sign and the command it waits for, as long as it goes on. Null for a program without events. */
  onWatch?: (sign: () => RunSign | null) => void;
  codexJson?: boolean; claudeJson?: boolean; onEvent?: (event: { type: 'state' | 'output' | 'raw'; data: string }) => void; onSpawn?: () => void;
  /** Around the start itself. Nothing may come between the process and its ID. */
  trace?: Pick<MemberRunTrace, 'launching' | 'launched'>;
  signal?: AbortSignal }): Promise<number | null> {
  return new Promise((resolveResult, reject) => {
    if (input.signal?.aborted) { reject(new Error('Member run was stopped before launch.')); return; }
    const baseEnv = cardAgentEnvironment(input.agentKind ?? 'custom');
    const env = { ...baseEnv, GIT_TERMINAL_PROMPT: '0', ...NO_TEAM_AGENT_ACCESS, ...input.teamEnvironment, ...NO_STUDIO_ACCESS, ...input.studioEnvironment,
      BRANCHLOOM_DESIGN_SCREENSHOT: input.designProofPath ?? '',
      BRANCHLOOM_CARD_METADATA_URL: '', BRANCHLOOM_CARD_METADATA_TOKEN: '',
      BRANCHLOOM_AGENT_QUESTION_URL: '', BRANCHLOOM_AGENT_QUESTION_TOKEN: '',
      BRANCHLOOM_AGENT_BROWSER_URL: '', BRANCHLOOM_AGENT_BROWSER_TOKEN: '', ...(input.commands && withoutPush(baseEnv, input.cwd)) };
    const marked = markRun(env, input.cwd);
    let child: ReturnType<typeof spawn>;
    try { input.trace?.launching(input.executable); child = spawn(input.executable, input.args, { cwd: input.cwd, env: marked.env, shell: false,
      detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); input.trace?.launched(child.pid); }
    catch (error) { reject(error); return; }
    const claude = input.claudeJson ? new ClaudeJsonlOutput(false, input.commands, input.evidence) : null;
    const decoder = input.codexJson ? new CodexJsonlOutput(false, input.protectSupplement ? supplementDisplay : undefined, input.evidence) : claude;
    const stdoutUtf8 = new StringDecoder('utf8');
    const stderrUtf8 = new StringDecoder('utf8');
    let emitted = 0;
    let answer = '';
    let heard = Date.now();
    const output = (text: string, source: 'stdout' | 'stderr') => {
      if (text) heard = Date.now();
      if (input.onFinalMessage && !decoder && source === 'stdout') answer = (answer + text).slice(-FINAL_ANSWER);
      if (input.protectSupplement && (!decoder || source !== 'stdout')) return;
      const cap = 256 * 1024;
      for (let offset = 0; offset < text.length;) {
        // Read terminal provider receipts even if the bounded local log is full.
        // One line of Claude Code can show more than there was room for.
        const room = Math.max(0, cap - emitted);
        if (!room && (!decoder || source !== 'stdout')) break;
        const data = text.slice(offset, offset + Math.min(4_096, claude || !room ? 4_096 : room));
        offset += data.length;
        const display = decoder && source === 'stdout' ? decoder.feed(data).display : data;
        if (display) input.onPrinted?.(display);
        if (!room) continue;
        // A line of Claude Code can carry whole files that nobody sees here.
        emitted += claude ? display.length : data.length;
        if (decoder && !claude && !input.protectSupplement) {
          try { input.onEvent?.({ type: 'raw', data }); }
          catch { /* A local view cannot change the process outcome. */ }
        }
        if (display) {
          try { input.onEvent?.({ type: 'output', data: display }); }
          catch { /* A local view cannot change the process outcome. */ }
        }
      }
    };
    child.stdout?.on('data', (chunk: Buffer) => output(stdoutUtf8.write(chunk), 'stdout'));
    child.stderr?.on('data', (chunk: Buffer) => output(stderrUtf8.write(chunk), 'stderr'));
    let spawned = false;
    child.once('spawn', () => { spawned = true; heard = Date.now(); input.onSpawn?.(); input.onWatch?.(() => decoder && { at: heard, command: decoder.openCommand() }); });
    let stopResult: Promise<void> | null = null;
    let exited = false;
    let closed = false;
    let closeTimer: NodeJS.Timeout | undefined;
    child.once('exit', () => { exited = true; });
    const stop = () => {
      if (stopResult) return;
      const endAgent = async () => {
        // It may have ended by itself while its commands were looked up.
        if (closed) return;
        await stopLocalProcessTree(child, exited);
        // The helper and the agent can close in either order. Never infer one from the other.
        if (process.platform === 'win32' && !closed) {
          closeTimer = setTimeout(() => reject(new ProcessStopUnconfirmedError(
            'Der Agent hat das Schließen seiner Ausgabekanäle nicht bestätigt.')), WINDOWS_AGENT_CLOSE_MS);
        }
      };
      // Claude Code runs its commands in Git Bash. A follow-up run of Codex also stops when the app closes, which cannot wait.
      stopResult = endRun(marked, endAgent, !decoder).then(ended => {
        if (!ended) throw new ProcessStopUnconfirmedError('In Git Bash läuft möglicherweise noch ein Befehl dieses Laufs.');
      });
      stopResult.catch(reject);
    };
    input.signal?.addEventListener('abort', stop, { once: true });
    if (input.signal?.aborted) stop();
    child.once('error', (error) => {
      input.signal?.removeEventListener('abort', stop);
      closed = true;
      clearTimeout(closeTimer);
      reject(process.platform === 'win32' && stopResult
        ? new ProcessStopUnconfirmedError('Prozessfehler beim Beenden des Agenten.') : error);
    });
    child.once('close', (code) => {
      input.signal?.removeEventListener('abort', stop);
      closed = true;
      clearTimeout(closeTimer);
      output(stdoutUtf8.end(), 'stdout');
      output(stderrUtf8.end(), 'stderr');
      const tail = decoder?.flush().display;
      if (tail) input.onPrinted?.(tail);
      if (spawned && decoder?.incompleteFileChange()) input.onIncompleteFileChange?.();
      try { if (spawned) input.onUsage?.(decoder?.tokenUsage() ?? null,
        decoder ? { model: null, reportedCost: null, ...claude?.receipt(), cacheWriteTokens: decoder.workCounts()?.cacheWriteTokens ?? null } : undefined); }
      catch { /* Missing usage can never change a run outcome. */ }
      const signIn = claude?.signIn();
      if (signIn) input.onClaudeSignIn?.(signIn);
      const said = decoder ? decoder.finalMessage() : answer;
      if (said) input.onFinalMessage?.(said);
      if (tail && emitted < 256 * 1024) {
        try { input.onEvent?.({ type: 'output', data: tail }); }
        catch { /* A local view cannot change the process outcome. */ }
      }
      if (stopResult) void stopResult.then(() => resolveResult(code), reject);
      else resolveResult(code);
    });
  });
}

/** One deliberate run on a member's machine. An uncertain claim is never retried into a second process. */
export async function runTeamMemberWorker(input: TeamMemberWorkerInput): Promise<TeamMemberWorkerResult> {
  if (!input || ![input.workspaceId, input.projectId, input.cardId, input.mutationId, input.deviceId]
    .every((value) => typeof value === 'string' && UUID.test(value)) ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
    !(input.correction?.localOnly || input.agent?.enabled)) throw new Error('Invalid member worker request.');
  if (input.signal?.aborted) throw new Error('Member run was stopped before reservation.');
  if (input.correction && input.follow) throw new Error('Invalid member worker request.');
  const automatic = input.correction ?? input.follow, { rework } = input;
  if (rework && (automatic || input.workflowStep || input.allowSupplements || input.readOnly)) throw new Error('Invalid member worker request.');
  const repo = input.repository && checkedPolicy(input.repository);
  if (repo && (automatic || input.workflowStep || input.allowSupplements)) throw Error('This run requires its original team base.');
  const repository = repo ? { id:repo.id, revision:repo.revision, commit:repo.commit! } : undefined;
  const step = input.workflowStep === undefined ? undefined
    : checkedWorkerStep(input.workflowStep, input.cardId, input.expectedRevision);
  if (step && automatic) throw Error(STEP_CHANGED);
  if (step) assertSafeModelContext([{ field: 'Workflow step', text: step.instruction }]);
  const stepDigest = step && workflowStepDigest(step);
  if (input.agent?.kind === 'claude') assertClaudeCardProfile(input.agent.args);
  const commands = input.commands === true && !input.readOnly && input.agent !== null && runRights(input.agent, true).type === 'commands';
  const studio = commands || (!input.readOnly && input.agent?.kind === 'codex') ? input.studio : undefined;
  const agent = commands ? commandAgent(input.agent!, { allowed: true, shared: true }, input.worktreeBase, { studio: studio !== undefined }) : input.agent;
  const receive = input.allowSupplements === true;
  if (receive && (input.correction || input.follow || !input.checkoutSession || !input.supplements ||
    !input.remote.teamRunSupplementWorker || !agent || !isVisualReviewer(agent)))
    throw Error('Nachträge benötigen ein bestätigtes Codex-Standardprofil und einen manuellen Start.');
  if (input.replayOnly && !input.readReplay) throw Error(REPLAY_CHANGED);
  if (!input.correction && !input.replayOnly) checkCodexReserve(agent?.kind);
  const launcher = agent && !input.correction ? resolveAgentLauncher(agent.command) : null;
  if (!input.correction && !launcher) throw new Error('The selected local agent CLI is unavailable.');
  if (agent?.kind === 'custom' && !agent.args.some((arg) => arg.includes('{prompt}'))) {
    throw new Error('The custom local agent must accept the task prompt explicitly.');
  }
  if (input.readOnly) requireReadableAgent(agent);
  else if (agent?.kind === 'claude') claudeRunArgs(agent.args);
  // Refuse an unknown choice before anything is reserved.
  composeStart([], input.leaveOut);
  await input.checkoutSession?.assertCurrent();
  const root = checkoutRoot(input.checkoutPath);
  if (rework && (repository?.commit ?? rework.now ?? rework.from.base) !== rework.from.base) throw new Error(REWORK_BASE_MOVED);
  const fullCopy = 'Die Nacharbeit braucht die vollständige Arbeitskopie. Prüfe zuerst deine Git-Auswahl.';
  if (input.readReplay && (automatic || rework || input.workflowStep || input.readOnly || receive || repo || input.studio ||
      !input.expectedMemberTask)) throw Error(REPLAY_CHANGED);
  if ((rework || input.readReplay) && input.checkoutChoice?.(root).selected.length) throw Error(fullCopy);
  let replay: CheckedReplay | undefined;
  let earlier = rework && await packEarlierWork(root, rework.from);
  const canCoordinate = input.remote.teamCoordination && input.remote.readTeamRunCoordination && input.remote.postTeamCoordination;
  const session = input.checkoutSession?.fingerprint
    ? { memberId: input.checkoutSession.memberId, fingerprint: input.checkoutSession.fingerprint }
    : await input.remote.checkoutSession?.(input.workspaceId);
  if (session && input.checkoutSession && session.memberId !== input.checkoutSession.memberId) throw new TeamRemoteAccessDeniedError(403);
  const localSession = async () => {
    await input.checkoutSession?.assertCurrent();
    if (session && !input.checkoutSession?.fingerprint) await input.remote.checkoutSession!(input.workspaceId, session);
  };
  const expected = input.expectedMemberTask;
  const files = { skills: input.skills?.part, pictures: input.pictures?.part, creations: input.creations?.part, blocks: input.blocks?.part };
  const makeParts = (title: string, card: Pick<MemberStart, 'description' | 'task'>, folder: MemberStart['folder'],
    seen: MemberStart['seen'], chat: boolean, planning?: string) => memberStartParts({
    cardId: input.cardId, title, ...card, replay: !!replay, decisions: input.decisions,
    ...(input.asked && { asked: input.asked({ title, description: card.description }) }), planning, models: input.creations?.models,
    ...(repo && { repository: repo }), roleContext: input.roleContext, ...files,
    ...(input.knowledge && { knowledge: { text: input.knowledge, count: input.knowledgeSources?.length ?? 0 } }),
    ...(step && { step }), receive, readOnly: input.readOnly, commands, studio: studio?.place, chat,
    ...(agent && { agentKind: agent.kind }), folder, seen, ...(rework && { rework }) });
  let materials: ReturnType<typeof memberMaterialVersions> = [];
  let selected: string[] | undefined;
  const readEarlier = async (task: MemberStart['task'], at?: string) => {
    if (repo || !task?.predecessors?.length) return;
    const seen = await seenPredecessorCode(input.remote, input, task.predecessors, { path: root, at }, session);
    if (input.checkoutChoice && task.predecessors.some(card => (seen.get(card.cardId) ?? card.code)?.reason === null)) {
      selected ??= [...input.checkoutChoice(root).selected];
      if (selected.length) await requireSelectedResults(input, task.predecessors, seen, root, at, selected, session);
    }
    return seen;
  };
  const requireResult = (task: MemberStart['task'], seen: MemberStart['seen']) => {
    // Separate repositories, rework on the original result and a targeted data
    // correction have their own inputs. A read-only role alone is no exemption.
    if (!repo && !rework && !input.correction) {
      requirePredecessorReports(seen);
      // Only a deliberate, preview-bound single start can omit the files. Never omit the warning too.
      const directChoice = !input.readReplay && task?.canStartApart && !step && !automatic && typeof expected === 'string' &&
        /^[a-f0-9]{64}$/.test(expected) && !input.leaveOut?.includes('predecessors');
      if (!directChoice && missingTeamResult(task?.predecessors, seen)) throw Error(MEMBER_CODE_REQUIRED);
    }
  };
  const checkPreview = (memberId: string, title: string, card: Pick<MemberStart, 'description' | 'task'>, base: string | undefined,
    seen: MemberStart['seen'], fresh = false) => {
    if (expected === undefined) return;
    const current = fresh && input.currentProgram?.();
    const profile = current ? current.agent : input.agent;
    const allowed = current ? current.commands && !input.readOnly && !!profile && runRights(profile, true).type === 'commands' : commands;
    if (typeof expected !== 'string' || !profile || !card.task || memberTaskStamp({ ...input, agent: profile,
      launcher, commands: allowed, memberId, title, ...card, repository: repo, base, seen, replayToken: replay?.token, materials }) !== expected) throw Error(MEMBER_TASK_CHANGED);
  };
  const readBrief = async (expectedMemberId: string) => {
    const { workspaceId, projectId, cardId, expectedRevision } = input;
    const brief = await input.remote.cardBrief?.({ workspaceId, projectId, cardId, expectedRevision, expectedMemberId, withTask: true });
    if (!brief?.task || brief.description === null || brief.memberId !== expectedMemberId || brief.revision !== expectedRevision ||
      brief.workspaceId !== workspaceId || brief.projectId !== projectId || brief.cardId !== cardId) throw Error(MEMBER_TASK_CHANGED);
    return { task: brief.task, memberId: brief.memberId, description: brief.description, base: brief.base };
  };
  if (expected !== undefined) {
    // Even a cancelled reservation replaces the latest run. Read only the current brief and Git evidence first.
    const expectedMemberId = session?.memberId ?? input.checkoutSession?.memberId;
    if (!expectedMemberId || !input.remote.memberRunForCard) throw Error(MEMBER_TASK_CHANGED);
    const brief = await readBrief(expectedMemberId);
    const { title, ...task } = brief.task, seen = await readEarlier(task, brief.base);
    await localSession();
    const card = { task, description: brief.description };
    requireResult(task, seen);
    if (input.readReplay) {
      if (!brief.base) throw Error(REPLAY_CHANGED);
      const compared = await input.readReplay(root, brief.base);
      if (compared.status !== 'ready' || !!compared.local !== !!input.replayOnly) throw Error(REPLAY_CHANGED);
      replay = compared;
    }
    // A changed file grant must not replace the last successful run with a cancelled reservation.
    if (Object.values(files).some(part => part?.text && !input.leaveOut?.some(id => id === part.id))) {
      const drafts = makeParts(title, card, repo ? undefined : { path: root, at: brief.base }, seen, input.chat === true);
      materials = memberMaterialVersions(composeStart(drafts, input.leaveOut).parts, drafts);
    }
    checkPreview(brief.memberId, title, card, brief.base, seen);
    if (input.currentProgram) checkPreview(brief.memberId, title, card, brief.base, seen, true);
    if (input.signal?.aborted) throw new Error('Member run was stopped before reservation.');
  }
  const reserve = automatic ? await automatic.reserve(input.mutationId) :
    await input.remote.reserveMemberRun({ workspaceId: input.workspaceId, projectId: input.projectId,
    ...(repository && { repository }), ...(replay?.local ? { replayOnly: replay.local } :
      agent && { agent: reportedRunAgent(agent, input.effort ?? null) }), ...(input.readOnly && { access: 'read-only' as const }),
    cardId: input.cardId, deviceId: input.deviceId, expectedRevision: input.expectedRevision,
    mutationId: input.mutationId, ...(input.checkoutSession ? { expectedMemberId: input.checkoutSession.memberId } : {}),
    ...(stepDigest && { stepDigest }), ...(canCoordinate ? { coordinationVersion: 1 } : {}) });
  confirmedRun(reserve.run, input);
  const run = reserve.run;
  studio?.named(run.cardTitle, run.id);
  const target = { workspaceId: input.workspaceId, projectId: input.projectId,
    runId: run.id, deviceId: input.deviceId };
  const reportTarget = { ...target, expectedMemberId: run.actorId };
  const evidence = new CommandEvidence();
  /** Display history for the run monitor. */
  let printed = '';
  let unwatch: (() => void) | undefined;
  const emit = (type: 'state' | 'output' | 'raw', data: string) => {
    try { input.onEvent?.({ type, data, actorId: run.actorId, runId: run.id }); }
    catch { /* A local view cannot change the durable run. */ }
  };
  let claimed = false;
  let bridge: TeamAgentBridge | undefined;
  let prepared: Awaited<ReturnType<typeof prepareEarlierWork>>;
  try {
    if (input.signal?.aborted) throw new Error('Member run was stopped before claim.');
    if (run.state !== 'reserved') throw new Error('This member run has already been claimed or completed.');
    if (reserve.stepDigest !== stepDigest) throw Error(STEP_CHANGED);
    await input.checkoutSession?.assertCurrent();
    const folder = repo ? undefined : { path: root, at: earlier?.head ?? run.baseCommit };
    let seen = await readEarlier(run.task, folder?.at);
    const verifyTask = (from: TeamMemberRun, fresh = false) => {
      requireResult(from.task, seen);
      if (expected !== undefined) checkPreview(from.actorId, from.cardTitle, memberCardText(from),
        expected.startsWith('legacy:') ? undefined : from.baseCommit, seen, fresh);
    };
    verifyTask(run);
    const head = git(root, ['rev-parse', '--verify', 'HEAD']);
    // With an own base the card needs its commit, not the branch that is checked out. The checkout itself is never switched.
    if (run.baseBranch) requireBase(root, run.baseCommit);
    // The project folder may have gone on, for example with an adopted result. Every run gets its own folder from the shared commit anyway.
    else if (head !== run.baseCommit) requireBase(root, run.baseCommit, 'Local checkout has a different Git HEAD from the host. Fetch and select the matching commit first.');
    if (rework && run.baseCommit !== rework.from.base) throw new Error(REWORK_BASE_MOVED);
    const planningContext = run.cardPlanningContext ?? '';
    const binding = reserve.coordination;
    if (!!run.replayOnly !== !!replay?.local || (replay && (binding || run.baseBranch || run.readOnly))) throw Error(REPLAY_CHANGED);
    if (repository && (binding || run.baseCommit !== repository.commit)) throw Error('The confirmed repository base changed.');
    const verify = (snapshot: TeamCoordinationSnapshot) => {
      if (!binding || snapshot.workspaceId !== run.workspaceId || snapshot.projectId !== run.projectId ||
        snapshot.cardId !== run.cardId) throw new Error('Invalid coordination scope.');
      return requireCurrentGroup(snapshot.group, run.cardId, binding);
    };
    let agreement: string | undefined;
    let check: TeamManagerCheck | undefined;
    if (binding) {
      if (!canCoordinate) throw new Error('Update Branchloom to use this team agreement.');
      const current = verify(await input.remote.teamCoordination!({ workspaceId: run.workspaceId,
        projectId: run.projectId, cardId: run.cardId, expectedMemberId: run.actorId }));
      agreement = current.agreement;
      check = current.check;
    }
    if ((binding && !input.correction) || receive) {
      bridge = new TeamAgentBridge();
      await bridge.start();
    }
    if (input.follow && !binding) throw new Error('Die Absprache für diesen Folgestart fehlt.');
    if (input.correction && (!binding || check?.kind !== 'json-fields' || check.recordsCardId !== run.cardId))
      throw new Error('Die Absprache für diese Korrektur hat sich geändert.');
    // Cards of an agreement ask their questions there.
    const talks = input.chat === true && !binding;
    // The local reading of earlier cards belongs only to the exact response it was made for.
    const partsOf = (from: TeamMemberRun) => makeParts(run.cardTitle, memberCardText(from), folder, seen, talks, planningContext);
    let parts = partsOf(run), start = composeStart(parts, input.leaveOut, input.expectedRules);
    if (start.surplus) throw new Error('Member task prompt is too long.');
    if (!isAbsolute(input.worktreeBase)) throw new Error('Member worktree directory must be absolute.');
    await input.checkoutSession?.assertCurrent();
    mkdirSync(input.worktreeBase, { recursive: true });
    const base = realpathSync.native(input.worktreeBase);
    if (within(root, base) || within(base, root)) throw new Error('Member worktree directory must be outside the selected checkout.');
    const path = memberWorktreeDestination(base, input.projectId, run.id);
    const parent = dirname(path);
    mkdirSync(parent, { recursive: true });
    if (!within(base, realpathSync.native(parent))) throw new Error('Member worktree directory was redirected.');
    if (existsSync(path)) throw new Error('A local worktree already exists for this run. Review it before any new start.');
    const branch = `branchloom/member-${run.id}`;
    const choice = input.checkoutChoice?.(root);
    if ((replay || earlier) && choice?.selected.length) throw Error(fullCopy);
    if (selected && JSON.stringify(selected) !== JSON.stringify(choice?.selected)) throw Error(MEMBER_TASK_CHANGED);
    selected = [...(choice?.selected ?? [])];
    createCheckout({ root, path, branch, commit: run.baseCommit, running: choice?.running ?? 0, selected });
    if (git(path, ['rev-parse', '--verify', 'HEAD']) !== run.baseCommit) throw new Error('Member worktree was created at an unexpected Git base.');
    if (replay) earlier = await applyCorrectionReplay(path, run.baseCommit, replay, input.signal);
    else if (earlier) await unpackEarlierWork(path, earlier);
    if (earlier) prepared = await prepareEarlierWork(path, earlier, input.signal);
    const expanded = earlier || expected !== undefined
      ? await materializedWork(path, earlier?.head ?? run.baseCommit, input.signal).catch((error: unknown) => {
        if (input.signal?.aborted) throw new Error('Member run was stopped before claim.');
        if (error instanceof MissingLfsObject) throw error;
        throw Error(MEMBER_TASK_CHANGED);
      })
      : undefined;
    if (input.signal?.aborted) throw new Error('Member run was stopped before claim.');
    // The prompt can be rebuilt after claim. Check the CLI once, before accepting any work.
    const studioOff = !studio && !input.readOnly && !replay?.local && agent?.kind === 'codex' && launcher && !agent.args.includes('--ignore-user-config')
      ? codexWithoutPersonalStudio(launcher, [], path) : [];
    if (input.signal?.aborted) throw new Error('Member run was stopped before claim.');
    const launchArgs = (prompt: string) => {
      if (!agent || !launcher) throw new Error('Missing local CLI.');
      return memberLaunchArgs(studio ? studioCodexProfile(agent) : agent, launcher, prompt, input.effort ?? null, input.readOnly === true, path, [
        ...studioOff, ...includedFileArgs(start.parts, input.skills, input.pictures, input.creations, input.blocks),
        ...(studio && agent.kind === 'codex' ? studioCodexArgs(studio.environment) : [])]);
    };
    const unlinkedArgs = binding || replay?.local ? null : launchArgs(start.text);
    if (unlinkedArgs && commandLineSurplus(launcher!.executable, unlinkedArgs)) throw new Error('Member task prompt is too long.');
    const asksHandoff = run.task?.previous !== undefined && !repo;
    input.trace?.claiming(run, { sharePaths: repo?.visibility !== 'public', handoff: asksHandoff });
    // A failed or lost claim response is uncertain. No automatic retry or process start follows it.
    const channel = receive ? newSupplementProof() : undefined;
    if (replay) await replay.check();
    const response = await input.remote.claimMemberRun({ ...target, ...(binding && { coordination: binding }),
      ...(repository && { repository }),
      ...(channel && { supplementDigest: channel.digest }),
      ...(input.knowledge && { knowledge: input.knowledgeSources }) });
    confirmedRun(response.run, input);
    // Whoever holds this run already is somebody else.
    if (response.run.id === run.id && !response.claimed) input.trace?.settled();
    if (!response.claimed || response.run.id !== run.id || response.run.state !== 'dispatching') {
      throw new Error('Member run claim is uncertain or already used. Inspect it before starting another process.');
    }
    // A confirmed dispatch already belongs to this device. A changed step needs a terminal report.
    const changed = response.run.baseCommit !== run.baseCommit ||
      response.run.cardTitle !== run.cardTitle || response.run.cardBrief !== run.cardBrief ||
      response.run.designProofRevision !== run.designProofRevision ||
      JSON.stringify(response.run.task && fixedTask(response.run.task)) !== JSON.stringify(run.task && fixedTask(run.task)) ||
      (response.run.cardPlanningContext ?? '') !== planningContext;
    if (response.run.actorId !== run.actorId || (changed && input.expectedMemberTask === undefined)) {
      throw new Error('Member run changed between reservation and claim. Inspect it before starting another process.');
    }
    claimed = true;
    let started = false;
    let describes = false;
    let startError: string | undefined;
    let processResult: number | null = null;
    let patchIncomplete = false;
    let runningReport: Promise<void> | null = null;
    let heartbeat: NodeJS.Timeout | null = null;
    let launchGroup: import('../shared/team-coordination').TeamCoordinationGroup | undefined;
    let childAlive = false;
    let reportRejected = false;
    let coordinatorOffline = false;
    const accessStop = new AbortController();
    const localSignal = input.signal ? AbortSignal.any([input.signal, accessStop.signal]) : accessStop.signal;
    const sendRunningReport = () => {
      if (!childAlive || reportRejected || runningReport) return;
      runningReport = Promise.resolve().then(() => input.checkoutSession?.assertCurrent())
        .then(() => {
          input.follow?.assertLocal();
          return input.remote.reportMemberRun({ ...reportTarget, state: 'running' });
        })
        .then((reported) => {
          if (reported.id !== run.id || reported.workspaceId !== run.workspaceId ||
            reported.projectId !== run.projectId || reported.cardId !== run.cardId ||
            reported.actorId !== run.actorId || reported.deviceId !== run.deviceId ||
            reported.state !== 'running') {
            reportRejected = true;
            if (automatic || repository) accessStop.abort();
            emit('state', 'Coordinator did not confirm this member run. Review its status.');
            return;
          }
          if (coordinatorOffline) emit('state', 'Coordinator is available again; the local process continues.');
          coordinatorOffline = false;
          if (reported.stopRequestedAt && !accessStop.signal.aborted) {
            emit('state', 'Coordinator requested a stop; stopping this local agent.');
            accessStop.abort();
          }
        }, (error: unknown) => {
          // Silence says nothing about the run or the access to a repository. The next report asks again.
          const offline = isTeamSilence(error);
          if (automatic || repository && !offline) {
            reportRejected = true;
            accessStop.abort();
            emit('state', 'Stopp angefordert. Die Freigabe wurde nicht mehr bestätigt.');
          } else if (offline) {
            if (!coordinatorOffline) emit('state', 'Coordinator is unavailable; the local process continues.');
            coordinatorOffline = true;
          } else if (error instanceof TeamRemoteAccessDeniedError) {
            reportRejected = true;
            emit('state', 'Coordinator denied this run; stopping the local agent. Its final status needs review.');
            accessStop.abort();
          } else {
            reportRejected = true;
            emit('state', 'Coordinator rejected this member run update. Review its status.');
          }
        }).finally(() => { runningReport = null; });
    };
    const revoke = () => { bridge?.revoke(run.id); if (receive) input.supplements?.close(run.id); };
    let designProofPath: string | undefined;
    let left: TeamRunNotes['notes'] | undefined;
    let said: { message: string; report: ChatReport } | undefined, playtest = false;
    try {
      let teamEnvironment: typeof NO_TEAM_AGENT_ACCESS | undefined;
      let args = unlinkedArgs;
      // Only the claim says what the earlier cards left. Meanwhile somebody may have corrected or deleted it.
      if (response.stepDigest !== stepDigest) { startError = STEP_CHANGED; throw Error(startError); }
      if (changed) throw Error(MEMBER_TASK_CHANGED);
      seen = await readEarlier(response.run.task, folder?.at);
      verifyTask(response.run);
      parts = partsOf(response.run);
      const reports: string[] = [];
      if (args) {
        start = composeStart(parts, input.leaveOut, input.expectedRules, reports);
        if (start.surplus) throw new Error('Member task prompt is too long.');
        args = launchArgs(start.text);
      }
      let context: RunContextCounts = { addedCharacters: 0 };
      const launched: LocalRunLaunch | undefined = agent ? { provider: agent.kind, model: agent.model, effort: input.effort ?? null } : undefined;
      const supplement = channel && !localSignal.aborted && !response.run.stopRequestedAt
        ? await input.supplements!.register({ workspaceId: run.workspaceId, expectedMemberId: run.actorId,
          projectId: run.projectId, cardId: run.cardId, runId: run.id }, run.deviceId, channel.proof,
          command => input.remote.teamRunSupplementWorker!(command), async () => {
            localSignal.throwIfAborted();
            await input.checkoutSession!.assertCurrent();
            localSignal.throwIfAborted();
          }) : undefined;
      if (response.run.stopRequestedAt || localSignal.aborted) {
        startError = 'Agent nicht gestartet. Der Lauf wurde vor dem Start gestoppt.';
      } else if (binding && bridge) {
        // Worktree preparation can take time. Only the run-bound read after the claim may supply launch messages.
        const scope = { ...target, cardId: run.cardId, groupId: binding.id, revision: binding.revision };
        const read = async () => verify(await input.remote.readTeamRunCoordination!(scope));
        startError = 'Agent nicht gestartet. Die Team-Absprache konnte nicht bestätigt werden. Prüfe Verbindung und Freigabe.';
        await input.checkoutSession?.assertCurrent();
        localSignal.throwIfAborted();
        const current = await read();
        await input.checkoutSession?.assertCurrent();
        launchGroup = current;
        if (current.agreement !== agreement || JSON.stringify(current.check) !== JSON.stringify(check))
          throw new Error('Team agreement changed.');
        const launch = teamAgentLaunch(current, run.cardId, false, agent?.kind === 'codex',
          counts => { context = counts; }, run.cardTitle, response.handoff);
        start = composeStart([...parts, { id: 'team', text: launch.text }], input.leaveOut, input.expectedRules, reports);
        if (start.surplus) {
          startError = AGREEMENT_TOO_LONG;
          throw new Error(startError);
        }
        localSignal.throwIfAborted();
        args = launchArgs(start.text);
        teamEnvironment = bridge.authorize({ runId: run.id, cardId: run.cardId, group: binding, handoff: response.handoff, read, supplement,
          initialRead: launch.initialRead, assertCurrent: input.checkoutSession?.assertCurrent,
          post: async (message) => verify(await input.remote.postTeamCoordination!({ ...scope, ...message,
            expectedMemberId: run.actorId })) });
        if (launcher && agent?.kind === 'codex') args.splice(launcher.prefixArgs.length, 0, ...teamCodexArgs(teamEnvironment));
        localSignal.addEventListener('abort', revoke, { once: true });
        startError = undefined;
      } else if (supplement && bridge && args && launcher) {
        teamEnvironment = bridge.authorize({ runId: run.id, cardId: run.cardId, supplement });
        args.splice(launcher.prefixArgs.length, 0, ...teamCodexArgs(teamEnvironment));
        localSignal.addEventListener('abort', revoke, { once: true });
      }
      await input.checkoutSession?.assertCurrent();
      if (input.follow && args && !startError) {
        await input.follow.check(run, response.handoff, launchGroup);
        localSignal.throwIfAborted();
      }
      // A member can withdraw shared words without changing the card or stopping this dispatch.
      // Compare only the reports actually included, never replace them with unconfirmed text.
      const previous = start.parts.some(part => part.id === 'previous') ? response.run.task?.previous : undefined;
      // A producer can lose permission or its workflow confirmation without
      // stopping this consumer's dispatch, even if it sent no handoff text.
      const inputs = !repo ? response.run.task?.predecessors : undefined;
      const parents = expected !== undefined || inputs?.some(card => card.correction) ? inputs : undefined;
      if ((args || replay?.local) && !startError && (previous?.notes || reports.length || parents?.length)) {
        startError = MEMBER_TASK_CHANGED;
        await localSession();
        const { task, base } = await readBrief(run.actorId);
        await localSession();
        localSignal.throwIfAborted();
        if (parents?.length) {
          // A fresh brief drops blocked results. Compare the selected basis and
          // evidence only. Omitted private reports never enter this comparison.
          const evidence = (cards: NonNullable<typeof parents>) => JSON.stringify(cards.map(
            ({ cardId, title, done, at, changed, git, code, correction, reviewed }) =>
              [cardId, title, done, at, changed, git, code, ...(correction ? [correction] : []), ...(reviewed ? [reviewed] : [])]));
          if (base !== (expected?.startsWith('legacy:') ? undefined : run.baseCommit) ||
            task.canStartApart !== response.run.task?.canStartApart ||
            task.completionVersion !== response.run.task?.completionVersion ||
            !task.predecessors || evidence(task.predecessors) !== evidence(parents)) throw Error(startError);
        }
        const same = (a: TeamRunNotes['notes'], b: TeamRunNotes['notes']) => a && b && handoffFields.every(key => a[key] === b[key]);
        if (previous?.notes && (!task.previous || task.previous.runId !== previous.runId || task.previous.edited !== previous.edited ||
          task.previous.onHost !== previous.onHost || task.previous.moved !== previous.moved ||
          !same(previous.notes, task.previous.notes))) throw Error(startError);
        for (const cardId of reports) {
          const prior = response.run.task?.predecessors?.filter(card => card.cardId === cardId);
          const fresh = task.predecessors?.filter(card => card.cardId === cardId);
          if (prior?.length !== 1 || fresh?.length !== 1 || prior[0]!.at !== fresh[0]!.at ||
            prior[0]!.corrected !== fresh[0]!.corrected || !same(prior[0]!.notes, fresh[0]!.notes)) throw Error(startError);
        }
        startError = undefined;
      }
      // Reading a predecessor can still succeed after this worker lost the right to start.
      // Real clients have this endpoint. Only an unbound local adapter may have no status reader.
      const confirmDispatch = async (signal = localSignal) => {
        if (!input.remote.memberRunForCard && !session && expected === undefined) return;
        startError = RUN_UNCONFIRMED;
        if (replay) await whileStarting(signal, replay.check);
        const current = input.remote.memberRunForCard && await whileStarting(signal, () =>
          input.remote.memberRunForCard!({ workspaceId: run.workspaceId, projectId: run.projectId, cardId: run.cardId }, session));
        await whileStarting(signal, localSession);
        signal.throwIfAborted();
        if (!current || current.id !== run.id || current.actorId !== run.actorId || current.deviceId !== run.deviceId ||
          (session && current.actorId !== session.memberId) || current.workspaceId !== run.workspaceId || current.projectId !== run.projectId || current.cardId !== run.cardId ||
          current.cardRevision !== run.cardRevision || current.baseCommit !== run.baseCommit || current.state !== 'dispatching' ||
          current.codeHidden || !!current.replayOnly !== !!replay?.local || current.stopRequestedAt !== null) throw Error(startError);
        startError = undefined;
      };
      if (!startError) await confirmDispatch();
      if (replay?.local && !startError) {
        // This is a local Git operation. It gets its own run and review, never a model,
        // a CLI invocation, an agent receipt or a fabricated test result.
        startError = REPLAY_CHANGED;
        if (!response.run.replayOnly || !earlier || !prepared || !run.replayOnly) throw Error(startError);
        const running = await input.remote.reportMemberRun({ ...reportTarget, state: 'running' });
        if (running.id !== run.id || running.state !== 'running' || running.stopRequestedAt != null ||
            running.actorId !== run.actorId || running.deviceId !== run.deviceId) throw Error(startError);
        await replay.check();
        await localSession();
        localSignal.throwIfAborted();
        if (!await matchesEarlierWork(path, earlier, expanded, prepared, localSignal)) throw Error(startError);
        localSignal.throwIfAborted();
        started = true;
        processResult = 0;
        startError = undefined;
      } else if (input.correction && !startError) {
        startError = 'Keine Korrektur übernommen. Prüfe die Freigabe, die Dateien und den Modellbefund.';
        childAlive = true;
        sendRunningReport();
        await runningReport;
        localSignal.throwIfAborted();
        heartbeat = setInterval(sendRunningReport, 4_000);
        heartbeat.unref();
        emit('state', input.correction.localOnly ? 'Branchloom prüft die Datentypen lokal. Kein Modellaufruf.'
          : 'Codex prüft die Datentypen. Die ursprüngliche Arbeitskopie bleibt erhalten.');
        started = true;
        await input.correction.execute(run, path, localSignal, (tokens, promptCharacters) => {
          try { input.onUsage?.(run, tokens, { addedCharacters: 0, promptCharacters }); } catch { /* Optional local metrics. */ }
        });
        localSignal.throwIfAborted();
        processResult = 0;
        startError = undefined;
      } else {
        // The bridge to the team adds to the line, so the whole of it is only known here.
        if (args && launcher && !startError && commandLineSurplus(launcher.executable, args)) startError = AGREEMENT_TOO_LONG;
        if (args && launcher && !startError && (expected !== undefined || earlier)) {
          // A slow checkout must leave the main process free to accept Stop. Both comparisons
          // share one deadline. No claim or launch is repeated.
          const deadline = AbortSignal.timeout(30_000);
          const signal = AbortSignal.any([localSignal, deadline]);
          const checkFolder = async () => {
            startError = MEMBER_TASK_CHANGED;
            const point = await checkTeamLaunchGit(path, earlier?.head ?? run.baseCommit, signal);
            const matches = earlier || expanded?.size
              ? await matchesEarlierWork(path, earlier ?? { head: run.baseCommit }, expanded, prepared, signal)
              : !point.dirty;
            if (!matches) throw Error(MEMBER_TASK_CHANGED);
            signal.throwIfAborted();
          };
          try {
            const began = performance.now();
            await checkFolder();
            // The dispatch may have been withdrawn during a long scan. Read it again once,
            // then cover changes made in the folder during that server round trip as well.
            if (performance.now() - began > 3600 && input.remote.memberRunForCard) {
              await confirmDispatch(signal);
              await checkFolder();
            }
            await whileStarting(signal, localSession);
            signal.throwIfAborted();
            startError = undefined;
          } catch (error) {
            if (deadline.aborted) startError = 'Agent nicht gestartet. Die Prüfung des Arbeitsordners und der Freigabe hat länger als 30 Sekunden gedauert. Öffne die Karte erneut und versuche es noch einmal.';
            throw error;
          } finally { prepared?.close(); }
        }
        // Check the remaining local choices after the last await, immediately before spawn.
        localSignal.throwIfAborted();
        if (args && launcher && !startError) {
          try { assertSkillAccess(start.parts, input.skills); }
          catch { startError = 'Die Skills für diesen Auftrag haben sich geändert oder sind nicht mehr lesbar. Prüfe den Auftrag erneut.'; }
        }
        if (args && launcher && !startError && start.parts.some(part => part.id === 'pictures')) {
          try { input.pictures?.assertCurrent?.(); }
          catch { startError = 'Die Bilder dieser Aufgabe haben sich geändert. Prüfe den Auftrag erneut.'; }
        }
        if (args && launcher && !startError && input.checkoutChoice) {
          try {
            if (JSON.stringify(input.checkoutChoice(root).selected) !== JSON.stringify(selected)) startError = MEMBER_TASK_CHANGED;
          } catch { startError = MEMBER_TASK_CHANGED; }
        }
        if (args && launcher && !startError && (expected !== undefined || earlier)) {
          try {
            // The final agreement and any shortening determine the actual CLI folders.
            if (expected !== undefined) materials = memberMaterialVersions(start.parts, parts);
            verifyTask(response.run, true);
          } catch { startError = MEMBER_TASK_CHANGED; }
        }
        if (args && launcher && !startError) checkCodexReserve(agent?.kind);
        if (args && !startError) emit('state', 'Local agent starting in an isolated worktree.');
        if (args && !startError && run.designProofRevision && !input.readOnly && !localSignal.aborted) {
          try {
            designProofPath = input.designProofCollector?.create({ id: run.id, projectId: run.projectId, cardId: run.cardId,
              cardTitle: run.cardTitle, revision: run.designProofRevision,
              team: { workspaceId: run.workspaceId, memberId: run.actorId } });
          } catch { emit('state', 'Lokale Screenshot-Ablage nicht verfügbar.'); }
        }
        describes = Boolean(args && launcher && !startError && input.onModels && start.text.includes(`${CARD_MODELS}/`)) && openCardModels(path, input.cardId);
        processResult = !args || !launcher || startError ? null : await runLocalMemberProcess({ executable: launcher.executable, args, cwd: path, teamEnvironment,
          agentKind: agent?.kind,
          designProofPath, protectSupplement: receive, commands, studioEnvironment: studio?.environment, trace: input.trace, onClaudeSignIn: input.onClaudeSignIn, onIncompleteFileChange: () => { patchIncomplete = true; },
          codexJson: agent?.kind === 'codex', claudeJson: agent?.kind === 'claude' && streamsClaude(args), onEvent: (event) => emit(event.type, event.data), signal: localSignal,
          ...(start.parts.some(({ id }) => id === 'report' || id === 'creations') && { onFinalMessage: (message: string) => {
            const { found, rest: text } = input.onMissing ? readNeeds(message) : { found: [], rest: message };
            input.onMissing?.(found);
            left = requestedHandoff(text);
            if (talks) said = { message: text, report: { result: clip(left?.new.split('\n').find(line => line.trim())?.trim() ?? '', RESULT_LENGTH) || null,
              question: input.readOnly || step ? null : handoffQuestion(text, QUESTION_LENGTH) } };
          } }),
          ...(talks && { evidence, onPrinted: (text: string) => { printed = (printed + text).slice(-MAX_PRINTED); }, onWatch: (sign: () => RunSign | null) => { unwatch = input.watch?.(run.id, () => ({ output: printed, sign: sign() })); } }),
          onUsage: (usage, receipt) => input.onUsage?.(run, usage, context, launched && { ...launched, ...receipt, model: receipt?.model ?? launched.model }), onSpawn: () => {
            started = true;
            try { rework?.claimed?.(run.id); } catch { /* The process still needs its heartbeat and terminal report. */ }
            left = null;
            try { input.onUsage?.(run, null, context, launched); } catch { /* Telemetry is optional. */ }
            try { input.onStartPackage?.(run, { characters: start.characters, parts: start.parts, left: start.left }); }
            catch { /* The list of parts is only for looking it up. */ }
            childAlive = true;
            input.follow?.started();
            sendRunningReport();
            heartbeat = setInterval(sendRunningReport, input.follow ? 4_000 : RUN_HEARTBEAT_MS);
            heartbeat.unref();
          } });
      }
    } catch (error) {
      if (error instanceof ProcessStopUnconfirmedError) throw error;
      if (localSignal.aborted) startError = input.follow ? 'Vorgemerkter Lauf gestoppt.' : input.correction ? 'Korrektur gestoppt.'
        : 'Agent nicht gestartet. Der Lauf wurde vor dem Start gestoppt.';
      else if (error instanceof PredecessorReportError || error instanceof Error &&
        (error.message === MEMBER_TASK_CHANGED || error.message === MEMBER_CODE_REQUIRED)) startError = error.message;
      else if (error instanceof TeamRemoteAccessDeniedError) {
        reportRejected = true;
        startError = 'Agent nicht gestartet. Prüfe, ob der Lauf gestoppt oder dein Teamzugriff entzogen wurde.';
      }
      processResult = null;
    } finally {
      revoke();
      unwatch?.();
      // The team still counts the run as alive while its last changes in the game are saved.
      const inStudio = await studio?.finish().catch(() => null);
      if (inStudio) { emit('output', `\n[${studioReport(inStudio)}]\n`); playtest = inStudio.plays > 0; }
      if (designProofPath) {
        try { input.designProofCollector?.finish(run.id, processResult === 0 && !patchIncomplete && !localSignal.aborted && !reportRejected); }
        catch { emit('state', 'Kein Screenshot gespeichert.'); }
      }
      localSignal.removeEventListener('abort', revoke);
      childAlive = false;
      if (heartbeat) clearInterval(heartbeat);
    }
    input.trace?.ended();
    if (runningReport) await runningReport;
    // Platform-specific failure codes (for example Windows NTSTATUS) cannot be sent as portable
    // exit codes. Never truncate to a byte: that could turn a failure into success.
    if (processResult !== null && (!Number.isSafeInteger(processResult) || processResult < 0 || processResult > 255))
      processResult = null;
    // The folder with them is gone before anybody compares files.
    if (describes) {
      const taken = takeCardModels(path, input.cardId);
      let line = '';
      try { if (!reportRejected) line = input.onModels!(taken); } catch { /* The work of the agent counts, also when its models find no place. */ }
      if (line) emit('output', `\n[${line}]\n`);
    }
    let paths: string[] = [];
    try {
      if (started) paths = collectTeamMemberChangedPaths(path, run.baseCommit,repo?.visibility === 'public'
        ? all => publicResultPathsAllowed(all,repo.privatePaths) : undefined);
    } catch (error) {
      processResult = null;
      if (error instanceof Error && error.message === 'Protected repository changes require review.') {
        startError = 'A protected path was changed in a public repository. Review the local result before continuing.';
      }
    }
    if (replay?.local && processResult === 0 &&
        JSON.stringify([...paths].sort()) !== JSON.stringify(replay.files.map(file => file.path).sort())) {
      processResult = null;
      startError = REPLAY_CHANGED;
    }
    if (patchIncomplete && !localSignal.aborted) startError = CODEX_PATCH_INCOMPLETE;
    const wrote = input.readOnly === true && paths.length > 0;
    if (wrote) startError = 'This column only allowed reading, but files were changed. Review the local result before continuing.';
    if (automatic && processResult === 0 && !patchIncomplete) {
      // Keep cancellation open until the last account check. Once the success report is dispatched,
      // only the coordinator can tell whether it committed, so the UI must not promise a late stop.
      try {
        await input.checkoutSession?.assertCurrent();
        localSignal.throwIfAborted();
        if (input.follow) await input.follow.check(run, response.handoff, launchGroup);
        localSignal.throwIfAborted();
        automatic.reporting();
      } catch { processResult = null; startError = 'Lauf gestoppt. Freigabe und Konto prüfen.'; }
    }
    const state = processResult === 0 && !patchIncomplete && !wrote && !localSignal.aborted ? 'succeeded' : 'failed';
    const sharedPaths = repo && (repo.visibility !== 'public' || state !== 'succeeded') ? [] : paths;
    const proof = check && binding && state === 'succeeded'
      ? collectManagerProof({ check, groupId: binding.id, revision: binding.revision, cardId: run.cardId,
        worktreePath: path, changedPaths: paths }) : null;
    if (binding && state === 'succeeded' && input.onCoordinatedResult) {
      try { input.onCoordinatedResult(run, binding, [...paths]); }
      catch { emit('state', 'Für die gemeinsame Vorschau konnte kein lokaler Dateinachweis erstellt werden.'); }
    }
    if (said) {
      const { message, report } = said, card = memberCardText(response.run);
      // The handoff includes earlier work. A quote must come from this reply alone.
      const changes = async () => {
        if (earlier && !earlier.clean) return null;
        const found = await folderWork(run.cardId, path, earlier?.head ?? run.baseCommit);
        return 'missing' in found || found.mixed ? null : found;
      };
      let work: ReturnType<typeof changes> | undefined;
      const points = state === 'succeeded' && !report.question && agent && showsPoints({ chat: talks, receive, agentKind: agent.kind, readOnly: input.readOnly, step })
        ? await lookUpPoints(memberPoints(card), safeClaims(takeProof(message).claims), { files: () => work ??= changes(),
          commands: evidence.runs(), picture: () => false, playtest }).catch(() => []) : [];
      input.onReport?.({ ...report, ...(points.length && { points }) });
    }
    // Where nobody asks for a handoff, the team server learns nothing about commits either.
    const handoff = left !== undefined && asksHandoff ? { handoff: { notes: left, git: runGit(path, run.baseCommit) } } : {};
    const receipt = { ...(proof && { managerProof: proof }), ...handoff, ...(state === 'failed' && input.signal?.aborted && { stopped: true as const }) };
    const terminalReport: PendingTeamMemberReport = { workspaceId: run.workspaceId,
      projectId: run.projectId, cardId: run.cardId, runId: run.id, actorId: run.actorId,
      deviceId: run.deviceId, state, exitCode: processResult, changedPaths: sharedPaths, ...receipt };
    const result = (reportConfirmed: boolean): TeamMemberWorkerResult => {
      if (startError) {
        if (!reportConfirmed) startError += ' Die Bestätigung des Teamservers steht aus.';
        emit('state', startError);
      }
      return { runId: run.id, state, exitCode: processResult, worktreePath: path, changedPaths: paths,
        reportConfirmed, ...(startError ? { startError } : {}), ...(state === 'failed' && localSignal.aborted && { stopped: true as const }) };
    };
    // Automatic actions have a short-lived, non-renewable grant. An offline retry may release the card on
    // failure, but may never resurrect an unconfirmed successful automatic run.
    const queue = automatic && state === 'succeeded' ? undefined : input.reportOutbox;
    if (queue) {
      try {
        await queue.enqueue(terminalReport, async () => {
          if (reportRejected) throw new Error('The coordinator did not confirm this member run.');
          await input.checkoutSession?.assertCurrent();
        });
      } catch {
        emit('state', 'Final report could not be stored locally. The coordinator run remains uncertain.');
        return result(false);
      }
      input.trace?.settled();
    }
    let reportConfirmed = false;
    try {
      if (!automatic || state !== 'succeeded') await input.checkoutSession?.assertCurrent();
      const reported = await input.remote.reportMemberRun({ ...reportTarget, state, exitCode: processResult, changedPaths: sharedPaths, ...receipt });
      reportConfirmed = reported.id === run.id && reported.workspaceId === run.workspaceId &&
        reported.projectId === run.projectId && reported.cardId === run.cardId &&
        reported.actorId === run.actorId && reported.deviceId === run.deviceId &&
        reported.state === state && reported.exitCode === processResult &&
        Array.isArray(reported.changedPaths) && reported.changedPaths.length === sharedPaths.length &&
        reported.changedPaths.every((path, index) => path === sharedPaths[index]);
    } catch { /* The local result remains available to inspect. */ }
    if (reportConfirmed) input.trace?.settled();
    if (reportConfirmed && queue) {
      try { await queue.acknowledge(terminalReport); }
      catch { emit('state', 'Coordinator confirmed the result, but the local retry record remains pending.'); }
    }
    if (!reportConfirmed) emit('state', 'Final result is local; coordinator confirmation is unavailable.');
    if (!startError && replay?.local) {
      emit('state', state === 'succeeded'
        ? 'Ohne Agent auf den Teamstand gebracht. Prüfung und Übernahme stehen noch aus.'
        : 'Lokaler Vergleich abgebrochen. Prüfe deinen bisherigen Beitrag erneut.');
    } else if (!startError) emit('state', state === 'succeeded' ? 'Local agent finished.' : 'Local agent failed or was stopped.');
    return result(reportConfirmed);
  } catch (error) {
    if (!claimed && run.state === 'reserved') {
      try { await input.remote.cancelMemberRun(target); input.trace?.settled(); }
      catch { /* The coordinator may be unreachable or the claim may be uncertain. */ }
    }
    throw error;
  } finally {
    try { prepared?.close(); }
    finally { bridge?.close(); input.trace?.close(); }
  }
}
