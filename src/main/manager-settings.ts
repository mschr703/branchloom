import type { MissingSetting, RobloxProof, SetupHintKind } from '../shared/setup-hints';

/** Cited in a cloud project, where the manager knows nothing else about the agents of this device. */
export const SETTINGS_SOURCE = 'settings';

const what: Record<SetupHintKind, { setting: string; means: string; where: string }> = {
  signin: { setting: 'sign-in of Claude Code', means: 'The last run on this device ended because Claude Code is not signed in. Until then no agent with Claude Code can work here.',
    where: 'the view for agents, which shows the command for signing in' },
  repository: { setting: 'shared repository', means: 'The project folder of the owner has no remote repository, so what the owner adopts never reaches the others in the team.',
    where: 'the project folder itself, for example by publishing it to GitHub with GitHub Desktop' },
  studio: { setting: 'Roblox Studio', means: 'The project is a Roblox game, but no game is chosen for its cards. Agents only change files and can neither build nor test in Roblox Studio.',
    where: 'the settings of this project, part Roblox Studio' },
  commands: { setting: 'commands of Claude Code', means: 'In a team every person allows commands on their own computer. Here that is not decided yet, so Claude Code only changes files and tests nothing itself.',
    where: 'the settings of this project, part for automatic runs of Claude Code' },
};
const shown = (proof: RobloxProof) => proof.source === 'cards' ? `${proof.count} cards name Roblox` : proof.source === 'name' ? 'the name of the project' : 'a file in the project folder';

/** What the manager may say about settings nobody has made yet. `source` is what an answer cites for it. */
export function settingsPrompt(missing: readonly MissingSetting[], source: string): string[] {
  if (!missing.length) return [];
  return ['Missing settings lists what is proven to be missing on the device of this person. Mention one only when the person asks about settings, agents or testing, or when their plan or problem depends on it. Then say in one or two sentences what is missing, what follows from it and where the person changes it. '
    + `You cannot change a setting, and you never claim that another one is missing. Cite "${source}" for a statement about it.`,
  `Missing settings: ${JSON.stringify(missing.map(({ kind, proof }) => ({ setting: what[kind].setting, means: what[kind].means, ...(proof && { shownBy: shown(proof) }), where: what[kind].where })))}`];
}
