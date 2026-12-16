import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, extname, isAbsolute, join, relative as relativePath, resolve } from 'node:path';
import { spawn as spawnPty } from 'node-pty';
import type { AgentCapability, AgentDetection, AgentPreset, Column, ColumnEffort, Session, SessionEvent } from '../shared/types';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import type { CardMemorySelection } from '../shared/card-memory';
import { resolveCardMemory } from './card-memory';
import { columnSettings } from '../shared/column-settings';
import { StudioStore } from './store';
import { ensureCardWorktree } from './git-worktree';
import { cardRunGate, reserveCardSession } from './parallel-runs';
import { buildAntigravityArgs } from './antigravity';
import { projectCodexWorkflowAccess } from './project-agent-rights';
import type { CodexWorkflowAccessMode } from '../shared/project-agent-rights';
import { CodexJsonlOutput } from './codex-jsonl';
import { recordCodexObservedEvents } from './codex-observed-events';
import { recordGitCaptureSettled, recordProcessExited, recordStopRequested, sessionFinalization } from './session-finalization';
import { reserveDirectAutoReview, settleDirectAutoReview } from './direct-auto-review';
import { CodexPipeProcess, type AgentProcess } from './codex-pipe-process';
import { approvedCardWireframeContext } from './card-wireframe';
import { approvedDesignContext } from './design-guide';
import type { DesignProofCollector } from './design-proofs';
import { savedWhiteboardCardContext } from './whiteboard-card-context';
import { assertCardComponentChoiceResume, cardComponentChoiceContext, recordSessionComponentChoices } from './card-component-choice';
import { assertCardApiContractResume, cardApiContractContext, recordSessionApiContract } from './api-contract';
import { assertCardWireframeReady } from './card-wireframe-gate';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch, recordSessionPromptWrite, recordSessionVersion } from './session-evidence';
import { currentTaskRevisionContext, recordTaskRevisionInLaunch } from './task-revisions';
import type { PromptDelivery, RunSource } from '../shared/session-evidence';
import { assertSafeModelContext } from './sensitive-content';
import { assertNoTeamMemberRun } from './team-workspace';
import type { AgentCardMetadataBridge } from './agent-card-metadata-bridge';
import type { AgentBrowserBridge } from './agent-browser-bridge';
import { NO_TEAM_AGENT_ACCESS, teamAgentContext, teamCodexArgs, type TeamAgentBridge } from './team-agent-bridge';
import { coordinationForCard, postLocalCoordination, readLocalCoordination, recordTeamCoordinationLaunch } from './team-coordination';

const DONE_MARKER = '[JARVIS_STEP_DONE]';
export { DONE_MARKER };

export { savedCardPlanningContext } from '../shared/card-planning-context';

/** Search PATH, never the untrusted project working directory. */
export function resolveExecutable(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (isAbsolute(command)) return existsSync(command) && statSync(command).isFile() ? command : null;
  if (/[\\/]/.test(command) || !/^[\w.-]+$/.test(command)) return null;
  const suffixes = process.platform === 'win32' && !extname(command) ? ['.exe', '.com', '.cmd', '.bat', ''] : [''];
  for (const directory of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const suffix of suffixes) {
      const candidate = join(directory, `${command}${suffix}`);
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
  }
  // The official Windows installer puts agy here. Electron may retain an old PATH.
  if (process.platform === 'win32' && /^agy(?:\.exe)?$/i.test(command) && env.LOCALAPPDATA) {
    const installed = join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
    if (existsSync(installed) && statSync(installed).isFile()) return installed;
  }
  if (process.platform !== 'win32' && command === 'agy' && env.HOME) {
    const installed = join(env.HOME, '.local', 'bin', 'agy');
    if (existsSync(installed) && statSync(installed).isFile()) return installed;
  }
  return null;
}

export interface AgentLauncher { executable: string; prefixArgs: string[] }

export function codexPackagedArgs(launcher: AgentLauncher, agent: Pick<AgentPreset, 'kind'>, platform: NodeJS.Platform = process.platform): string[] {
  // The Windows app-bundled Codex binary needs its standalone transport when
  // launched without the desktop app server. Other CLI installations keep
  // their existing launch arguments for compatibility with older versions.
  return agent.kind === 'codex' && platform === 'win32'
    && /[\\/]WindowsApps[\\/]OpenAI\.Codex_[^\\/]+[\\/]app[\\/]resources[\\/]codex\.exe$/i.test(launcher.executable)
    ? ['--no-daemon'] : [];
}

/**
 * Narrowly recognized CMD shims are read as data, never executed.
 * Only their verified native or Node/JS target is used.
 */
