import type { DraftTurn } from './task-draft';
import type { PlanningKind } from './project-planning';
import type { CardPriority, ProjectSnapshot } from './types';

export type IdeaCategory = 'idea' | 'backlog' | 'roadmap';

/** Matches the card description limit, so a collected source keeps its complete text on the way to the board. */
export const IDEA_NOTES_LIMIT = 30_000;
/** Notes that fit into one joint conversation. Planning takes more of them. */
export const IDEA_TALK_LIMIT = 6;

/** A note can be captured in one field while the existing titled idea format stays intact. */
export function titleFromNote(body: string): string {
  const firstLine = body.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
  return firstLine.replace(/\s+/g, ' ').slice(0, 100);
}

export interface IdeaPlacementBoardRow {
  id: string;
  title: string;
  updatedAt: string;
  columnId: string;
  columnName: string;
  position: number;
}

/** A saved suggestion, never a board position or permission to create a card. */
export interface IdeaPlacementDraft {
  columnId: string;
  afterCardId: string;
  reviewedOrder: string[];
  reviewedAnchorUpdatedAt: string;
  reviewedBoard: IdeaPlacementBoardRow[];
}

/** A saved placement is usable only while the whole board overview supplied to the agent is unchanged. */
export function currentIdeaPlacement(placement: Partial<IdeaPlacementDraft> | null | undefined,
  snapshot: Pick<ProjectSnapshot, 'cards' | 'columns' | 'queue'>): boolean {
  if (!placement || !Array.isArray(placement.reviewedBoard) || !Array.isArray(placement.reviewedOrder)
    || !placement.columnId || !placement.afterCardId || !placement.reviewedAnchorUpdatedAt) return false;
  const column = snapshot.columns.find((item) => item.id === placement.columnId && !item.autoStart);
  if (!column || column.name.trim().toLocaleLowerCase('de-DE') === 'to do' && snapshot.queue.state === 'running') return false;
  const cards = snapshot.cards.filter((card) => !card.archivedAt).sort((a, b) => {
    const columnA = snapshot.columns.find((item) => item.id === a.columnId)?.position ?? Number.MAX_SAFE_INTEGER;
    const columnB = snapshot.columns.find((item) => item.id === b.columnId)?.position ?? Number.MAX_SAFE_INTEGER;
    return columnA - columnB || a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  });
  if (cards.length > 80) return false;
  const board = cards.map((card): IdeaPlacementBoardRow => ({ id: card.id, title: card.title,
    updatedAt: card.updatedAt, columnId: card.columnId,
    columnName: snapshot.columns.find((item) => item.id === card.columnId)?.name ?? '', position: card.position }));
  const anchor = board.find((card) => card.id === placement.afterCardId && card.columnId === placement.columnId);
  return anchor?.updatedAt === placement.reviewedAnchorUpdatedAt
    && board.filter((card) => card.columnId === placement.columnId).map((card) => card.id).join('|') === placement.reviewedOrder.join('|')
    && JSON.stringify(board) === JSON.stringify(placement.reviewedBoard);
}

export interface Idea {
  id: string;
  projectId: string;
  title: string;
  body: string;
  category: IdeaCategory;
  turns: DraftTurn[];
  cardId: string | null;
  acceptedPlanNodeId: string | null;
  mergedIntoIdeaId: string | null;
  createdAt: string;
  updatedAt: string;
  synthesisSources?: Array<{ id: string; title: string; reviewedUpdatedAt: string }>;
  placementDraft?: IdeaPlacementDraft | null;
  /** List of the imported Trello card. It stays with the note, even when the text is rewritten. */
  trelloList?: string;
  /** Labels of the imported Trello card, as one line. */
  labels?: string;
  /** What is already known from planning on this device. It is a note for the list and never a permission to start. */
  review?: { kind?: PlanningKind; area?: string; priority?: CardPriority };
  /** Place in the person's own order. Missing while the note was never arranged. */
  position?: number;
  /** Set on a divided note and on both of its parts. */
  split?: import('./idea-split').IdeaSplitRole;
}

export type IdeaSort = 'recent' | 'own';
export type IdeaOrderInput = { projectId: string; ideaId: string; targetId: string; after: boolean };

/** A note without a place is new. It waits at the top, so it cannot get lost behind an arranged collection. */
export const compareIdeas = (sort: IdeaSort) => (a: Pick<Idea, 'id' | 'updatedAt' | 'position'>, b: Pick<Idea, 'id' | 'updatedAt' | 'position'>) =>
  (sort === 'own' ? (a.position ?? -1) - (b.position ?? -1) : 0) || (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id < b.id ? 1 : -1);

/** The text without the source lines that an import adds below the description. */
export function ideaText(idea: Pick<Idea, 'body' | 'trelloList'>): string {
  const { text, source } = ideaTextParts(idea);
  return source ? text.trimEnd() : text;
}

/** The origin of an imported note stands below its text. Both together are the body again, with a blank line between them. */
export function ideaTextParts({ body, trelloList }: Pick<Idea, 'body' | 'trelloList'>): { text: string; source: string } {
  const lines = trelloList === undefined ? -1 : body.lastIndexOf('Trello-Liste: ' + trelloList);
  return lines < 0 || /\n\n/.test(body.slice(lines).trim()) ? { text: body, source: '' }
    : { text: body.slice(0, lines).replace(/\n{1,2}$/, ''), source: body.slice(lines) };
}

export interface IdeaReply {
  reply: string;
  /** The whole talk about the note, once it is stored with it. */
  turns?: DraftTurn[];
  suggestedTitle: string;
  suggestedBody: string;
  suggestedCategory: IdeaCategory | null;
  suggestedPlacement?: { columnId: string; afterCardId: string; reviewedOrder?: string[];
    reviewedAnchorUpdatedAt?: string; reviewedBoard?: IdeaPlacementBoardRow[] } | null;
}

export interface IdeaSelectionPreview {
  projectId: string;
  ideas: Array<Pick<Idea, 'id' | 'title' | 'body' | 'category' | 'updatedAt'>>;
  previewToken: string;
}

export interface IdeaSynthesisPreview {
  projectId: string;
  sourceIdeas: Array<{ id: string; title: string; reviewedUpdatedAt: string }>;
  title: string;
  body: string;
  category: IdeaCategory;
  previewToken: string;
}
