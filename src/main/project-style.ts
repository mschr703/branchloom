import type Database from 'better-sqlite3';
import { checkedStyleCard, saysSomething, styleBrief, type ApprovedStyle, type CardStyleView, type SharedStyle, type StyleCard, type StyleDecision } from '../shared/project-style';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { containsKnownCredential } from './team-member-content-scan';

type Store = Pick<StudioStore, 'db'>;
const MAX_OFF = 1_000;
export const STYLE_CHANGED = 'Der Stil wurde gerade woanders geändert. Prüfe deine Karte und verwende sie noch einmal.';

export function installProjectStyle(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS project_styles (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, card_json TEXT, workspace_id TEXT
  );
  CREATE TABLE IF NOT EXISTS card_style_off (card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE)`);
}

/** Every agent of the project reads these words, in a team those of the others as well. */
export function safeStyleCard(value: unknown): StyleCard {
  const card = checkedStyleCard(value);
  const text = [card.summary, card.shapes, card.detail, card.avoid, ...card.colours.map(({ name }) => name), ...card.examples.flatMap(({ name, like }) => [name, like])].join('\n');
  if (containsKnownCredential(text)) throw new Error('Zugangsdaten aus der Stilkarte entfernen.');
  assertSafeModelContext([{ field: 'Stilkarte', text }]);
  return card;
}

const workspaceOf = (db: Database.Database, projectId: string) =>
  db.prepare('SELECT workspace_id FROM team_projects WHERE project_id = ?').pluck().get(projectId) as string | undefined ?? null;

/** A style chosen for the own project does not reach a team by itself. It waits until somebody chooses it there. */
export function projectStyle({ db }: Store, projectId: string): { revision: number; card: ApprovedStyle | null; waiting: boolean } {
  const row = db.prepare('SELECT revision, card_json, workspace_id FROM project_styles WHERE project_id = ?').get(projectId) as { revision: number; card_json: string | null; workspace_id: string | null } | undefined;
  if (!row?.card_json) return { revision: row?.revision ?? 0, card: null, waiting: false };
  const waiting = row.workspace_id !== workspaceOf(db, projectId);
  return { revision: row.revision, card: waiting ? null : JSON.parse(row.card_json) as ApprovedStyle, waiting };
}

/** Only a click of the person gets here. An agent can fill the card, never put it to use. */
export function decideProjectStyle(store: StudioStore, input: { projectId: string } & StyleDecision) {
  const { db } = store, { projectId } = input;
  return db.transaction(() => {
    store.project(projectId);
    const { revision } = projectStyle(store, projectId);
    if (input.expectedRevision !== revision) throw new Error(STYLE_CHANGED);
    if (input.action !== 'useStyle' && input.action !== 'stopStyle') throw new Error('Ungültige Stilkarte.');
    let card: ApprovedStyle | null = null;
    if (input.action === 'useStyle') {
      card = { ...safeStyleCard(input.card), revision: revision + 1 };
      if (!saysSomething(card)) throw new Error('Die Stilkarte ist noch leer.');
    }
    db.prepare(`INSERT INTO project_styles (project_id, revision, card_json, workspace_id) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET
      revision = excluded.revision, card_json = excluded.card_json, workspace_id = excluded.workspace_id`).run(projectId, revision + 1, card && JSON.stringify(card), workspaceOf(db, projectId));
    return projectStyle(store, projectId);
  }).immediate();
}

const isOff = ({ db }: Store, cardId: string) => db.prepare('SELECT 1 FROM card_style_off WHERE card_id = ?').get(cardId) !== undefined;

export function cardStyle(store: StudioStore, cardId: string): CardStyleView {
  return { style: projectStyle(store, store.card(cardId).projectId).card, on: !isOff(store, cardId) };
}

export function setCardStyle(store: StudioStore, cardId: string, on: boolean): void {
  if (typeof on !== 'boolean') throw new Error('Ungültige Stilkarte.');
  const { projectId } = store.card(cardId);
  if (on) { store.db.prepare('DELETE FROM card_style_off WHERE card_id = ?').run(cardId); return; }
  if (!isOff(store, cardId) && cardsWithoutStyle(store, projectId).length >= MAX_OFF) throw new Error('Der Stil ist schon für sehr viele Karten aus. Schalte ihn im Design-Tab für das ganze Projekt ab.');
  store.db.prepare('INSERT INTO card_style_off (card_id) VALUES (?) ON CONFLICT DO NOTHING').run(cardId);
}

const cardsWithoutStyle = ({ db }: Store, projectId: string) =>
  db.prepare('SELECT o.card_id FROM card_style_off o JOIN cards c ON c.id = o.card_id WHERE c.project_id = ? ORDER BY o.rowid').pluck().all(projectId) as string[];

export function sharedStyle(store: Store, projectId: string): SharedStyle {
  const { revision, card } = projectStyle(store, projectId);
  return { revision, card, off: cardsWithoutStyle(store, projectId) };
}

/** Empty without a style, and for a card that works without it. */
export function styleContext(store: Store, projectId: string, cardId?: string): string {
  const { card } = projectStyle(store, projectId);
  return card && !(cardId && isOff(store, cardId)) ? styleBrief(card) : '';
}
