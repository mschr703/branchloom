import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import type { ProjectRepository } from '../shared/project-repositories';
import type { MemberStartRequest, StartPartInfo } from '../shared/start-package';
import type { StartPart } from './start-package';
import { fixedTask, type TeamCardTask } from '../shared/team-card-task';
import type { AgentPreset } from '../shared/types';
import type { AgentLauncher } from './agent-launcher';
import { workflowStepDigest } from './workflow-step-digest';
import type { TeamFinishedCard } from '../shared/team-finished-card';
import type { PredecessorCode } from './predecessor-code';
import { includes } from './run-handoff';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from './team-remote-client';
import type { TeamMemberRunSummary } from './team-workspace';

export type SeenCode = Pick<PredecessorCode, 'commit' | 'reason'> & { missingRunId?: string; unverified?: 'hidden' | 'unavailable' };

export class PredecessorReportError extends Error {}

/** A denied or missing report is neither evidence of an empty run nor a request to merge files. */
export function requirePredecessorReports(seen: ReadonlyMap<string, SeenCode> | undefined): void {
  if (!seen) return;
  let unavailable = false;
  for (const { unverified } of seen.values()) {
    if (unverified === 'hidden') throw new PredecessorReportError('Start gesperrt. Du brauchst Lesezugriff auf den Code der Vorgänger.');
    if (unverified) unavailable = true;
  }
  if (unavailable) throw new PredecessorReportError('Start gesperrt. Der Bericht eines Vorgängers ist nicht bestätigt. Lade die Vorschau erneut.');
}

/** A finished run with changes still outside this base is different from a manual release
 * or an unknown merge. Seeing the result in the device's project alone is not enough. */
export function missingTeamResult(cards: readonly TeamFinishedCard[] | undefined, seen?: ReadonlyMap<string, SeenCode>): boolean {
  return !!cards?.some(({ cardId, done, code, git }) => {
    const local = seen?.get(cardId);
    return done === 'run' && code?.reason === 'apart' && local?.reason !== null &&
      !!(git?.committed || git?.fileCount || local?.missingRunId);
  });
}

/** Only a digest crosses the local preview boundary. Never send launcher paths or arguments to the coordinator. */
function programFile(path: string) {
  try {
    const file = realpathSync.native(path), { dev, ino, size, mtimeMs, ctimeMs } = statSync(file);
    return [file, dev, ino, size, mtimeMs, ctimeMs];
  } catch { return null; }
}

/** Only what survived the final selection belongs to this preview. A project can ask for
 * missing assets without sharing any of them with this card. Keep those prompts out. */
export function memberMaterialVersions(parts: readonly StartPartInfo[], drafts: readonly StartPart[]) {
  return parts.flatMap(({ id, count, version }) => {
    if (id !== 'pictures' && id !== 'skills' && id !== 'blocks' && id !== 'creations') return [];
    const source = drafts.find(item => item.id === id);
    if (!count && !source?.folder) return [];
    const shown = count !== undefined && count !== source?.count ? source?.shorter?.(count) : source;
    return [[id, count, version, shown?.revision] as const];
  });
}

type ConfirmedTask = Pick<MemberStartRequest, 'workspaceId' | 'projectId' | 'cardId' | 'expectedRevision' | 'readOnly' | 'workflowStep' | 'allowSupplements'> & {
  memberId: string; title: string; description: string; task?: TeamCardTask;
  base?: string; repository?: ProjectRepository; seen?: ReadonlyMap<string, SeenCode>;
  materials: ReturnType<typeof memberMaterialVersions>;
  replayToken?: string;
  agent: AgentPreset; launcher: AgentLauncher | null; effort?: MemberStartRequest['effort'] | null; commands: boolean;
};

/** Compare the actual IDs and complete Git evidence, even where two earlier cards display the same text.
 * A separate repository has its own confirmed base. Older team services may omit the base in their brief. */
export function memberTaskStamp(input: ConfirmedTask): string {
  const { agent, launcher, repository, task } = input;
  const base = repository ? [repository.id, repository.revision, repository.commit, repository.fullName, repository.defaultBranch,
    repository.visibility, repository.rules, repository.privatePaths] : input.base;
  const earlier = task?.predecessors?.map(({ cardId, title, done, at, changed, corrected, notes, git, code, correction, reviewed }) =>
    [cardId, title, done, at, changed, corrected, notes, git && [git.head, git.committed, git.dirty, git.files, git.fileCount],
      !repository && code && [code.commit, code.reason], input.seen?.get(cardId),
      ...(!repository && correction ? [correction] : []), ...(!repository && reviewed ? [reviewed] : [])]);
  const hash = createHash('sha256').update(JSON.stringify([
    input.workspaceId, input.projectId, input.cardId, input.expectedRevision, input.memberId,
    input.title, input.description, task && fixedTask(task),
    input.workflowStep && workflowStepDigest(input.workflowStep), base, earlier, input.materials,
    ...(input.replayToken ? [input.replayToken] : []),
    agent.id, agent.name, agent.kind, agent.command, agent.args, agent.model, agent.role, agent.enabled, input.effort,
    Boolean(input.readOnly), Boolean(!repository && input.allowSupplements), input.commands,
    launcher && [launcher.executable, launcher.prefixArgs, [launcher.executable, ...launcher.prefixArgs].map(programFile)]
  ])).digest('hex');
  return base ? hash : 'legacy:' + hash;
}

