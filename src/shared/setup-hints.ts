/**
 * Settings whose absence is proven by what happened or lies in this project. In the order in which they matter:
 * `signin`: the last run of Claude Code on this device ended because it is not signed in. `repository`: a team waits for work from a folder without one.
 * `studio`: a Roblox game whose cards do not work in Roblox Studio. `commands`: Claude Code only changes files in a team because nobody decided yet.
 */
export const setupHintKinds = ['signin', 'repository', 'studio', 'commands'] as const;
export type SetupHintKind = typeof setupHintKinds[number];

/** `workspaceId` and `memberId` belong to a project that only the team server holds. */
export interface SetupHintScope { projectId: string; workspaceId?: string; memberId?: string }

/** What shows that the project is a Roblox game: cards that name it, the name of the project or a file in its folder. */
export type RobloxProof = { source: 'cards'; count: number } | { source: 'name' | 'folder' };

export interface MissingSetting { kind: SetupHintKind; proof?: RobloxProof }
/** `announced`: it already appeared by itself once and now only waits in the chat of the manager. */
export interface SetupHint extends MissingSetting { announced: boolean }

export interface SettleSetupHintInput { projectId: string; kind: SetupHintKind; how: 'announced' | 'dismissed' }
