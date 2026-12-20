import type { CardPriority, ColumnTint, WhiteboardChecklistItem, WhiteboardNodeShape } from './types';

import type { WorkflowPlan } from './workflow-plan';

interface Dependency { childCardId: string; prerequisiteCardId: string }
interface Stroke { id: string; lineStyle: 'solid' | 'dashed'; endMarker: 'none' | 'arrow'; label: string }
type State = 'accepted' | 'draft';

/** Portable planning data only. Project files, settings and execution rights are device-specific. */
export interface TeamPlan {
  version: 1;
  name: string;
  columns: Array<{ id: string; name: string; position: number; tint: ColumnTint }>;
  cards: Array<{ id: string; columnId: string; title: string; description: string; position: number;
    priority: CardPriority; labels: string[]; wireframeRequired: boolean; plannedDueDate: string | null;
    archivedAt: string | null; completedAt: string | null; planningArea: string | null; nextStep: string | null;
    createdAt: string; updatedAt: string; criteria: Array<{ id: string; text: string }> }>;
  dependencies: Dependency[];
  ideas: Array<{ id: string; title: string; body: string; category: 'idea' | 'backlog' | 'roadmap'; cardId: string | null }>;
  sections: Array<{ id: string; title: string; x: number; y: number; width: number; height: number }>;
  nodes: Array<{ id: string; title: string; description: string; x: number; y: number;
    width: number | null; height: number | null; shape: WhiteboardNodeShape;
    contentKind: 'plain' | 'checklist'; checklistItems: WhiteboardChecklistItem[]; planState: State;
    sectionId: string | null; cardId: string | null; ideaId: string | null }>;
  edges: Array<Stroke & { sourceId: string; targetId: string; planState: State;
    cardId: string | null; runDependency: Dependency | null }>;
  lines: Array<Stroke & { x1: number; y1: number; x2: number; y2: number }>;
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
  kind: 'idea' | 'section' | 'node' | 'edge' | 'line';
  title: string;
  selected: boolean;
  withheld?: boolean;
  attachment?: boolean;
  endpoints?: [string, string];
  requires?: string[];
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
  criteria: number;
  ideas: number;
  nodes: number;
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
  excluded: { notes: number; attachments: number; images: number; references: number; automation: number };
  blocked: boolean;
  blockedAt?: { area: string; index: number };
  review: { title: string; detail: string }[];
  choices?: TransferChoice[];
}
export interface TransferCancellation extends TransferSource { previewId: string; confirmed: true }
export interface TransferConfirmation extends TransferCancellation {
  retainLocalChanges?: boolean;
}
export interface TransferReceipt { id: string; name: string; digest: string; workflowTemplateCount?: number }
export interface TransferredProject extends TransferSource {
  remoteId: string; name: string; path: string; transferredAt: string;
}
