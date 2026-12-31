import type { CardMemorySelection } from './card-memory';
import type { ReferenceChoice } from './card-reference';
import type { WorkerStep } from './team-worker-step';
import type { ColumnEffort } from './types';

/** Everything a card can hand to an agent at the start, in the order of the text. */
export const startPartIds = ['title', 'area', 'description', 'pictures', 'creations', 'conversation', 'own-task', 'criteria', 'stage', 'rework', 'team-answer', 'next-step', 'goal', 'split',
  'predecessors', 'missing-code', 'previous', 'change', 'handoff', 'findings', 'answers', 'open-questions', 'decisions', 'references', 'blocks', 'rules', 'repository', 'role', 'skills', 'design', 'style', 'wireframe', 'api-contract', 'components',
  'whiteboard', 'memory', 'team', 'review', 'corrections', 'tools', 'report'] as const;
export type StartPartId = typeof startPartIds[number];

/** Parts a person may leave out for one start. Everything else belongs to the task itself. */
export const optionalStartParts = ['area', 'pictures', 'creations', 'goal', 'split', 'predecessors', 'previous', 'findings', 'answers', 'open-questions', 'decisions', 'references', 'blocks', 'skills', 'style', 'whiteboard', 'report'] as const satisfies readonly StartPartId[];
export type OptionalStartPart = typeof optionalStartParts[number];
/** The saved description only steps back when the person wrote a task of their own. */
export type StartPartChoice = OptionalStartPart | 'description';

/** Quotation marks count twice here, as Windows does when it starts a program. */
export const START_TEXT_LIMIT = 30_000;

export interface StartPartInfo {
  id: StartPartId;
  characters: number;
  /** Content stamp of the exact source section after selection. Older receipts have only the size. */
  version?: string;
  /** Entries of a list, such as criteria or files. */
  count?: number;
}

/** An empty set is a real choice, too. Do not silently add a rule after the preview. */
export function ruleVersions(parts: readonly StartPartInfo[]): string {
  return JSON.stringify(parts.filter(part => ['rules', 'design', 'repository'].includes(part.id)).map(part => [part.id, part.version]));
}

export interface StartPartLeft {
  id: StartPartId;
  /** `size` for want of room, `sensitive` for what looks like credentials, `chosen` by the person, `absent` for what this device could not load yet. */
  reason: 'size' | 'sensitive' | 'chosen' | 'absent' | 'folder';
  /** Entries that are missing while the rest of the part went along. */
  count?: number;
}

/** What went along with a run. Never the text itself. */
export interface StartPackageReceipt {
  characters: number;
  parts: StartPartInfo[];
  left: StartPartLeft[];
}

/** A card before this one whose code is not in the folder this start works in. */
export interface MissingPredecessorCode {
  cardId: string;
  title: string;
  /** Not merged yet, not committed in its own folder or in the project folder, merged after the folder of this card was made, or not readable.
   * `held` is only for team cards: merged into the project of this device, but not in the state everybody starts from. */
  reason: 'apart' | 'uncommitted' | 'project' | 'behind' | 'held' | 'unknown';
  /** The person already chose to go on without it. */
  accepted: boolean;
}

export const REPLAY_CHANGED = 'Der Vergleich ist nicht mehr aktuell. Prüfe deinen Beitrag und den Teamstand erneut.';
export const REPLAY_FOLDER = 'Öffne unter „Team → Mitglieder“ den aktuellen Projektstand und vergleiche dann deinen Beitrag erneut.';
export const MEMBER_CODE_REQUIRED = 'Start gesperrt. Prüft die Änderungen der Vorgänger und übernehmt sie in den Projektstand, von dem diese Karte startet.';

/** Read only, on this device. The renderer never supplies files to the worker. */
export type MemberReplayPreview =
  | { status: 'ready'; files: { path: string; before: string | null; after: string; combined: boolean }[] }
  | { status: 'conflict'; paths: string[] }
  | { status: 'unsupported'; paths: string[] }
  | { status: 'unchanged' };

export interface StartPackagePreview extends StartPackageReceipt {
  replay?: MemberReplayPreview;
  /** Local team start only. Binds the effective program, task, base and evidence shown on this device. */
  memberTask?: string;
  /** This local team start would miss a completed predecessor's changes. */
  memberCodeBlocked?: true;
  /** The stamp for a single explicit start without the missing files, never passed by a quick start. */
  memberApartTask?: string;
  text: string;
  /** The person decides about these before a single start. */
  missingCode: MissingPredecessorCode[];
  /** Characters above the limit, counted the same way. The start is refused until they are gone. */
  surplus: number;
  /** Files attached to the card. They lie outside the project and never go along. */
  attachments: number;
  /** Nobody has said when the card is done, so the agent settles that itself and shows it at the end. */
  settles?: true;
}

/** A start on this device for a team card. The preview asks for the same. */
export interface MemberStartRequest {
  /** Re-evaluate the earlier contribution on the confirmed project base. */
  replayRunId?: string;
  /** Materialize the approved comparison without asking an AI or launching a CLI. */
  replayOnly?: true;
  expectedStudioKey?: string | null;
  workspaceId: string;
  projectId: string;
  cardId: string;
  expectedMemberId: string;
  expectedRevision: number;
  agentId: string;
  model?: string;
  effort?: ColumnEffort;
  allowSupplements?: true;
  /** The column of the card only allows reading. The team server refuses a start that does not say so. */
  readOnly?: true;
  /** Released references chosen for this run. The device reads their texts again before it starts. */
  knowledge?: ReferenceChoice[];
  workflowStep?: WorkerStep;
  leaveOut?: StartPartChoice[];
  /** Mandatory sections of this particular preview, compared again on this device. */
  expectedRules?: string;
  expectedMemberTask?: string;
}

/** What a start that waits for a free place was asked for. */
export type WaitingStart = Pick<CardStartRequest, 'agentId' | 'model' | 'effort' | 'prompt'>;

export interface CardStartRequest {
  expectedStudioKey?: string | null;
  cardId: string;
  agentId?: string;
  /** For this start only. Without them the card, its column or the profile decides. */
  model?: string;
  effort?: ColumnEffort;
  prompt?: string;
  mode?: 'interactive' | 'one-shot';
  useWorktree?: boolean;
  previewApproval?: string;
  memory?: CardMemorySelection;
  leaveOut?: StartPartChoice[];
  /** Mandatory sections of this particular preview, compared again on this device. */
  expectedRules?: string;
  /** Cards before this one the person goes on without, although their code is missing. */
  withoutCode?: string[];
}
