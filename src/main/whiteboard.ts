import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type Database from 'better-sqlite3';
import type { Card, WhiteboardEdge, WhiteboardNode, WhiteboardSnapshot, WhiteboardReference, WhiteboardNodeShape, WhiteboardLineStyle, WhiteboardEndMarker } from '../shared/types';
import { WHITEBOARD_MAX_HEIGHT, WHITEBOARD_MAX_WIDTH, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MIN_WIDTH } from '../shared/whiteboard-geometry';
import type { StudioStore } from './store';

type NodeRow = { id: string; project_id: string; title: string; description: string; x: number; y: number; width: number | null; height: number | null; shape: 'card' | 'step' | 'decision'; visual_kind: string | null; reference_kind: 'card' | 'folder' | 'file' | null; card_id: string | null; folder_path: string | null; created_at: string; updated_at: string };
type EdgeRow = { id: string; project_id: string; source_id: string; target_id: string; label: string; line_style: WhiteboardLineStyle; end_marker: WhiteboardEndMarker; created_at: string; updated_at: string; linked_card_id?: string | null };
export const MAX_WHITEBOARD_NODES = 500;
export const MAX_WHITEBOARD_EDGES = 1000;

const node = (row: NodeRow): WhiteboardNode => ({ id: row.id, projectId: row.project_id, title: row.title, description: row.description, x: row.x, y: row.y, width: row.width, height: row.height,
  shape: isShape(row.visual_kind) ? row.visual_kind : row.shape === 'step' || row.shape === 'decision' ? row.shape : 'card',
  reference: row.reference_kind === 'card' && row.card_id ? { kind: 'card', cardId: row.card_id } : (row.reference_kind === 'folder' || row.reference_kind === 'file') && row.folder_path ? { kind: row.reference_kind, path: row.folder_path } : null,
  createdAt: row.created_at, updatedAt: row.updated_at });
const edge = (row: EdgeRow): WhiteboardEdge => ({ id: row.id, projectId: row.project_id, sourceId: row.source_id, targetId: row.target_id, label: row.label,
  lineStyle: row.line_style === 'dashed' ? 'dashed' : 'solid', endMarker: row.end_marker === 'arrow' ? 'arrow' : 'none',
  createdAt: row.created_at, updatedAt: row.updated_at || row.created_at, cardId: row.linked_card_id ?? null });

