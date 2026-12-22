import type { Idea } from '../shared/ideas';
import type { PlanningKind } from '../shared/project-planning';

/** A local note or a shared idea. Both carry the same decisions of this one person. */
type Reviewed = Pick<Idea, 'review'>;

/** One choice for type, topic and open decision, because a note rarely needs more than one of them at a time. */
export type KnownFilter = 'all' | 'decision' | 'none' | `kind:${PlanningKind}` | `area:${string}`;

const undecided = (kind?: PlanningKind) => kind === 'mixed' || kind === 'unclear';

export function matchesKnown({ review }: Reviewed, filter: KnownFilter): boolean {
  return filter === 'all' || (filter === 'decision' ? undecided(review?.kind) : filter === 'none' ? !review?.kind
    : filter === 'kind:' + review?.kind || filter === 'area:' + review?.area);
}

/** Only what the shown notes really carry. The chosen entry stays, even when nothing matches it any more. */
export function knownFilters<Item extends Reviewed>(ideas: Item[], shown: (idea: Item) => boolean, chosen: KnownFilter, locale: string) {
  if (!ideas.some(idea => idea.review)) return undefined;
  const open = ideas.filter(shown);
  const count = (filter: KnownFilter) => ({ filter, count: open.filter(idea => matchesKnown(idea, filter)).length });
  const useful = (entry: { filter: KnownFilter; count: number }) => entry.count > 0 || entry.filter === chosen;
  const areas = [...new Set(ideas.flatMap(idea => idea.review?.area ?? []))].sort((a, b) => a.localeCompare(b, locale));
  return {
    decision: [count('decision')].filter(useful),
    kinds: [...(['task', 'concept', 'reference'] as const).map(kind => count(`kind:${kind}`)), count('none')].filter(useful),
    areas: areas.map(area => count(`area:${area}`)).filter(useful),
  };
}
