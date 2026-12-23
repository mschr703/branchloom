import { validManagerId as uuid } from './team-manager-check-validation';
import { promptIcons, promptNameLimit, validPromptText, type PersonalPrompt } from './personal-prompts';

export const teamPromptLimit = 50;
export const teamPromptPendingLimit = 8;
export const teamPromptConflict = 'Team data changed. Reload before retrying.';
export const teamPromptFull = 'Team template limit reached.';
export type TeamPromptBody = Pick<PersonalPrompt, 'name' | 'icon' | 'message'>;
export type TeamPromptScope = { workspaceId: string; projectId: string; expectedMemberId: string };
type Mutation = { mutationId: string; confirmed: true };
type CommonOperation = { action: 'read' } | (Mutation & {
  action: 'publish' | 'decline' | 'withdraw' | 'remove'; id: string; revision: number;
});
// The renderer chooses a saved item. The coordinator receives a snapshot without local identifiers or filled values.
export type TeamPromptInput = TeamPromptScope & {
  operation: CommonOperation | (Mutation & { action: 'propose'; id: string; revision: string });
};
export type TeamPromptRequest = TeamPromptScope & {
  operation: CommonOperation | (Mutation & { action: 'propose'; prompt: TeamPromptBody });
};
export type TeamPromptEntry = {
  id: string; revision: number; authorId: string; state: 'pending' | 'published'; prompt: TeamPromptBody;
};
export type TeamPromptLibrary = {
  workspaceId: string; projectId: string; memberId: string; canPublish: boolean; entries: TeamPromptEntry[];
  receipt: { mutationId: string; repeated: boolean } | null;
};
export type TeamPromptResult = { library: TeamPromptLibrary } |
  { error: 'invalid' | 'changed' | 'unsafe' | 'unavailable' | 'full' };

function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function template(value: unknown): value is TeamPromptBody {
  return exact(value, ['name', 'icon', 'message']) &&
    typeof value.name === 'string' && value.name.length > 0 && value.name.length <= promptNameLimit &&
    value.name === value.name.trim() && !/[\x00-\x1f\x7f{}]/.test(value.name) &&
    promptIcons.some(icon => icon === value.icon) && typeof value.message === 'string' &&
    validPromptText(value.message) && value.message === value.message.trim() &&
    !/[\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value.name + '\n' + value.message);
}

function revision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function request(value: unknown, local: boolean) {
  if (!exact(value, ['workspaceId', 'projectId', 'expectedMemberId', 'operation']) ||
      !uuid(value.workspaceId) || !uuid(value.projectId) || !uuid(value.expectedMemberId)) return false;
  const op = value.operation;
  if (exact(op, ['action'])) return op.action === 'read';
  if (!local && exact(op, ['action', 'mutationId', 'confirmed', 'prompt'])) {
    return op.action === 'propose' && op.confirmed === true && uuid(op.mutationId) && template(op.prompt);
  }
  if (!exact(op, ['action', 'mutationId', 'confirmed', 'id', 'revision']) ||
      op.confirmed !== true || !uuid(op.mutationId) || !uuid(op.id)) return false;
  if (op.action === 'propose') return local && uuid(op.revision) && op.mutationId !== op.id && op.mutationId !== op.revision;
  return (op.action === 'publish' || op.action === 'decline' || op.action === 'withdraw' || op.action === 'remove') &&
    revision(op.revision);
}

export function checkedTeamPromptInput(value: unknown): TeamPromptInput {
  if (!request(value, true)) throw Error('Invalid request body');
  return value as TeamPromptInput;
}

export function checkedTeamPromptRequest(value: unknown): TeamPromptRequest {
  if (!request(value, false)) throw Error('Invalid request body');
  return value as TeamPromptRequest;
}

export function checkedTeamPromptLibrary(value: unknown, input: TeamPromptRequest): TeamPromptLibrary {
  const invalid = () => { throw Error('Invalid team template library.'); };
  if (!exact(value, ['workspaceId', 'projectId', 'memberId', 'canPublish', 'entries', 'receipt']) ||
      value.workspaceId !== input.workspaceId || value.projectId !== input.projectId ||
      value.memberId !== input.expectedMemberId || typeof value.canPublish !== 'boolean' ||
      !Array.isArray(value.entries) || value.entries.length > 2 * teamPromptLimit) return invalid();
  const ids = new Set<string>();
  let published = 0;
  let mine = 0;
  for (const entry of value.entries) {
    if (!exact(entry, ['id', 'revision', 'authorId', 'state', 'prompt']) || !uuid(entry.id) ||
        ids.has(entry.id) || !uuid(entry.authorId) || !template(entry.prompt)) return invalid();
    ids.add(entry.id);
    if (entry.state === 'published') {
      if (entry.revision !== 2) return invalid();
      published++;
    } else {
      if (entry.state !== 'pending' || entry.revision !== 1 || (!value.canPublish && entry.authorId !== value.memberId))
        return invalid();
      if (entry.authorId === value.memberId) mine++;
    }
  }
  if (mine > teamPromptPendingLimit || published > teamPromptLimit || ids.size - published > teamPromptLimit) return invalid();
  const op = input.operation;
  const receipt = value.receipt;
  const library = value as TeamPromptLibrary;
  if (op.action === 'read') return receipt === null ? library : invalid();
  if (!exact(receipt, ['mutationId', 'repeated']) || receipt.mutationId !== op.mutationId ||
      typeof receipt.repeated !== 'boolean') return invalid();
  const repeated = receipt.repeated;
  if (op.action === 'propose') {
    // The host assigns the ID. On retry the original copy may already be published or gone.
    if (!repeated && !library.entries.some(entry => entry.authorId === library.memberId && entry.state === 'pending' &&
        entry.prompt.name === op.prompt.name && entry.prompt.icon === op.prompt.icon &&
        entry.prompt.message === op.prompt.message)) return invalid();
  } else {
    // The coordinator checks current permissions even when replaying an earlier decision.
    if (op.action !== 'withdraw' && !library.canPublish) return invalid();
    if (op.revision !== (op.action === 'remove' ? 2 : 1)) return invalid();
    if (op.action === 'publish') {
      const current = library.entries.find(entry => entry.id === op.id);
      if (current ? current.state !== 'published' : !repeated) return invalid();
    } else if (ids.has(op.id)) return invalid();
  }
  return library;
}
