import type { WhiteboardFreeLine, WhiteboardNode, WhiteboardSection, WhiteboardSnapshot } from './types';
import { MAX_WHITEBOARD_CHANGES, type WhiteboardChange } from './whiteboard-changes';
import { WHITEBOARD_COLUMN_MIN_HEIGHT, WHITEBOARD_COLUMN_PADDING, WHITEBOARD_COLUMN_WIDTH, WHITEBOARD_SECTION_MAX_HEIGHT, whiteboardColumnNodeSize } from './whiteboard-geometry';
import { whiteboardLevel } from './whiteboard-levels';
import { boxRect, cardSpot, columnEnd, columnMembers, lineRect } from './whiteboard-places';

/** One question and one answer hold this many cards. The others keep waiting for the next one. */
export const MAX_SUGGESTED_CARDS = 80;
export const MAX_SUGGESTED_AREAS = 12;
export const MAX_PLACE_WISH = 500;

export type CardPlace = { kind: 'section' | 'board'; id: string } | { kind: 'new'; title: string };
/** Cards that belong together, and where they could lie. */
export interface CardPlaceGroup { place: CardPlace; reason: string; cardIds: string[] }
export interface CardPlacesInput { projectId: string; cardIds: string[]; wish: string; recipientKey: string }
/** The member asks an agent on the own device, either the manager of the project or the own workflow agent. */
export interface TeamCardPlacesInput { workspaceId: string; projectId: string; expectedMemberId: string; cardIds: string[]; wish: string; managerKey?: string; recipientKey?: string }
export interface CardPlacesReply { groups: CardPlaceGroup[]; /** How many cards the agent has seen. */ asked: number;
  /** Cards that stayed here because their title looks like a password or a key. */ withheld: number }

const START = 40, ACROSS = 40;
type NewSection = Extract<WhiteboardChange, { kind: 'create-section' }>;
type NewNode = Extract<WhiteboardChange, { kind: 'create-node' }>;

/** A column that is only proposed, as it will be drawn once its boxes are in it. */
export function proposedSection({ id, title, x, y, boardId }: NewSection, projectId: string, members: readonly WhiteboardNode[] = []): WhiteboardSection {
  const section: WhiteboardSection = { id, projectId, title, x, y, width: WHITEBOARD_COLUMN_WIDTH, height: 0, layout: 'column', ...(boardId && { boardId }), createdAt: '', updatedAt: '' };
  return { ...section, height: columnHeight(section, members) };
}

/** From the top of a column to its lower edge. */
export function columnHeight(section: WhiteboardSection, nodes: readonly WhiteboardNode[]): number {
  const last = columnMembers(nodes, section.id).at(-1);
  return Math.max(WHITEBOARD_COLUMN_MIN_HEIGHT, last ? last.y + whiteboardColumnNodeSize(last).height + WHITEBOARD_COLUMN_PADDING - section.y : 0);
}

export const proposedNode = (change: NewNode, projectId: string): WhiteboardNode => ({ id: change.id, projectId, title: change.title, description: change.description ?? '',
  x: change.x, y: change.y, width: change.width ?? null, height: change.height ?? null, shape: change.shape ?? 'card', planState: 'draft',
  reference: change.cardId === undefined ? null : { kind: 'card', cardId: change.cardId }, sectionId: change.sectionId ?? null, ...(change.boardId && { boardId: change.boardId }), ...(change.subBoard && { subBoard: true as const }), createdAt: '', updatedAt: '' });

/** A column that goes on beside a full one has its title with a number behind it, as in "Payment (2)". */
const topic = (title: string) => title.replace(/ \(\d+\)$/, '').slice(0, 110);

function nextTitle(title: string, taken: ReadonlySet<string>): string {
  for (let i = 2; ; i++) if (!taken.has(`${topic(title)} (${i})`)) return `${topic(title)} (${i})`;
}

/** Turns groups into boxes with free places. The agent only names the group, the coordinates come from here.
 * New columns stand on the level the person sees. Whatever is gone by now is left out, so its cards keep waiting. */
export function cardPlaceChanges(groups: readonly CardPlaceGroup[], whole: WhiteboardSnapshot & { lines?: readonly WhiteboardFreeLine[] }, boardId: string | null,
  cards: ReadonlyMap<string, { title: string }>): WhiteboardChange[] {
  const board = { ...whole, nodes: [...whole.nodes], sections: [...whole.sections ?? []] };
  const changes: WhiteboardChange[] = [], left = new Map(cards);

  function addColumn(title: string, level: string | null): WhiteboardSection {
    const { nodes, sections = [], lines = [] } = whiteboardLevel(board, level);
    const taken = [...nodes.map(boxRect), ...sections, ...lines.map(lineRect)];
    const change: NewSection = { kind: 'create-section', id: crypto.randomUUID(), title, layout: 'column', ...(level && { boardId: level }),
      x: Math.round(taken.length ? Math.max(...taken.map(item => item.x + item.width)) + ACROSS : START), y: Math.round(taken.length ? Math.min(...taken.map(item => item.y)) : START) };
    const section = proposedSection(change, '');
    changes.push(change); board.sections.push(section);
    return section;
  }

  const takes = (section: WhiteboardSection, card: { title: string }) => section.layout === 'column'
    ? columnEnd(board, section).y + whiteboardColumnNodeSize({}).height + WHITEBOARD_COLUMN_PADDING - section.y <= WHITEBOARD_SECTION_MAX_HEIGHT
    : !!cardSpot(board, card, { boardId: section.boardId ?? null, sectionId: section.id }).sectionId;

  // Columns grow with their cards. Loose boxes come after them and find the room that is really left.
  const target = ({ place }: CardPlaceGroup) => place.kind === 'section' ? board.sections.find(item => item.id === place.id) : undefined;
  const grows = (group: CardPlaceGroup) => group.place.kind === 'new' || target(group)?.layout === 'column';
  for (const group of [...groups.filter(grows), ...groups.filter(group => !grows(group))]) {
    const { place } = group;
    let section = target(group), name = place.kind === 'new' ? place.title : '';
    const inside = place.kind === 'board' ? board.nodes.find(node => node.id === place.id && node.subBoard)?.id : undefined;
    if (place.kind !== 'new' && !section && !inside) continue;
    for (const cardId of group.cardIds) {
      const card = left.get(cardId);
      if (!card) continue;
      const level = section ? section.boardId ?? null : inside ?? boardId;
      // A full column and an area without room go on in a column beside them, so what belongs together stays together.
      if (section && !takes(section, card)) {
        const { id, title } = section;
        section = board.sections.find(item => item.id !== id && item.layout === 'column' && (item.boardId ?? null) === level && topic(item.title) === topic(title) && takes(item, card));
        if (!section) name = nextTitle(title, new Set(board.sections.map(item => item.title)));
      }
      const needsColumn = !section && !inside;
      if (changes.length + (needsColumn ? 2 : 1) > MAX_WHITEBOARD_CHANGES) return changes;
      if (needsColumn) section = addColumn(name, level);
      const spot = cardSpot(board, card, { boardId: level, sectionId: section?.id });
      const change: NewNode = { kind: 'create-node', id: crypto.randomUUID(), cardId, title: card.title.trim().slice(0, 120), shape: 'card', ...spot };
      left.delete(cardId); changes.push(change); board.nodes.push(proposedNode(change, ''));
      if (section?.layout === 'column') {
        const grown = { ...section, height: columnHeight(section, board.nodes) };
        board.sections = board.sections.map(item => item.id === grown.id ? grown : item);
        section = grown;
      }
    }
  }
  return changes;
}
