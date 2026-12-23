import { ideaPassages } from './idea-split';

export const PASSAGE_LIMIT = 300;
const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/["'„“”‚‘’«»]/gu, '').replace(/\s+/gu, ' ').trim();

/** The first of `size` sentences in a row that hold the quote, or -1. */
function startOf(rows: string[], wanted: string, size: number): number {
  for (let at = 0; at + size <= rows.length; at++) {
    const some = rows.slice(at, at + size);
    // A shortened text has a gap here. What stands around it does not belong together.
    if (!some.includes('[…]') && fold(some.join(' ')).includes(wanted)) return at;
  }
  return -1;
}

/** The whole sentences or lines of the card that hold this quote, at most three. Undefined if the card does not say it. */
export function findPassage(texts: string[], quote: string): string | undefined {
  const wanted = fold(quote);
  // A shorter quote fits into almost any text.
  if (wanted.length < 4) return;
  const parts = texts.map(text => ideaPassages(text).map(part => part.text));
  for (let size = 1; size <= 3; size++) for (const rows of parts) {
    const at = startOf(rows, wanted, size);
    if (at < 0) continue;
    const whole = rows.slice(at, at + size).join(' ').replace(/\s+/gu, ' ');
    return whole.length <= PASSAGE_LIMIT ? whole : undefined;
  }
}

/** The numbers of all sentences that these quotes name, in their order. A quote that the text does not contain counts for nothing. */
export function quotedPassages(rows: string[], quotes: string[]): number[] {
  const found = quotes.flatMap(quote => ideaPassages(quote)).flatMap(({ text }) => {
    const wanted = fold(text);
    if (wanted.length < 4) return [];
    for (let size = 1; size <= 3; size++) {
      const at = startOf(rows, wanted, size);
      if (at >= 0) return Array.from({ length: size }, (_, step) => at + step);
    }
    return [];
  });
  return [...new Set(found)].sort((a, b) => a - b);
}

/** True only for a passage as `findPassage` returned it for the same texts. */
export const holdsPassage = (texts: string[], passage: string) => findPassage(texts, passage) === passage;
