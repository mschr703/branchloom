import type { InterruptedMemberRun } from '../shared/types';
import { abandonedAgent, endProcess, isAgent, processesOf, programName, readProcesses, runsScript, sameProgram, type RunningProcess } from './leftover-processes';
import type { TeamConnectionStore } from './team-connection-store';
import type { PendingTeamMemberReport, TeamMemberReportOutboxStore } from './team-member-report-outbox';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from './team-remote-client';
import type { AppIdentity, MemberRunNote, MemberRunNotes } from './team-member-run-notes';
import type { TeamMemberRunSummary } from './team-workspace';

/** Outside Windows the start time of a process follows the clock of the system, which can be set in between. */
const CLOCK_SHIFT = 600_000;
/** A start script calls its agent right away. */
const SCRIPT_START = 300_000;
/** A Branchloom at work reports every ten seconds. */
const SILENCE = 60_000;

export interface Processes {
  /** False only if nothing has this ID. */
  exists(pid: number): boolean;
  read(): Promise<RunningProcess[]>;
  runsScript: typeof runsScript;
  end(item: RunningProcess): Promise<void>;
}
const ofThisSystem: Processes = {
  exists: pid => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; } },
  read: () => readProcesses(), runsScript, end: endProcess,
};

export interface LostRunServices {
  notes: MemberRunNotes;
  connections: Pick<TeamConnectionStore, 'get'>;
  outbox: Pick<TeamMemberReportOutboxStore, 'list'>;
  remote: Pick<TeamRemoteClient, 'memberRunForCard' | 'reportMemberRun' | 'cancelMemberRun'>;
  /** What the run left in its folder, as far as the team may know. */
  work(note: MemberRunNote): Pick<PendingTeamMemberReport, 'changedPaths' | 'handoff'>;
  /** The team knows now. Not called for a run that somebody wanted to stop. */
  freed(note: MemberRunNote): void;
  processes?: Processes;
  now?: () => number;
}

const atWork = (run: Pick<TeamMemberRunSummary, 'state'>) => ['reserved', 'dispatching', 'running'].includes(run.state);
/** An agent worked when Branchloom went away. Otherwise there is nothing to explain. */
const wasWorking = (note: MemberRunNote) => note.launchingAt !== null && note.endedAt === null;

/**
 * Tells the team about runs that were cut off because Branchloom was closed or crashed. Before, their cards stayed taken for good.
 * A run counts as lost only if neither its Branchloom nor its agent is there any more. If that cannot be found out, nothing is reported.
 */
export class LostMemberRuns {
  private looking: Promise<void> | null = null;
  private again = false;
  private readonly state = new Map<string, 'waiting' | 'working'>();
  private readonly unwritten = new Map<string, { run: TeamMemberRunSummary; since: number }>();
  private readonly processes: Processes;
  private readonly now: () => number;

  constructor(private readonly services: LostRunServices) { this.processes = services.processes ?? ofThisSystem; this.now = services.now ?? Date.now; }

  look(): Promise<void> {
    if (this.looking) { this.again = true; return this.looking; }
    this.looking = (async () => {
      do { this.again = false; await this.once(); } while (this.again);
    })().finally(() => { this.looking = null; });
    return this.looking;
  }

  /** What the card can say about its last run on this device. */
  forCard(target: { workspaceId: string; projectId: string; cardId: string; actorId: string }): InterruptedMemberRun | null {
    const note = this.services.notes.forCard(target);
    if (!note || !wasWorking(note)) return null;
    const state = note.freedAt !== null ? 'freed' : this.state.get(note.runId);
    return state ? { runId: note.runId, state } : null;
  }

  /** Earlier versions wrote nothing down. Such a run is only ended after somebody asked for it, and only once nothing speaks for it any more. */
  seen(run: TeamMemberRunSummary, here: { deviceId: string; memberId: string }): void {
    if (run.stopRequestedAt && atWork(run) && run.deviceId === here.deviceId && run.actorId === here.memberId && !this.unwritten.has(run.id) && !this.services.notes.has(run.id))
      this.unwritten.set(run.id, { run, since: this.now() });
  }

  private async once(): Promise<void> {
    let list: Promise<RunningProcess[]> | undefined;
    const read = () => list ??= this.processes.read();
    await this.written(read);
    for (const { run } of [...this.unwritten.values()]) try { await this.release(run, read); } catch { /* Offline or without a certain answer. */ }
  }

  private async release(before: TeamMemberRunSummary, read: () => Promise<RunningProcess[]>): Promise<void> {
    const { remote } = this.services, { id: runId, workspaceId, projectId, cardId, deviceId, actorId: expectedMemberId } = before;
    const run = await remote.memberRunForCard({ workspaceId, projectId, cardId });
    if (run?.id !== runId || !atWork(run)) { this.unwritten.delete(runId); return; }
    if (run.updatedAt !== before.updatedAt) { this.unwritten.set(runId, { run, since: this.now() }); return; }
    const kind = run.agent?.kind;
    if (this.now() - this.unwritten.get(runId)!.since < SILENCE || !kind || kind === 'custom') return;
    // Its agent began soon after the reservation, by the clock of the team server.
    const from = Date.parse(run.createdAt) - 120_000, until = Date.parse(run.createdAt) + CLOCK_SHIFT;
    if ((await read()).some(item => item.startedAt >= from && item.startedAt <= until && (isAgent(kind, item.program) || /^node$/i.test(programName(item.program))))) return;
    await remote.reportMemberRun({ workspaceId, projectId, runId, deviceId, expectedMemberId, state: 'failed', exitCode: null, changedPaths: [] });
    this.unwritten.delete(runId);
  }

