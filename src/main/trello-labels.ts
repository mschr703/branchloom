import type Database from 'better-sqlite3';
import { labelKey, labelName, PROJECT_LABEL_REFUSED, type LabelColor } from '../shared/project-labels';
import { sameNamedLabels, type TrelloImportLabel, type TrelloLabelNames } from '../shared/trello-labels';
import { projectLabelList } from './project-labels';

type SourceLabel = Omit<TrelloImportLabel, 'match'>;

export function matchedTrelloLabels(db: Database.Database, projectId: string, labels: readonly SourceLabel[]): TrelloImportLabel[] {
  const known = new Map(projectLabelList(db, projectId).map(({ name, color }) => [labelKey(name), { name, color }]));
  return labels.map(label => ({ ...label, match: known.get(labelKey(label.name)) ?? null }));
}

/**
 * Decides under which name each label of the chosen cards arrives. With `names`, every label that has a namesake needs
 * its own entry, so nothing is merged that the person has not seen. Without `names` equal names are simply merged.
 */
export function trelloLabelTargets(db: Database.Database, projectId: string, labels: readonly SourceLabel[], names?: TrelloLabelNames): Map<string, { name: string; color: LabelColor }> {
  const { changed, taken, invalid } = PROJECT_LABEL_REFUSED;
  if (names !== undefined && (!names || typeof names !== 'object' || Array.isArray(names))) throw Error(invalid);
  const chosen = new Map(Object.entries(names ?? {}));
  const all = matchedTrelloLabels(db, projectId, labels);
  if ([...chosen.keys()].some(id => !all.some(label => label.id === id))) throw Error(invalid);
  if (names && sameNamedLabels(all).some(label => !chosen.has(label.id))) throw Error(changed);

  const sources = new Set(all.map(label => labelKey(label.name)));
  const project = new Set(projectLabelList(db, projectId).map(label => labelKey(label.name)));
  const own = new Set<string>();
  const first = new Map<string, { name: string; color: LabelColor }>();
  return new Map(all.map(label => {
    const name = chosen.has(label.id) ? labelName(chosen.get(label.id)) : label.name, key = labelKey(name);
    if (key === labelKey(label.name)) {
      if (!first.has(key)) first.set(key, label.match ?? { name: label.name, color: label.color });
      return [label.id, first.get(key)!];
    }
    if (sources.has(key) || project.has(key) || own.has(key)) throw Error(taken);
    own.add(key);
    return [label.id, { name, color: label.color }];
  }));
}
