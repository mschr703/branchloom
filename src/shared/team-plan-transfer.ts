import type { CardPriority, ColumnTint, WhiteboardChecklistItem, WhiteboardNodeShape } from './types';

import type { LabelColor } from './project-labels';
import type { AgentContext, AgentContextReceipt } from './team-agent-context';
import type { WorkflowPlan } from './workflow-plan';

interface Dependency { childCardId: string; prerequisiteCardId: string }
interface Stroke { id: string; lineStyle: 'solid' | 'dashed'; endMarker: 'none' | 'arrow'; label: string }
type State = 'accepted' | 'draft';

/** Null is the main board. Only a version 2 plan names levels. */
interface OnLevel { boardId?: string | null }

/** Portable planning data only. Project files, settings and execution rights are device-specific.
 * Version 2 holds sub-boards. Without them the plan stays version 1 byte for byte. */
export interface TeamPlan {
  version: 1 | 2;
  name: string;
  columns: Array<{ id: string; name: string; position: number; tint: ColumnTint }>;
  cards: Array<{ id: string; columnId: string; title: string; description: string; position: number;
    priority: CardPriority; labels: string[]; wireframeRequired: boolean; plannedDueDate: string | null;
    archivedAt: string | null; completedAt: string | null; planningArea: string | null; nextStep: string | null;
    createdAt: string; updatedAt: string; criteria: Array<{ id: string; text: string }> }>;
  dependencies: Dependency[];
  ideas: Array<{ id: string; title: string; body: string; category: 'idea' | 'backlog' | 'roadmap'; cardId: string | null }>;
  sections: Array<OnLevel & { id: string; title: string; x: number; y: number; width: number; height: number }>;
  nodes: Array<OnLevel & { subBoard?: boolean; id: string; title: string; description: string; x: number; y: number;
    width: number | null; height: number | null; shape: WhiteboardNodeShape;
    contentKind: 'plain' | 'checklist'; checklistItems: WhiteboardChecklistItem[]; planState: State;
    sectionId: string | null; cardId: string | null; ideaId: string | null }>;
  edges: Array<Stroke & { sourceId: string; targetId: string; planState: State;
    cardId: string | null; runDependency: Dependency | null }>;
  lines: Array<OnLevel & Stroke & { x1: number; y1: number; x2: number; y2: number }>;
  /** Cards of this plan that explain something. No agent may start them. Omitted without any, so such a plan stays the same byte for byte. */
  references?: string[];
  /** The colors of labels that hang on these cards. Omitted without any, and for a server that does not take them. */
  labels?: Array<{ name: string; color: LabelColor }>;
  /** Omit completely unless supported and explicitly selected. Never supply local profile fields. */
  workflowTemplates?: WorkflowPlan[];
}

export interface ImportTeamPlan {
  requestId: string;
  digest: string;
  plan: TeamPlan;
}

export interface TransferTemplateRef { id: string; revision: number }
export interface TransferTemplates {
  choices: Array<TransferTemplateRef & { name: string }>;
  columns: Array<{ id: string; name: string }>;
  selected: Array<TransferTemplateRef & { plan: WorkflowPlan }>;
  inspecting?: TransferTemplateRef & ({ plan: WorkflowPlan } | { issue: 'unavailable' | 'limit' });
}

export interface TransferSource {
  projectId: string; workspaceId: string; expectedMemberId: string;
  /** Preview input only. These local selectors are never sent as part of the transfer scope. */
  includeIds?: string[];
  includeWorkflowTemplates?: TransferTemplateRef[];
  inspectWorkflowTemplate?: TransferTemplateRef;
}
export interface TransferChoice {
  id: string;
  kind: 'idea' | 'board' | 'section' | 'node' | 'edge' | 'line';
  title: string;
  selected: boolean;
  withheld?: boolean;
  attachment?: boolean;
  endpoints?: [string, string];
  requires?: string[];
  /** The sub-boards it lies in, from the outermost one. An empty name is withheld. */
  path?: string[];
}
export interface TransferGit {
  head: string | null;
  remote: boolean;
  ahead: number | null;
  changes: number | null;
  files: string[];
}

export interface TransferPreview extends TransferSource {
  previewId: string;
  name: string;
  limit: number;
  used: number;
  git: TransferGit;
  previouslyImported: boolean;
  canCancel?: boolean;
  pendingChanges?: boolean;
  localChanged: boolean;
  columns: number;
  cards: number;
  archived: number;
  /** How many of the cards are references. */
  references?: number;
  criteria: number;
  ideas: number;
  nodes: number;
  boards?: number;
  edges: number;
  drafts: number;
  lines: number;
  sections: number;
  dependencies: number;
  /** Local review only. The v1 server receives just ordinary ID pairs in plan.dependencies. */
  workflow?: { templates: number; order: Array<{ first: string; next: string }> };
  templatePreview?: TransferTemplates;
  templateSupportMissing?: true;
  workflowTemplateCount?: number;
  excluded: { notes: number; attachments: number; images: number; references: number; automation: number;
    /** Releases as project knowledge. A team decides about them itself. */ releases?: number };
  blocked: boolean;
  blockedAt?: { area: string; index: number };
  review: { title: string; detail: string }[];
  choices?: TransferChoice[];
  /** Omitted if the project has none of it. */
  context?: TransferContext;
}
/** A rule or path that stays on this device. `private`: it may name credentials or a private place, and the name ends before that part.
 * `uncommitted`: the last commit does not hold the path. */
export interface HeldContext { kind: 'rule' | 'path'; name: string; reason: 'private' | 'uncommitted' }
/** What the agents of this device already get for the project, shown before the team server takes it for the agents of the members. */
export interface TransferContext {
  /** An older team server cannot take it. */
  supported: boolean;
  context: AgentContext;
  /** The names of the cards, for the reader only. */
  titles: Record<string, string>;
  /** Rules and paths that stay here in any case, for the reader only. */
  held: HeldContext[];
  /** Reports and paths beyond the size of one request. */
  cut: number;
  digest: string;
}
export interface TransferCancellation extends TransferSource { previewId: string; confirmed: true }
export interface TransferConfirmation extends TransferCancellation {
  retainLocalChanges?: boolean;
  /** Hand over the shown `context` as well. */
  shareContext?: boolean;
}
export interface TransferReceipt { id: string; name: string; digest: string; workflowTemplateCount?: number }
/** `open`: the project moved, but the rules, paths and reports did not arrive. The backup offers them again. */
export interface TransferResult extends TransferReceipt { context?: 'given' | 'open' }
export interface TransferredProject extends TransferSource {
  remoteId: string; name: string; path: string; transferredAt: string;
  contextGiven: AgentContextReceipt | null;
}
