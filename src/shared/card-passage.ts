import { ideaPassages } from './idea-split';

export const PASSAGE_LIMIT = 300;
const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/["'„“”‚‘’«»]/gu, '').replace(/\s+/gu, ' ').trim();

/** The whole sentences or lines of the card that hold this quote, at most three. Undefined if the card does not say it. */
export function findPassage(texts: string[], quote: string): string | undefined {
  const wanted = fold(quote);
  // A shorter quote fits into almost any text.
  if (wanted.length < 4) return;
  const parts = texts.map(text => ideaPassages(text).map(part => part.text));
  for (let size = 1; size <= 3; size++) for (const rows of parts) for (let at = 0; at + size <= rows.length; at++) {
    const some = rows.slice(at, at + size);
    // A shortened text has a gap here. What stands around it does not belong together.
    if (some.includes('[…]')) continue;
    const whole = some.join(' ').replace(/\s+/gu, ' ');
    if (fold(whole).includes(wanted)) return whole.length <= PASSAGE_LIMIT ? whole : undefined;
  }
}

/** True only for a passage as `findPassage` returned it for the same texts. */
export const holdsPassage = (texts: string[], passage: string) => findPassage(texts, passage) === passage;
