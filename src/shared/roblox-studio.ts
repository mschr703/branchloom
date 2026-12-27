import { runRights } from './agent-run-rights';
import type { AgentPreset } from './types';

/** Separate grants. A Claude command permission never opts in a Codex run. */
export function canUseStudio(agent: Pick<AgentPreset, 'kind' | 'args'>, commands: boolean, codex = false) {
  return agent.kind === 'codex' ? codex && agent.args.every(arg => ['--ignore-user-config', '--skip-git-repo-check', '--approve-for-me'].includes(arg))
    : runRights(agent, commands).type === 'commands';
}

/** The name under which agents know the tools for Studio. */
export const STUDIO_SERVER = 'branchloom_studio';

/** A game the way Roblox Studio names it. Local files require a new selection when the Studio window changes. */
export interface StudioPlace { key: string; name: string }
/** `saved` is false for a game that is not saved at Roblox. It has no versions there, so nothing could bring it back. */
export interface OpenStudioPlace extends StudioPlace { saved: boolean }

export const STUDIO_STATES = ['unsupported', 'missing', 'checking', 'closed', 'elsewhere', 'twice', 'playing', 'busy', 'ready'] as const;
export type StudioState = typeof STUDIO_STATES[number];

/** What cards of a project do with Roblox Studio on this computer. Without a place they do not use it. */
export interface ProjectStudio {
  codex?: boolean;
  projectId: string;
  shared: boolean;
  place: StudioPlace | null;
  state: StudioState;
  open: OpenStudioPlace[];
}

export interface SetProjectStudioInput { projectId: string; shared: boolean; place: StudioPlace | null; codex?: boolean }
/** On this computer or in a team. */
export interface StudioCard { projectId: string; cardId: string }
/** `null`: cards of this project do not use Roblox Studio, so there is nothing to choose. */
export interface CardStudio extends StudioCard { uses: boolean | null }
export interface SetCardStudioInput extends StudioCard { uses: boolean }
