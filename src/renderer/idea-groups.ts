import type { Idea } from '../shared/ideas';
import type { CardPriority } from '../shared/types';
import { planningKinds } from '../shared/project-planning';

/** A local note or a shared idea. */
type Sorted = Pick<Idea, 'id' | 'review'>;
export type IdeaGrouping = 'list' | 'kind' | 'priority';
/** Ideas that belong together. Without a key they are what is left over. */
export interface IdeaGroup<Item> { key: string; ideas: Item[] }

const PRIORITIES: readonly CardPriority[] = ['urgent', 'high', 'medium', 'low'];
const listOf = (idea: object) => ('list' in idea ? idea.list : 'trelloList' in idea ? idea.trelloList : null) as string | null | undefined;
const keyOf = (idea: Sorted, by: IdeaGrouping): string => by === 'list' ? listOf(idea) ?? ''
  : by === 'kind' ? idea.review?.kind ?? '' : idea.review?.priority && idea.review.priority !== 'none' ? idea.review.priority : '';

/** Lists stand as they come in the whole collection, so a search never changes their order. */
export function groupIdeas<Item extends Sorted>(ideas: readonly Item[], by: IdeaGrouping, all: readonly Item[]): IdeaGroup<Item>[] {
  const order: string[] = by === 'list' ? [...new Set(all.map(idea => keyOf(idea, by)))] : by === 'kind' ? [...planningKinds] : [...PRIORITIES];
  const groups = new Map([...order.filter(Boolean), ''].map(key => [key, [] as Item[]]));
  for (const idea of ideas) groups.get(keyOf(idea, by))?.push(idea);
  return [...groups].flatMap(([key, items]) => items.length ? [{ key, ideas: items }] : []);
}

/** Only what tells the ideas apart. */
export const ideaGroupings = (ideas: readonly Sorted[]) => (['list', 'kind', 'priority'] as const).filter(by =>
  new Set(ideas.map(idea => keyOf(idea, by))).size > 1);

const storageKey = (projectId: string) => 'branchloom:idea-sorting:' + projectId;
/** Each person sorts for themselves, per project and device. */
export function readIdeaSorting(projectId: string): string | null {
  try { return localStorage.getItem(storageKey(projectId)); } catch { return null; }
}
export function saveIdeaSorting(projectId: string, value: string) {
  try { localStorage.setItem(storageKey(projectId), value); } catch { /* It then holds until the page is left. */ }
}