export function resolveAgentLauncher(command: string, env: NodeJS.ProcessEnv = process.env): AgentLauncher | null {
  const executable = resolveExecutable(command, env);
  if (!executable) return null;
  if (/\.bat$/i.test(executable)) return null;
  if (!/\.cmd$/i.test(executable)) return { executable, prefixArgs: [] };
  let source: string;
  try { source = readFileSync(executable, 'utf8'); } catch { return null; }
  if (source.length > 32_000 || /\0/.test(source)) return null;
  // The official Codex WinGet installation adds a two-line codex.cmd pointing
  // at its native binary. Accept only that exact wrapper and package layout.
  if (process.platform === 'win32' && env.LOCALAPPDATA && basename(executable).toLowerCase() === 'codex.cmd'
    && resolve(dirname(executable)).toLowerCase() === resolve(env.LOCALAPPDATA, 'CodexCLI', 'bin').toLowerCase()) {
    const wrapper = source.replace(/^\uFEFF/, '').trimEnd().match(/^@echo off\r?\n"([^"\r\n]+)" %\*$/i);
    if (wrapper && isAbsolute(wrapper[1]!)) {
      const target = resolve(wrapper[1]!);
      const packageRoot = resolve(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
      const packagePath = relativePath(packageRoot, target);
      if (/^OpenAI\.Codex_Microsoft\.WinGet\.Source_[^\\/]+[\\/]codex-[a-z0-9_-]+\.exe$/i.test(packagePath)
        && existsSync(target) && statSync(target).isFile()) return { executable: target, prefixArgs: [] };
    }
  }
  const last = source.trimEnd().split(/\r?\n/).at(-1) ?? '';
  // Both npm's %~dp0 and pnpm/Yarn's %dp0% forms are common. The prefix of
  // the last line may contain cmd's endLocal boilerplate; it is never run.
  const match = last.match(/"(?:%_prog%|%NODE_EXE%|%~dp0[\\/]node\.exe)"\s+"((?:%dp0%|%~dp0)[\\/][^"%]+\.(?:js|cjs|mjs))"\s+%\*\s*$/i);
  if (!match) return null;
  const relative = match[1]!.replace(/^%(?:dp0%|~dp0)[\\/]/i, '');
  const script = resolve(dirname(executable), relative);
  if (!existsSync(script) || !statSync(script).isFile()) return null;
  const localNode = join(dirname(executable), 'node.exe');
  const node = existsSync(localNode) ? localNode : resolveExecutable('node', env);
  return node && /\.exe$/i.test(node) ? { executable: node, prefixArgs: [script] } : null;
}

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
      child = spawn(launcher.executable, [...launcher.prefixArgs, ...args], { shell: false, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
  // Custom programs and renamed executables are only resolved. Running arbitrary user-configured code just to draw this screen would be surprising.
  const binary = kind === 'antigravity' ? 'agy' : kind;
  if (kind === 'custom' || !new RegExp(`^${binary}(?:\\.(?:exe|cmd))?$`, 'i').test(basename(command))) return { kind, command, profileId, available: true, version: null, status: 'found' };
  // On Windows, agy 1.5.13 can take over 12 seconds to answer --version.
  const result = await readVersion(launcher, kind === 'antigravity' ? 20_000 : 8_000, env);
  return { kind, command, profileId, available: result.status === 'ready', ...result };
}

export async function detectAgents(profiles: AgentPreset[] = [], env: NodeJS.ProcessEnv = process.env): Promise<AgentDetection[]> {
  const standard = (['codex', 'claude', 'gemini', 'antigravity'] as const).map((kind) => inspectAgent(kind, kind === 'antigravity' ? 'agy' : kind, env));
  const saved = profiles.map((profile) => inspectAgent(profile.kind, profile.command, env, profile.id));
  return Promise.all([...standard, ...saved]);
}

function codexWorkflowProfileArgs(profileArgs: string[]): string[] {
  const normalized: string[] = [];
  for (let index = 0; index < profileArgs.length; index += 1) {
    const arg = profileArgs[index]!;
    if (arg === '--dangerously-bypass-approvals-and-sandbox') {
      throw new Error('Unbeaufsichtigte Codex-Workflows erlauben keinen Sandbox-Bypass.');
    }
    if (arg === '--approve-for-me') continue;
    if (arg === '--sandbox' || arg === '-s') {
      const mode = profileArgs[++index];
      if (mode !== 'workspace-write') throw new Error('Codex-Workflows mit automatischer Freigabe benötigen die workspace-write-Sandbox.');
      continue;
    }
    if (arg.startsWith('--sandbox=') || arg.startsWith('-s=')) {
      if (arg.slice(arg.indexOf('=') + 1) !== 'workspace-write') throw new Error('Codex-Workflows mit automatischer Freigabe benötigen die workspace-write-Sandbox.');
      continue;
    }
    // A stored interactive profile may contain --cd, --add-dir or -c options
    // that broaden an unattended run. Only these path-neutral flags carry over;
    // model and effort are supplied by the validated step/column settings.
    if (arg === '--ignore-user-config' || arg === '--skip-git-repo-check') {
      normalized.push(arg);
      continue;
    }
    throw new Error(`Unbeaufsichtigter Codex-Workflow unterstützt Profilargument ${arg} nicht. Modell und Effort in den Schritt-Einstellungen setzen.`);
  }
  return normalized;
}

export function buildAgentArgs(agent: AgentPreset, prompt: string, mode: 'interactive' | 'one-shot', finalMessagePath?: string,
  column?: { model: string | null; effort: ColumnEffort | null }, codexAccess: CodexWorkflowAccessMode = 'workspace', readOnly = false): string[] {
  if (readOnly && (mode !== 'one-shot' || agent.kind !== 'codex')) throw new Error('Independent review requires a one-shot Codex CLI run.');
  if (agent.kind === 'antigravity') return buildAntigravityArgs(agent.args, prompt, mode, column?.model ?? agent.model, column?.effort ?? null);
  const profileArgs = agent.kind === 'codex' && mode === 'one-shot' ? codexWorkflowProfileArgs(agent.args) : [];
  const args = mode === 'one-shot' && agent.kind === 'codex'
    ? [...(readOnly ? ['-a', 'never'] : []), 'exec', '--json', '--ephemeral', ...(readOnly ? ['--sandbox', 'read-only', '--ignore-user-config']
      : [codexAccess === 'full' ? '--dangerously-bypass-approvals-and-sandbox' : '--approve-for-me']),
      ...(finalMessagePath ? ['--output-last-message', finalMessagePath] : []),
      ...profileArgs.filter((arg) => !readOnly || arg !== '--ignore-user-config')]
    : [...agent.args];
  const model = column?.model ?? agent.model;
  if (model) {
    if (agent.kind === 'codex' || agent.kind === 'gemini') args.push('-m', model);
    else if (agent.kind === 'claude') args.push('--model', model);
  }
  if (column?.effort) {
    if (agent.kind !== 'codex') throw new Error('Spalten-Effort wird derzeit nur für Codex und Antigravity CLI unterstützt.');
    args.push('-c', `model_reasoning_effort=${JSON.stringify(column.effort)}`);
  }
  // These CLIs accept a positional or -p prompt in one-shot mode and exit when
  // the turn ends. A custom adapter can place {prompt} in one of its args.
  if (mode === 'one-shot' && (agent.kind === 'claude' || agent.kind === 'gemini') && prompt) args.push('-p', prompt);
  else if (agent.kind === 'codex' && prompt) args.push(prompt);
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

/** A synchronous PTY spawn exception before a process handle exists. */
export class AgentSpawnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentSpawnError';
  }
}

