import { validManagerId } from './team-manager-check-validation';

export const TEAM_ORDER_INVALID = 'Invalid team run order request.';
export const TEAM_ORDER_DENIED = 'Team run order change is not permitted.';
export const TEAM_ORDER_CHANGED = 'Team run order changed. Reload before retrying.';
export const TEAM_ORDER_LOCKED = 'Team run order is locked by an active run.';
export const TEAM_ORDER_CYCLE = 'This dependency would create a cycle.';

/** One confirmed direction, never a replacement list or a launch request. */
export interface TeamRunOrderChange {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  childCardId: string;
  prerequisiteCardId: string;
  expectedChildRevision: number;
  expectedPrerequisiteRevision: number;
  action: 'add' | 'remove';
  confirmed: true;
  mutationId: string;
}

/** Receipt for the exact command. Refresh the board for current readiness even on a retry. */
export interface TeamRunOrderResult {
  childCardId: string;
  prerequisiteCardId: string;
  action: TeamRunOrderChange['action'];
  revision: number;
  repeated: boolean;
}

/** Create one new prerequisite and bind exactly the reviewed target. */
export interface TeamCardBefore {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
  childCardId: string;
  expectedChildRevision: number;
  columnId: string;
  title: string;
  mutationId: string;
  confirmed: true;
}

export function checkedTeamCardBefore(input: unknown): TeamCardBefore {
  const { workspaceId, projectId, expectedMemberId, childCardId, expectedChildRevision, columnId, title,
    mutationId, confirmed } = exact(input, ['workspaceId', 'projectId', 'expectedMemberId', 'childCardId',
    'expectedChildRevision', 'columnId', 'title', 'mutationId', 'confirmed']);
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId)
    || !validManagerId(childCardId) || !validManagerId(columnId) || !validManagerId(mutationId)
    || !revision(expectedChildRevision) || expectedChildRevision === Number.MAX_SAFE_INTEGER
    || typeof title !== 'string' || !title || title !== title.trim() || title.length > 160
    || /[\p{C}\p{Zl}\p{Zp}]/u.test(title) || confirmed !== true) throw Error(TEAM_ORDER_INVALID);
  return { workspaceId, projectId, expectedMemberId, childCardId, expectedChildRevision, columnId, title, mutationId, confirmed };
}

export function newPrerequisite(input: TeamCardBefore, prerequisiteCardId: string): TeamRunOrderChange {
  const { workspaceId, projectId, expectedMemberId, childCardId, expectedChildRevision, mutationId } = input;
  return checkedTeamRunOrderChange({ workspaceId, projectId, expectedMemberId, childCardId, expectedChildRevision,
    mutationId, action: 'add', confirmed: true, prerequisiteCardId, expectedPrerequisiteRevision: 0 });
}

function exact(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
    Object.keys(value).length !== fields.length || !fields.every(key => Object.hasOwn(value, key)))
    throw new Error(TEAM_ORDER_INVALID);
  return value as Record<string, unknown>;
}

function revision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function checkedTeamRunOrderChange(value: unknown): TeamRunOrderChange {
  const { workspaceId, projectId, expectedMemberId, childCardId, prerequisiteCardId, expectedChildRevision,
    expectedPrerequisiteRevision, action, confirmed, mutationId } = exact(value, [
    'workspaceId', 'projectId', 'expectedMemberId', 'childCardId', 'prerequisiteCardId', 'expectedChildRevision',
    'expectedPrerequisiteRevision', 'action', 'confirmed', 'mutationId',
  ]);
  if (!validManagerId(workspaceId) || !validManagerId(projectId) || !validManagerId(expectedMemberId) ||
    !validManagerId(childCardId) || !validManagerId(prerequisiteCardId) || !validManagerId(mutationId) ||
    childCardId.toLowerCase() === prerequisiteCardId.toLowerCase() || !revision(expectedChildRevision) ||
    expectedChildRevision === Number.MAX_SAFE_INTEGER || !revision(expectedPrerequisiteRevision) ||
    (action !== 'add' && action !== 'remove') || confirmed !== true) throw new Error(TEAM_ORDER_INVALID);
  return { workspaceId, projectId, expectedMemberId, childCardId, prerequisiteCardId, expectedChildRevision,
    expectedPrerequisiteRevision, action, confirmed, mutationId };
}

export function checkedTeamRunOrderResult(value: unknown, input: TeamRunOrderChange): TeamRunOrderResult {
  const change = checkedTeamRunOrderChange(input);
  const result = exact(value, ['childCardId', 'prerequisiteCardId', 'action', 'revision', 'repeated']);
  if (result.childCardId !== change.childCardId || result.prerequisiteCardId !== change.prerequisiteCardId ||
    result.action !== change.action || result.revision !== change.expectedChildRevision + 1 ||
    typeof result.repeated !== 'boolean') throw new Error(TEAM_ORDER_INVALID);
  return { childCardId: change.childCardId, prerequisiteCardId: change.prerequisiteCardId,
    action: change.action, revision: result.revision, repeated: result.repeated };
}

/** A pair preview may add exactly its displayed edge and cannot edit an existing agreement. */
export function checkedAgreementOrder(input: import('./team-coordination').TeamCoordinationSave) {
  const change = checkedTeamRunOrderChange(input.order);
  const { childCardId, prerequisiteCardId } = change;
  if (input.groupId !== null || input.expectedRevision !== 0 || input.remove || !Array.isArray(input.cardIds)
    || input.cardIds.length !== 2 || !input.cardIds.includes(childCardId) || !input.cardIds.includes(prerequisiteCardId)
    || !input.cardIds.includes(input.cardId) || input.projectId !== change.projectId || input.workspaceId !== change.workspaceId
    || change.action !== 'add' || input.expectedCards?.[childCardId] !== change.expectedChildRevision
    || input.expectedCards?.[prerequisiteCardId] !== change.expectedPrerequisiteRevision)
    throw Error(TEAM_ORDER_INVALID);
  return change;
}
