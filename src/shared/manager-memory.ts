/** All references point to numbered rows of the same preview. No free text crosses this boundary. */
const facts = {
  agreement: 'Aktuelle Absprache',
  stale: 'Absprache nicht mehr aktuell',
  questions: 'Offene Rückfragen zur Absprache',
  blocked: 'Wartet auf Vorgänger',
  approved: 'Vorgänger mit ausdrücklicher QA-Freigabe',
  workflow: 'Vorgänger mit belegtem Workflow-Schritt',
  released: 'Vorgänger von Hand erledigt und für diese Karte freigegeben',
  member: 'Vorgänger mit Erfolgsmeldung vom Gerät',
  reviewTask: 'Prüfaufgabe zur Übergabe von',
  completed: 'Als erledigt markiert',
  succeeded: 'Lauf meldete Erfolg',
  failed: 'Lauf meldete Fehler',
} as const;
export type ManagerFact = { kind: keyof typeof facts; cards: number[]; at?: string; count?: number };
export const maxManagerFacts = 12;

/** Present exactly the same sentences in the consent preview and the model request. */
export function managerFactLines(memory: ManagerFact[], size: number): string[] {
  if (!Array.isArray(memory) || memory.length > maxManagerFacts) throw Error();
  return Array.from(memory, ({ kind, cards, at, count }) => {
    if (typeof kind !== 'string' || !Object.hasOwn(facts, kind) || !Array.isArray(cards) ||
      new Set(cards).size !== cards.length || Array.from(cards).some(n => !Number.isSafeInteger(n) || n < 1 || n > size)) throw Error();
    const refs = Array.from(cards, n => '#' + n);
    if (['succeeded', 'failed', 'completed'].includes(kind)) {
      if (refs.length !== 1 || typeof at !== 'string' || new Date(at).toISOString() !== at) throw Error();
      return refs[0] + ' · ' + facts[kind] + ' · ' + at.slice(0, 19).replace('T', ' ') + ' UTC';
    }
    if (['agreement', 'stale', 'questions'].includes(kind)) {
      if (refs.length < 2 || refs.length > 8 || kind === 'questions' &&
        (!Number.isSafeInteger(count) || count! < 1 || count! > 20)) throw Error();
      return refs.join(', ') + ' · ' + facts[kind] + (kind === 'questions' ? ' · ' + count : '');
    }
    if (refs.length !== 2) throw Error();
    return refs[0] + ' · ' + facts[kind] + ' ' + refs[1];
  });
}