/** A single explicit user-triggered agent run. No shell string or implicit restart. */
export class SessionRunner {
  private readonly processes = new Map<string, AgentProcess>();
  private readonly pendingFirstTurn = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly finalMessageFiles = new Map<string, { directory: string; path: string }>();
  private readonly stopAwaitingExit = new Set<string>();
  private readonly pendingGitCaptures = new Map<string, number>();
  private readonly pendingCaptureForSession = new Map<string, string>();
  private readonly sessionCheckoutKeys = new Map<string, string>();
  private disposed = false;
  constructor(
    private readonly store: StudioStore,
    private readonly emit: (event: SessionEvent) => void,
    private readonly onFinished: (session: Session, finalMessage: string | null) => void,
    private readonly metadataBridge?: AgentCardMetadataBridge | null,
    private readonly browserBridge?: AgentBrowserBridge | null,
    private readonly recordGitResult: typeof recordSessionGitResult = recordSessionGitResult,
    private readonly teamBridge?: TeamAgentBridge | null,
    private readonly proofs?: DesignProofCollector,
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
      throw new Error('Die Git-Ergebnisaufnahme für diesen Checkout läuft noch (höchstens 3 Sekunden). Bitte danach erneut starten.');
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

  start(input: { cardId: string; agentId?: string; prompt?: string; mode?: 'interactive' | 'one-shot'; useWorktree?: boolean; readOnly?: boolean; directCardStart?: boolean; memory?: CardMemorySelection; overrides?: { model: string | null; effort: ColumnEffort | null } }): Session {
    const card = this.store.card(input.cardId);
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    assertNoTeamMemberRun(this.store.db, card.id);
    assertCardWireframeReady(this.store, card.id);
    const project = this.store.project(card.projectId);
    const column = this.store.column(card.columnId);
    const agentId = input.agentId ?? column.agentId;
    if (!agentId) throw new Error('Choose an agent for this card or column');
    const agent = this.store.agent(agentId);
    if (!agent.enabled) throw new Error(`${agent.name} is disabled`);
    if (input.readOnly && (agent.kind !== 'codex' || input.mode !== 'one-shot' || input.useWorktree !== true || !input.prompt?.trim()))
      throw new Error('Independent review requires an explicit one-shot Codex prompt in a card worktree.');
    const launchOverrides = stepLaunchOverrides(column, agent, input.overrides);
    if (this.store.latestSession(card.id)?.state === 'running') throw new Error('An agent is already running for this card');
    if (this.store.projectQueue(project.id).state === 'running' && this.store.activeSessionForProject(project.id)) {
      throw new Error('In der aktiven Projektwarteschlange läuft bereits ein Agent.');
    }
    if (input.useWorktree === true && this.store.activeCommandTerminalForCard(card.id)) throw new Error('Im Karten-Worktree läuft noch ein Befehlsterminal. Zuerst stoppen.');
    const launcher = resolveAgentLauncher(agent.command);
    if (!launcher) throw new Error(`Agent executable or supported Node shim not found: ${agent.command}`);
    const taskPrompt = (input.prompt ?? `Work on this card in the selected project.\n\nTitle: ${card.title}\n\n${card.description}`).trim();
    if (input.memory !== undefined && (!taskPrompt || input.readOnly || input.directCardStart !== true
      || (agent.kind === 'custom' && (input.mode !== 'one-shot' || !agent.args.some((arg) => arg.includes('{prompt}')))))) {
      throw new Error('Memory braucht einen direkten Kartenstart mit unterstützter Auftragsübergabe.');
    }
    const memory = input.memory === undefined ? null : resolveCardMemory(this.store,
      { projectId: card.projectId, cardId: card.id, agentId, prompt: input.prompt }, input.memory);
    const planningContext = input.readOnly ? '' : savedCardPlanningContext(card);
    const designContext = taskPrompt ? approvedDesignContext(this.store, card.projectId) : '';
    const wireframeContext = input.readOnly ? '' : approvedCardWireframeContext(this.store, { projectId: card.projectId, cardId: card.id });
    const whiteboardContext = input.readOnly ? '' : savedWhiteboardCardContext(this.store, card.id);
    const componentContext = input.readOnly ? '' : cardComponentChoiceContext(this.store, card.id, project.path);
    const apiContractContext = input.readOnly ? '' : cardApiContractContext(this.store, card.id);
    const taskRevision = input.readOnly ? null : currentTaskRevisionContext(this.store, card.id);
    if (input.readOnly !== undefined && typeof input.readOnly !== 'boolean') throw new Error('Invalid review mode.');
    const shared = coordinationForCard(this.store, card.id);
    if (shared && !input.readOnly && (!this.teamBridge?.available || !taskPrompt || (agent.kind === 'custom' &&
      (input.mode !== 'one-shot' || !agent.args.some((arg) => arg.includes('{prompt}')))))) {
      throw new Error('Team-Memory braucht einen verfügbaren Teamzugang und einen Agenten mit Auftragsübergabe.');
    }
    const sharedContext = shared ? teamAgentContext(shared, card.id, input.readOnly, agent.kind === 'codex') : '';
    const directTask = input.directCardStart === true && !input.readOnly && Boolean(taskPrompt);
    const metadataInstructions = input.readOnly ? '' : this.metadataBridge?.instructions(card.projectId, directTask ? agent : undefined) ?? '';
    const browserInstructions = input.readOnly ? '' : this.browserBridge?.instructions(card.projectId) ?? '';
    const proofInstructions = browserInstructions && designContext.includes('BRANCHLOOM_DESIGN_SCREENSHOT')
      ? '\nFor a real screenshot of a visible change, use the approved browser GET with &proof=1 on the final route. The last capture is saved locally with this card.' : '';
    const prompt = taskPrompt ? taskPrompt + (planningContext ? `\n\n${planningContext}` : '') + (taskRevision ? `\n\n${taskRevision.text}` : '')
      + (wireframeContext ? `\n\n${wireframeContext}` : '') + (whiteboardContext ? `\n\n${whiteboardContext}` : '') + (apiContractContext ? `\n\n${apiContractContext}` : '')
      + (designContext ? `\n\n${designContext}` : '') + (componentContext ? `\n\n${componentContext}` : '') + (memory ? `\n\n${memory.text}` : '')
      + (sharedContext ? `\n\n${sharedContext}` : '') + metadataInstructions + browserInstructions + proofInstructions : '';
    if (prompt.length > 30_000 && memory) throw new Error('Auftrag und Kontext überschreiten 30.000 Zeichen. Bitte Auswahl oder Auftrag kürzen.');
    if (prompt.length > 30_000) throw new Error('Agent prompt exceeds 30000 characters');
    assertSafeModelContext([
      { field: 'Kartentitel', text: card.title },
      { field: 'Kartenbeschreibung', text: card.description },
      ...(input.prompt === undefined ? [] : [{ field: 'Agentenauftrag', text: input.prompt }]),
      ...(prompt && planningContext ? [{ field: 'saved card planning', text: planningContext }] : []),
      ...(wireframeContext ? [{ field: 'freigegebener Wireframe', text: wireframeContext }] : []),
      ...(whiteboardContext ? [{ field: 'saved Whiteboard context', text: whiteboardContext }] : []),
      ...(apiContractContext ? [{ field: 'API contract', text: apiContractContext }] : []),
      ...(componentContext ? [{ field: 'component references', text: componentContext }] : []),
    ]);
    const preflight = cardRunGate(this.store, card.id, input.useWorktree === true ? undefined : null);
    if (!preflight.canStart) throw new Error(preflight.blockers[0]!);
    if (input.useWorktree === true && preflight.running.some((row) => !row.worktreePath)) {
      throw new Error('Parallele Kartenläufe brauchen für jede laufende Karte einen eigenen Git-Worktree.');
    }
    const worktree = input.useWorktree === true ? ensureCardWorktree(this.store, card.id) : null;
    const checkoutKey = this.checkoutKey(worktree?.path ?? project.path);
    this.assertCheckoutCaptureComplete(checkoutKey);
    if (worktree && componentContext) cardComponentChoiceContext(this.store, card.id, worktree.cwd);
    const runGit = captureRunGit(worktree?.cwd ?? project.path, worktree ? 'card-worktree' : 'project');
    const row = reserveCardSession(this.store, { cardId: card.id, agentId, worktreePath: worktree?.path,
      codexEphemeral: agent.kind === 'codex' && input.mode === 'one-shot' });
    if (prompt) {
      recordSessionApiContract(this.store, card.id, row.id);
      recordSessionComponentChoices(this.store, card.id, row.id);
    }
    let finalFile: { directory: string; path: string } | null = null;
    try {
      recordTeamCoordinationLaunch(this.store, card.id, row.id, shared, input.readOnly === true);
      if (input.mode === 'one-shot' && agent.kind === 'codex') {
        const directory = mkdtempSync(join(tmpdir(), 'jarvis-studio-final-'));
        finalFile = { directory, path: join(directory, 'last-message.txt') };
      }
    } catch (error) {
      this.store.finishSession(row.id, 'failed', null);
      throw error;
    }
    if (finalFile) this.finalMessageFiles.set(row.id, finalFile);
    let args: string[];
    let metadataEnv: Record<string, string> = {};
    let browserEnv: Record<string, string> = {};
    let teamEnv = NO_TEAM_AGENT_ACCESS;
    try {
      if (shared && this.teamBridge && !input.readOnly) {
        const link = this.store.db.prepare('SELECT workspace_id AS workspaceId FROM team_projects WHERE project_id = ?')
          .get(card.projectId) as { workspaceId: string } | undefined;
        if (!link) throw new Error('Das Teamprojekt ist nicht mehr verfügbar.');
        const scope = { workspaceId: link.workspaceId, projectId: card.projectId, cardId: card.id,
          runId: row.id, groupId: shared.id, revision: shared.revision };
        teamEnv = this.teamBridge.authorize({ runId: row.id, cardId: card.id, group: shared,
          read: async () => readLocalCoordination(this.store, scope),
          post: async (message) => postLocalCoordination(this.store, { ...scope, ...message }) });
      }
      metadataEnv = input.readOnly ? {} : this.metadataBridge?.environment(row.id, directTask) ?? {};
      browserEnv = input.readOnly ? {} : this.browserBridge?.environment(row.id) ?? {};
      const codexAccess = input.mode === 'one-shot' && agent.kind === 'codex'
        ? projectCodexWorkflowAccess(this.store, project.id).mode : 'workspace';
      args = [...launcher.prefixArgs, ...codexPackagedArgs(launcher, agent),
        ...(teamEnv.BRANCHLOOM_TEAM_URL && agent.kind === 'codex' ? teamCodexArgs(teamEnv) : []),
        ...buildAgentArgs(agent, prompt, input.mode ?? 'interactive', finalFile?.path, launchOverrides, codexAccess, input.readOnly === true)];
    } catch (error) {
      this.metadataBridge?.revoke(row.id);
      this.browserBridge?.revoke(row.id);
      this.teamBridge?.revoke(row.id);
      this.readAndClearFinalMessage(row.id);
      this.store.finishSession(row.id, 'failed', null);
      throw error;
    }
    let child: AgentProcess;
    let proofPath = '';
    if (designContext && !input.readOnly) {
      try { proofPath = this.proofs?.open(row) ?? ''; }
      catch { this.store.appendOutput(row.id, '\n[Screenshot-Ablage nicht verfügbar.]\n'); }
    }
    try {
      const options = {
        cwd: worktree?.cwd ?? project.path,
        env: { ...process.env, BRANCHLOOM_DESIGN_SCREENSHOT: proofPath, BRANCHLOOM_CARD_METADATA_URL: '', BRANCHLOOM_CARD_METADATA_TOKEN: '', BRANCHLOOM_AGENT_QUESTION_URL: '', BRANCHLOOM_AGENT_QUESTION_TOKEN: '', BRANCHLOOM_AGENT_BROWSER_URL: '', BRANCHLOOM_AGENT_BROWSER_TOKEN: '', ...metadataEnv, ...browserEnv, ...teamEnv, TERM: 'xterm-256color' } as Record<string, string>,
        cols: 100, rows: 30,
        name: 'xterm-256color',
      };
      child = agent.kind === 'codex' && input.mode === 'one-shot'
        ? new CodexPipeProcess(launcher.executable, args, options)
        : spawnPty(launcher.executable, args, options);
    } catch (error) {
      this.metadataBridge?.revoke(row.id);
      this.browserBridge?.revoke(row.id);
      this.teamBridge?.revoke(row.id);
      this.readAndClearFinalMessage(row.id);
      this.proofs?.finish(row.id, false);
      const failed = this.store.finishSession(row.id, 'failed', null);
      this.emit({ sessionId: row.id, cardId: row.cardId, type: 'state', data: String(error), state: failed.state });
      // Only this synchronous spawn path proves that no PTY was returned.
      // Missing CLIs, nonzero exits and uncertain outcomes never enter retry.
      throw new AgentSpawnError(error instanceof Error ? error.message : String(error));
    }
    this.attachProcess(row, child, agent.kind === 'codex' && input.mode === 'one-shot');
    this.sessionCheckoutKeys.set(row.id, checkoutKey);
    const mode = input.mode ?? 'interactive';
    const sources: RunSource[] = input.prompt === undefined ? ['card-text'] : input.prompt.trim() ? ['manual-prompt'] : [];
    if (prompt && planningContext) sources.push('saved-card-plan');
    if (prompt && wireframeContext) sources.push('approved-wireframe');
    if (prompt && designContext) sources.push('approved-design');
    if (prompt && apiContractContext) sources.push('api-contract');
    if (prompt && componentContext) sources.push('component-reference');
    if (memory) sources.push('card-memory');
    if (sharedContext) sources.push('team-coordination');
    const promptDelivery: PromptDelivery = !prompt ? 'none' : agent.kind === 'codex' || agent.kind === 'antigravity' || (mode === 'one-shot' && ['claude', 'gemini'].includes(agent.kind))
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
      if (input.directCardStart === true && mode === 'one-shot' && agent.kind === 'codex' && !input.readOnly) {
        try { reserveDirectAutoReview(this.store, row.id); }
        catch { /* An optional route can fail closed without losing the real CLI launch. */ }
      }
      this.checkVersion(row.id, agent, launcher);
    } catch { this.store.appendOutput(row.id, '\n[Startbeleg konnte nicht gespeichert werden.]\n'); }
    if ((input.mode ?? 'interactive') === 'interactive' && agent.kind !== 'codex' && agent.kind !== 'antigravity' && prompt) {
      // The CLI may show a login/trust prompt. Delay only the initial turn;
      // users can inspect the terminal and send it manually if it did not land.
      this.pendingFirstTurn.set(row.id, setTimeout(() => {
        try {
          if (this.processes.has(row.id)) {
            child.write(`${prompt}\r`);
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

  /** Resume a CLI-confirmed conversation ID, or open the cwd-scoped picker. Never replay the old prompt. */
  resumeCodex(input: { sessionId: string; picker?: boolean }): Session {
    const previous = this.store.session(input.sessionId);
    if (previous.state === 'running') throw new Error('Laufende Sitzung kann nicht erneut geöffnet werden.');
    if (previous.codexEphemeral) throw new Error('Dieser Codex-Einzellauf wurde ohne gespeichertes Codex-Gespräch gestartet. Starte für die Karte einen neuen Lauf.');
    const card = this.store.card(previous.cardId);
    if (coordinationForCard(this.store, card.id)) throw new Error('Für die aktuelle Team-Absprache bitte einen neuen Kartenlauf starten.');
    if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    const project = this.store.project(card.projectId);
    const agent = this.store.agent(previous.agentId);
    if (agent.kind !== 'codex' || !agent.enabled) throw new Error('Fortsetzen wird derzeit nur für einen aktivierten Codex-Agenten unterstützt.');
    if (this.store.latestSession(card.id)?.state === 'running') throw new Error('Auf dieser Karte läuft bereits ein Agent.');
    if (this.store.projectQueue(project.id).state === 'running') throw new Error('Die Projektwarteschlange zuerst pausieren, bevor ein Codex-Gespräch manuell fortgesetzt wird.');
    if (previous.worktreePath && this.store.activeCommandTerminalForCard(card.id)) throw new Error('Im Karten-Worktree läuft noch ein Befehlsterminal. Zuerst stoppen.');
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
    const runGit = captureRunGit(worktree?.cwd ?? project.path, worktree ? 'card-worktree' : 'project');
    const exactId = input.picker === true ? null : previous.codexThreadId ?? null;
    const row = reserveCardSession(this.store, { cardId: card.id, agentId: agent.id, worktreePath: worktree?.path, codexThreadId: exactId });
    recordSessionApiContract(this.store, card.id, row.id);
    recordSessionComponentChoices(this.store, card.id, row.id);
    let child: AgentProcess;
    try {
      const metadataEnv = this.metadataBridge?.environment(row.id) ?? {};
      const browserEnv = this.browserBridge?.environment(row.id) ?? {};
      // An exact ID is linked only from Codex's structured thread.started
      // event. The picker remains available when no ID is proven or the user
      // chooses it. Neither path selects --last or sends an old prompt.
      child = spawnPty(launcher.executable, [...launcher.prefixArgs, ...codexPackagedArgs(launcher, agent), 'resume', ...(exactId ? [exactId] : ['--include-non-interactive'])], {
        cwd: worktree?.cwd ?? project.path,
        env: { ...process.env, BRANCHLOOM_CARD_METADATA_URL: '', BRANCHLOOM_CARD_METADATA_TOKEN: '', BRANCHLOOM_AGENT_QUESTION_URL: '', BRANCHLOOM_AGENT_QUESTION_TOKEN: '', BRANCHLOOM_AGENT_BROWSER_URL: '', BRANCHLOOM_AGENT_BROWSER_TOKEN: '', ...metadataEnv, ...browserEnv, ...NO_TEAM_AGENT_ACCESS, TERM: 'xterm-256color' } as Record<string, string>,
        cols: 100, rows: 30,
        name: 'xterm-256color',
      });
    } catch (error) {
      this.metadataBridge?.revoke(row.id);
      this.browserBridge?.revoke(row.id);
      const failed = this.store.finishSession(row.id, 'failed', null);
      this.emit({ sessionId: row.id, cardId: row.cardId, type: 'state', data: String(error), state: failed.state });
      throw error;
    }
    this.attachProcess(row, child);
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

  private attachProcess(row: Session, child: AgentProcess, codexJson = false): void {
    const decoder = codexJson ? new CodexJsonlOutput(row.codexEphemeral === true) : null;
    let canPersistObservedEvents = true;
    const persistObservedEvents = () => {
      const events = decoder?.drainEvents() ?? [];
      if (!events.length || !canPersistObservedEvents) return;
      try { recordCodexObservedEvents(this.store, row.id, events); }
      catch {
        canPersistObservedEvents = false;
        // Telemetry failure must not stop the actual CLI process.
        const notice = '[Strukturierte Codex-Ereignisse konnten nicht gespeichert werden.]\r\n';
        try {
          this.store.appendOutput(row.id, notice);
          this.emit({ sessionId: row.id, cardId: row.cardId, type: 'output', data: notice });
        } catch { /* A closed profile cannot receive the notice. */ }
      }
    };
    if (decoder) this.store.startCodexRawLog(row.id);
    this.processes.set(row.id, child);
    this.emit({ sessionId: row.id, cardId: row.cardId, type: 'state', data: 'Agent started', state: 'running' });
    this.recordCapability(row.id, 'start');
    // Keep diagnostic stderr in the local raw log without treating telemetry,
    // CLI internals or potentially sensitive tool details as agent progress.
    child.onDiagnostic?.((data) => {
      if (!this.disposed && this.store.session(row.id).state === 'running') this.store.appendCodexRawLog(row.id, data);
    });
    child.onData((data) => {
      if (this.disposed || this.store.session(row.id).state !== 'running') return;
      if (decoder) this.store.appendCodexRawLog(row.id, data);
      const parsed = decoder?.feed(data);
      persistObservedEvents();
      if (parsed?.threadId) {
        try { this.store.linkCodexThread(row.id, parsed.threadId); }
        catch (reason) { parsed.display += `Codex-Gespräch konnte nicht zugeordnet werden: ${reason instanceof Error ? reason.message : String(reason)}\r\n`; }
      }
      const display = parsed?.display ?? data;
      if (!display) return;
      this.store.appendOutput(row.id, display);
      this.emit({ sessionId: row.id, cardId: row.cardId, type: 'output', data: display });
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
      this.processes.delete(row.id);
      this.metadataBridge?.revoke(row.id);
      this.browserBridge?.revoke(row.id);
      const finalMessage = this.readAndClearFinalMessage(row.id);
      this.teamBridge?.revoke(row.id);
      if (this.disposed) return;
      const current = this.store.session(row.id);
      if (this.stopAwaitingExit.delete(row.id) && current.state === 'stopped') this.recordCapability(row.id, 'stop');
      const checkoutPath = row.worktreePath ?? this.store.project(row.projectId).path;
      const captureKey = this.pendingCaptureForSession.get(row.id)
        ?? this.beginCheckoutCapture(this.sessionCheckoutKeys.get(row.id) ?? this.checkoutKey(checkoutPath));
      this.pendingCaptureForSession.delete(row.id);
      let finished: Session | null;
      try {
        recordProcessExited(this.store, row.id, Number.isInteger(exitCode) ? exitCode : null);
        finished = current.state === 'running'
          ? this.store.finishSession(row.id, exitCode === 0 ? 'exited' : 'failed', exitCode) : null;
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
        try {
          captured = await this.recordGitResult(this.store, row.id, checkoutPath);
          if (captured && !this.disposed) this.emit({ sessionId: row.id, cardId: row.cardId, type: 'evidence', data: 'Git result recorded' });
        } catch { /* A missing Git snapshot must not turn a finished process into a failed run. */ }
        finally {
          try { recordGitCaptureSettled(this.store, row.id, captured); }
          catch { /* Leave the receipt pending and the manual Review gate closed if persistence fails. */ }
          finally { this.endCheckoutCapture(captureKey); this.sessionCheckoutKeys.delete(row.id); }
        }
        if (!this.disposed) {
          const moved = settleDirectAutoReview(this.store, row.id);
          if (moved) this.emit({ sessionId: row.id, cardId: row.cardId, type: 'evidence', data: 'Card moved to configured Review column' });
        }
        if (!this.disposed && finished) this.onFinished(finished, finalMessage);
      };
      void finalize().catch(() => { /* An observer error cannot leave an unhandled process-exit rejection. */ });
    });
  }

  writeRaw(input: { sessionId: string; data: string }): void {
    const child = this.processes.get(input.sessionId);
    if (!child || this.store.session(input.sessionId).state !== 'running') throw new Error('Sitzung läuft nicht mehr.');
    if (typeof input.data !== 'string' || !input.data || input.data.length > 4096) throw new Error('Terminaleingabe muss zwischen 1 und 4096 Zeichen lang sein.');
    child.write(input.data);
    this.recordCapability(input.sessionId, 'input');
  }

  send(input: { sessionId: string; text: string }): void {
    const child = this.processes.get(input.sessionId);
    if (!child) throw new Error('Session is not running');
    if (!input.text.trim() || input.text.length > 10_000 || /\0/.test(input.text)) throw new Error('Message must be 1-10000 characters');
    child.write(`${input.text}\r`);
    this.recordCapability(input.sessionId, 'input');
  }

  resize(input: { sessionId: string; cols: number; rows: number }): void {
    if (!Number.isInteger(input.cols) || !Number.isInteger(input.rows) || input.cols < 20 || input.cols > 300 || input.rows < 5 || input.rows > 100) {
      throw new Error('Terminalgröße muss zwischen 20–300 Spalten und 5–100 Zeilen liegen.');
    }
    const child = this.processes.get(input.sessionId);
    if (!child || this.store.session(input.sessionId).state !== 'running') throw new Error('Sitzung läuft nicht mehr.');
    if (child.cols !== input.cols || child.rows !== input.rows) child.resize(input.cols, input.rows);
  }

  /** An in-memory PTY handle proves only that this app still owns the local process. */
  hasLiveProcess(sessionId: string): boolean { return this.processes.has(sessionId); }

  stop(sessionId: string): void {
    const child = this.processes.get(sessionId);
    if (!child) throw new Error('Session is not running');
    const session = this.store.session(sessionId);
    if (session.state === 'stopped' && sessionFinalization(this.store, sessionId)?.stopRequestedAt) {
      // A still-attached PTY can be asked to stop again, without inventing an exit.
      child.kill();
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
    child.kill();
    this.emit({ sessionId, cardId: session.cardId, type: 'state', data: 'Stop requested; process exit not yet confirmed', state: 'stopped' });
  }

  dispose(): void {
    this.disposed = true;
    this.pendingCaptureForSession.clear();
    this.pendingGitCaptures.clear();
    this.sessionCheckoutKeys.clear();
    for (const [sessionId, child] of [...this.processes]) {
      const pending = this.pendingFirstTurn.get(sessionId);
      if (pending) clearTimeout(pending);
      this.pendingFirstTurn.delete(sessionId);
      this.processes.delete(sessionId);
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
    try { rmSync(record.directory, { recursive: true, force: true }); } catch { /* Locked until the child exits. */ }
    return message;
  }
}
