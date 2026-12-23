import { checkedTeamPromptInput, checkedTeamPromptRequest, teamPromptConflict, teamPromptFull, type TeamPromptInput,
  type TeamPromptResult } from '../shared/team-prompts';
import type { PersonalPrompts } from './personal-prompts';
import type { TeamRemoteClient } from './team-remote-client';
import { assertShareablePrompt } from './team-prompts-safety';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'checkoutSession' | 'teamPrompts'>;
const unavailable = { error: 'unavailable' } as const;

export async function desktopTeamPrompts(personal: Pick<PersonalPrompts, 'teamCopy'>,
  remote: Remote, value: TeamPromptInput): Promise<TeamPromptResult> {
  let input: TeamPromptInput;
  try { input = checkedTeamPromptInput(value); }
  catch { return { error: 'invalid' }; }

  const { projectId, workspaceId, expectedMemberId, operation } = input;
  const scope = { projectId, workspaceId, expectedMemberId };
  try {
    const session = await remote.checkoutSession(workspaceId);
    if (session.memberId !== expectedMemberId) return unavailable;
    if (operation.action === 'propose') {
      // Only a saved template with an unchanged preview may leave the device.
      const copy = await personal.teamCopy(scope, operation.id, operation.revision);
      if ('error' in copy) return copy;
      try { assertShareablePrompt(copy.prompt); }
      catch { return { error: 'unsafe' }; }
      let request;
      try {
        request = checkedTeamPromptRequest({ ...scope, operation: {
          action: 'propose', mutationId: operation.mutationId, confirmed: true, prompt: copy.prompt,
        } });
      } catch { return { error: 'invalid' }; }
      let changed = false;
      const current = () => {
        changed = !copy.current();
        return !changed;
      };
      try { return { library: await remote.teamPrompts(request, session, current) }; }
      catch (error) {
        if (changed) return { error: 'changed' };
        throw error;
      }
    }
    const workspace = await remote.workspace(workspaceId, session);
    const matches = workspace.projects.filter(project => project.id === projectId);
    if (workspace.member.workspaceId !== workspaceId || workspace.member.id !== expectedMemberId ||
        workspace.member.revokedAt !== null || matches.length !== 1 || matches[0]!.archived) return unavailable;
    return { library: await remote.teamPrompts({ ...scope, operation }, session) };
  } catch (error) {
    if (error instanceof Error && error.message === teamPromptConflict) return { error: 'changed' };
    if (error instanceof Error && error.message === teamPromptFull) return { error: 'full' };
    return unavailable;
  }
}
