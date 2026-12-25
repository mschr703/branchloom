import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type Database from 'better-sqlite3';
import type { Card, WhiteboardCardNodeLinks, WhiteboardEdge, WhiteboardEdgeDependencyPreview, WhiteboardNode, WhiteboardSection, WhiteboardSnapshot, WhiteboardReference, WhiteboardNodeShape, WhiteboardLineStyle, WhiteboardEndMarker, WhiteboardChecklistItem, WhiteboardTaskPromotionInput, WhiteboardTaskPromotionPreview } from '../shared/types';
import { isWhiteboardSelectionTask } from '../shared/whiteboard-selection-task';
import {
  WHITEBOARD_COLUMN_GAP, WHITEBOARD_COLUMN_MIN_HEIGHT, WHITEBOARD_COLUMN_PADDING, WHITEBOARD_COLUMN_TOP,
  WHITEBOARD_COLUMN_WIDTH, WHITEBOARD_MAX_HEIGHT, WHITEBOARD_MAX_POSITION, WHITEBOARD_MAX_WIDTH,
  WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MIN_WIDTH, WHITEBOARD_SECTION_MAX_HEIGHT, savedWhiteboardPosition, whiteboardColumnNodeSize,
} from '../shared/whiteboard-geometry';
import type { StudioStore } from './store';
import { cardRunGate, validateCardRunDependencyAddition } from './parallel-runs';
import { linkSynthesisSourcesToCard, reviewedSynthesisSources } from './ideas';
import { MAX_WHITEBOARD_NODES } from '../shared/whiteboard-board-map';
import { whiteboardInside } from '../shared/whiteboard-levels';
import { acrossLevels, checkedBoardId, checkSubBoardPlace, installWhiteboardLevel, refuseTeamProject } from './whiteboard-levels';
import { whiteboardFreeLines } from './whiteboard-lines';

type NodeRow = { id: string; project_id: string; title: string; description: string; x: number; y: number; width: number | null; height: number | null; shape: 'card' | 'step' | 'decision'; visual_kind: string | null; plan_state: 'draft' | 'accepted'; reference_kind: 'card' | 'idea' | 'folder' | 'file' | null; card_id: string | null; idea_id: string | null; folder_path: string | null; material_url: string | null; content_kind: 'plain' | 'checklist' | 'image'; checklist_json: string; section_id: string | null; board_id: string | null; is_board: 0 | 1; created_at: string; updated_at: string; linked_title?: string | null; linked_column_id?: string | null; linked_column_name?: string | null; linked_archived_at?: string | null };
type SectionRow = { id: string; project_id: string; title: string; x: number; y: number; width: number; height: number; layout: 'column' | null; shared: number; board_id: string | null; created_at: string; updated_at: string };
type EdgeRow = { id: string; project_id: string; source_id: string; target_id: string; label: string; line_style: WhiteboardLineStyle; end_marker: WhiteboardEndMarker; plan_state: 'draft' | 'accepted'; created_at: string; updated_at: string; linked_card_id?: string | null; dependency_child_id?: string | null; dependency_prerequisite_id?: string | null };
export { MAX_WHITEBOARD_NODES };
export const MAX_WHITEBOARD_EDGES = 1000;
export const MAX_WHITEBOARD_SECTIONS = 100;

const node = (row: NodeRow): WhiteboardNode => {
  const checklist = parseChecklistItems(row.checklist_json);
  return { id: row.id, projectId: row.project_id, title: row.reference_kind === 'card' && row.linked_title ? row.linked_title : row.title, description: row.description, x: row.x, y: row.y, width: row.width, height: row.height,
  shape: isShape(row.visual_kind) ? row.visual_kind : row.shape === 'step' || row.shape === 'decision' ? row.shape : 'card',
  reference: row.reference_kind === 'card' && row.card_id ? { kind: 'card', cardId: row.card_id } : row.reference_kind === 'idea' && row.idea_id ? { kind: 'idea', ideaId: row.idea_id } : (row.reference_kind === 'folder' || row.reference_kind === 'file') && row.folder_path ? { kind: row.reference_kind, path: row.folder_path } : null,
  sourceIdeaId: row.idea_id ?? null, materialUrl: row.material_url ?? null,
  linkedTask: row.reference_kind === 'card' && row.card_id && row.linked_column_id && row.linked_column_name
    ? { cardId: row.card_id, columnId: row.linked_column_id, columnName: row.linked_column_name, archived: Boolean(row.linked_archived_at) } : null,
  contentKind: row.content_kind === 'checklist' ? 'checklist' : row.content_kind === 'image' ? 'image' : 'plain', checklistItems: checklist.items, checklistError: checklist.error,
  planState: row.plan_state === 'draft' ? 'draft' : 'accepted', sectionId: row.section_id ?? null,
  ...(row.board_id && { boardId: row.board_id }), ...(row.is_board && { subBoard: true as const }),
  createdAt: row.created_at, updatedAt: row.updated_at };
};

function preserveDraftNoteOnCardLink(noteTitle: string, cardTitle: string, description: string): string {
  if (noteTitle === cardTitle) return description;
  return label([noteTitle, description].filter(Boolean).join('\n\n'), 'Beschreibung', 2000, true);
}
// Existing local columns stay free when shared. Only explicit team columns adopt live stacking.
const SECTION_SELECT = `SELECT s.*, (s.team_column = 0 AND EXISTS (SELECT 1 FROM team_projects t WHERE t.project_id = s.project_id)) AS shared
  FROM whiteboard_sections s`;
const section = (row: SectionRow): WhiteboardSection => ({ id: row.id, projectId: row.project_id, title: row.title,
  ...(!row.shared && row.layout === 'column' ? { layout: row.layout } : {}), ...(row.board_id && { boardId: row.board_id }),
  x: row.x, y: row.y, width: row.width, height: row.height, createdAt: row.created_at, updatedAt: row.updated_at });
