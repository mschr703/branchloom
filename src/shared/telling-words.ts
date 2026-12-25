/** Without accents, for comparing. */
export const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss');
/** Words without accents and signs, with one space around each. */
export const plain = (text: string) => ` ${fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const filler = new Set(plain(`aber alle als auch auf aus bei bitte brauchen braucht das dass dem den der des die diese diesem
  diesen dieser dieses doch ein eine einem einen einer eines für gibt habe haben hat hier ich ihr ins ist jetzt kann karte
  karten kein keine man mehr mit muss nach nicht noch nur oder projekt schon sein sich sie sind soll sollen über und uns unser
  unsere unter viel viele vom von vor war waren warum was welche welchem welchen welcher welches wem wen wenn wer werden wie
  wieviel wir wird wurde wurden zum zur
  about all and any are can card cards does for from has have how its many much need not our project should that the their
  them there these this was were what when where which who why will with would you
  aux avec ces cette combien dans des elle est les leur mais nous par pas pour projet quel quelle quelles quels que qui quoi
  sont sur une vous
  где для или как какая какие какой когда кто мы нам наш она они при проект сколько там что это`).trim().split(' '));

/** What a text is about. Common words are left out. */
export function searchTerms(text: string): string[] {
  const parts = plain(text).match(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? [];
  // Chinese has no spaces between words. Neighbouring pairs find them without a dictionary.
  const words = parts.flatMap(part => /\p{Script=Han}/u.test(part) && part.length > 2
    ? Array.from({ length: part.length - 1 }, (_, at) => part.slice(at, at + 2)) : [part]);
  return [...new Set(words)].filter(word => !filler.has(word) &&
    (word.length > 2 || /^(?:ui|ux|qa|ci|\p{N}{2}|\p{Script=Han}{2})$/u.test(word))).slice(0, 60);
}

/** Inflected words share their beginning. Longer parts also count inside compounds. */
export function mentions(text: string, term: string): boolean {
  if (/\p{Script=Han}/u.test(term)) return text.includes(term);
  if (term.length < 4 || /\p{N}/u.test(term)) return text.includes(` ${term} `);
  const stem = term.slice(0, Math.max(4, term.length - 2));
  return text.includes(' ' + stem) || text.includes(term + ' ') || (stem.length > 4 && text.includes(stem));
}
