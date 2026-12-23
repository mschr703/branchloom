import { labelName, PROJECT_LABEL_LIMIT, validLabelColor, type LabelColor, type ProjectLabel } from './project-labels';
import { validManagerId } from './team-manager-check-validation';

export const TEAM_LABEL_BYTES = 4096;

/** A label that was shared with the project. Private ones never appear here. */
export type TeamLabel = Omit<ProjectLabel, 'shared'>;
export type TeamLabelAction =
  | { action: 'save'; id: string | null; name: string; color: LabelColor; revision: number | null }
  | { action: 'delete'; id: string; revision: number; cards: number }
  /** All shared labels the card should have afterwards. */
  | { action: 'assign'; cardId: string; expectedRevision: number; labelIds: string[] };
export type TeamLabelCommand = { workspaceId: string; projectId: string; expectedMemberId: string } & TeamLabelAction;
/** The saved label, or the new revision of the card. */
export type TeamLabelReceipt = { label?: TeamLabel; revision?: number };

const FIELDS: Record<string, string[]> = { save: ['id', 'name', 'color', 'revision'], delete: ['id', 'revision', 'cards'], assign: ['cardId', 'expectedRevision', 'labelIds'] };
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const named = (value: unknown) => { try { return labelName(value) === value; } catch { return false; } };

export function checkedTeamLabelCommand(input: unknown): TeamLabelCommand {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const keys = ['workspaceId', 'projectId', 'expectedMemberId', 'action', ...(Object.hasOwn(FIELDS, String(value.action)) ? FIELDS[String(value.action)]! : [])];
  const { id, revision, labelIds } = value;
  const valid = Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)) &&
    [value.workspaceId, value.projectId, value.expectedMemberId].every(validManagerId) && (
    value.action === 'save' ? named(value.name) && validLabelColor(value.color) && (id === null ? revision === null : validManagerId(id) && count(revision))
    : value.action === 'delete' ? validManagerId(id) && count(revision) && count(value.cards)
    : value.action === 'assign' && validManagerId(value.cardId) && count(value.expectedRevision) && Array.isArray(labelIds) &&
      labelIds.length <= 12 && labelIds.every(validManagerId) && new Set(labelIds).size === labelIds.length);
  if (!valid) throw Error('Invalid request body');
  return value as TeamLabelCommand;
}

export function checkedTeamLabel(input: unknown): TeamLabel {
  const { id, name, color, revision, cards, stored } = (input ?? {}) as Record<string, unknown>;
  if (!validManagerId(id) || !named(name) || !validLabelColor(color) || !count(revision) || !count(cards) || !count(stored) || stored > cards)
    throw Error('Invalid team labels.');
  return { id, name: name as string, color, revision, cards, stored };
}

export function checkedTeamLabelList(input: unknown): TeamLabel[] {
  if (!Array.isArray(input) || input.length > PROJECT_LABEL_LIMIT) throw Error('Invalid team labels.');
  return input.map(checkedTeamLabel);
}

export function checkedTeamLabelReceipt(input: unknown): TeamLabelReceipt {
  const { label, revision } = (input ?? {}) as Record<string, unknown>;
  if (revision !== undefined && !count(revision)) throw Error('Invalid team labels.');
  return { ...(label === undefined ? {} : { label: checkedTeamLabel(label) }), ...(revision === undefined ? {} : { revision }) };
}
