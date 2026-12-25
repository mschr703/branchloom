import type { ProjectChatSuggestion } from '../shared/project-chat';
import { GOAL_LIMITS, joinSigns, readProposal, uncoveredSigns, type GoalPart, type ProjectGoal } from '../shared/project-goal';
import { finishedColumnName } from '../shared/review-destination';
import type { Card, ProjectSnapshot } from '../shared/types';

/** Also in the schema of an answer that proposes no goal. Every field has to be there. */
export const goalFields = {
  goalId: { type: 'string' },
  goalSigns: { type: 'array', items: { type: 'string' } },
  goalParts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['card', 'title', 'description', 'points', 'after', 'signs'],
    properties: { card: { type: ['string', 'null'] }, title: { type: 'string' }, description: { type: 'string' }, points: { type: 'array', items: { type: 'string' } },
      after: { type: 'array', items: { type: 'integer' } }, signs: { type: 'array', items: { type: 'integer' } } } } },
};
export const NO_GOAL = 'Leave goalId, goalSigns and goalParts empty.';

export const goalRule = 'A goal is something people should be able to do in the finished product and that takes several cards, such as “customers can book an appointment online”. When the person names one, use suggestionKind goal instead of one large card or a list in the answer. ' +
  'suggestionTitle is the goal in a few words, suggestionBody says in one to three sentences what will be different for the people who use it, suggestionSteps stays empty and goalId is empty for a new goal. ' +
  `goalSigns are two to ${GOAL_LIMITS.signs} short sentences about what anybody can see or try out once the goal is reached, without technical words. ` +
  `goalParts are the cards in the order of the work, at most ${GOAL_LIMITS.parts}. One part is one result that one agent finishes alone and that a person can look at. Few good parts are better than many small ones, and never split into planning, building and testing. ` +
  'When a card of the board already covers a part, put its board ID into card and leave title, description and points empty. That card stays as it is. Otherwise card is null, title says the result, description says in simple sentences what should be there, what belongs to it and what does not, and points are one to four checks that tell whether the card is done. ' +
  'after holds the numbers of earlier parts, counted from 1, whose result this part really needs. Parts that can be done side by side do not wait for each other. signs holds the numbers of the goalSigns that this part brings about, and every sign needs at least one part. ' +
  'Add nothing that nobody asked for. Whatever you decided yourself, say it in the answer. When one card is enough, it is no goal but a task. When the wish is so open that the parts would be guesses, ask your one question first and use suggestionKind none. ' +
  'In the answer, say in two or three sentences how you would go about it and which part comes first. Do not list the cards again, they stand below. They are a draft until the person creates them, and no agent starts on its own because of it.';

export interface GoalView { rows: object[]; ids: Map<string, ProjectGoal>; open?: string }
const FULL = 8;

/** Goals with short numbers. The one this conversation is about brings its whole draft along. */
export function goalContext(goals: readonly ProjectGoal[], snapshot: Pick<ProjectSnapshot, 'cards' | 'columns' | 'criteriaCounts' | 'proofCounts'>, numbers: ReadonlyMap<string, string>, current: unknown): GoalView {
  const ids = new Map(goals.map((goal, index) => [`G${index + 1}`, goal])), cards = new Map(snapshot.cards.map(card => [card.id, card]));
  const listed = new Set([...goals].sort((a, b) => Number(b.id === current) - Number(a.id === current) || Number(!!a.reachedAt) - Number(!!b.reachedAt) || b.createdAt.localeCompare(a.createdAt)).slice(0, FULL));
  const count = (list: readonly number[]) => list.map(index => index + 1);
  const rows = [...ids].map(([id, goal]) => {
    const head = { id, title: goal.title, ...(goal.reachedAt && { reached: goal.reachedAt.slice(0, 10) }) };
    if (!listed.has(goal)) return head;
    return { ...head, text: goal.text, signs: goal.signs, cards: goal.cards.flatMap(({ cardId, signs }) => {
      const card = cards.get(cardId), points = snapshot.criteriaCounts?.[cardId], proof = snapshot.proofCounts?.[cardId];
      return card ? [{ card: numbers.get(cardId) ?? card.title, signs: count(signs), state: cardState(card, snapshot.columns), ...(points && { points }), ...(proof && { shown: proof.shown }) }] : [];
    }), ...(goal.draft && { draft: goal.id === current ? { title: goal.draft.title, text: goal.draft.text, signs: goal.draft.signs, parts: goal.draft.parts.map((part, _, all) => ({
      card: part.cardId ? numbers.get(part.cardId) ?? null : null, title: part.title, description: part.description, points: part.points,
      after: part.after.flatMap(key => { const place = all.findIndex(item => item.key === key); return place < 0 ? [] : [place + 1]; }), signs: count(part.signs), ...(part.out && { leftOut: true }) })) }
      : { cards: goal.draft.parts.length } }) };
  });
  return { rows, ids, ...(typeof current === 'string' && { open: [...ids].find(([, goal]) => goal.id === current)?.[0] }) };
}
const cardState = (card: Card, columns: ProjectSnapshot['columns']) => card.completedAt || finishedColumnName(columns.find(column => column.id === card.columnId)?.name ?? '') ? 'finished' : card.archivedAt ? 'archived, not finished' : 'open';