export function installWhiteboard(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS whiteboard_nodes (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL, description TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL,
      width INTEGER CHECK (width BETWEEN 140 AND 1000), height INTEGER CHECK (height BETWEEN 72 AND 700),
      shape TEXT NOT NULL DEFAULT 'card' CHECK (shape IN ('card', 'step', 'decision')),
      visual_kind TEXT CHECK (visual_kind IN ('card', 'step', 'decision', 'terminator', 'document', 'data', 'note', 'text')),
      content_revision INTEGER NOT NULL DEFAULT 0,
      plan_state TEXT NOT NULL DEFAULT 'accepted' CHECK (plan_state IN ('draft', 'accepted')),
      reference_kind TEXT, card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
      folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS whiteboard_edges (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES whiteboard_nodes(id) ON DELETE CASCADE,
      target_id TEXT NOT NULL REFERENCES whiteboard_nodes(id) ON DELETE CASCADE,
      label TEXT NOT NULL, line_style TEXT NOT NULL DEFAULT 'solid' CHECK (line_style IN ('solid', 'dashed')),
      end_marker TEXT NOT NULL DEFAULT 'none' CHECK (end_marker IN ('none', 'arrow')),
      content_revision INTEGER NOT NULL DEFAULT 0,
      plan_state TEXT NOT NULL DEFAULT 'accepted' CHECK (plan_state IN ('draft', 'accepted')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT '',
      UNIQUE(project_id, source_id, target_id)
    );
    CREATE TABLE IF NOT EXISTS whiteboard_edge_cards (
      edge_id TEXT PRIMARY KEY REFERENCES whiteboard_edges(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL UNIQUE REFERENCES cards(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS whiteboard_nodes_project ON whiteboard_nodes(project_id);
    CREATE INDEX IF NOT EXISTS whiteboard_edges_project ON whiteboard_edges(project_id);
    CREATE TABLE IF NOT EXISTS whiteboard_import_cards (
      card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      node_id TEXT REFERENCES whiteboard_nodes(id) ON DELETE SET NULL,
      source_path TEXT NOT NULL, target_path TEXT NOT NULL, source_line INTEGER NOT NULL,
      specifier TEXT NOT NULL, source_fingerprint TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS whiteboard_import_cards_project ON whiteboard_import_cards(project_id);
  `);
  const columns = db.prepare('PRAGMA table_info(whiteboard_nodes)').all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'shape'))
    db.exec("ALTER TABLE whiteboard_nodes ADD COLUMN shape TEXT NOT NULL DEFAULT 'card' CHECK (shape IN ('card', 'step', 'decision'))");
  if (!columns.some((column) => column.name === 'visual_kind'))
    db.exec("ALTER TABLE whiteboard_nodes ADD COLUMN visual_kind TEXT CHECK (visual_kind IN ('card', 'step', 'decision', 'terminator', 'document', 'data', 'note', 'text'))");
  if (!columns.some((column) => column.name === 'width'))
    db.exec('ALTER TABLE whiteboard_nodes ADD COLUMN width INTEGER CHECK (width BETWEEN 140 AND 1000)');
  if (!columns.some((column) => column.name === 'height'))
    db.exec('ALTER TABLE whiteboard_nodes ADD COLUMN height INTEGER CHECK (height BETWEEN 72 AND 700)');
  if (!columns.some((column) => column.name === 'content_revision'))
    db.exec('ALTER TABLE whiteboard_nodes ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 0');
  if (!columns.some((column) => column.name === 'plan_state'))
    db.exec("ALTER TABLE whiteboard_nodes ADD COLUMN plan_state TEXT NOT NULL DEFAULT 'accepted' CHECK (plan_state IN ('draft', 'accepted'))");
  const edgeColumns = db.prepare('PRAGMA table_info(whiteboard_edges)').all() as Array<{ name: string }>;
  if (!edgeColumns.some((column) => column.name === 'line_style'))
    db.exec("ALTER TABLE whiteboard_edges ADD COLUMN line_style TEXT NOT NULL DEFAULT 'solid' CHECK (line_style IN ('solid', 'dashed'))");
  if (!edgeColumns.some((column) => column.name === 'end_marker'))
    db.exec("ALTER TABLE whiteboard_edges ADD COLUMN end_marker TEXT NOT NULL DEFAULT 'none' CHECK (end_marker IN ('none', 'arrow'))");
  if (!edgeColumns.some((column) => column.name === 'updated_at'))
    db.exec("ALTER TABLE whiteboard_edges ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
  if (!edgeColumns.some((column) => column.name === 'content_revision'))
    db.exec('ALTER TABLE whiteboard_edges ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 0');
  if (!edgeColumns.some((column) => column.name === 'plan_state'))
    db.exec("ALTER TABLE whiteboard_edges ADD COLUMN plan_state TEXT NOT NULL DEFAULT 'accepted' CHECK (plan_state IN ('draft', 'accepted'))");
  db.exec("UPDATE whiteboard_edges SET updated_at = created_at WHERE updated_at = ''");
}

function label(value: unknown, field: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string') throw new Error(`${field} ist ungültig.`);
  const result = value.trim();
  if ((!allowEmpty && !result) || result.length > max || result.includes('\0')) throw new Error(`${field} muss ${allowEmpty ? '0' : '1'} bis ${max} Zeichen enthalten.`);
  return result;
}

function position(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 100_000) throw new Error('Whiteboard-Position ist ungültig.');
  return Math.round(value * 100) / 100;
}

function dimension(value: unknown, min: number, max: number): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw new Error(`Whiteboard-Größe muss eine ganze Zahl zwischen ${min} und ${max} sein.`);
  return value;
}

function isShape(value: unknown): value is WhiteboardNodeShape {
  return value === 'card' || value === 'step' || value === 'decision' || value === 'terminator' || value === 'document' || value === 'data' || value === 'note' || value === 'text';
}

function checkedShape(value: unknown): WhiteboardNodeShape {
  if (isShape(value)) return value;
  throw new Error('Whiteboard-Form ist ungültig.');
}

// Keep the old CHECK-constrained shape column readable by existing installations.
function legacyShape(shape: WhiteboardNodeShape): 'card' | 'step' | 'decision' {
  return shape === 'step' || shape === 'decision' ? shape : 'card';
}

function checkedLineStyle(value: unknown): WhiteboardLineStyle {
  if (value === 'solid' || value === 'dashed') return value;
  throw new Error('Whiteboard-Linienstil ist ungültig.');
}

function checkedEndMarker(value: unknown): WhiteboardEndMarker {
  if (value === 'none' || value === 'arrow') return value;
  throw new Error('Whiteboard-Pfeilende ist ungültig.');
}

function checkedReference(store: StudioStore, projectId: string, reference: WhiteboardReference | null): WhiteboardReference | null {
  if (reference === null) return null;
  if (!reference || typeof reference !== 'object') throw new Error('Whiteboard-Verknüpfung ist ungültig.');
  if (reference.kind === 'card') {
    if (typeof reference.cardId !== 'string' || store.card(reference.cardId).projectId !== projectId) throw new Error('Karte gehört nicht zu diesem Projekt.');
    return { kind: 'card', cardId: reference.cardId };
  }
  if (reference.kind === 'folder' || reference.kind === 'file') {
    const input = label(reference.path, 'Projektpfad', 300);
    if (isAbsolute(input)) throw new Error('Projektpfad muss relativ zum Projekt sein.');
    const root = realpathSync(store.project(projectId).path);
    const candidate = resolve(root, input);
    const target = realpathSync(candidate);
    const within = relative(root, target);
    if (within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) throw new Error('Projektpfad liegt außerhalb des Projekts.');
    if (reference.kind === 'folder' && !statSync(target).isDirectory()) throw new Error('Projektpfad ist kein Ordner.');
    if (reference.kind === 'file' && (!lstatSync(candidate).isFile() || !statSync(target).isFile())) throw new Error('Projektpfad ist keine reguläre Datei.');
    return { kind: reference.kind, path: within || '.' };
  }
  throw new Error('Whiteboard-Verknüpfung ist ungültig.');
}

function requiredNode(store: StudioStore, id: string): WhiteboardNode {
  const row = store.db.prepare('SELECT * FROM whiteboard_nodes WHERE id = ?').get(id) as NodeRow | undefined;
  if (!row) throw new Error('Whiteboard-Box nicht gefunden.');
  return node(row);
}

export function whiteboardSnapshot(store: StudioStore, projectId: string): WhiteboardSnapshot {
  store.project(projectId);
  const nodes = store.db.prepare(`SELECT * FROM whiteboard_nodes WHERE project_id = ? ORDER BY created_at, id LIMIT ${MAX_WHITEBOARD_NODES + 1}`).all(projectId) as NodeRow[];
  const edges = store.db.prepare(`SELECT e.*, link.card_id AS linked_card_id FROM whiteboard_edges e
    LEFT JOIN whiteboard_edge_cards link ON link.edge_id = e.id
    WHERE e.project_id = ? ORDER BY e.created_at, e.id LIMIT ${MAX_WHITEBOARD_EDGES + 1}`).all(projectId) as EdgeRow[];
  if (nodes.length > MAX_WHITEBOARD_NODES || edges.length > MAX_WHITEBOARD_EDGES) throw new Error('Whiteboard ist größer als das aktuelle Anzeige-Limit. Bitte Datenbestand prüfen.');
  return { nodes: nodes.map(node), edges: edges.map(edge) };
}

export function createWhiteboardNode(store: StudioStore, input: { projectId: string; title: string; description?: string; x: number; y: number; width?: number | null; height?: number | null; shape?: WhiteboardNodeShape; reference?: WhiteboardReference | null; planState?: 'draft' | 'accepted' }): WhiteboardNode {
  store.project(input.projectId);
  const title = label(input.title, 'Titel', 120);
  const description = label(input.description ?? '', 'Beschreibung', 2000, true);
  const reference = checkedReference(store, input.projectId, input.reference ?? null);
  const count = store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_nodes WHERE project_id = ?').get(input.projectId) as { count: number };
  if (count.count >= MAX_WHITEBOARD_NODES) throw new Error(`Maximal ${MAX_WHITEBOARD_NODES} Whiteboard-Boxen pro Projekt.`);
  const id = randomUUID();
  const stamp = new Date().toISOString();
  const shape = checkedShape(input.shape ?? 'card');
  store.db.prepare('INSERT INTO whiteboard_nodes (id, project_id, title, description, x, y, width, height, shape, visual_kind, plan_state, reference_kind, card_id, folder_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, input.projectId, title, description, position(input.x), position(input.y), dimension(input.width ?? null, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH), dimension(input.height ?? null, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT), legacyShape(shape), shape, input.planState ?? 'accepted', reference?.kind ?? null, reference?.kind === 'card' ? reference.cardId : null, reference?.kind === 'folder' || reference?.kind === 'file' ? reference.path : null, stamp, stamp);
  return requiredNode(store, id);
}

export function updateWhiteboardNode(store: StudioStore, input: { projectId: string; id: string; title?: string; description?: string; x?: number; y?: number; width?: number | null; height?: number | null; shape?: WhiteboardNodeShape; reference?: WhiteboardReference | null; expectedUpdatedAt?: string }): WhiteboardNode {
  const existing = requiredNode(store, input.id);
  if (existing.projectId !== input.projectId) throw new Error('Whiteboard-Box gehört nicht zu diesem Projekt.');
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updatedAt) throw new Error('Whiteboard-Box wurde seit dem Entwurf geändert. Neu laden und erneut prüfen.');
  const reference = input.reference === undefined ? existing.reference : checkedReference(store, existing.projectId, input.reference);
  const shape = checkedShape(input.shape ?? existing.shape);
  store.db.prepare('UPDATE whiteboard_nodes SET title = ?, description = ?, x = ?, y = ?, width = ?, height = ?, shape = ?, visual_kind = ?, reference_kind = ?, card_id = ?, folder_path = ?, updated_at = ?, content_revision = content_revision + 1 WHERE id = ?')
    .run(input.title === undefined ? existing.title : label(input.title, 'Titel', 120),
      input.description === undefined ? existing.description : label(input.description, 'Beschreibung', 2000, true),
      input.x === undefined ? existing.x : position(input.x), input.y === undefined ? existing.y : position(input.y),
      input.width === undefined ? existing.width : dimension(input.width, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH),
      input.height === undefined ? existing.height : dimension(input.height, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT), legacyShape(shape), shape,
      reference?.kind ?? null, reference?.kind === 'card' ? reference.cardId : null, reference?.kind === 'folder' || reference?.kind === 'file' ? reference.path : null,
      new Date(Math.max(Date.now(), Date.parse(existing.updatedAt) + 1)).toISOString(), input.id);
  return requiredNode(store, input.id);
}

export function deleteWhiteboardNode(store: StudioStore, input: { projectId: string; id: string }): void {
  if (requiredNode(store, input.id).projectId !== input.projectId) throw new Error('Whiteboard-Box gehört nicht zu diesem Projekt.');
  store.db.prepare('DELETE FROM whiteboard_nodes WHERE id = ? AND project_id = ?').run(input.id, input.projectId);
}

export function createWhiteboardEdge(store: StudioStore, input: { projectId: string; sourceId: string; targetId: string; label?: string; lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker; expectedSourceUpdatedAt?: string; expectedTargetUpdatedAt?: string; planState?: 'draft' | 'accepted' }): WhiteboardEdge {
  store.project(input.projectId);
  if (input.sourceId === input.targetId) throw new Error('Eine Box kann nicht mit sich selbst verbunden werden.');
  const source = requiredNode(store, input.sourceId);
  const target = requiredNode(store, input.targetId);
  if (source.projectId !== input.projectId || target.projectId !== input.projectId) throw new Error('Verbindung überschreitet die Projektgrenze.');
  if ((input.planState ?? 'accepted') === 'accepted') {
    const accepted = store.db.prepare("SELECT COUNT(*) AS count FROM whiteboard_nodes WHERE project_id = ? AND id IN (?, ?) AND plan_state = 'accepted'")
      .get(input.projectId, input.sourceId, input.targetId) as { count: number };
    if (accepted.count !== 2) throw new Error('An accepted connection requires accepted Whiteboard boxes.');
  }
  if (input.expectedSourceUpdatedAt !== undefined && input.expectedSourceUpdatedAt !== source.updatedAt
    || input.expectedTargetUpdatedAt !== undefined && input.expectedTargetUpdatedAt !== target.updatedAt)
    throw new Error('Eine Box wurde seit dem Verbindungsentwurf geändert. Neu laden und erneut prüfen.');
  const count = store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_edges WHERE project_id = ?').get(input.projectId) as { count: number };
  if (count.count >= MAX_WHITEBOARD_EDGES) throw new Error(`Maximal ${MAX_WHITEBOARD_EDGES} Whiteboard-Verbindungen pro Projekt.`);
  const id = randomUUID();
  try {
    const stamp = new Date().toISOString();
    store.db.prepare('INSERT INTO whiteboard_edges (id, project_id, source_id, target_id, label, line_style, end_marker, plan_state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.projectId, input.sourceId, input.targetId, label(input.label ?? '', 'Verbindungsname', 120, true),
        checkedLineStyle(input.lineStyle ?? 'solid'), checkedEndMarker(input.endMarker ?? 'none'), input.planState ?? 'accepted', stamp, stamp);
  } catch (error) {
    if ((error as Error).message.includes('UNIQUE constraint')) throw new Error('Diese Verbindung existiert bereits.');
    throw error;
  }
  return edge(store.db.prepare('SELECT * FROM whiteboard_edges WHERE id = ?').get(id) as EdgeRow);
}

export function updateWhiteboardEdge(store: StudioStore, input: { projectId: string; id: string; label?: string; lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker; expectedUpdatedAt?: string }): WhiteboardEdge {
  const existing = store.db.prepare('SELECT * FROM whiteboard_edges WHERE id = ? AND project_id = ?').get(input.id, input.projectId) as EdgeRow | undefined;
  if (!existing) throw new Error('Whiteboard-Verbindung nicht gefunden.');
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updated_at)
    throw new Error('Whiteboard-Verbindung wurde seit dem Entwurf geändert. Neu laden und erneut prüfen.');
  const updatedAt = new Date(Math.max(Date.now(), Date.parse(existing.updated_at) + 1)).toISOString();
  store.db.prepare('UPDATE whiteboard_edges SET label = ?, line_style = ?, end_marker = ?, updated_at = ?, content_revision = content_revision + 1 WHERE id = ? AND project_id = ?')
    .run(input.label === undefined ? existing.label : label(input.label, 'Verbindungsname', 120, true),
      input.lineStyle === undefined ? existing.line_style : checkedLineStyle(input.lineStyle),
      input.endMarker === undefined ? existing.end_marker : checkedEndMarker(input.endMarker), updatedAt, input.id, input.projectId);
  return edge(store.db.prepare('SELECT * FROM whiteboard_edges WHERE id = ?').get(input.id) as EdgeRow);
}

export function deleteWhiteboardEdge(store: StudioStore, input: { projectId: string; id: string }): void {
  const result = store.db.prepare('DELETE FROM whiteboard_edges WHERE id = ? AND project_id = ?').run(input.id, input.projectId);
  if (!result.changes) throw new Error('Whiteboard-Verbindung nicht gefunden.');
}

function referenceLine(node: WhiteboardNode): string {
  const title = node.title.replace(/\s+/g, ' ').trim();
  if (node.reference?.kind === 'card') return `${title} (Karte ${node.reference.cardId})`;
  if (node.reference?.kind === 'folder') return `${title} (Ordner ${node.reference.path})`;
  if (node.reference?.kind === 'file') return `${title} (Datei ${node.reference.path})`;
  return title;
}

/** One deliberate card per existing connection. The local relation survives restarts; the card keeps readable origin text if the edge is later removed. */
export function createCardFromWhiteboardEdge(store: StudioStore, input: { projectId: string; edgeId: string; columnId: string; title: string; description: string }): Card {
  return store.db.transaction(() => {
    store.project(input.projectId);
    const row = store.db.prepare('SELECT * FROM whiteboard_edges WHERE id = ? AND project_id = ?').get(input.edgeId, input.projectId) as EdgeRow | undefined;
    if (!row) throw new Error('Whiteboard-Verbindung nicht gefunden oder gehört zu einem anderen Projekt.');
    const accepted = store.db.prepare("SELECT COUNT(*) AS count FROM whiteboard_nodes WHERE project_id = ? AND id IN (?, ?) AND plan_state = 'accepted'")
      .get(input.projectId, row.source_id, row.target_id) as { count: number };
    const edgeState = store.db.prepare('SELECT plan_state FROM whiteboard_edges WHERE id = ?')
      .get(row.id) as { plan_state: string };
    if (edgeState.plan_state !== 'accepted' || accepted.count !== 2)
      throw new Error('Draft Whiteboard connections require plan acceptance before creating a task.');
    const existing = store.db.prepare('SELECT card_id FROM whiteboard_edge_cards WHERE edge_id = ?').get(row.id) as { card_id: string } | undefined;
    if (existing) return store.card(existing.card_id);
    const column = store.column(input.columnId);
    if (column.projectId !== input.projectId) throw new Error('Zielspalte gehört nicht zu diesem Projekt.');
    if (store.projectQueue(input.projectId).state === 'running') throw new Error('Warteschlange vor dem Anlegen einer Whiteboard-Karte pausieren.');
    const source = requiredNode(store, row.source_id);
    const target = requiredNode(store, row.target_id);
    if (source.projectId !== input.projectId || target.projectId !== input.projectId) throw new Error('Whiteboard-Verbindung überschreitet die Projektgrenze.');
    const relation = row.label ? ` · ${row.label.replace(/\s+/g, ' ').trim()}` : '';
    const origin = `Whiteboard-Bezug: ${referenceLine(source)} → ${referenceLine(target)}${relation}`;
    if (typeof input.description !== 'string') throw new Error('Auftrag muss Text sein.');
    const body = input.description.trim();
    const card = store.createCard({ projectId: input.projectId, columnId: column.id, title: input.title, description: body ? `${body}\n\n${origin}` : origin });
    store.db.prepare('INSERT INTO whiteboard_edge_cards (edge_id, card_id, created_at) VALUES (?, ?, ?)').run(row.id, card.id, new Date().toISOString());
    return card;
  })();
}
