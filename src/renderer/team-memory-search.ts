import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamCoordinationGroup } from '../shared/team-coordination';
import type { TeamManagerCoordinationOverview } from '../shared/team-manager-coordination';
import { visibleCoordination } from './team-project-activity';

type Item = CollaborativeTeamBoard['cards'][number];
export type MemoryFilter = 'all' | 'questions' | 'supplement';
type Source = 'agreement' | 'question' | 'answer' | 'note';
type Match = { source: Source; snippet: string };
const clean = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

function excerpt(text: string, needle: string) {
  const value = clean(text);
  const position = value.toLowerCase().indexOf(needle);
  if (position < 0) return null;
  const start = Math.max(0, position - 28), end = start + 110;
  return (start ? '…' : '') + value.slice(start, end) + (value.length > end ? '…' : '');
}

/** Project only what the current reader already received. The overview contains
 * agreements, never other groups' message history or unsaved editor text. */
export function memoryMatches(board: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview | null,
  opened: TeamCoordinationGroup | null, query: string, filter: MemoryFilter) {
  const term = clean(query).toLowerCase();
  const matches = new Map<string, Match | null>();
  const visible = new Map(board.cards.map(item => [item.id, item]));
  const include = (item: Item) => filter === 'all' || (filter === 'questions'
    ? !!item.coordination?.openQuestions : !!item.supplement && item.supplement.state !== 'available');
  for (const card of board.cards) {
    if (include(card) && (!term || clean(card.title + ' #' + card.id).toLowerCase().includes(term))) matches.set(card.id, null);
  }
  if (!term) return matches;

  function add(id: string, source: Source, text: string) {
    const card = visible.get(id);
    if (!card || !include(card) || matches.has(id)) return;
    const snippet = excerpt(text, term);
    if (snippet) matches.set(id, { source, snippet });
  }
  if (opened && !opened.stale) {
    const linked = new Set(opened.cards.filter(member => {
      const current = visible.get(member.id);
      return member.active && !member.changed && current?.coordination?.id === opened.id &&
        (member.revision === undefined || member.revision === current.revision);
    }).map(member => member.id));
    if (linked.size === opened.cards.length) {
      for (const message of opened.messages) if (linked.has(message.cardId)) add(message.cardId, message.kind, message.text);
      for (const id of linked) add(id, 'agreement', opened.agreement);
    }
  }
  if (overview) {
    for (const group of visibleCoordination(overview, board).groups) {
      if (group.stale || group.groupId === opened?.id) continue;
      for (const id of group.cardIds) add(id, 'agreement', group.agreement);
    }
  }
  return matches;
}