const edge = (row: EdgeRow): WhiteboardEdge => ({ id: row.id, projectId: row.project_id, sourceId: row.source_id, targetId: row.target_id, label: row.label,
  lineStyle: row.line_style === 'dashed' ? 'dashed' : 'solid', endMarker: row.end_marker === 'arrow' ? 'arrow' : 'none',
  planState: row.plan_state === 'draft' ? 'draft' : 'accepted',
  createdAt: row.created_at, updatedAt: row.updated_at || row.created_at, cardId: row.linked_card_id ?? null,
  runDependency: row.dependency_child_id && row.dependency_prerequisite_id
    ? { childCardId: row.dependency_child_id, prerequisiteCardId: row.dependency_prerequisite_id } : null });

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
      idea_id TEXT REFERENCES ideas(id) ON DELETE SET NULL,
      folder_path TEXT, material_url TEXT,
      content_kind TEXT NOT NULL DEFAULT 'plain',
      checklist_json TEXT NOT NULL DEFAULT '[]',
      section_id TEXT REFERENCES whiteboard_sections(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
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
    CREATE TABLE IF NOT EXISTS whiteboard_edge_dependencies (
      edge_id TEXT PRIMARY KEY REFERENCES whiteboard_edges(id) ON DELETE CASCADE,
      child_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      prerequisite_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      UNIQUE(child_card_id, prerequisite_card_id),
      CHECK(child_card_id <> prerequisite_card_id)
    );
    CREATE INDEX IF NOT EXISTS whiteboard_nodes_project ON whiteboard_nodes(project_id);
    CREATE TABLE IF NOT EXISTS whiteboard_sections (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
      layout TEXT CHECK (layout = 'column'),
      team_column INTEGER NOT NULL DEFAULT 0 CHECK (team_column IN (0, 1)),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS whiteboard_sections_project ON whiteboard_sections(project_id);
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
  const sectionColumns = db.prepare('PRAGMA table_info(whiteboard_sections)').all() as Array<{ name: string }>;
  if (!sectionColumns.some((column) => column.name === 'layout'))
    db.exec("ALTER TABLE whiteboard_sections ADD COLUMN layout TEXT CHECK (layout = 'column')");
  if (!sectionColumns.some((column) => column.name === 'team_column'))
    db.exec('ALTER TABLE whiteboard_sections ADD COLUMN team_column INTEGER NOT NULL DEFAULT 0 CHECK (team_column IN (0, 1))');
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
  if (!columns.some((column) => column.name === 'idea_id'))
    db.exec('ALTER TABLE whiteboard_nodes ADD COLUMN idea_id TEXT REFERENCES ideas(id) ON DELETE SET NULL');
  if (!columns.some((column) => column.name === 'material_url'))
    db.exec('ALTER TABLE whiteboard_nodes ADD COLUMN material_url TEXT');
  if (!columns.some((column) => column.name === 'content_kind'))
    db.exec("ALTER TABLE whiteboard_nodes ADD COLUMN content_kind TEXT NOT NULL DEFAULT 'plain'");
  if (!columns.some((column) => column.name === 'checklist_json'))
    db.exec("ALTER TABLE whiteboard_nodes ADD COLUMN checklist_json TEXT NOT NULL DEFAULT '[]'");
  if (!columns.some((column) => column.name === 'section_id'))
    db.exec('ALTER TABLE whiteboard_nodes ADD COLUMN section_id TEXT REFERENCES whiteboard_sections(id) ON DELETE SET NULL');
  installWhiteboardLevel(db, 'whiteboard_nodes');
  installWhiteboardLevel(db, 'whiteboard_sections');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS whiteboard_idea_origin ON whiteboard_nodes(project_id, idea_id) WHERE idea_id IS NOT NULL');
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
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > WHITEBOARD_MAX_POSITION) throw new Error('Whiteboard-Position ist ungültig.');
  return savedWhiteboardPosition(value);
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

function checkedMaterialUrl(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Material URL must be a valid HTTP or HTTPS address up to 2048 characters.');
  const trimmed = value.trim();
  if (!trimmed) return null;
  let url: URL;
  try { url = new URL(trimmed); } catch { throw new Error('Material URL must be an absolute HTTP or HTTPS address.'); }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password)
    throw new Error('Material URL must be an HTTP or HTTPS address without embedded credentials.');
  return url.toString();
}

function checkedPlanState(value: unknown): 'draft' | 'accepted' {
  if (value === 'draft' || value === 'accepted') return value;
  throw new Error('Whiteboard plan state is invalid.');
}

function checkedContentKind(value: unknown): 'plain' | 'checklist' | 'image' {
  if (value === 'plain' || value === 'checklist' || value === 'image') return value;
  throw new Error('Whiteboard content type is invalid.');
}

function checkedChecklistItems(value: unknown): WhiteboardChecklistItem[] {
  if (!Array.isArray(value) || value.length > 50) throw new Error('A Whiteboard checklist can contain at most 50 items.');
  const ids = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('Whiteboard checklist item is invalid.');
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(candidate.id) || ids.has(candidate.id))
      throw new Error('Whiteboard checklist item ID is invalid or duplicated.');
    ids.add(candidate.id);
    if (typeof candidate.text !== 'string' || !candidate.text.trim() || candidate.text.length > 160 || candidate.text.includes('\0'))
      throw new Error('Whiteboard checklist item text must contain 1 to 160 characters.');
    if (typeof candidate.done !== 'boolean') throw new Error('Whiteboard checklist completion must be true or false.');
    return { id: candidate.id, text: candidate.text.trim(), done: candidate.done };
  });
}

function parseChecklistItems(raw: string): { items: WhiteboardChecklistItem[]; error: boolean } {
  try { return { items: checkedChecklistItems(JSON.parse(raw)), error: false }; }
  catch { return { items: [], error: true }; }
}

/** Render accepted checklist intent as bounded context; never treat completion ticks as execution evidence. */
export function whiteboardNodePlanningText(node: WhiteboardNode, maxChars: number): string {
  const items = node.contentKind === 'checklist'
    ? node.checklistError ? '[Checklist unavailable: saved data is invalid]'
      : (node.checklistItems ?? []).map((item) => `${item.done ? '[x]' : '[ ]'} ${item.text}`).join('; ')
    : '';
  return [node.description, items].filter(Boolean).join(' | ').slice(0, maxChars);
}

function sectionDimension(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw new Error(`Whiteboard section size must be an integer from ${min} to ${max}.`);
  return value;
}

function checkedSectionId(store: StudioStore, projectId: string, value: unknown, boardId: string | null): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new Error('Whiteboard section is invalid.');
  const row = store.db.prepare('SELECT project_id, board_id FROM whiteboard_sections WHERE id = ?').get(value) as { project_id: string; board_id: string | null } | undefined;
  if (!row || row.project_id !== projectId) throw new Error('Whiteboard section does not belong to this project.');
  if (row.board_id !== boardId) throw acrossLevels();
  return value;
}

