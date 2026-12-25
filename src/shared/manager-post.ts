/** What the manager says in a team chat. It is an ordinary message, so older versions show it as plain text. */
export const MANAGER_NAME = 'Manager';
/** A program or profile name that cannot end the first line of a message early. */
export const nameForPost = (name: string, otherwise: string) => name.replace(/[()\s]+/g, ' ').trim().slice(0, 60).trim() || otherwise;
const post = /^Manager \(([^()\r\n]{1,60})\):\n/;
const READS = ', liest mit', STOPPED = ', liest nicht mehr mit', NAME_LENGTH = 60;
/** `reading` says for everybody in the chat whether the manager reads along from this message on. Only the device of the owner knows it otherwise. */
export function managerPost(agent: string, text: string, reading?: boolean) {
  const state = reading === undefined ? '' : reading ? READS : STOPPED;
  return `${MANAGER_NAME} (${nameForPost(agent, MANAGER_NAME).slice(0, NAME_LENGTH - state.length).trim()}${state}):\n${text.trim()}`;
}
/** The author is the person on whose device the manager runs. The first line only says that it was the manager. */
export function readManagerPost(body: string): { agent: string; text: string; reading?: boolean } | null {
  const match = post.exec(body);
  if (!match || !body.slice(match[0].length).trim()) return null;
  const name = match[1]!, text = body.slice(match[0].length), state = [READS, STOPPED].find(state => name.endsWith(state) && name.length > state.length);
  return state ? { agent: name.slice(0, -state.length), text, reading: state === READS } : { agent: name, text };
}

export interface NamedCard { id: string; title: string }
const cardLine = /^#([0-9a-f]{8}) (\S.*)$/u;
/** More would no longer be a message but a second board. */
export const MAX_POST_CARDS = 6;
const lineOf = ({ id, title }: NamedCard) => {
  const name = title.replace(/\s+/gu, ' ').trim();
  return `#${id.slice(0, 8)} ${name.length > 80 ? name.slice(0, 79).trimEnd() + '…' : name}`;
};

/** The cards a message is about, one per line at its end. */
export const withCards = (text: string, cards: readonly NamedCard[]) =>
  [text.trim(), ...(cards.length ? ['', ...cards.slice(0, MAX_POST_CARDS).map(lineOf)] : [])].join('\n');

const CHOICES = 'Zum Antippen: ', MAX_CHOICES = 4;
/** Short answers to the question of the manager. A click posts one as an ordinary message, and an older version simply shows the line. */
export function withChoices(text: string, choices: readonly string[]): string {
  const kept = [...new Set(choices.map(choice => choice.replace(/\s*\/\s*/gu, '/').replace(/\s+/gu, ' ').trim()).filter(choice => choice && choice.length <= 60))].slice(0, MAX_CHOICES);
  return kept.length > 1 ? `${text.trim()}\n${CHOICES}${kept.join(' / ')}` : text;
}
export function readChoices(text: string): { text: string; choices: string[] } {
  const lines = text.trimEnd().split('\n'), last = lines.at(-1)!, choices = last.startsWith(CHOICES) ? last.slice(CHOICES.length).split(' / ') : [];
  return choices.length > 1 && choices.length <= MAX_CHOICES ? { text: lines.slice(0, -1).join('\n').trimEnd(), choices } : { text, choices: [] };
}

/** Takes the lines off again. `id` is only the beginning of a card number, and the title the one from back then. */
export function readCards(text: string): { text: string; cards: NamedCard[] } {
  const lines = text.trimEnd().split('\n'), cards: NamedCard[] = [];
  while (cards.length < MAX_POST_CARDS) {
    const match = cardLine.exec(lines.at(-1) ?? '');
    if (!match) break;
    cards.unshift({ id: match[1]!, title: match[2]! });
    lines.pop();
  }
  return { text: lines.join('\n').trimEnd(), cards };
}
/** Two cards may begin alike. Then nobody can say which one was meant. */
export function findCard<Card extends { id: string }>(line: NamedCard, cards: readonly Card[]): Card | undefined {
  const found = cards.filter(card => card.id.startsWith(line.id));
  return found.length === 1 ? found[0] : undefined;
}
