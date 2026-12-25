import { MAX_POST_CARDS } from './manager-post';
import { chosenParts, GOAL_LIMITS, type GoalProposal } from './project-goal';
import { TEAM_MESSAGE_LIMIT } from './team-message';

/** The answer after creating them names every card, so a draft in a chat holds no more than one message can. */
export const CHAT_GOAL_PARTS = MAX_POST_CARDS;
/** After this time the conversation has moved on, and nobody acts on a yes any more. */
export const AGREEMENT_MS = 86_400_000;
/** What the first line of the manager takes away from a message. */
const HEAD = 80;

/** Which draft is meant. A changed draft of the same goal has the next number. */
export interface GoalRef { /** The beginning of the number of the goal. */ id: string; draft: number; title: string }
export interface PostedPart { title: string; what: string; /** Places in the list, counted from 1. */ after: number[]; /** It stands on the board already. */ known: boolean }
/** A draft as everybody in the chat sees it. The whole text of its cards stays on the device of the manager until they are created. */
export interface PostedGoal extends GoalRef { signs: string[]; parts: PostedPart[] }
/** What became of a goal. Lines of the manager, never of a model. `failed`: somebody agreed, but nothing was created. */
export type GoalStep = 'made' | 'dropped' | 'reached' | 'failed';

const steps: Record<GoalStep, string> = { made: 'angelegt', dropped: 'verworfen', reached: 'erreicht', failed: 'nicht angelegt' };
const SIGNS = 'Daran merkt man es:', CARDS = 'Karten in dieser Reihenfolge:', AGREED = 'Ja, leg die Karten an.';
const ref = String.raw`Ziel #([0-9a-f]{8}), Entwurf ([1-9]\d{0,3})`;
const draftLine = new RegExp(`^${ref}: (\\S.*)$`), stepLine = new RegExp(`^${ref} (${Object.values(steps).join('|')}): (\\S.*)$`), partLine = /^([1-9])\. (\S.*?)(?: \((?:nach ([1-9](?:, [1-9])*)|(schon am Board))\))?$/, leftLine = /^Ohne Karte ([1-9](?:, [1-9])*)$/;
const cut = (text: string, most: number) => { const line = text.replace(/\s+/gu, ' ').trim(); return line.length > most ? line.slice(0, most - 1).replace(/[\ud800-\udbff]$/u, '').trimEnd() + '…' : line; };
const lineOf = ({ id, draft, title }: GoalRef, step = '') => `Ziel #${id.slice(0, 8)}, Entwurf ${draft}${step && ` ${step}`}: ${cut(title, GOAL_LIMITS.title)}`;
/** Such a line leads to a button, so it can only come from Branchloom. */
const own = (text: string) => text.split('\n').filter(line => !draftLine.test(line.trim()) && !stepLine.test(line.trim())).join('\n').trim();
/** The first sentence says what a card is about. */
const gist = (text: string) => /^.*?[.!?。！？](?=\s|$)/su.exec(text.trim())?.[0] ?? text.trim().split('\n')[0]!;

/** The draft below the words of the manager, as lines that an older version simply shows. */
export function withGoalDraft(text: string, goal: Pick<GoalRef, 'id' | 'draft'>, proposal: GoalProposal): string {
  const parts = chosenParts(proposal).slice(0, CHAT_GOAL_PARTS), places = new Map(parts.map((part, index) => [part.key, index + 1])), room = TEAM_MESSAGE_LIMIT - HEAD, said = own(text);
  let block = '';
  // The titles always stay. What explains them gets shorter until everything fits into one message.
  for (const [what, sign, title] of [[180, 160, 110], [130, 120, 100], [90, 90, 90], [60, 70, 80], [0, 60, 70]] as const) {
    block = [lineOf({ ...goal, title: proposal.title }), ...(proposal.signs.length ? [SIGNS, ...proposal.signs.map(item => `- ${cut(item, sign)}`)] : []), CARDS, ...parts.flatMap((part, index) => {
      const after = part.after.flatMap(key => places.get(key) ?? []), about = what && !part.cardId ? cut(gist(part.description), what) : '';
      return [`${index + 1}. ${cut(part.title, title)}${part.cardId ? ' (schon am Board)' : after.length ? ` (nach ${after.join(', ')})` : ''}`, ...(about ? [`   ${about}`] : [])];
    })].join('\n');
    if (said.length + block.length + 2 <= room) break;
  }
  const left = room - block.length - 2;
  return `${said.length > left ? said.slice(0, left - 1).replace(/[\ud800-\udbff]$/u, '').trimEnd() + '…' : said}\n\n${block}`;
}

/** Everything behind the first line of a draft has to fit, otherwise it stays the text it is. */
export function readGoalDraft(text: string): { text: string; goal?: PostedGoal } {
  const lines = text.trimEnd().split('\n'), at = lines.findIndex(line => draftLine.test(line)), plain = { text };
  if (at < 0) return plain;
  const [, id, draft, title] = draftLine.exec(lines[at]!)!, rest = lines.slice(at + 1), signs: string[] = [], parts: PostedPart[] = [];
  if (rest[0] === SIGNS) for (rest.shift(); rest[0]?.startsWith('- '); ) signs.push(rest.shift()!.slice(2));
  if (rest.shift() !== CARDS) return plain;
  while (rest.length) {
    const match = partLine.exec(rest.shift()!), after = match?.[3]?.split(', ').map(Number) ?? [];
    if (!match || Number(match[1]) !== parts.length + 1 || parts.length === CHAT_GOAL_PARTS || after.some(place => place > parts.length)) return plain;
    parts.push({ title: match[2]!, after, known: match[4] !== undefined, what: rest[0]?.startsWith('   ') ? rest.shift()!.trim() : '' });
  }
  return parts.length ? { text: lines.slice(0, at).join('\n').trimEnd(), goal: { id: id!, draft: Number(draft), title: title!, signs, parts } } : plain;
}

/** Says at the end of a message what became of the goal. */
export const withGoalStep = (text: string, goal: GoalRef, step: GoalStep) => `${own(text)}\n\n${lineOf(goal, steps[step])}`;
export function readGoalStep(text: string): { text: string; goal?: GoalRef & { step: GoalStep } } {
  const lines = text.trimEnd().split('\n'), match = stepLine.exec(lines.at(-1)!);
  if (!match) return { text };
  return { text: lines.slice(0, -1).join('\n').trimEnd(), goal: { id: match[1]!, draft: Number(match[2]), title: match[4]!, step: (Object.keys(steps) as GoalStep[]).find(step => steps[step] === match[3])! } };
}

/** An ordinary message of the person who agrees to exactly this draft. `without` are places of cards they do not want. */
export const goalAgreement = (goal: GoalRef, without: readonly number[] = []) => [AGREED, lineOf(goal), ...(without.length ? [`Ohne Karte ${[...without].sort((a, b) => a - b).join(', ')}`] : [])].join('\n');
export function readGoalAgreement(body: string): (GoalRef & { without: number[] }) | null {
  const [first, line = '', left, ...more] = body.trim().split('\n'), match = first === AGREED && !more.length ? draftLine.exec(line) : null, without = left === undefined ? [] : leftLine.exec(left)?.[1]?.split(', ').map(Number);
  return match && without ? { id: match[1]!, draft: Number(match[2]), title: match[3]!, without } : null;
}