/** How far back a result is looked for. */
const COMMITS = 2_000;

/** Many agents stop with open files. Branchloom makes one commit of them before they go anywhere: under the title of the card,
 * on the state the run left and never before its end. Nobody has to say more to find it again, on every device. */
function savedCommit(folder: string, run: TeamMemberRunSummary, left: string | undefined, target: string): string | null {
  const { status, stdout } = spawnSync('git', ['log', `--max-count=${COMMITS}`, '--format=%H%x00%P%x00%ct%x00%s', `${run.baseCommit}..${target}`, '--'],
    { cwd: folder, encoding: 'utf8', timeout: 5_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  if (status !== 0) return null;
  const title = run.cardTitle.replace(/[\p{Cc}\s]+/gu, ' ').trim(), end = Math.floor(Date.parse(run.updatedAt) / 1000);
  for (const line of stdout.split('\n')) {
    const [commit, parent, at, subject] = line.split('\0');
    if (subject === title && (parent === run.baseCommit || parent === left) && Number(at) >= end) return commit!;
  }
  return null;
}

/**
 * What this device can see about finished cards whose code the team server does not find in the state the next run starts from.
 * A hosted team server has no Git, and it never hears what the owner made of an own run. `held`: the result is in the project folder
 * of this device, only not in that state yet. Whatever stays open is missing here, and the word of the team server counts.
 */
export async function seenPredecessorCode(remote: Partial<Pick<TeamRemoteClient, 'memberRunForCard'>>, { workspaceId, projectId }: { workspaceId: string; projectId: string },
  cards: readonly TeamFinishedCard[] | undefined, folder: { path: string; at?: string },
  session?: { memberId: string; fingerprint: string }): Promise<Map<string, SeenCode>> {
  const seen = new Map<string, SeenCode>(), { path, at = 'HEAD' } = folder;
  await Promise.all((cards ?? []).map(async ({ cardId, code, git, done, at: ended }) => {
    if (!code?.reason) return;
    let run: TeamMemberRunSummary | null | undefined;
    try { run = await remote.memberRunForCard?.({ workspaceId, projectId, cardId }, session); }
    catch (error) {
      if (error instanceof TeamRemoteAccessDeniedError) throw error;
      // Without a response only the commit of the agent itself can tell.
    }
    // A hosted handoff can lack Git metadata. Before using any local title match, bind the
    // path report to the same visible completion. A legacy brief need not name the base yet.
    let missingRunId: string | undefined;
    if (done === 'run' && code.reason === 'apart' && !git?.committed && !git?.fileCount) {
      if (!run?.id || run.workspaceId !== workspaceId || run.projectId !== projectId || run.cardId !== cardId ||
        run.state !== 'succeeded' || run.exitCode !== 0 || run.stopRequestedAt !== null || run.updatedAt !== ended ||
        (folder.at !== undefined && run.baseCommit !== folder.at) || run.codeHidden || !Array.isArray(run.changedPaths) ||
        run.changedPaths.some(file => typeof file !== 'string' || !file.trim())) {
        seen.set(cardId, { ...code, unverified: run?.codeHidden ? 'hidden' : 'unavailable' });
        return;
      }
      if (!run.changedPaths.length) return;
      missingRunId = run.id;
    }
    const into = (target: string) => git?.committed && !git.dirty && includes(path, git.head, target) === true ? git.head
      : run ? savedCommit(path, run, git?.head, target) : null;
    // A state that is not on this device yet may hold it just as well.
    const here = missingRunId ? null : into(at);
    const project = here || includes(path, at, at) !== true ? null : into('HEAD');
    if (here) { seen.set(cardId, { commit: here, reason: null }); return; }
    // The local stamp binds the run id, never its changed paths.
    if (project || missingRunId) seen.set(cardId, { commit: project ?? code.commit,
      reason: project ? 'held' : code.reason, ...(missingRunId && { missingRunId }) });
  }));
  return seen;
}
