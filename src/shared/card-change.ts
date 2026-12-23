import type { Card, CardPriority } from './types';

/** Where one card belongs and when. A field that is missing stays as it is. */
export interface CardPlan { columnId?: string; /** Null removes the day. */ due?: string | null; priority?: CardPriority }

/** A change to an existing card that a person still checks. The rest of the card stays as it is. */
export interface CardChange {
  /** The card that was meant. Several only if the message fits them equally well, the most likely first. */
  cardIds: string[];
  /** The passage that the new text replaces, as the card holds it. Without one the text joins the end. */
  old?: string;
  /** Only when the person asked for another title. */
  title?: string;
  /** The card becomes information or a task again. Its text stays. */
  mark?: 'info' | 'task';
  /** The manager wanted to replace a passage that the card does not hold like this. */
  unplaced?: true;
  /** Another place, day or priority. Never together with new wording, a title or a mark. */
  plan?: CardPlan;
  /** The person also wanted another place, day or priority. That is a change of its own. */
  later?: true;
}
export const MAX_CHANGE_CARDS = 4;

/** Without the fields that this card has already. Undefined if nothing is left. */
export function openPlan(card: Pick<Card, 'columnId' | 'plannedDueDate' | 'priority'>, { columnId, due, priority }: CardPlan): CardPlan | undefined {
  const plan: CardPlan = { ...(columnId && columnId !== card.columnId && { columnId }), ...(due !== undefined && due !== (card.plannedDueDate ?? null) && { due }),
    ...(priority && priority !== card.priority && { priority }) };
  return Object.keys(plan).length ? plan : undefined;
}

const invisible = /\p{Cf}/u;
const wordy = /[\p{L}\p{N}]/u;
const sameSign = (sign: string) => /["„“”«»]/u.test(sign) ? '"' : /['‚‘’]/u.test(sign) ? "'" : sign;

/** The text without differences that a person does not see, and where each sign of it stands in the original. */
function folded(text: string) {
  const signs: string[] = [], places: number[] = [];
  for (let index = 0; index < text.length; index++) {
    const sign = text[index]!;
    // Text in the opposite direction is no harmless difference.
    if (invisible.test(sign) && !/[\u202a-\u202e\u2066-\u2069]/u.test(sign)) continue;
    const space = /\s/u.test(sign);
    if (space && signs.at(-1) === ' ') continue;
    signs.push(space ? ' ' : sameSign(sign));
    places.push(index);
  }
  return { text: signs.join(''), places };
}

/** Start and end of the quote in the text. Undefined unless it stands there exactly once as whole words. */
export function onlyPlace(text: string, quote: string): [number, number] | undefined {
  const wanted = folded(quote).text.trim();
  if (!wanted) return;
  const { text: whole, places } = folded(text);
  let found: [number, number] | undefined;
  for (let at = whole.indexOf(wanted); at >= 0; at = whole.indexOf(wanted, at + 1)) {
    const end = at + wanted.length;
    if (wordy.test(wanted[0]!) && at > 0 && wordy.test(whole[at - 1]!) || wordy.test(wanted.at(-1)!) && end < whole.length && wordy.test(whole[end]!)) continue;
    if (found) return;
    found = [places[at]!, places[end - 1]! + 1];
  }
  return found;
}

/** Undefined if the card no longer holds the passage. */
export function changedDescription(description: string, old: string | undefined, text: string): string | undefined {
  const added = text.trim();
  if (!old) return [description.trimEnd(), added].filter(Boolean).join('\n\n');
  const place = onlyPlace(description, old);
  if (!place) return;
  const before = description.slice(0, place[0]), after = description.slice(place[1]);
  if (added) return before + added + after;
  const [left, right] = [before.trimEnd(), after.trimStart()];
  if (!left || !right) return left + right;
  const gaps = [before.slice(left.length), after.slice(0, after.length - right.length)];
  return left + gaps.sort((a, b) => b.length - a.length)[0] + right;
}
