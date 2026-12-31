import type { RoleScope } from '../../shared/custom-roles';
import type { PersonalPrompt, PromptValues } from '../../shared/personal-prompts';

type Origin = { group: 'ready' } | { group: 'own'; id: string; revision: string | null } |
  { group: 'team'; id: string; revision: number; authorId: string };
export type Item = Origin & Pick<PersonalPrompt, 'name' | 'icon' | 'message'> & { key: string; favorite?: boolean };
export type Saved = { own?: Item[]; team?: Item[]; failedOwn?: boolean; failedTeam?: boolean };
export type PromptIssue = 'changed' | 'unavailable' | 'unsafe' | 'invalid' | 'failedTeam';

async function published({ projectId, team }: RoleScope) {
  if (!team) return;
  const { workspaceId, expectedMemberId } = team;
  const result = await window.studio.teamPrompts({ projectId, workspaceId, expectedMemberId, operation: { action: 'read' } });
  if (!('library' in result) || result.library.projectId !== projectId || result.library.workspaceId !== workspaceId ||
    result.library.memberId !== expectedMemberId) return;
  return result.library.entries.filter(entry => entry.state === 'published');
}

/** The person's own prompts and those the team has published. One failing part does not hide the other. */
export async function readSavedPrompts(scope: RoleScope): Promise<Saved> {
  const saved: Saved = {};
  await Promise.all([
    typeof window.studio.personalPrompts === 'function' && window.studio.personalPrompts({ ...scope, action: 'read' }).then(result => {
      if (!('library' in result)) { saved.failedOwn = true; return; }
      const { revision, prompts } = result.library;
      saved.own = prompts.map(prompt => ({ ...prompt, key: 'own:' + prompt.id, group: 'own', revision }));
    }).catch(() => { saved.failedOwn = true; }),
    scope.team && typeof window.studio.teamPrompts === 'function' && published(scope).then(entries => {
      if (!entries) { saved.failedTeam = true; return; }
      saved.team = entries.map(({ id, revision, authorId, prompt }) => ({ ...prompt, key: 'team:' + id, group: 'team', id, revision, authorId }));
    }).catch(() => { saved.failedTeam = true; }),
  ]);
  return saved;
}

/** Never send the filled fields to the team. Only the exact publication may still be used. */
export async function checkPrompt(scope: RoleScope, item: Exclude<Item, { group: 'ready' }>, text: string,
  fields: PromptValues): Promise<PromptIssue | undefined> {
  try {
    if (item.group === 'team') {
      const entries = await published(scope);
      if (!entries) return 'failedTeam';
      const entry = entries.find(candidate => candidate.id === item.id);
      if (!entry || entry.revision !== item.revision || entry.authorId !== item.authorId || entry.prompt.name !== item.name ||
        entry.prompt.icon !== item.icon || entry.prompt.message !== item.message) return 'changed';
      return;
    }
    if (!item.revision) return 'changed';
    const values: PromptValues = {};
    if (item.message.includes('{card}')) values.card = fields.card;
    if (item.message.includes('{selection}')) values.selection = fields.selection;
    const result = await window.studio.personalPrompts({ ...scope, action: 'prepare', revision: item.revision, id: item.id, values });
    if ('error' in result) return result.error === 'full' || result.error === 'offline' ? 'unavailable' : result.error;
    if (!('text' in result) || result.text !== text) return 'changed';
  } catch {
    return item.group === 'team' ? 'failedTeam' : 'unavailable';
  }
}
