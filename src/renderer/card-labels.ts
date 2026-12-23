import { cardLabels } from '../shared/card-metadata';

export function addCardLabel(existing: string[], input: string): string[] {
  const label = input.trim();
  if (!label) throw new Error('Gib einen Labelnamen ein.');
  if (existing.some((item) => item.toLocaleLowerCase('de-DE') === label.toLocaleLowerCase('de-DE'))) return existing;
  return cardLabels([...existing, label]);
}