export function goalsPrompt({ rows, ids, open }: GoalView): string[] {
  if (!rows.length) return [goalRule];
  const draft = open && ids.get(open)?.draft;
  return [goalRule,
    'Goals are what the person already plans to reach. signs are what people should be able to see at the end, cards the cards that belong to it with the numbers of the signs they bring about. points counts the checks of a card and shown those that its last run could show. draft are cards that the person has not created yet. ' +
      'When asked how a goal is doing or what is missing, compare its signs with its cards and read the cards on the board. Only a finished card counts, an open one is still missing. Name what is finished, what is still open and which sign no card brings about. Finished cards do not prove that people can really do it, so say what a person should try out. Never give a percentage. Only the person says that a goal is reached. ' +
      'When parts are missing that no card covers, propose only those with suggestionKind goal and the goalId of that goal. Repeat its signs word for word and in the same order, and add a new one only when the person asks for more. When nothing is missing, say so and use suggestionKind none.',
    ...(draft ? [`${open} is the open draft of this conversation. When the person wants it changed, return the complete corrected draft with goalId ${open}, keep what they did not mention and answer in one sentence what is different. Leave out parts marked leftOut unless the person asks for them. Otherwise use suggestionKind none and leave it alone.`]
      : open ? [`The last message is about ${open}.`] : []),
    `Goals: ${JSON.stringify(rows)}`];
}

const texts = (value: unknown): string[] | undefined => Array.isArray(value) && value.every(item => typeof item === 'string') ? value : undefined;
const same = (text: string) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();

/** What a person can check and create. Nothing here writes to the board. */
export function readGoal(item: Record<string, unknown>, { ids }: GoalView, known: (id: string) => Card | undefined, cards: readonly Card[], references: readonly string[]):
{ suggestion: ProjectChatSuggestion | null; cards: string[]; problem?: string } {
  const signs = texts(item.goalSigns), given = Array.isArray(item.goalParts) ? item.goalParts as Record<string, unknown>[] : [], wanted = typeof item.goalId === 'string' ? item.goalId.trim() : '';
  const goal = ids.get(wanted), member = new Set(goal?.cards.map(card => card.cardId)), problems: string[] = [];
  if (!signs || given.some(part => !part || typeof part !== 'object')) return { suggestion: null, cards: [], problem: 'gave goalSigns or goalParts that do not match the schema' };
  if (wanted && !goal) problems.push(`gave a goalId that was not supplied (${JSON.stringify(wanted.slice(0, 40))})`);
  if (signs.length > GOAL_LIMITS.signs || given.length > GOAL_LIMITS.parts) problems.push(`gave more than ${GOAL_LIMITS.signs} goalSigns or ${GOAL_LIMITS.parts} goalParts`);
  const active = new Map(cards.filter(card => !card.archivedAt).map(card => [same(card.title), card])), keys: (string | undefined)[] = [], used: string[] = [];
  const parts = given.flatMap((part, index): GoalPart[] => {
    const named = typeof part.card === 'string' ? part.card.trim() : '', title = typeof part.title === 'string' ? part.title.trim() : '', at = `goalParts ${index + 1}`;
    // Word for word the same title is the same card, even if the agent overlooked it.
    const card = named ? known(named) : active.get(same(title));
    if (named && !card) problems.push(`${at} names a card that is not on the board (${JSON.stringify(named.slice(0, 40))})`);
    if (card && references.includes(card.id)) problems.push(`${at} names a card that the person keeps as information and not as work`);
    if (!card && !title) problems.push(`${at} has neither a card nor a title`);
    const usable = card ? !references.includes(card.id) : !!title;
    keys.push(usable ? card?.id ?? `p${index + 1}` : undefined);
    if (!usable) return [];
    if (card) used.push(card.id);
    const numbers = (value: unknown) => Array.isArray(value) ? value.filter((number): number is number => Number.isInteger(number)) : [];
    const after = numbers(part.after), brings = numbers(part.signs);
    if (after.some(number => number < 1 || number > index)) problems.push(`${at} waits for something that is not an earlier part`);
    if (brings.some(number => number < 1 || number > signs.length)) problems.push(`${at} names a sign that does not exist`);
    return [{ key: keys[index]!, title: card?.title ?? title, description: typeof part.description === 'string' ? part.description : '', points: texts(part.points) ?? [],
      after: after.flatMap(number => keys[number - 1] ?? []), signs: brings.map(number => number - 1), ...(card && { cardId: card.id }) }];
  });
  const read = readProposal({ title: item.suggestionTitle, text: item.suggestionBody, signs, parts });
  const joined = joinSigns(goal?.cards.length ? goal.signs : [], read);
  // What belongs to the goal already is not proposed again.
  const proposal = { ...joined, title: joined.title || goal?.title || '', text: joined.text || goal?.text || '', parts: joined.parts.filter(part => !part.cardId || !member.has(part.cardId)) };
  const open = uncoveredSigns(proposal.signs, [...proposal.parts, ...goal?.cards ?? []]);
  if (open.length) problems.push(`left goalSigns without a part (${open.map(index => JSON.stringify(proposal.signs[index])).join(', ')})`);
  if (!proposal.title) problems.push('gave a goal without a title');
  if (!proposal.signs.length) problems.push('gave a goal without goalSigns');
  if (!proposal.parts.length) problems.push(goal ? 'proposed no part that the goal does not have yet' : 'gave a goal without goalParts');
  return { cards: used, suggestion: proposal.title && proposal.parts.length ? { kind: 'goal', title: proposal.title, body: proposal.text, steps: proposal.parts.map(part => part.title), goal: { ...(goal && { goalId: goal.id }), proposal } } : null,
    ...(problems.length && { problem: problems.slice(0, 4).join(' and ') }) };
}
