/** Stands in for the address of a Trello card. Both the check for secrets and the manager see this text and never the address. */
export const TRELLO_CARD_LINK = 'Link zu einer Trello-Karte';

/** Only the plain address of a card: the exact host, the short name with eight characters, then the number and the words of its title.
 * Anything else that follows, such as a parameter, keeps the whole address as it is, and the check reads all of it. */
const address = new RegExp([
  /(?<![^\s([<"'„“«])https?:\/\/trello\.com\/c\/[A-Za-z0-9]{8}/u,
  // Trello writes a title in lower case and other letters as bytes above 7F.
  /(?:\/(?<words>\d{1,6}(?:-(?:[\p{Ll}\p{Lo}\d-]|%[89A-Fa-f][\dA-Fa-f])*)?)?)?/u,
  /(?=$|[\s)\]>"'“”»,;!*…]|[.:?](?:\s|$))/u,
].map(part => part.source).join(''), 'gu');

/** No word of a title is this long, and hardly one mixes that many letters with digits. A key does. */
const likeKey = (words = '') => words.replace(/%[\dA-Fa-f]{2}/g, '').split('-')
  .some(word => word.length > 30 || word.length > 15 && /\d/.test(word));

/** The stored text keeps its links. Use this only for a copy that goes to a model. */
export const withoutTrelloCardLinks = (text: string): string =>
  text.replace(address, (link, words?: string) => likeKey(words) ? link : TRELLO_CARD_LINK);
