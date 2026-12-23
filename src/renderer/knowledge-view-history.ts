import type { Viewport } from '@xyflow/react';
import { sourceSessionIdFromNote } from './activity-transcript';
import { knowledgeMapPageForCard, projectKnowledgeMapPage, visibleKnowledgeSessionNotes } from './project-knowledge-map';
import type { ProjectSnapshot } from '../shared/types';
import type { ProjectMemoryMapSources } from '../shared/project-memory-index';
import type { KnowledgeMapArrangement, KnowledgeMapLayer } from './components/ProjectKnowledgeMap';

/** Keep only navigation state for this mounted map. Resolve the contents against the current project on return. */
export interface KnowledgeView {
  page: number;
  selectedId: string;
  gitRef?: string;
  referenceCards?: string[];
  layer: KnowledgeMapLayer;
  arrangement: KnowledgeMapArrangement;
  networkScope: 'focus' | 'all';
  focusDepth: 1 | 2;
  fileQuery: string;
  listQuery: string;
  listOpen: boolean;
  selectionHistory: string[];
  layout: string;
  viewport?: Viewport;
}

/** Resolve by ID, since inserting or removing a task can change every page after it. */
function resolvePage(view: KnowledgeView, snapshot: ProjectSnapshot, index: ProjectMemoryMapSources | null) {
  const id = view.selectedId;
  if (id.startsWith('task:')) return knowledgeMapPageForCard(snapshot, id.slice(5));
  if (id.startsWith('conversation:') || id.startsWith('note:')) {
    const note = id.startsWith('note:') && snapshot.notes.find(row =>
      row.id === id.slice(5) && row.projectId === snapshot.project.id);
    const runId = note ? sourceSessionIdFromNote(note) : id.startsWith('conversation:') ? id.slice('conversation:'.length) : null;
    const run = snapshot.sessions.find(row => row.id === runId && row.projectId === snapshot.project.id);
    if (!run) return null;
    const page = knowledgeMapPageForCard(snapshot, run.cardId);
    if (page === null) return null;
    const { groups } = projectKnowledgeMapPage(snapshot, page);
    if (!groups.some(group => group.sessions.some(session => session.id === run.id))) return null;
    if (note && !visibleKnowledgeSessionNotes(groups, snapshot.notes, snapshot.project.id).links.some(item => item.note.id === note.id))
      return null;
    return page;
  }
  if (view.gitRef && index?.gitRef !== view.gitRef) return null;
  if (id.startsWith('commit:') && index?.headCommit?.sourceId !== id.slice(7)) return null;
  if (id.startsWith('source:file:') && view.layer === 'code' &&
    !index?.codeFiles.some(file => file.path === id.slice('source:file:'.length))) return null;
  // Resolve a saved attachment through its card, even when the page moved.
  if (view.referenceCards?.length) {
    for (const cardId of view.referenceCards) {
      const page = knowledgeMapPageForCard(snapshot, cardId);
      if (page !== null) return page;
    }
    return null;
  }
  return view.page;
}

export function previousKnowledgeView(history: KnowledgeView[], snapshot: ProjectSnapshot,
  index: ProjectMemoryMapSources | null, loading: boolean) {
  for (let i = history.length - 1; i >= 0; i--) {
    const view = history[i]!;
    if (view.gitRef && loading) return;
    const page = resolvePage(view, snapshot, index);
    if (page !== null) return { view, page, position: i };
  }
}
