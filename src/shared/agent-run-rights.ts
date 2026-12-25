import type { AgentPreset } from './types';

/**
 * What a profile may do in a run nobody watches: a workflow step, a card of the queue or a run for the team.
 * `sandbox`: Codex checks itself, the limits stand in the project. `files`: Claude Code changes files in the project folder.
 * `commands`: it also runs commands there, because the project allows it. Claude Code checks each of them.
 * `mode`: the profile names a mode of Claude Code. `refused`: this argument reaches further, so the run does not start.
 * `program`: Branchloom sets nothing, only the program itself decides.
 */
export type RunRights = { type: 'sandbox' | 'files' | 'commands' | 'program' } | { type: 'mode'; mode: string } | { type: 'refused'; argument: string };

/** What a profile says about itself. `project`: each project decides whether Claude Code also runs commands there. */
export type ProfileRights = RunRights | { type: 'project' };

/** Claude Code keeps files outside the folder, its own settings and Git's hooks closed in this mode, and every command that is not only reading. */
const FILES = 'acceptEdits';
/** In these modes nothing is written without a question, and nobody is there to answer it. */
const ONLY_READS = ['default', 'manual', 'plan', 'dontAsk'];

/** `commands`: whether the project allows Claude Code to run them. A profile with a mode or settings of its own decides for itself. */
export function runRights({ kind, args }: Pick<AgentPreset, 'kind' | 'args'>, commands = false): RunRights {
  if (kind === 'codex') return { type: 'sandbox' };
  if (kind !== 'claude') return { type: 'program' };
  const modes = args.flatMap((arg, index) => arg === '--permission-mode' ? [args[index + 1] ?? ''] : arg.startsWith('--permission-mode=') ? [arg.slice(18)] : []);
  const mode = modes.at(-1);
  const bypass = args.find(arg => /^--(?:allow-)?dangerously-skip-permissions(?:=|$)/.test(arg))?.split('=')[0] ?? (modes.includes('bypassPermissions') && '--permission-mode bypassPermissions');
  if (bypass) return { type: 'refused', argument: bypass };
  if (!ONLY_READS.includes(mode ?? FILES) && args.some(arg => /^--add-dir(?:=|$)/.test(arg))) return { type: 'refused', argument: '--add-dir' };
  if (commands && mode === undefined && !args.some(arg => /^--settings(?:=|$)/.test(arg))) return { type: 'commands' };
  return mode === undefined || mode === FILES ? { type: 'files' } : { type: 'mode', mode };
}

/** A profile serves several projects, so it cannot name the choice of one of them. */
export function profileRights(profile: Pick<AgentPreset, 'kind' | 'args'>): ProfileRights {
  const rights = runRights(profile, true);
  return rights.type === 'commands' ? { type: 'project' } : rights;
}

/** Whether Claude Code can do a card by itself. A profile that reaches further, or only plans, needs somebody at its terminal. */
export const worksAlone = (profile: Pick<AgentPreset, 'kind' | 'args'>): boolean => profile.kind === 'claude' && ['commands', 'files'].includes(runRights(profile, true).type);

/** The arguments of a Claude profile for a run nobody watches. Without a mode Claude Code would refuse every change there and still end without an error. */
export function claudeRunArgs(args: readonly string[]): string[] {
  const rights = runRights({ kind: 'claude', args: [...args] });
  if (rights.type === 'refused')
    throw new Error(`Automatische Läufe mit Claude Code starten nicht mit dem Profilargument ${rights.argument}, weil es mehr als den Projektordner freigibt. Entferne es unter „Agenten“.`);
  return rights.type === 'files' && !args.some(arg => arg.startsWith('--permission-mode')) ? [...args, '--permission-mode', FILES] : [...args];
}
