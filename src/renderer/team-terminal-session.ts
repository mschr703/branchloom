import { useSyncExternalStore } from 'react';
import type { CommandShell } from '../shared/types';
import { teamTerminalOutputLimit, type TeamTerminalEvent, type TeamTerminalPreview, type TeamTerminalTarget } from '../shared/team-terminal';
import { teamTerminalProblem, type TeamTerminalProblem } from './components/terminal-language';
import { forgetOutput } from './terminal-replay';

/** The one started team console of this device. Its output stays in this window's memory and is never saved.
 * The main process owns the shell. It checks access every few seconds and ends it on sign-out, reload or quit. */
export interface TeamTerminalRun {
  preview: TeamTerminalPreview;
  shell: CommandShell;
  phase: 'starting' | 'running' | 'stopping';
  output: string;
}
export interface TeamTerminalEnd {
  target: TeamTerminalTarget;
  reason: Extract<TeamTerminalEvent, { type: 'ended' }>['reason'];
  exitCode: number | null;
  problem?: TeamTerminalProblem;
}

let run: TeamTerminalRun | null = null;
let end: TeamTerminalEnd | null = null;
let unsubscribe = () => {};
const watchers = new Set<() => void>();
const publish = () => watchers.forEach(notify => notify());
const watch = (notify: () => void) => { watchers.add(notify); return () => { watchers.delete(notify); }; };

export function terminalTarget({ workspaceId, projectId, expectedMemberId, terminalId }: TeamTerminalTarget): TeamTerminalTarget {
  return { workspaceId, projectId, expectedMemberId, terminalId };
}
export function sameTerminal(target: TeamTerminalTarget, event: TeamTerminalTarget) {
  return event.workspaceId === target.workspaceId && event.projectId === target.projectId &&
    event.expectedMemberId === target.expectedMemberId && event.terminalId === target.terminalId;
}
export function releaseTerminal(target: TeamTerminalTarget) {
  void window.studio.stopTeamTerminal(terminalTarget(target)).catch(() => {});
}

function finish(result: TeamTerminalEnd | null) {
  unsubscribe(); unsubscribe = () => {};
  if (run) forgetOutput(run.preview.terminalId);
  run = null; end = result;
  publish();
}

export async function startTeamTerminal(preview: TeamTerminalPreview, shell: CommandShell) {
  if (run) return;
  const target = terminalTarget(preview);
  const current = () => run?.preview === preview ? run : null;
  end = null;
  run = { preview, shell, phase: 'starting', output: '' };
  unsubscribe = window.studio.onTeamTerminalEvent(event => {
    const active = current();
    if (!active || !sameTerminal(target, event)) return;
    if (event.type === 'ended') return finish({ target, reason: event.reason, exitCode: event.exitCode });
    run = { ...active, output: (active.output + event.data).slice(-teamTerminalOutputLimit) };
    publish();
  });
  publish();
  try {
    await window.studio.startTeamTerminal({ ...target, shell, confirmed: true });
    const active = current();
    if (!active) return releaseTerminal(target);
    if (active.phase === 'starting') { run = { ...active, phase: 'running' }; publish(); }
  } catch (reason) {
    // An interrupted IPC reply cannot prove that the local process failed to start.
    releaseTerminal(target);
    if (current()) finish({ target, reason: 'failed', exitCode: null, problem: teamTerminalProblem(reason) });
  }
}

/** False if the main process did not confirm. The console then stays visible. */
export async function stopTeamTerminal() {
  const stopping = run;
  if (!stopping || stopping.phase === 'stopping') return true;
  const target = terminalTarget(stopping.preview);
  run = { ...stopping, phase: 'stopping' };
  publish();
  try {
    await window.studio.stopTeamTerminal(target);
    if (run?.preview === stopping.preview) finish({ target, reason: 'stopped', exitCode: null });
    return true;
  } catch {
    if (run?.preview === stopping.preview) { run = { ...run, phase: stopping.phase }; publish(); }
    return false;
  }
}

/** Another account took over this project on this device. Its console must not become visible to it. */
export function discardTeamTerminal() {
  if (!run) return;
  releaseTerminal(run.preview);
  finish(null);
}

export function takeTeamTerminalEnd(taken: TeamTerminalEnd) {
  if (end === taken) { end = null; publish(); }
}

export const currentTeamTerminal = () => run;
export const useTeamTerminalRun = () => useSyncExternalStore(watch, () => run, () => null);
export const useTeamTerminalEnd = () => useSyncExternalStore(watch, () => end, () => null);
/** Only the project matters here, so output does not redraw the header. */
export const useTeamTerminalProject = () => useSyncExternalStore(watch, () => run && JSON.stringify([run.preview.workspaceId, run.preview.projectId]), () => null);
