import type { DraftTurn } from './task-draft';
import type { ProjectSnapshot } from './types';

export type IdeaCategory = 'idea' | 'backlog' | 'roadmap';

/** Matches the card description limit, so a collected source keeps its complete text on the way to the board. */
export const IDEA_NOTES_LIMIT = 30_000;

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
  /** Set on a divided note and on both of its parts. */
  split?: import('./idea-split').IdeaSplitRole;
}

/** The text without the source lines that an import adds below the description. */
export function ideaText({ body, trelloList }: Pick<Idea, 'body' | 'trelloList'>): string {
  const lines = trelloList === undefined ? -1 : body.lastIndexOf('Trello-Liste: ' + trelloList);
  return lines < 0 || /\n\n/.test(body.slice(lines).trim()) ? body : body.slice(0, lines).trimEnd();
}

export interface IdeaReply {
  reply: string;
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
