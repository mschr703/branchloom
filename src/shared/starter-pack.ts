import type { RoleScope } from './custom-roles';

/** What a new project can start with: settings, rules, skills and first cards. The person sees all of it before anything exists. */
export type StarterScope = RoleScope;
export const STARTER_KINDS = ['website', 'app', 'roblox', 'other'] as const;
export type StarterKind = typeof STARTER_KINDS[number];

export const MAX_STARTER_CARDS = 20, MAX_STARTER_RULES = 15;
export const STARTER_TITLE = 120, STARTER_RULE = 500;

export interface StarterCard { key: string; title: string; description: string; priority?: import('./types').CardPriority;
  /** One reviewed test for a new local task. Team cards and additions keep their test in the description. */
  criterion?: string;
  /** Existing prerequisites explicitly selected for this new task at their reviewed revisions. */
  existing?: { cardId: string; revision: number }[];
  /** Keys of cards that stand further up and have to be done first. */ after: string[] }
/** What is on its way to the board. Without cards nothing waits. */
export interface StarterCards { cards: { key: string; title: string; /** `null`: not there yet. */ cardId: string | null }[];
  /** A target list contains no descriptions. Read only the one explicitly chosen card. */
  targets?: { id: string; column: string; title: string }[];
  preview?: TaskAppendPreview;
  protected?: true;
  unsupported?: true;
  /** A change to an existing card is only resumed from the task planner. */
  pendingAppend?: true;
  pendingDeliveryId?: string;
  /** This confirmed plan was refused before any effects. It can be edited and confirmed again. */
  notApplied?: true;
  /** Why the rest could not be created. */ failure?: string;
  /** The cards are there, but none of them waits for another one. */ unordered?: true;
  /** The folder of the project already holds work, so it is not about its first steps any more. */ filled?: true }

export type TaskTarget = { id: string; columnId: string; revision: number; board: string; source: string };
export type TaskAppendPreview = { title: string; description: string; target: TaskTarget };
/** Keep the original text byte for byte, including trailing whitespace. */
export function appendedTaskDescription(description: string, addition: string) {
  const gap = !description || /(?:\r?\n){2}$/.test(description) ? '' : description.endsWith('\n') ? '\n' : '\n\n';
  return description + gap + addition.trim();
}
export function validTaskTarget(value: unknown): value is TaskTarget {
  const item = value as TaskTarget;
  return !!item && typeof item === 'object' && Object.keys(item).length === 5 &&
    [item.id, item.columnId].every(id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) &&
    Number.isSafeInteger(item.revision) && item.revision >= 0 &&
    [item.board, item.source].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash));
}
export type TaskApproval = { id: string; sourceIds?: string[]; digest: string; confirmed: true; append?: TaskTarget;
  /** One explicit confirmation, kept over retries even when the reusable plan ID stays the same. */
  confirmationId?: string };
export type StarterCardsCall = StarterScope & ({ action: 'read' | 'drop' } | { action: 'targets'; digest: string; cardId?: string }
  | { action: 'create'; columnId: string; cards: StarterCard[]; plan?: TaskApproval; /** Each card waits for the ones before it. */ ordered: boolean });

/** Whoever leaves out a card in the middle still wants the others in their order. */
export function chosenCards<Listed extends { key: string; after: string[] }>(cards: readonly Listed[], chosen: (key: string) => boolean): Listed[] {
  const known = new Map(cards.map(card => [card.key, card]));
  const before = (key: string): string[] => (known.get(key)?.after ?? []).flatMap(earlier => chosen(earlier) ? [earlier] : before(earlier));
  return cards.filter(({ key }) => chosen(key)).map(card => ({ ...card, after: [...new Set(before(card.key))] }));
}
