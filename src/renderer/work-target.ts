export interface WorkCard { id: string; title: string }

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim();
const terms = (value: string) => normalize(value).split(/[^\p{L}\d]+/u).filter(Boolean);

export type BriefRequest = { kind: 'missed' | 'active' | 'attention'; question: string };

/** Only standalone status questions can open a view. Extra instructions always go through normal routing. */
export function briefRequest(text: string): BriefRequest | undefined {
  const question = text.trim();
  const key = normalize(text).replace(/[.?!。]+$/u, '').trim().replace(/\s+/gu, ' ').replaceAll('’', "'");
  if (/^(was (habe|hab) ich verpasst|was (gibt es|gibt's) neues|was ist seitdem passiert|was hat sich getan|what did i miss|what's new|qu'ai-je manqué|我错过了什么|что я пропустил[а]?)$/u.test(key))
    return { kind: 'missed', question };
  if (/^(was läuft( gerade| aktuell)?|wer arbeitet gerade|welche agenten laufen( gerade)?|what's running( now)?|who is working|qu'est-ce qui est en cours|谁在工作|кто сейчас работает)$/u.test(key))
    return { kind: 'active', question };
  if (/^(wo (brauchst du|braucht ihr) mich|was (ist blockiert|braucht meine aufmerksamkeit)|what needs (me|my attention)|what's blocked|qu'est-ce qui est bloqué|哪里需要我|что требует моего внимания)$/u.test(key))
    return { kind: 'attention', question };
}

/** Suggest a conversation. A match never sends a message or selects an execution permission. */
export function suggestedCards<T extends WorkCard>(cards: readonly T[], message: string): T[] {
  const keys = [...normalize(message).matchAll(/(?:^|\s)#([\da-f-]{4,36})(?=[\s,.?!:]|$)/gu)].map(match => match[1]!);
  if (keys.length) return cards.filter(card => keys.some(key => card.id.toLowerCase().startsWith(key)));
  const words = terms(message);
  const title = ' ' + words.join(' ') + ' ';
  const matched = cards.filter(card => {
    const phrase = terms(card.title).join(' ');
    return phrase.length >= 3 && title.includes(' ' + phrase + ' ');
  });
  if (matched.length) return matched;
  const set = new Set(words.filter(word => word.length >= 5));
  return cards.filter(card => terms(card.title).some(word => set.has(word)));
}

export function searchWorkCards<T extends WorkCard>(cards: readonly T[], search: string) {
  const term = normalize(search);
  return cards.filter(card => !term || normalize(card.title).includes(term) || card.id.startsWith(term.replace(/^#/, '')));
}
