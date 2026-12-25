import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { cardLabels } from '../shared/card-metadata';
import { labelKey, labelName, PROJECT_LABEL_LIMIT, PROJECT_LABEL_REFUSED, validLabelColor,
  type LabelColor, type ProjectLabel, type ProjectLabelChange, type ProjectLabelRemoval } from '../shared/project-labels';
import { checkedTeamLabels } from './team-board-labels';
import { assertNoTeamMemberRun } from './team-workspace';

type Row = { id: string; name: string; name_key: string; color: LabelColor; revision: number; shared: number };
const { changed, taken, full, limit, invalid, unsafe } = PROJECT_LABEL_REFUSED;

/** A card keeps the names themselves. This list gives each name of a project a lasting ID and a color. */
export function installProjectLabels(db: Database.Database): void {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_labels'").get()) {
    if (!(db.pragma('table_info(project_labels)') as { name: string }[]).some(column => column.name === 'shared'))
      db.exec('ALTER TABLE project_labels ADD COLUMN shared INTEGER NOT NULL DEFAULT 0');
    return;
  }
  db.transaction(() => {
    db.exec(`CREATE TABLE project_labels (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL, name_key TEXT NOT NULL, color TEXT NOT NULL DEFAULT 'default', revision INTEGER NOT NULL DEFAULT 1,
      shared INTEGER NOT NULL DEFAULT 0,
      UNIQUE(project_id, name_key)
    )`);
    const cards = db.prepare("SELECT project_id, labels_json FROM cards WHERE labels_json <> '[]' ORDER BY created_at, id")
      .all() as { project_id: string; labels_json: string }[];
    for (const card of cards) rememberLabels(db, card.project_id, stored(card.labels_json));
  })();
}

function stored(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];
  } catch { return []; }
}

const rows = (db: Database.Database, projectId: string) =>
  db.prepare('SELECT id, name, name_key, color, revision, shared FROM project_labels WHERE project_id = ?').all(projectId) as Row[];

/** Lists names that reached a card. Beyond the limit a card keeps its label, it just has no color. */
export function rememberLabels(db: Database.Database, projectId: string, names: readonly string[], color: LabelColor = 'default'): void {
  if (!names.length) return;
  const known = new Set(rows(db, projectId).map(row => row.name_key));
  const insert = db.prepare('INSERT INTO project_labels (id, project_id, name, name_key, color) VALUES (?, ?, ?, ?, ?)');
  for (const name of names) {
    const key = labelKey(name);
    if (known.has(key) || known.size >= PROJECT_LABEL_LIMIT) continue;
    insert.run(randomUUID(), projectId, name.trim(), key, color);
    known.add(key);
  }
}

/** Lists the labels an imported project brings along, for everyone in its team. A name nobody may share only stays on its cards, and so do those beyond the limit. */
export function shareProjectLabels(db: Database.Database, projectId: string, labels: readonly Pick<ProjectLabel, 'name' | 'color'>[]): void {
  const share = db.prepare('UPDATE project_labels SET shared = 1 WHERE project_id = ? AND name_key = ?');
  db.transaction(() => {
    for (const { name, color } of labels) {
      if (!validLabelColor(color)) throw Error(invalid);
      if (!checkedTeamLabels([name])) continue;
      rememberLabels(db, projectId, [name], color);
      share.run(projectId, labelKey(name));
    }
  })();
}

