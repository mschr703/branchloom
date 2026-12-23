import type { Card, CardContextReference, MemoryNote, ProjectSnapshot, Session } from '../shared/types';
import type { ProjectMemoryMapSources } from '../shared/project-memory-index';
import { sourceSessionIdFromNote } from './activity-transcript';

export interface KnowledgeMapGroup {
  card: Card;
  sessions: Session[];
  references: CardContextReference[];
}

export interface KnowledgeMapPage {
  groups: KnowledgeMapGroup[];
  page: number;
  pages: number;
  totalCards: number;
  totalSessions: number;
  hiddenSessions: number;
  totalReferences: number;
  hiddenReferences: number;
}

const CARDS_PER_PAGE = 4;
const SESSIONS_PER_CARD = 2;
const REFERENCES_PER_CARD = 2;

/** A copied run note names an existing visible run; the note text itself is not verified output. */
export function visibleKnowledgeSessionNotes(groups: readonly KnowledgeMapGroup[], notes: readonly MemoryNote[], projectId: string): {
  links: Array<{ note: MemoryNote; sessionId: string }>;
  hidden: number;
} {
  const visibleRuns = new Set(groups.flatMap((group) => group.sessions.map((session) => session.id)));
  const links: Array<{ note: MemoryNote; sessionId: string }> = [];
  const shownRuns = new Set<string>();
  let hidden = 0;
  for (const note of [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))) {
    if (note.projectId !== projectId) continue;
    const sessionId = sourceSessionIdFromNote(note);
    if (!sessionId || !visibleRuns.has(sessionId)) continue;
    if (shownRuns.has(sessionId)) { hidden++; continue; }
    links.push({ note, sessionId });
    shownRuns.add(sessionId);
  }
  return { links, hidden };
}

/** Prefer indexed files that a visible task explicitly uses. Keep a selected match when references arrive late. */
export function visibleKnowledgeCodeFiles(sources: ProjectMemoryMapSources | null, references: readonly CardContextReference[],
  query = '', limit = 8, selectedPath?: string): ProjectMemoryMapSources['codeFiles'] {
  if (!sources) return [];
  const term = query.trim().toLocaleLowerCase();
  const fileRefs = new Set(references.filter((reference) => reference.kind === 'file').map((reference) => reference.target.replaceAll('\\', '/').toLocaleLowerCase()));
  const folderRefs = references.filter((reference) => reference.kind === 'folder').map((reference) => `${reference.target.replaceAll('\\', '/').replace(/\/$/, '').toLocaleLowerCase()}/`);
  const matches = sources.codeFiles.filter((file) => !term || file.path.toLocaleLowerCase().includes(term))
    .sort((a, b) => {
      const priority = (path: string) => fileRefs.has(path.toLocaleLowerCase()) ? 0 : folderRefs.some((folder) => path.toLocaleLowerCase().startsWith(folder)) ? 1 : 2;
      return priority(a.path) - priority(b.path) || a.path.localeCompare(b.path);
    });
  const visible = matches.slice(0, limit);
  if (selectedPath && visible.length && !visible.some(file => file.path === selectedPath)) {
    const selected = matches.find(file => file.path === selectedPath);
    if (selected) visible[visible.length - 1] = selected;
  }
  return visible;
}

/** Only saved card IDs are edges. Text similarity never creates a relationship. */
function orderedKnowledgeMapGroups(
  snapshot: Pick<ProjectSnapshot, 'project' | 'cards' | 'sessions'>,
  references: CardContextReference[] = [],
): KnowledgeMapGroup[] {
  const cards = snapshot.cards.filter((card) => card.projectId === snapshot.project.id);
  const byCard = new Map(cards.map((card) => [card.id, [] as Session[]]));
  const refsByCard = new Map(cards.map((card) => [card.id, [] as CardContextReference[]]));
  for (const session of snapshot.sessions) {
    if (session.projectId !== snapshot.project.id || session.state === 'running' || !session.output.trim()) continue;
    byCard.get(session.cardId)?.push(session);
  }
  for (const reference of references) {
    if (reference.projectId !== snapshot.project.id || !['file', 'folder'].includes(reference.kind)) continue;
    refsByCard.get(reference.cardId)?.push(reference);
  }
  return cards.map((card) => ({
    card,
    sessions: byCard.get(card.id)!.sort((a, b) => (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt) || a.id.localeCompare(b.id)),
    references: refsByCard.get(card.id)!.sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.id.localeCompare(b.id)),
  })).sort((a, b) => Number(b.sessions.length > 0) - Number(a.sessions.length > 0)
    || (b.sessions[0]?.endedAt ?? b.sessions[0]?.startedAt ?? b.card.updatedAt).localeCompare(a.sessions[0]?.endedAt ?? a.sessions[0]?.startedAt ?? a.card.updatedAt)
    || a.card.id.localeCompare(b.card.id));
}

export function projectKnowledgeMapPage(
  snapshot: Pick<ProjectSnapshot, 'project' | 'cards' | 'sessions'>,
  requestedPage = 0,
  references: CardContextReference[] = [],
): KnowledgeMapPage {
  const groups = orderedKnowledgeMapGroups(snapshot, references);
  const pages = Math.max(1, Math.ceil(groups.length / CARDS_PER_PAGE));
  const page = Number.isFinite(requestedPage) ? Math.max(0, Math.min(pages - 1, Math.floor(requestedPage))) : 0;
  const visible = groups.slice(page * CARDS_PER_PAGE, (page + 1) * CARDS_PER_PAGE);
  return {
    groups: visible.map((group) => ({ card: group.card, sessions: group.sessions.slice(0, SESSIONS_PER_CARD), references: group.references.slice(0, REFERENCES_PER_CARD) })),
    page,
    pages,
    totalCards: groups.length,
    totalSessions: groups.reduce((total, group) => total + group.sessions.length, 0),
    hiddenSessions: visible.reduce((total, group) => total + Math.max(0, group.sessions.length - SESSIONS_PER_CARD), 0),
    totalReferences: visible.reduce((total, group) => total + group.references.length, 0),
    hiddenReferences: visible.reduce((total, group) => total + Math.max(0, group.references.length - REFERENCES_PER_CARD), 0),
  };
}

/** Locate a saved task in the same bounded ordering used by the graph. */
export function knowledgeMapPageForCard(snapshot: Pick<ProjectSnapshot, 'project' | 'cards' | 'sessions'>, cardId: string): number | null {
  const index = orderedKnowledgeMapGroups(snapshot).findIndex((group) => group.card.id === cardId);
  return index < 0 ? null : Math.floor(index / CARDS_PER_PAGE);
}

/** Search hits use repository paths; the graph may remove the project subdirectory prefix. */
export function knowledgeMapFileForHit(sources: ProjectMemoryMapSources, path: string, sourceId: string): ProjectMemoryMapSources['codeFiles'][number] | null {
  const normalized = path.replaceAll('\\', '/');
  return sources.codeFiles.find((file) => file.path === normalized || normalized.endsWith(`/${file.path}`) || file.sourceId === sourceId) ?? null;
}
