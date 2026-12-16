import type { TeamManagerProposal } from '../shared/team-manager-coordination';

// Both manager entry points turn a bounded relation into the same editable draft.
// None of the wording of a model response can become an agent instruction this way.
const common = {
  order: ['Die zweite Aufgabe könnte ein Ergebnis der ersten benötigen.',
    'Haltet die Übergabe mit den genauen Feldnamen, Formaten oder Schnittstellen fest. Prüft beide Ergebnisse zusammen.'],
  interface: ['Die Karten könnten dieselbe Schnittstelle verwenden.',
    'Stimmt die Eingaben, die Rückgabe und die Behandlung von Fehlern ab. Prüft beide Seiten mit demselben Beispiel.'],
} as const;

export const hostRelations = {
  ...common,
  data: ['Eine Karte könnte Daten liefern, die eine andere benötigt.',
    'Haltet fest, wer welche Daten liefert und wer sie verwendet. Prüft ein gemeinsames Beispiel und den Fall fehlender Daten.'],
  behavior: ['Die Karten könnten verschiedene Teile desselben Ablaufs betreffen.',
    'Beschreibt den gemeinsamen Ablauf vom ersten Schritt bis zum erwarteten Ergebnis und testet ihn über die Kartengrenzen hinweg.'],
} as const;

const relations = {
  ...hostRelations,
  storage: ['Die Karten könnten dieselben gespeicherten Daten benötigen.',
    'Klärt, welche Daten jede Karte liest oder ändert. Prüft gemeinsam das Speichern und erneute Öffnen.'],
  presentation: ['Die Karten könnten verschiedene Teile derselben Ansicht betreffen.',
    'Legt das Zusammenspiel der sichtbaren Elemente fest. Prüft gemeinsam die Darstellung auf schmalen und breiten Ansichten.'],
  tests: ['Ein gemeinsamer Test könnte das Zusammenspiel dieser Karten prüfen.',
    'Legt einen gemeinsamen Testfall und das erwartete Ergebnis fest. Haltet fest, wer den Test ausführt und das Ergebnis dokumentiert.'],
  shared: ['Die Karten könnten voneinander abhängen.',
    'Klärt, welches Ergebnis jede Karte liefert und wie ihr die Übergabe gemeinsam prüft.'],
} as const;

export function managerProposal(cards: { id: string; revision: number }[],
  relation: keyof typeof relations): TeamManagerProposal {
  const [reason, agreement] = relations[relation];
  return { cardIds: cards.map(c => c.id), reason, agreement, source: 'manager',
    expectedCards: Object.fromEntries(cards.map(c => [c.id, c.revision])),
    ...(relation === 'order' && cards.length === 2 ? { suggestedPredecessorId: cards[0]!.id } : {}) };
}