function checkedReference(store: StudioStore, projectId: string, reference: WhiteboardReference | null): WhiteboardReference | null {
  if (reference === null) return null;
  if (!reference || typeof reference !== 'object') throw new Error('Whiteboard-Verknüpfung ist ungültig.');
  if (reference.kind === 'card') {
    if (typeof reference.cardId !== 'string' || store.card(reference.cardId).projectId !== projectId) throw new Error('Karte gehört nicht zu diesem Projekt.');
    return { kind: 'card', cardId: reference.cardId };
  }
  if (reference.kind === 'idea') {
    const linkedIdea = typeof reference.ideaId === 'string'
      ? store.db.prepare('SELECT project_id FROM ideas WHERE id = ?').get(reference.ideaId) as { project_id: string } | undefined
      : undefined;
    if (!linkedIdea || linkedIdea.project_id !== projectId) throw new Error('Idea does not belong to this project.');
    return { kind: 'idea', ideaId: reference.ideaId };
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
  const row = store.db.prepare(`${NODE_WITH_CARD} WHERE n.id = ?`).get(id) as NodeRow | undefined;
  if (!row) throw new Error('Whiteboard-Box nicht gefunden.');
  return node(row);
}

const NODE_WITH_CARD = `SELECT n.*, c.title AS linked_title, c.column_id AS linked_column_id,
  col.name AS linked_column_name, c.archived_at AS linked_archived_at
  FROM whiteboard_nodes n LEFT JOIN cards c ON c.id = n.card_id AND c.project_id = n.project_id
  LEFT JOIN columns col ON col.id = c.column_id AND col.project_id = n.project_id`;

export function whiteboardSnapshot(store: StudioStore, projectId: string): WhiteboardSnapshot {
  store.project(projectId);
  const nodes = store.db.prepare(`${NODE_WITH_CARD} WHERE n.project_id = ? ORDER BY n.created_at, n.id LIMIT ${MAX_WHITEBOARD_NODES + 1}`).all(projectId) as NodeRow[];
  const sections = store.db.prepare(`${SECTION_SELECT} WHERE project_id = ? ORDER BY created_at, id LIMIT ${MAX_WHITEBOARD_SECTIONS + 1}`).all(projectId) as SectionRow[];
  const edges = store.db.prepare(`SELECT e.*, link.card_id AS linked_card_id,
      dependency.child_card_id AS dependency_child_id, dependency.prerequisite_card_id AS dependency_prerequisite_id
    FROM whiteboard_edges e
    LEFT JOIN whiteboard_edge_cards link ON link.edge_id = e.id
    LEFT JOIN whiteboard_edge_dependencies dependency ON dependency.edge_id = e.id
    WHERE e.project_id = ? ORDER BY e.created_at, e.id LIMIT ${MAX_WHITEBOARD_EDGES + 1}`).all(projectId) as EdgeRow[];
  if (nodes.length > MAX_WHITEBOARD_NODES || edges.length > MAX_WHITEBOARD_EDGES || sections.length > MAX_WHITEBOARD_SECTIONS) throw new Error('Whiteboard ist größer als das aktuelle Anzeige-Limit. Bitte Datenbestand prüfen.');
  return { nodes: nodes.map(node), edges: edges.map(edge), sections: sections.map(section) };
}

/** A bounded reverse lookup for the card drawer; no canvas content or image data crosses IPC. */
export function whiteboardCardNodeLinks(store: StudioStore, cardId: string): WhiteboardCardNodeLinks {
  const card = store.card(cardId);
  const where = "project_id = ? AND reference_kind = 'card' AND card_id = ?";
  const total = (store.db.prepare(`SELECT COUNT(*) AS total FROM whiteboard_nodes WHERE ${where}`)
    .get(card.projectId, cardId) as { total: number }).total;
  const nodes = store.db.prepare(`SELECT id, plan_state FROM whiteboard_nodes WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT 8`)
    .all(card.projectId, cardId) as Array<{ id: string; plan_state: 'draft' | 'accepted' }>;
  return { nodes: nodes.map((item) => ({ id: item.id, planState: item.plan_state })), total };
}

function requiredSection(store: StudioStore, projectId: string, id: string): WhiteboardSection {
  const row = store.db.prepare(`${SECTION_SELECT} WHERE id = ? AND project_id = ?`).get(id, projectId) as SectionRow | undefined;
  if (!row) throw new Error('Whiteboard section was not found in this project.');
  return section(row);
}

type ColumnMember = Pick<WhiteboardNode, 'id' | 'x' | 'y' | 'width' | 'height' | 'contentKind' | 'updatedAt'>;
export type ColumnWrite = { beforeMove: (id: string) => void; append?: boolean };

/** Call inside the membership write transaction. The saved y coordinates are also the stack order. */
export function arrangeWhiteboardColumn(store: StudioStore, projectId: string, sectionId: string | null | undefined,
  placement?: { id: string; y?: number }, write?: ColumnWrite): void {
  if (!sectionId) return;
  const column = requiredSection(store, projectId, sectionId);
  if (column.layout !== 'column') return;
  const rows = store.db.prepare(`SELECT id, x, y, width, height, content_kind AS contentKind, updated_at AS updatedAt
    FROM whiteboard_nodes WHERE project_id = ? AND section_id = ? ORDER BY y, id`)
    .all(projectId, sectionId) as ColumnMember[];
  const members = rows.map(row => ({ ...row, ...whiteboardColumnNodeSize(row) }));
  if (placement) {
    const index = members.findIndex(item => item.id === placement.id);
    const item = members[index];
    if (!item) throw new Error('Whiteboard-Spaltenzuordnung wurde geändert.');
    members.splice(index, 1);
    // Dropping on an existing top edge inserts before it. Assignment without a drop appends.
    const dropY = placement.y ?? Infinity;
    const before = members.findIndex(other => other.y >= dropY);
    members.splice(before < 0 ? members.length : before, 0, item);
  }
  const width = Math.max(WHITEBOARD_COLUMN_WIDTH, ...members.map(item => item.width + 2 * WHITEBOARD_COLUMN_PADDING));
  const height = Math.max(WHITEBOARD_COLUMN_MIN_HEIGHT, WHITEBOARD_COLUMN_TOP + WHITEBOARD_COLUMN_PADDING
    + members.reduce((total, item, index) => total + item.height + (index ? WHITEBOARD_COLUMN_GAP : 0), 0));
  if (height > WHITEBOARD_SECTION_MAX_HEIGHT)
    throw new Error('Die Whiteboard-Spalte ist voll. Verkleinere ein Element oder nutze eine weitere Spalte.');

  const move = store.db.prepare(`UPDATE whiteboard_nodes SET x = ?, y = ?, updated_at = ?, content_revision = content_revision + ?
    WHERE id = ? AND project_id = ? AND section_id = ?`);
  let offset = WHITEBOARD_COLUMN_TOP;
  for (const item of members) {
    const x = position(column.x + (width - item.width) / 2);
    const y = position(column.y + offset);
    offset += item.height + WHITEBOARD_COLUMN_GAP;
    if (x === item.x && y === item.y) continue;
    // The directly edited item already received its version in the same transaction.
    const edited = placement?.id === item.id;
    if (!edited) write?.beforeMove(item.id);
    const stamp = edited ? item.updatedAt : new Date(Math.max(Date.now(), Date.parse(item.updatedAt) + 1)).toISOString();
    move.run(x, y, stamp, edited ? 0 : 1, item.id, projectId, sectionId);
  }
  const stamp = new Date(Math.max(Date.now(), Date.parse(column.updatedAt) + 1)).toISOString();
  store.db.prepare('UPDATE whiteboard_sections SET width = ?, height = ?, updated_at = ? WHERE id = ? AND project_id = ?')
    .run(width, height, stamp, sectionId, projectId);
}

function checkColumnSize(input: { width?: number; height?: number }, width: number, height: number): void {
  if ((input.width !== undefined && input.width !== width) || (input.height !== undefined && input.height !== height))
    throw new Error('Die Größe der Whiteboard-Spalte ergibt sich aus ihrem Inhalt.');
}

export function createWhiteboardSection(store: StudioStore, input: { projectId: string; title: string; x: number; y: number; width?: number; height?: number; layout?: 'column'; boardId?: string | null },
  origin: 'local' | 'team' = 'local', id: string = randomUUID()): WhiteboardSection {
  store.project(input.projectId);
  if (input.layout !== undefined && input.layout !== 'column') throw new Error('Invalid Whiteboard section layout.');
  const column = input.layout === 'column';
  if (column) {
    if (origin === 'local' && store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(input.projectId))
      throw new Error('Diese Aktion ist nur in lokalen Projekten verfügbar. Erstelle Team-Spalten im gemeinsamen Whiteboard.');
    checkColumnSize(input, WHITEBOARD_COLUMN_WIDTH, WHITEBOARD_COLUMN_MIN_HEIGHT);
  }
  const count = store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_sections WHERE project_id = ?').get(input.projectId) as { count: number };
  if (count.count >= MAX_WHITEBOARD_SECTIONS) throw new Error(`At most ${MAX_WHITEBOARD_SECTIONS} Whiteboard sections per project.`);
  const stamp = new Date().toISOString();
  store.db.prepare('INSERT INTO whiteboard_sections (id, project_id, title, x, y, width, height, layout, team_column, board_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, input.projectId, label(input.title, 'Section title', 120), position(input.x), position(input.y),
      column ? WHITEBOARD_COLUMN_WIDTH : sectionDimension(input.width ?? 340, 260, 1400),
      column ? WHITEBOARD_COLUMN_MIN_HEIGHT : sectionDimension(input.height ?? 400, 180, WHITEBOARD_SECTION_MAX_HEIGHT),
      input.layout ?? null, column && origin === 'team' ? 1 : 0, checkedBoardId(store, input.projectId, input.boardId), stamp, stamp);
  return requiredSection(store, input.projectId, id);
}

export function updateWhiteboardSection(store: StudioStore, input: { projectId: string; id: string; title?: string; x?: number; y?: number; width?: number; height?: number; expectedUpdatedAt?: string },
  write?: ColumnWrite): WhiteboardSection {
  return store.db.transaction(() => {
    const saved = requiredSection(store, input.projectId, input.id);
    if (input.expectedUpdatedAt !== undefined && saved.updatedAt !== input.expectedUpdatedAt)
      throw new Error('Whiteboard section changed since editing. Reload and try again.');
    if (saved.layout === 'column') checkColumnSize(input, saved.width, saved.height);
    const x = input.x === undefined ? saved.x : position(input.x);
    const y = input.y === undefined ? saved.y : position(input.y);
    const dx = x - saved.x;
    const dy = y - saved.y;
    const members = dx || dy ? store.db.prepare('SELECT id, x, y, updated_at FROM whiteboard_nodes WHERE project_id = ? AND section_id = ?')
      .all(input.projectId, input.id) as Array<{ id: string; x: number; y: number; updated_at: string }> : [];
    // Validate every move before writing; one out-of-bounds node leaves the whole section untouched.
    const moved = members.map((item) => ({ ...item, x: position(item.x + dx), y: position(item.y + dy) }));
    const stamp = new Date(Math.max(Date.now(), Date.parse(saved.updatedAt) + 1)).toISOString();
    store.db.prepare('UPDATE whiteboard_sections SET title = ?, x = ?, y = ?, width = ?, height = ?, updated_at = ? WHERE id = ? AND project_id = ?')
      .run(input.title === undefined ? saved.title : label(input.title, 'Section title', 120), x, y,
        input.width === undefined ? saved.width : sectionDimension(input.width, 260, 1400),
        input.height === undefined ? saved.height : sectionDimension(input.height, 180, WHITEBOARD_SECTION_MAX_HEIGHT), stamp, input.id, input.projectId);
    const updateNode = store.db.prepare('UPDATE whiteboard_nodes SET x = ?, y = ?, updated_at = ?, content_revision = content_revision + 1 WHERE id = ? AND project_id = ? AND section_id = ?');
    for (const item of moved) {
      write?.beforeMove(item.id);
      const nodeStamp = new Date(Math.max(Date.now(), Date.parse(item.updated_at) + 1)).toISOString();
      updateNode.run(item.x, item.y, nodeStamp, item.id, input.projectId, input.id);
    }
    return requiredSection(store, input.projectId, input.id);
  })();
}

export function deleteWhiteboardSection(store: StudioStore, input: { projectId: string; id: string }, write?: ColumnWrite): void {
  requiredSection(store, input.projectId, input.id);
  store.db.transaction(() => {
    const members = store.db.prepare('SELECT id, updated_at FROM whiteboard_nodes WHERE project_id = ? AND section_id = ?')
      .all(input.projectId, input.id) as Array<{ id: string; updated_at: string }>;
    const release = store.db.prepare('UPDATE whiteboard_nodes SET section_id = NULL, updated_at = ?, content_revision = content_revision + 1 WHERE id = ? AND project_id = ? AND section_id = ?');
    for (const member of members) {
      write?.beforeMove(member.id);
      const stamp = new Date(Math.max(Date.now(), Date.parse(member.updated_at) + 1)).toISOString();
      release.run(stamp, member.id, input.projectId, input.id);
    }
    store.db.prepare('DELETE FROM whiteboard_sections WHERE id = ? AND project_id = ?').run(input.id, input.projectId);
  })();
}

/** Boxes are listed, reached by keyboard and stacked in the order they were made, also when one call makes several within a millisecond. */
function nextNodeTime(store: StudioStore, projectId: string, stamp: string): string {
  const { last } = store.db.prepare('SELECT MAX(created_at) AS last FROM whiteboard_nodes WHERE project_id = ?').get(projectId) as { last: string | null };
  const time = last !== null && last >= stamp ? Date.parse(last) : NaN;
  return Number.isNaN(time) ? stamp : new Date(time + 1).toISOString();
}

/** The box shows what lies behind it, so it stays one plain box with a name. */
function checkSubBoard(box: { shape: WhiteboardNodeShape; contentKind: string; reference: WhiteboardReference | null; materialUrl: string | null }): void {
  if (box.shape !== 'card' || box.contentKind !== 'plain' || box.reference || box.materialUrl) throw new Error('Ein inneres Whiteboard hat nur Titel und Beschreibung.');
}

export function createWhiteboardNode(store: StudioStore, input: { projectId: string; title: string; description?: string; x: number; y: number; width?: number | null; height?: number | null; shape?: WhiteboardNodeShape; reference?: WhiteboardReference | null; materialUrl?: string | null; contentKind?: 'plain' | 'checklist' | 'image'; checklistItems?: WhiteboardChecklistItem[]; sectionId?: string | null; planState?: 'draft' | 'accepted'; boardId?: string | null; subBoard?: boolean },
  write?: ColumnWrite, id: string = randomUUID()): WhiteboardNode {
  store.project(input.projectId);
  const title = label(input.title, 'Titel', 120);
  const description = label(input.description ?? '', 'Beschreibung', 2000, true);
  const reference = checkedReference(store, input.projectId, input.reference ?? null);
  const materialUrl = checkedMaterialUrl(input.materialUrl ?? null);
  const boardId = checkedBoardId(store, input.projectId, input.boardId);
  // A sub-board is a place like a section. There is nothing in the box itself to approve.
  const planState = input.subBoard ? 'accepted' : checkedPlanState(input.planState ?? 'accepted');
  const contentKind = checkedContentKind(input.contentKind ?? 'plain');
  if (input.subBoard) checkSubBoard({ shape: input.shape ?? 'card', contentKind, reference, materialUrl });
  if (contentKind === 'image') throw new Error('An image block requires an explicit local PNG selection.');
  const checklistItems = checkedChecklistItems(input.checklistItems ?? []);
  if (contentKind === 'plain' && checklistItems.length) throw new Error('A plain Whiteboard item cannot contain checklist tasks.');
  if (contentKind === 'checklist' && (input.shape !== 'note' || planState !== 'draft'))
    throw new Error('A new Whiteboard checklist must be a draft note.');
  const sectionId = checkedSectionId(store, input.projectId, input.sectionId ?? null, boardId);
  if (input.subBoard) {
    if (!write) refuseTeamProject(store, input.projectId);
    checkSubBoardPlace(store, boardId);
  }
  if (reference?.kind === 'idea') {
    const placed = store.db.prepare('SELECT * FROM whiteboard_nodes WHERE project_id = ? AND idea_id = ?')
      .get(input.projectId, reference.ideaId) as NodeRow | undefined;
    if (placed) return node(placed);
    if (planState !== 'draft') throw new Error('An idea placed on the Whiteboard must begin as a draft.');
  }
  const sourceCard = reference?.kind === 'idea' ? store.db.prepare('SELECT card_id FROM ideas WHERE id = ? AND project_id = ?')
    .get(reference.ideaId, input.projectId) as { card_id: string | null } : null;
  const effectiveReference: WhiteboardReference | null = reference?.kind === 'idea' && sourceCard?.card_id
    ? { kind: 'card', cardId: sourceCard.card_id } : reference;
  const canonicalTitle = effectiveReference?.kind === 'card' ? store.card(effectiveReference.cardId).title : title;
  const keptDescription = effectiveReference?.kind === 'card' && input.shape === 'note' && planState === 'draft'
    ? preserveDraftNoteOnCardLink(title, canonicalTitle, description) : description;
  const count = store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_nodes WHERE project_id = ?').get(input.projectId) as { count: number };
  if (count.count >= MAX_WHITEBOARD_NODES) throw new Error(`Maximal ${MAX_WHITEBOARD_NODES} Whiteboard-Boxen pro Projekt.`);
  const stamp = new Date().toISOString();
  const shape = checkedShape(input.shape ?? 'card');
  return store.db.transaction(() => {
    const y = position(input.y);
    store.db.prepare('INSERT INTO whiteboard_nodes (id, project_id, title, description, x, y, width, height, shape, visual_kind, plan_state, reference_kind, card_id, idea_id, folder_path, material_url, content_kind, checklist_json, section_id, board_id, is_board, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.projectId, canonicalTitle, keptDescription, position(input.x), y, dimension(input.width ?? null, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH), dimension(input.height ?? null, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT), legacyShape(shape), shape, planState, effectiveReference?.kind ?? null, effectiveReference?.kind === 'card' ? effectiveReference.cardId : null, reference?.kind === 'idea' ? reference.ideaId : null, effectiveReference?.kind === 'folder' || effectiveReference?.kind === 'file' ? effectiveReference.path : null, materialUrl, contentKind, JSON.stringify(checklistItems), sectionId, boardId, input.subBoard ? 1 : 0, nextNodeTime(store, input.projectId, stamp), stamp);
    arrangeWhiteboardColumn(store, input.projectId, sectionId, { id, y: write?.append ? undefined : y }, write);
    return requiredNode(store, id);
  })();
}

export function updateWhiteboardNode(store: StudioStore, input: { projectId: string; id: string; title?: string; description?: string; x?: number; y?: number; width?: number | null; height?: number | null; shape?: WhiteboardNodeShape; reference?: WhiteboardReference | null; materialUrl?: string | null; contentKind?: 'plain' | 'checklist' | 'image'; checklistItems?: WhiteboardChecklistItem[]; sectionId?: string | null; expectedUpdatedAt?: string },
  write?: ColumnWrite): WhiteboardNode {
  const existing = requiredNode(store, input.id);
  if (existing.projectId !== input.projectId) throw new Error('Whiteboard-Box gehört nicht zu diesem Projekt.');
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updatedAt) throw new Error('Whiteboard-Box wurde seit dem Entwurf geändert. Neu laden und erneut prüfen.');
  const reference = input.reference === undefined ? existing.reference : checkedReference(store, existing.projectId, input.reference);
  if (existing.sourceIdeaId && input.reference !== undefined && JSON.stringify(reference) !== JSON.stringify(existing.reference))
    throw new Error('Promote the idea-sourced Whiteboard item to a card instead of changing its source reference.');
  const materialUrl = input.materialUrl === undefined ? existing.materialUrl ?? null : checkedMaterialUrl(input.materialUrl);
  const sectionId = input.sectionId === undefined ? existing.sectionId ?? null : checkedSectionId(store, existing.projectId, input.sectionId, existing.boardId ?? null);
  const shape = checkedShape(input.shape ?? existing.shape);
  const contentKind = checkedContentKind(input.contentKind ?? existing.contentKind ?? 'plain');
  const checklistItems = checkedChecklistItems(input.checklistItems ?? existing.checklistItems ?? []);
  const checklistJson = existing.checklistError && input.checklistItems === undefined
    ? (store.db.prepare('SELECT checklist_json FROM whiteboard_nodes WHERE id = ?').get(input.id) as { checklist_json: string }).checklist_json
    : JSON.stringify(checklistItems);
  if (contentKind === 'plain' && checklistItems.length) throw new Error('A plain Whiteboard item cannot contain checklist tasks.');
  if (contentKind === 'checklist' && shape !== 'note') throw new Error('A Whiteboard checklist must remain a note-shaped item.');
  if ((existing.contentKind === 'image') !== (contentKind === 'image'))
    throw new Error('An image block can only be created or replaced with the image picker.');
  if (contentKind === 'image' && (shape !== 'note' || checklistItems.length || materialUrl))
    throw new Error('An image block cannot contain checklist tasks or a remote image URL.');
  if (existing.subBoard) checkSubBoard({ shape, contentKind, reference, materialUrl });
  const requestedTitle = input.title === undefined ? existing.title : label(input.title, 'Titel', 120);
  if (existing.reference?.kind === 'card' && requestedTitle !== existing.title)
    throw new Error('Edit the linked task title on the Board.');
  const title = reference?.kind === 'card' ? store.card(reference.cardId).title : requestedTitle;
  const requestedDescription = input.description === undefined ? existing.description : label(input.description, 'Beschreibung', 2000, true);
  // Binding a draft note replaces its displayed title with the task's canonical title.
  // Keep the note's own words in the planning description instead of discarding them.
  const description = reference?.kind === 'card' && existing.reference?.kind !== 'card' && existing.shape === 'note' && existing.planState === 'draft'
    ? preserveDraftNoteOnCardLink(requestedTitle, title, requestedDescription)
    : requestedDescription;
  const contentChanged = title !== existing.title || description !== existing.description || shape !== existing.shape
    || contentKind !== existing.contentKind || JSON.stringify(checklistItems) !== JSON.stringify(existing.checklistItems ?? [])
    || JSON.stringify(reference) !== JSON.stringify(existing.reference) || materialUrl !== (existing.materialUrl ?? null);
  const planState = existing.planState === 'accepted' && contentChanged && !existing.subBoard
    ? 'draft' : existing.planState;
  if ((JSON.stringify(reference) !== JSON.stringify(existing.reference) || planState === 'draft') &&
    store.db.prepare(`SELECT 1 FROM whiteboard_edges edge JOIN whiteboard_edge_dependencies dependency ON dependency.edge_id = edge.id
      WHERE edge.source_id = ? OR edge.target_id = ? LIMIT 1`).get(input.id, input.id))
    throw new Error('Bestätigte Whiteboard-Abhängigkeit zuerst durch bewusstes Entfernen der Verbindung lösen.');
  const x = input.x === undefined ? existing.x : position(input.x);
  const y = input.y === undefined ? existing.y : position(input.y);
  const width = input.width === undefined ? existing.width : dimension(input.width, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH);
  const height = input.height === undefined ? existing.height : dimension(input.height, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT);
  const resized = width !== existing.width || height !== existing.height || contentKind !== existing.contentKind;
  const transferred = sectionId !== existing.sectionId;
  return store.db.transaction(() => {
    const result = store.db.prepare('UPDATE whiteboard_nodes SET title = ?, description = ?, x = ?, y = ?, width = ?, height = ?, shape = ?, visual_kind = ?, reference_kind = ?, card_id = ?, idea_id = ?, folder_path = ?, material_url = ?, content_kind = ?, checklist_json = ?, section_id = ?, plan_state = ?, updated_at = ?, content_revision = content_revision + 1 WHERE id = ? AND project_id = ? AND updated_at = ?')
      .run(title, description, x, y, width, height, legacyShape(shape), shape,
        reference?.kind ?? null, reference?.kind === 'card' ? reference.cardId : null, existing.sourceIdeaId ?? (reference?.kind === 'idea' ? reference.ideaId : null), reference?.kind === 'folder' || reference?.kind === 'file' ? reference.path : null, materialUrl, contentKind, checklistJson, sectionId, planState,
        new Date(Math.max(Date.now(), Date.parse(existing.updatedAt) + 1)).toISOString(), input.id, input.projectId, existing.updatedAt);
    if (!result.changes) throw new Error('Whiteboard-Box wurde seit dem Entwurf geändert. Neu laden und erneut prüfen.');
    if (transferred) arrangeWhiteboardColumn(store, input.projectId, existing.sectionId, undefined, write);
    if (transferred || resized || x !== existing.x || y !== existing.y) {
      // Resizing from the top moves the handle, but must keep this member's slot.
      const dropY = transferred && input.y === undefined ? undefined : resized && !transferred ? existing.y : y;
      arrangeWhiteboardColumn(store, input.projectId, sectionId, { id: input.id, y: dropY }, write);
    }
    return requiredNode(store, input.id);
  })();
}

/** A material link is opened only after an explicit UI action, never while rendering a canvas. */
export function whiteboardMaterialUrl(store: StudioStore, input: { projectId: string; nodeId: string }): string {
  const saved = requiredNode(store, input.nodeId);
  if (saved.projectId !== input.projectId) throw new Error('Whiteboard item does not belong to this project.');
  const url = checkedMaterialUrl(saved.materialUrl ?? null);
  if (!url) throw new Error('Whiteboard item has no material URL.');
  return url;
}

/** Publish a local sketch only when the user confirms the current saved revision. */
export function acceptWhiteboardNodeDraft(store: StudioStore, input: { projectId: string; nodeId: string; expectedUpdatedAt: string }): WhiteboardNode {
  const saved = requiredNode(store, input.nodeId);
  if (saved.projectId !== input.projectId) throw new Error('Whiteboard item does not belong to this project.');
  if (saved.planState !== 'draft') throw new Error('Whiteboard item is already accepted.');
  if (saved.updatedAt !== input.expectedUpdatedAt) throw new Error('Whiteboard item changed since review. Reload and try again.');
  const stamp = new Date(Math.max(Date.now(), Date.parse(saved.updatedAt) + 1)).toISOString();
  store.db.prepare("UPDATE whiteboard_nodes SET plan_state = 'accepted', updated_at = ?, content_revision = content_revision + 1 WHERE id = ? AND project_id = ? AND plan_state = 'draft' AND updated_at = ?")
    .run(stamp, input.nodeId, input.projectId, input.expectedUpdatedAt);
  return requiredNode(store, input.nodeId);
}

type PromotionIdea = { id: string; project_id: string; card_id: string | null; updated_at: string; synthesis_sources_json: string | null };

/** Read the real outcome before a separate, version-bound confirmation. */
export function previewWhiteboardTaskPromotion(store: StudioStore, input: WhiteboardTaskPromotionInput): WhiteboardTaskPromotionPreview {
  if (!input || typeof input.projectId !== 'string' || typeof input.nodeId !== 'string' || typeof input.columnId !== 'string')
    throw new Error('Whiteboard task promotion is invalid.');
  store.project(input.projectId);
  const saved = requiredNode(store, input.nodeId);
  if (saved.projectId !== input.projectId) throw new Error('Whiteboard item does not belong to this project.');
  if (saved.subBoard) throw new Error('Ein inneres Whiteboard kann keine Karte werden.');
  if (input.acceptDraft === true) {
    if (store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(input.projectId))
      throw new Error('Review team drafts on the shared Whiteboard.');
    if (!isWhiteboardSelectionTask(saved)) throw new Error('Review this Whiteboard item individually.');
  } else if (saved.planState !== 'accepted') throw new Error('Accept the Whiteboard draft before creating a board card.');
  const acceptedIdeaNote = saved.shape === 'note' && Boolean(saved.sourceIdeaId) && saved.reference?.kind === 'idea';
  if (saved.reference?.kind !== 'card' && ((saved.reference && saved.reference.kind !== 'idea') ||
    (saved.shape !== 'card' && saved.shape !== 'step' && !acceptedIdeaNote)))
    throw new Error('Only an unlinked task box, process step, or accepted idea note can become a card.');
  const requestedColumn = store.column(input.columnId);
  if (requestedColumn.projectId !== input.projectId) throw new Error('Target column belongs to another project.');
  const idea = saved.sourceIdeaId ? store.db.prepare('SELECT id, project_id, card_id, updated_at, synthesis_sources_json FROM ideas WHERE id = ?')
    .get(saved.sourceIdeaId) as PromotionIdea | undefined : undefined;
  if (saved.sourceIdeaId && (!idea || idea.project_id !== input.projectId)) throw new Error('Source idea is no longer available in this project.');
  if (idea && store.db.prepare("SELECT 1 FROM idea_match_links WHERE project_id = ? AND source_kind = 'idea' AND source_id = ?")
    .get(input.projectId, idea.id)) throw new Error('Source idea was merged into another idea. Review its main idea before promotion.');
  const cardId = saved.reference?.kind === 'card' ? saved.reference.cardId : idea?.card_id ?? null;
  const card = cardId ? store.card(cardId) : null;
  if (card && card.projectId !== input.projectId) throw new Error('Linked card belongs to another project.');
  if (!card && requestedColumn.autoStart) throw new Error('Choose a column without automatic agent start for this Whiteboard task.');
  const queueState = store.projectQueue(input.projectId).state;
  if (!card && requestedColumn.name.trim().toLocaleLowerCase('de-DE') === 'to do' && queueState === 'running')
    throw new Error('Pause the project queue before creating a card in To Do from the Whiteboard.');
  const column = card ? store.column(card.columnId) : requestedColumn;
  const synthesisSources = idea ? reviewedSynthesisSources(store, input.projectId,
    JSON.parse(idea.synthesis_sources_json ?? '[]') as Array<{ id: string; title: string; reviewedUpdatedAt: string }>) : [];
  const details = { projectId: input.projectId, nodeId: saved.id, nodeUpdatedAt: saved.updatedAt,
    mode: card ? 'link' as const : 'create' as const, title: card?.title ?? saved.title,
    description: card?.description ?? saved.description, cardId: card?.id ?? null,
    sourceIdeaId: saved.sourceIdeaId ?? null, columnId: column.id, columnName: column.name, synthesisSources };
  const previewToken = createHash('sha256').update(JSON.stringify({ ...details, requestedColumnId: input.columnId,
    cardUpdatedAt: card?.updatedAt ?? null, ideaUpdatedAt: idea?.updated_at ?? null,
    requestedColumnAutoStart: requestedColumn.autoStart, queueState, acceptDraft: input.acceptDraft === true,
    planState: saved.planState })).digest('hex');
  return { ...details, previewToken };
}

/** Promote one reviewed visual step while retaining its single Whiteboard and Board identity. */
export function promoteWhiteboardNodeToCard(store: StudioStore, input: WhiteboardTaskPromotionInput & { expectedUpdatedAt: string; previewToken?: string }): Card {
  if (!input || typeof input !== 'object') throw new Error('Whiteboard promotion needs a current preview.');
  return store.db.transaction(() => {
    const saved = requiredNode(store, input.nodeId);
    if (saved.projectId !== input.projectId) throw new Error('Whiteboard item does not belong to this project.');
    if (saved.updatedAt !== input.expectedUpdatedAt) throw new Error('Whiteboard item changed since review. Reload and try again.');
    const preview = previewWhiteboardTaskPromotion(store, input);
    if (typeof input.previewToken !== 'string' || !/^[0-9a-f]{64}$/.test(input.previewToken))
      throw new Error('Whiteboard promotion needs a current preview.');
    if (preview.previewToken !== input.previewToken) throw new Error('Whiteboard task changed since preview. Reload and review it again.');
    if (saved.reference?.kind === 'card') {
      linkSynthesisSourcesToCard(store, input.projectId, preview.synthesisSources, saved.reference.cardId);
      return store.card(saved.reference.cardId);
    }
    const idea = saved.sourceIdeaId ? store.db.prepare('SELECT id, project_id, card_id, updated_at, synthesis_sources_json FROM ideas WHERE id = ?')
      .get(saved.sourceIdeaId) as PromotionIdea | undefined : undefined;
    const card = idea?.card_id ? store.card(idea.card_id) : store.createCard({ projectId: input.projectId, columnId: input.columnId,
      title: saved.title, description: saved.description });
    if (idea && !idea.card_id) {
      const source = store.db.prepare('SELECT source_id FROM trello_idea_imports WHERE project_id = ? AND idea_id = ?')
        .get(input.projectId, idea.id) as { source_id: string } | undefined;
      if (source) store.db.prepare('INSERT OR IGNORE INTO trello_imports (project_id, source_id, card_id, imported_at) VALUES (?, ?, ?, ?)')
        .run(input.projectId, source.source_id, card.id, new Date().toISOString());
      store.db.prepare('UPDATE ideas SET card_id = ?, updated_at = ? WHERE id = ? AND project_id = ?')
        .run(card.id, new Date().toISOString(), idea.id, input.projectId);
    }
    linkSynthesisSourcesToCard(store, input.projectId, preview.synthesisSources, card.id);
    const stamp = new Date(Math.max(Date.now(), Date.parse(saved.updatedAt) + 1)).toISOString();
    const linked = store.db.prepare("UPDATE whiteboard_nodes SET plan_state = 'accepted', reference_kind = 'card', card_id = ?, folder_path = NULL, content_revision = content_revision + 1, updated_at = ? WHERE id = ? AND project_id = ? AND updated_at = ?")
      .run(card.id, stamp, input.nodeId, input.projectId, input.expectedUpdatedAt);
    if (linked.changes !== 1) throw new Error('Whiteboard item changed since review. Reload and try again.');
    return card;
  }).immediate();
}

/** A filled sub-board goes with all its contents. `contents` is the number the person was shown before. */
export function deleteWhiteboardNode(store: StudioStore, input: { projectId: string; id: string; contents?: number }, write?: ColumnWrite): void {
  store.db.transaction(() => {
    const existing = requiredNode(store, input.id);
    if (existing.projectId !== input.projectId) throw new Error('Whiteboard-Box gehört nicht zu diesem Projekt.');
    const inside = existing.subBoard
      ? whiteboardInside({ ...whiteboardSnapshot(store, input.projectId), lines: whiteboardFreeLines(store, input.projectId) }, input.id) : null;
    const ids = JSON.stringify([input.id, ...inside?.ids ?? []]);
    if (store.db.prepare(`SELECT 1 FROM whiteboard_edges edge JOIN whiteboard_edge_dependencies dependency ON dependency.edge_id = edge.id
      WHERE edge.source_id IN (SELECT value FROM json_each(@ids)) OR edge.target_id IN (SELECT value FROM json_each(@ids)) LIMIT 1`).get({ ids }))
      throw new Error('Bestätigte Whiteboard-Abhängigkeit zuerst durch bewusstes Entfernen der Verbindung lösen.');
    if (inside && inside.total !== (input.contents ?? 0))
      throw new Error(inside.total === 1 ? 'In diesem Whiteboard liegt 1 Element. Prüfe es noch einmal, bevor du es entfernst.'
        : `In diesem Whiteboard liegen ${inside.total} Elemente. Prüfe es noch einmal, bevor du es entfernst.`);
    for (const table of ['whiteboard_free_lines', 'whiteboard_sections'])
      if (inside) store.db.prepare(`DELETE FROM ${table} WHERE project_id = ? AND board_id IN (SELECT value FROM json_each(?))`).run(input.projectId, ids);
    store.db.prepare('DELETE FROM whiteboard_nodes WHERE project_id = ? AND id IN (SELECT value FROM json_each(?))').run(input.projectId, ids);
    arrangeWhiteboardColumn(store, input.projectId, existing.sectionId, undefined, write);
  })();
}

export function createWhiteboardEdge(store: StudioStore, input: { projectId: string; sourceId: string; targetId: string; label?: string; lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker; expectedSourceUpdatedAt?: string; expectedTargetUpdatedAt?: string; planState?: 'draft' | 'accepted' },
  id: string = randomUUID()): WhiteboardEdge {
  store.project(input.projectId);
  if (input.sourceId === input.targetId) throw new Error('Eine Box kann nicht mit sich selbst verbunden werden.');
  const source = requiredNode(store, input.sourceId);
  const target = requiredNode(store, input.targetId);
  if (source.projectId !== input.projectId || target.projectId !== input.projectId) throw new Error('Verbindung überschreitet die Projektgrenze.');
  if (source.boardId !== target.boardId) throw acrossLevels();
  const planState = checkedPlanState(input.planState ?? 'accepted');
  if (planState === 'accepted') {
    const accepted = store.db.prepare("SELECT COUNT(*) AS count FROM whiteboard_nodes WHERE project_id = ? AND id IN (?, ?) AND plan_state = 'accepted'")
      .get(input.projectId, input.sourceId, input.targetId) as { count: number };
    if (accepted.count !== 2) throw new Error('An accepted connection requires accepted Whiteboard boxes.');
  }
  if (input.expectedSourceUpdatedAt !== undefined && input.expectedSourceUpdatedAt !== source.updatedAt
    || input.expectedTargetUpdatedAt !== undefined && input.expectedTargetUpdatedAt !== target.updatedAt)
    throw new Error('Eine Box wurde seit dem Verbindungsentwurf geändert. Neu laden und erneut prüfen.');
  const count = store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_edges WHERE project_id = ?').get(input.projectId) as { count: number };
  if (count.count >= MAX_WHITEBOARD_EDGES) throw new Error(`Maximal ${MAX_WHITEBOARD_EDGES} Whiteboard-Verbindungen pro Projekt.`);
  try {
    const stamp = new Date().toISOString();
    store.db.prepare('INSERT INTO whiteboard_edges (id, project_id, source_id, target_id, label, line_style, end_marker, plan_state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.projectId, input.sourceId, input.targetId, label(input.label ?? '', 'Verbindungsname', 120, true),
        checkedLineStyle(input.lineStyle ?? 'solid'), checkedEndMarker(input.endMarker ?? 'none'), planState, stamp, stamp);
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

export function acceptWhiteboardEdgeDraft(store: StudioStore, input: { projectId: string; edgeId: string; expectedUpdatedAt: string }): WhiteboardEdge {
  return store.db.transaction(() => {
    const saved = store.db.prepare('SELECT * FROM whiteboard_edges WHERE id = ? AND project_id = ?').get(input.edgeId, input.projectId) as EdgeRow | undefined;
    if (!saved) throw new Error('Whiteboard connection was not found in this project.');
    if (saved.plan_state !== 'draft') throw new Error('Whiteboard connection is already accepted.');
    if (saved.updated_at !== input.expectedUpdatedAt) throw new Error('Whiteboard connection changed since review. Reload and try again.');
    const endpoints = store.db.prepare("SELECT COUNT(*) AS count FROM whiteboard_nodes WHERE project_id = ? AND id IN (?, ?) AND plan_state = 'accepted'")
      .get(input.projectId, saved.source_id, saved.target_id) as { count: number };
    if (endpoints.count !== 2) throw new Error('Accept both connected Whiteboard boxes before accepting the connection.');
    const stamp = new Date(Math.max(Date.now(), Date.parse(saved.updated_at) + 1)).toISOString();
    store.db.prepare("UPDATE whiteboard_edges SET plan_state = 'accepted', updated_at = ?, content_revision = content_revision + 1 WHERE id = ? AND project_id = ? AND updated_at = ? AND plan_state = 'draft'")
      .run(stamp, input.edgeId, input.projectId, input.expectedUpdatedAt);
    return edge(store.db.prepare('SELECT * FROM whiteboard_edges WHERE id = ?').get(input.edgeId) as EdgeRow);
  }).immediate();
}

/** A visual connection never gates a run until this exact source and direction are reviewed. */
export function previewWhiteboardEdgeDependency(store: StudioStore, input: { projectId: string; edgeId: string;
  direction: 'source-before-target' | 'target-before-source' }): WhiteboardEdgeDependencyPreview {
  if (input.direction !== 'source-before-target' && input.direction !== 'target-before-source')
    throw new Error('Richtung der Startabhängigkeit wählen.');
  store.project(input.projectId);
  const saved = store.db.prepare('SELECT * FROM whiteboard_edges WHERE id = ? AND project_id = ?')
    .get(input.edgeId, input.projectId) as EdgeRow | undefined;
  if (!saved || saved.plan_state !== 'accepted') throw new Error('Nur eine übernommene Verbindung kann Startbedingung werden.');
  if (store.db.prepare('SELECT 1 FROM whiteboard_edge_dependencies WHERE edge_id = ?').get(saved.id))
    throw new Error('Diese Verbindung hat bereits eine bestätigte Startabhängigkeit.');
  const source = requiredNode(store, saved.source_id);
  const target = requiredNode(store, saved.target_id);
  if (source.planState !== 'accepted' || target.planState !== 'accepted' ||
    source.reference?.kind !== 'card' || target.reference?.kind !== 'card')
    throw new Error('Beide Endpunkte müssen übernommene Aufgabenboxen mit Board-Karte sein.');
  const sourceCard = store.card(source.reference.cardId);
  const targetCard = store.card(target.reference.cardId);
  if (sourceCard.projectId !== input.projectId || targetCard.projectId !== input.projectId)
    throw new Error('Aufgaben müssen zu diesem Projekt gehören.');
  if (store.projectQueue(input.projectId).state === 'running')
    throw new Error('Laufende Projekt-Queue vor Änderung der Startbedingungen pausieren.');
  const childCardId = input.direction === 'source-before-target' ? targetCard.id : sourceCard.id;
  const prerequisiteCardId = input.direction === 'source-before-target' ? sourceCard.id : targetCard.id;
  validateCardRunDependencyAddition(store, childCardId, prerequisiteCardId);
  const existing = cardRunGate(store, childCardId).dependencies.map((item) => item.prerequisiteCardId).sort();
  const previewToken = createHash('sha256').update(JSON.stringify([input.projectId, saved.id, saved.updated_at,
    source.id, source.updatedAt, target.id, target.updatedAt, sourceCard.id, sourceCard.title, sourceCard.updatedAt,
    targetCard.id, targetCard.title, targetCard.updatedAt, input.direction, existing])).digest('hex');
  return { projectId: input.projectId, edgeId: saved.id, edgeUpdatedAt: saved.updated_at, direction: input.direction,
    sourceCardId: sourceCard.id, sourceTitle: sourceCard.title, targetCardId: targetCard.id, targetTitle: targetCard.title,
    childCardId, prerequisiteCardId, previewToken };
}

/** Caller holds a transaction; shared plan bundles use the same source-bound relation. */
export function insertWhiteboardEdgeDependency(store: StudioStore, preview: WhiteboardEdgeDependencyPreview): WhiteboardEdge {
  const current = previewWhiteboardEdgeDependency(store, preview);
  if (current.previewToken !== preview.previewToken)
    throw new Error('Die Startabhängigkeit hat sich seit der Vorschau geändert. Erneut prüfen.');
  store.db.prepare(`INSERT INTO whiteboard_edge_dependencies (edge_id, child_card_id, prerequisite_card_id, created_at)
    VALUES (?, ?, ?, ?)`).run(current.edgeId, current.childCardId, current.prerequisiteCardId, new Date().toISOString());
  store.db.prepare('UPDATE cards SET content_revision = content_revision + 1 WHERE id = ?').run(current.childCardId);
  const row = store.db.prepare(`SELECT edge.*, dependency.child_card_id AS dependency_child_id,
    dependency.prerequisite_card_id AS dependency_prerequisite_id FROM whiteboard_edges edge
    JOIN whiteboard_edge_dependencies dependency ON dependency.edge_id = edge.id WHERE edge.id = ?`).get(current.edgeId) as EdgeRow;
  return edge(row);
}

export function confirmWhiteboardEdgeDependency(store: StudioStore, input: { projectId: string; edgeId: string;
  direction: 'source-before-target' | 'target-before-source'; previewToken: string }): WhiteboardEdge {
  return store.db.transaction(() => {
    const preview = previewWhiteboardEdgeDependency(store, input);
    if (typeof input.previewToken !== 'string' || preview.previewToken !== input.previewToken)
      throw new Error('Die Startabhängigkeit hat sich seit der Vorschau geändert. Erneut prüfen.');
    return insertWhiteboardEdgeDependency(store, preview);
  }).immediate();
}

export function deleteWhiteboardEdge(store: StudioStore, input: { projectId: string; id: string;
  expectedUpdatedAt?: string; confirmDependencyRemoval?: boolean }): void {
  store.db.transaction(() => {
    const saved = store.db.prepare('SELECT * FROM whiteboard_edges WHERE id = ? AND project_id = ?')
      .get(input.id, input.projectId) as EdgeRow | undefined;
    if (!saved) throw new Error('Whiteboard-Verbindung nicht gefunden.');
    if (input.expectedUpdatedAt !== undefined && saved.updated_at !== input.expectedUpdatedAt)
      throw new Error('Whiteboard-Verbindung wurde seit der Ansicht geändert. Erneut prüfen.');
    const relation = store.db.prepare('SELECT child_card_id AS childId FROM whiteboard_edge_dependencies WHERE edge_id = ?')
      .get(saved.id) as { childId: string } | undefined;
    if (relation) {
      if (!input.confirmDependencyRemoval || input.expectedUpdatedAt !== saved.updated_at)
        throw new Error('Das Entfernen dieser Startabhängigkeit braucht eine frische, ausdrückliche Bestätigung.');
      if (store.projectQueue(input.projectId).state === 'running' ||
        store.db.prepare("SELECT 1 FROM sessions WHERE card_id = ? AND state = 'running'").get(relation.childId))
        throw new Error('Eine laufende Karte oder Projekt-Queue verhindert das Aufheben der Startabhängigkeit.');
    }
    store.db.prepare('DELETE FROM whiteboard_edges WHERE id = ? AND project_id = ?').run(saved.id, input.projectId);
    if (relation) store.db.prepare('UPDATE cards SET content_revision = content_revision + 1 WHERE id = ?').run(relation.childId);
  }).immediate();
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
    if (column.autoStart) throw new Error('Choose a column without automatic agent start for this Whiteboard task.');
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
