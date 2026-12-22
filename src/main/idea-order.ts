import type Database from 'better-sqlite3';
import { compareIdeas, type IdeaOrderInput } from '../shared/ideas';
import type { StudioStore } from './store';

/** Empty until somebody arranges the collection. The place is no edit, so revisions and earlier reviews stay valid. */
export function installIdeaOrder(db: Database.Database): void {
  const columns = db.pragma('table_info(ideas)') as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'own_position')) db.exec('ALTER TABLE ideas ADD COLUMN own_position INTEGER');
}

type Row = { id: string; updatedAt: string; position?: number };

/** The arranged notes of a project, or nothing where nobody arranged them yet. */
export function arrangedIdeas(db: Database.Database, projectId: string): Row[] {
  const rows = db.prepare('SELECT id, updated_at AS updatedAt, own_position AS position FROM ideas WHERE project_id=?').all(projectId) as (Row & { position: number | null })[];
  return rows.some(row => row.position !== null) ? rows.map(({ position, ...row }) => ({ ...row, ...(position !== null && { position }) })).sort(compareIdeas('own')) : [];
}

/** Puts one note directly before or after another one. The first move keeps every other note where the list shows it. */
export function orderIdea({ db }: StudioStore, { projectId, ideaId, targetId, after }: IdeaOrderInput): void {
  if (typeof after !== 'boolean' || ideaId === targetId) throw new Error('Wähle einen anderen Platz für diese Notiz.');
  db.transaction(() => {
    const arranged = arrangedIdeas(db, projectId);
    const ids = arranged.length ? arranged.map(row => row.id)
      : db.prepare('SELECT id FROM ideas WHERE project_id=? ORDER BY updated_at DESC, id DESC').pluck().all(projectId) as string[];
    const rest = ids.filter(id => id !== ideaId), target = rest.indexOf(targetId);
    if (rest.length === ids.length || target < 0) throw new Error('Die Sammlung hat sich geändert. Bitte erneut ordnen.');
    rest.splice(target + (after ? 1 : 0), 0, ideaId);
    const place = db.prepare('UPDATE ideas SET own_position=? WHERE id=? AND own_position IS NOT ?');
    rest.forEach((id, position) => place.run(position, id, position));
  }).immediate();
}
