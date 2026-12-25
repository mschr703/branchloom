import type Database from 'better-sqlite3';
import { BACK_SECRET, backWords, CREATION_GONE, CREATION_PASSED, isCreationId, isCreationKind, type CheckChange, type CreationChecks, type CreationKind } from '../shared/creations';
import type { StudioStore } from './store';
import { containsKnownCredential } from './team-member-content-scan';

type Store = Pick<StudioStore, 'db'>;
interface Rule { kinds: CreationKind[]; people: string[] }
const PEOPLE = 100, wrong = () => new Error('Ungültige Sammlung.');

/** Which kinds people look at before an agent may use them, and what still waits for that look. In a team its server keeps both. */
export function installCreationChecks(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS creation_rules (project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, kinds TEXT NOT NULL, people TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS creation_checks (creation_id TEXT PRIMARY KEY REFERENCES project_creations(id) ON DELETE CASCADE, not_yet TEXT)`);
  if (!(db.pragma('table_info(creation_checks)') as { name: string }[]).some(({ name }) => name === 'not_yet')) db.exec('ALTER TABLE creation_checks ADD COLUMN not_yet TEXT');
}

function rule({ db }: Store, projectId: string): Rule {
  const row = db.prepare('SELECT kinds, people FROM creation_rules WHERE project_id = ?').get(projectId) as Record<keyof Rule, string> | undefined;
  return row ? { kinds: JSON.parse(row.kinds), people: JSON.parse(row.people) } : { kinds: [], people: [] };
}
export const checkedKinds = (store: Store, projectId: string): CreationKind[] => rule(store, projectId).kinds;

/** The owner, and whoever the owner allows it. Without a member it is the person at this device, and the project is theirs. */
export const mayPass = (store: Store, projectId: string, memberId: string | null): boolean => memberId === null
  || store.db.prepare('SELECT role FROM team_members WHERE id = ?').pluck().get(memberId) === 'owner' || rule(store, projectId).people.includes(memberId);

/** Something new came in. Whoever may say that it fits has seen it by now. */
export function askForCheck(store: Store, projectId: string, { id, kind }: { id: string; kind: CreationKind }, memberId: string | null): void {
  if (checkedKinds(store, projectId).includes(kind) && !mayPass(store, projectId, memberId)) store.db.prepare('INSERT INTO creation_checks (creation_id) VALUES (?)').run(id);
}

export function changeChecks({ db }: Store, projectId: string, change: CheckChange): void {
  db.transaction(() => {
    if (change.action !== 'setChecks') {
      if (!isCreationId(change.creationId)) throw wrong();
      if (!db.prepare('SELECT 1 FROM project_creations WHERE id = ? AND project_id = ?').get(change.creationId, projectId)) throw new Error(CREATION_GONE);
      if (change.action === 'passCreation') { db.prepare('DELETE FROM creation_checks WHERE creation_id = ?').run(change.creationId); return; }
      const words = change.say === undefined ? '' : backWords(change.say);
      if (containsKnownCredential(words)) throw new Error(BACK_SECRET);
      if (!db.prepare('UPDATE creation_checks SET not_yet = ? WHERE creation_id = ?').run(words, change.creationId).changes) throw new Error(CREATION_PASSED);
      return;
    }
    const { kinds, people } = change;
    if (!Array.isArray(kinds) || !kinds.every(isCreationKind) || !Array.isArray(people) || people.length > PEOPLE || !people.every(id => typeof id === 'string' && id.length <= 100)) throw wrong();
    const known = db.prepare('SELECT 1 FROM team_members WHERE id = ?');
    db.prepare('INSERT INTO creation_rules VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET kinds = excluded.kinds, people = excluded.people')
      .run(projectId, JSON.stringify([...new Set(kinds)]), JSON.stringify([...new Set(people)].filter(id => known.get(id))));
    // Nobody looks at the other kinds any more, so nothing of them has to wait.
    db.prepare('DELETE FROM creation_checks WHERE creation_id IN (SELECT id FROM project_creations WHERE project_id = ? AND kind NOT IN (SELECT value FROM json_each(?)))').run(projectId, JSON.stringify(kinds));
  }).immediate();
}

/** Somebody looked and said "not yet", and nobody has agreed since. */
export const wasReturned = ({ db }: Store, projectId: string, creationId: string): boolean =>
  Boolean(db.prepare('SELECT 1 FROM creation_checks w JOIN project_creations p ON p.id = w.creation_id WHERE p.id = ? AND p.project_id = ? AND w.not_yet IS NOT NULL').get(creationId, projectId));

/** What nobody has looked at yet. Whatever was given back is up to its maker again. */
export const uncheckedCreations = ({ db }: Store, projectId: string): number =>
  db.prepare('SELECT count(*) FROM creation_checks w JOIN project_creations p ON p.id = w.creation_id WHERE p.project_id = ? AND w.not_yet IS NULL').pluck().get(projectId) as number;

/** What this person sees of it. `others` are the members who bring things in, and only the owner chooses among them. */
export function projectChecks(store: Store, projectId: string, memberId: string | null, others?: readonly { id: string; name: string }[]): CreationChecks {
  const { kinds, people } = rule(store, projectId);
  return { kinds, may: mayPass(store, projectId, memberId), ...(others && { people: others.map(({ id, name }) => ({ id, name, on: people.includes(id) })) }) };
}
