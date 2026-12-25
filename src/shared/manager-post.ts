/** What the manager says in a team chat. It is an ordinary message, so older versions show it as plain text. */
export const MANAGER_NAME = 'Manager';
/** A program or profile name that cannot end the first line of a message early. */
export const nameForPost = (name: string, otherwise: string) => name.replace(/[()\s]+/g, ' ').trim().slice(0, 60).trim() || otherwise;
const post = /^Manager \(([^()\r\n]{1,60})\):\n/;
export const managerPost = (agent: string, text: string) =>
  `${MANAGER_NAME} (${nameForPost(agent, MANAGER_NAME)}):\n${text.trim()}`;
/** The author is the person on whose device the manager runs. The first line only says that it was the manager. */
export function readManagerPost(body: string): { agent: string; text: string } | null {
  const match = post.exec(body);
  return match && body.slice(match[0].length).trim() ? { agent: match[1]!, text: body.slice(match[0].length) } : null;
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