export function projectLabelList(db: Database.Database, projectId: string): ProjectLabel[] {
  const uses = new Map<string, { cards: number; stored: number }>();
  const cards = db.prepare("SELECT labels_json, archived_at FROM cards WHERE project_id = ? AND labels_json <> '[]'")
    .all(projectId) as { labels_json: string; archived_at: string | null }[];
  for (const card of cards) for (const key of new Set(stored(card.labels_json).map(labelKey))) {
    const count = uses.get(key) ?? { cards: 0, stored: 0 };
    uses.set(key, { cards: count.cards + 1, stored: count.stored + (card.archived_at ? 1 : 0) });
  }
  return rows(db, projectId).map(({ name_key, shared, ...row }) => ({ ...row, shared: shared === 1, ...(uses.get(name_key) ?? { cards: 0, stored: 0 }) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de-DE'));
}

/** Writes the new name on every card with this label, or takes the label off when there is none. */
function replaceOnCards(db: Database.Database, projectId: string, key: string, name: string | null): void {
  const cards = db.prepare("SELECT id, labels_json FROM cards WHERE project_id = ? AND labels_json <> '[]'")
    .all(projectId) as { id: string; labels_json: string }[];
  const update = db.prepare('UPDATE cards SET labels_json = ? WHERE id = ?');
  for (const card of cards) {
    const before = stored(card.labels_json);
    if (!before.some(item => labelKey(item) === key)) continue;
    assertNoTeamMemberRun(db, card.id);
    update.run(JSON.stringify(before.flatMap(item => labelKey(item) !== key ? [item] : name === null ? [] : [name])), card.id);
  }
}

const current = (db: Database.Database, projectId: string, id: string, revision: number | null) => {
  const row = rows(db, projectId).find(item => item.id === id);
  if (!row || row.revision !== revision) throw Error(changed);
  return row;
};
const listed = (db: Database.Database, projectId: string, id: string) => projectLabelList(db, projectId).find(item => item.id === id)!;

export function saveProjectLabel(db: Database.Database, input: ProjectLabelChange): ProjectLabel {
  const { projectId, id, color, revision } = input;
  if (!validLabelColor(color)) throw Error(invalid);
  const name = labelName(input.name), key = labelKey(name);
  const share = (before: boolean) => {
    const shared = input.shared ?? before;
    if (shared && !checkedTeamLabels([name])) throw Error(unsafe);
    return shared ? 1 : 0;
  };
  return db.transaction(() => {
    const all = rows(db, projectId);
    if (all.some(row => row.name_key === key && row.id !== id)) throw Error(taken);
    if (id === null) {
      if (all.length >= PROJECT_LABEL_LIMIT) throw Error(limit);
      const created = randomUUID();
      db.prepare('INSERT INTO project_labels (id, project_id, name, name_key, color, shared) VALUES (?, ?, ?, ?, ?, ?)').run(created, projectId, name, key, color, share(false));
      return listed(db, projectId, created);
    }
    const row = current(db, projectId, id, revision);
    const shared = share(row.shared === 1);
    if (row.name !== name) replaceOnCards(db, projectId, row.name_key, name);
    db.prepare('UPDATE project_labels SET name = ?, name_key = ?, color = ?, shared = ?, revision = revision + 1 WHERE id = ?').run(name, key, color, shared, id);
    return listed(db, projectId, id);
  }).immediate();
}

/** Takes the label off its cards and out of the list. The cards themselves stay. */
export function deleteProjectLabel(db: Database.Database, { projectId, id, revision, cards }: ProjectLabelRemoval): number {
  return db.transaction(() => {
    const row = current(db, projectId, id, revision);
    if (listed(db, projectId, id).cards !== cards) throw Error(changed);
    replaceOnCards(db, projectId, row.name_key, null);
    db.prepare('DELETE FROM project_labels WHERE id = ?').run(id);
    return cards;
  }).immediate();
}

/** Returns what each card's labels become. Refuses the whole selection when one card has no room. */
export function labelAssignment(db: Database.Database, projectId: string, add: unknown, remove: unknown): (labels: string[]) => string[] {
  const known = new Map(rows(db, projectId).map(row => [row.id, row]));
  const chosen = (ids: unknown) => {
    if (!Array.isArray(ids) || ids.length > PROJECT_LABEL_LIMIT) throw Error(invalid);
    return ids.map(id => known.get(id) ?? (() => { throw Error(changed); })());
  };
  const added = chosen(add), removed = new Set(chosen(remove).map(row => row.name_key));
  if (!added.length && !removed.size || added.some(row => removed.has(row.name_key))) throw Error(invalid);
  return labels => {
    const kept = labels.filter(label => !removed.has(labelKey(label)));
    const has = new Set(kept.map(labelKey));
    const next = [...kept, ...added.filter(row => !has.has(row.name_key)).map(row => row.name)];
    if (next.length > 12) throw Error(full);
    return cardLabels(next);
  };
}
