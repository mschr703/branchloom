import type { RoleScope } from './custom-roles';

/** What a new project can start with: settings, rules, skills and first cards. The person sees all of it before anything exists. */
export type StarterScope = RoleScope;
export const STARTER_KINDS = ['website', 'app', 'roblox', 'other'] as const;
export type StarterKind = typeof STARTER_KINDS[number];

export const MAX_STARTER_CARDS = 20, MAX_STARTER_RULES = 15;
export const STARTER_TITLE = 120, STARTER_RULE = 500;

export interface StarterCard { key: string; title: string; description: string; priority?: import('./types').CardPriority;
  /** Keys of cards that stand further up and have to be done first. */ after: string[] }
/** What is on its way to the board. Without cards nothing waits. */
export interface StarterCards { cards: { key: string; title: string; /** `null`: not there yet. */ cardId: string | null }[];
  /** This confirmed plan was refused before any effects. It can be edited and confirmed again. */
  notApplied?: true;
  /** Why the rest could not be created. */ failure?: string;
  /** The cards are there, but none of them waits for another one. */ unordered?: true;
  /** The folder of the project already holds work, so it is not about its first steps any more. */ filled?: true }

export type TaskApproval = { id: string; sourceIds?: string[]; digest: string; confirmed: true };
export type StarterCardsCall = StarterScope & ({ action: 'read' | 'drop' } | { action: 'create'; columnId: string; cards: StarterCard[]; plan?: TaskApproval; /** Each card waits for the ones before it. */ ordered: boolean });

/** Whoever leaves out a card in the middle still wants the others in their order. */
export function chosenCards<Listed extends { key: string; after: string[] }>(cards: readonly Listed[], chosen: (key: string) => boolean): Listed[] {
  const known = new Map(cards.map(card => [card.key, card]));
  const before = (key: string): string[] => (known.get(key)?.after ?? []).flatMap(earlier => chosen(earlier) ? [earlier] : before(earlier));
  return cards.filter(({ key }) => chosen(key)).map(card => ({ ...card, after: [...new Set(before(card.key))] }));
}