  private async written(read: () => Promise<RunningProcess[]>): Promise<void> {
    const { notes, outbox } = this.services;
    // What this app started itself is either still looked after or could not be confirmed as stopped. Both wait for the next start.
    const lost = notes.left().filter(note => note.app.id !== notes.app.id || note.launchingAt === null);
    if (!lost.length) return;
    const saved = await outbox.list().then(items => new Set(items.map(item => item.runId)), () => null);
    for (const note of lost) {
      // The real report is safe already and gets sent by itself.
      if (saved?.has(note.runId)) { notes.drop(note.runId); continue; }
      if (!saved && note.endedAt !== null) continue;
      try { await this.settle(note, read); } catch { /* Offline or without a certain answer. The note stays for the next look. */ }
    }
  }

  private async settle(note: MemberRunNote, read: () => Promise<RunningProcess[]>): Promise<void> {
    const { notes, connections, remote } = this.services;
    if (note.app.id !== notes.app.id && await this.appLives(note.app, read)) return;
    let agent = await this.agentOf(note, read);
    this.state.set(note.runId, agent.lives ? 'working' : 'waiting');
    const connection = await connections.get(note.workspaceId);
    if (connection?.memberId !== note.actorId) return;
    const { workspaceId, projectId, cardId, runId, deviceId } = note, target = { workspaceId, projectId, runId, deviceId };
    // Somebody without access to the project can still end their own run.
    const run = await remote.memberRunForCard({ workspaceId, projectId, cardId }).catch((reason: unknown) => {
      if (reason instanceof TeamRemoteAccessDeniedError) return undefined;
      throw reason;
    });
    if (run === null || (run && run.id !== runId)) return this.forget(note);
    if (run && !atWork(run)) {
      // The answer to an earlier report got lost on the way.
      if (run.state === 'failed' && note.reportingAt !== null) this.free(note, Boolean(run.stopRequestedAt)); else this.forget(note);
      return;
    }
    if (agent.lives && run?.stopRequestedAt && agent.own.length) {
      for (const item of [...agent.own].reverse()) await this.processes.end(item);
      agent = await this.agentOf(note, () => this.processes.read());
    }
    if (agent.lives) return;
    if (run?.state === 'reserved') { await remote.cancelMemberRun(target); return this.forget(note); }
    const work = this.services.work(note);
    notes.reporting(runId);
    const told = await remote.reportMemberRun({ ...target, expectedMemberId: note.actorId, state: 'failed', exitCode: null, ...work });
    if (told.id === runId && told.state === 'failed') this.free(note, Boolean(run?.stopRequestedAt ?? told.stopRequestedAt));
  }

  private forget(note: MemberRunNote): void { this.state.delete(note.runId); this.services.notes.drop(note.runId); }

  private free(note: MemberRunNote, stopped: boolean): void {
    if (!wasWorking(note)) return this.forget(note);
    this.state.delete(note.runId);
    this.services.notes.freed(note.runId);
    if (!stopped) this.services.freed(note);
  }

  /** The Branchloom that wrote the note, for example in a second window. */
  private async appLives(app: AppIdentity, read: () => Promise<RunningProcess[]>): Promise<boolean> {
    if (app.pid === process.pid || !this.processes.exists(app.pid)) return false;
    const list = await read(), found = list.find(item => item.pid === app.pid);
    // An update can replace the file of a running program.
    const same = (left: string, right: string) => sameProgram(left, right) || programName(left).replace(/ \(deleted\)$/, '') === programName(right);
    if (!found || !same(found.program, app.program) || Math.abs(found.startedAt - app.startedAt) > CLOCK_SHIFT) return false;
    // A part of this or another Branchloom has the same program, but its parent has it too.
    const parent = list.find(item => item.pid === found.parentPid);
    return !parent || !same(parent.program, found.program);
  }

  private async agentOf(note: MemberRunNote, read: () => Promise<RunningProcess[]>): Promise<{ lives: boolean; own: RunningProcess[] }> {
    const gone = { lives: false, own: [] }, { pid, executable, launchingAt, spawnedAt, identifiedAt } = note, kind = note.kind ?? 'custom';
    if (!wasWorking(note) || !executable) return gone;
    // Branchloom ended in the moment of the start and may have started something.
    if (pid === null || spawnedAt === null || identifiedAt === null)
      return { lives: (await read()).some(item => sameProgram(item.program, executable) && item.startedAt >= launchingAt! - 10_000 && item.startedAt <= launchingAt! + 60_000), own: [] };
    // Only a start script can have an agent behind it that outlives it.
    if (!this.processes.exists(pid) && (kind === 'custom' || isAgent(kind, executable))) return gone;
    const list = await read(), time = (at: number) => new Date(at).toISOString();
    const found = await processesOf({ kind, pid, executable, spawnedAt: time(spawnedAt), identifiedAt: time(identifiedAt), aliveUntil: time(identifiedAt + SCRIPT_START), exited: 0 }, list, this.processes.runsScript);
    if (found.own.length) return { lives: true, own: found.own };
    if (found.candidates.some(item => item.pid === pid) || abandonedAgent(found)) return { lives: true, own: [] };
    const holder = list.find(item => item.pid === pid);
    const moved = holder && Math.abs(holder.startedAt - spawnedAt) <= CLOCK_SHIFT
      && (sameProgram(holder.program, executable) || await this.processes.runsScript(pid, executable).catch(() => true));
    return { lives: Boolean(moved), own: [] };
  }
}
