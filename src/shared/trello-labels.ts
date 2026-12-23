import { labelKey, type LabelColor } from './project-labels';

const COLORS = new Map<string, LabelColor>([['green', 'green'], ['lime', 'green'], ['yellow', 'yellow'], ['orange', 'orange'],
  ['red', 'red'], ['purple', 'lilac'], ['blue', 'blue'], ['sky', 'blue'], ['pink', 'pink']]);
/** Trello also has light and dark variants. Black and unknown colors stay without one. */
export const trelloLabelColor = (value: unknown): LabelColor => COLORS.get(String(value).replace(/_(light|dark)$/, '')) ?? 'default';

/** A label of the Trello board, together with the project label of the same name. */
export interface TrelloImportLabel { id: string; name: string; color: LabelColor; match: { name: string; color: LabelColor } | null }
/** By Trello label: the name it arrives under. The same name means merging. */
export type TrelloLabelNames = Record<string, string>;

/** Labels that would silently become one with a project label or with an earlier label of the same board. */
export function sameNamedLabels(labels: readonly TrelloImportLabel[]): TrelloImportLabel[] {
  const seen = new Set<string>();
  return labels.filter(label => {
    const key = labelKey(label.name), again = seen.has(key);
    seen.add(key);
    return again || label.match !== null;
  });
}
