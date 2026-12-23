import { WHITEBOARD_STEP_CONFLICT, type WhiteboardHistoryState } from '../shared/whiteboard-history';
import type { StudioStore } from './store';
import { MAX_WHITEBOARD_EDGES, MAX_WHITEBOARD_NODES, MAX_WHITEBOARD_SECTIONS } from './whiteboard';
import { MAX_WHITEBOARD_FREE_LINES } from './whiteboard-lines';

export const MAX_WHITEBOARD_STEPS = 50;
const MAX_PICTURE_BYTES = 32 * 1024 * 1024;
const MAX_PROJECTS = 8;
/** Pauses shorter than this belong to the same flow of typing. */
const TYPING_PAUSE_MS = 2_000;

const LIMITS = {
  whiteboard_sections: MAX_WHITEBOARD_SECTIONS, whiteboard_nodes: MAX_WHITEBOARD_NODES,
  whiteboard_edges: MAX_WHITEBOARD_EDGES, whiteboard_free_lines: MAX_WHITEBOARD_FREE_LINES,
} as const;
type Table = keyof typeof LIMITS;
/** Sections hold boxes and boxes hold connections, so rows are added in this order and removed in reverse. */
const TABLES = Object.keys(LIMITS) as Table[];
type Row = Record<string, string | number | null>;
type Rows = Record<Table, Map<string, Row>>;
type Change = { table: Table; id: string; before: Row | null; after: Row | null };
type Picture = { node_id: string; project_id: string; png_data: Buffer; created_at: string; updated_at: string };
type PictureChange = { id: string; before: Picture | null; after: Picture | null };
type Links = { edgeCards: Array<{ edge_id: string; card_id: string; created_at: string }>; importCards: Array<{ card_id: string; node_id: string }> };
/** The rows of one change on both sides of it. */
export type WhiteboardRowStep = { at: number; changes: Change[]; pictures: PictureChange[]; links: Links };
type Stacks = { undo: WhiteboardRowStep[]; redo: WhiteboardRowStep[] };

/** Versions always move forward, and a repeated edit writes its row at another time. Neither decides whether two rows say the same. */
const isVersion = (column: string) => column === 'updated_at' || column === 'content_revision' || column === 'created_at';
const same = (left: Row | null | undefined, right: Row | null | undefined) => left && right
  ? Object.keys(left).every(column => isVersion(column) || left[column] === right[column]) : !left && !right;

/** The row whose wording this step changed, if it changed nothing else. */
function typedIn(step: WhiteboardRowStep): string | null {
  const [change, ...more] = step.changes;
  if (!change?.before || !change.after || more.length || step.pictures.length) return null;
  const { before, after } = change;
  const changed = Object.keys(after).filter(column => !isVersion(column) && before[column] !== after[column]);
  const wording = ['title', 'description', 'checklist_json', 'label'];
  return changed.some(column => wording.includes(column)) && changed.every(column => column === 'plan_state' || wording.includes(column))
    ? change.table + change.id : null;
}

/** Undo for the local Whiteboard. Steps live in memory and end with the app or with a change that reaches the Board. */
export class WhiteboardHistory {
  private readonly projects = new Map<string, Stacks>();

  constructor(private readonly store: StudioStore) {}

  /** Undefined where this device does not keep the steps, as on a shared Whiteboard. */
  state(projectId: string): WhiteboardHistoryState | undefined {
    if (this.isShared(projectId)) return undefined;
    const stacks = this.projects.get(projectId);
    return { undo: Boolean(stacks?.undo.length), redo: Boolean(stacks?.redo.length) };
  }

  /** Runs one change and remembers it as one step. Name the boxes whose picture the change removes or replaces.
   * A sub-board stands for everything inside it. */
  record<T>(projectId: string, action: () => T, pictureIds: string[] = []): T {
    // Shared boards keep versions per member on the host. A local step would bypass them.
    if (this.isShared(projectId)) return this.settle(projectId, action);
    const { result, step } = this.observe(projectId, action, pictureIds);
    if (step === 'lost') this.projects.delete(projectId);
    else if (step) this.remember(projectId, step);
    return result;
  }

  /** Runs one change and returns what it did to the rows. Null for nothing, 'lost' if that is more than rows can bring back. */
  observe<T>(projectId: string, action: () => T, pictureIds: string[] = []): { result: T; step: WhiteboardRowStep | 'lost' | null } {
    const before = this.rows(projectId);
    const pictures = this.pictureVersions(projectId);
    const removed = new Map(this.withContents(projectId, pictureIds).map(id => [id, this.picture(projectId, id)] as const));
    const links = this.links(projectId);
    const dependencies = this.dependencies(projectId);
    const result = action();
    const after = this.rows(projectId);
    const step: WhiteboardRowStep = { at: Date.now(), changes: [], pictures: [], links: { edgeCards: [], importCards: [] } };
    const add = (table: Table, id: string) => step.changes.push({ table, id, before: before[table].get(id) ?? null, after: after[table].get(id) ?? null });
    for (const table of TABLES)
      for (const id of new Set([...before[table].keys(), ...after[table].keys()]))
        if (!same(before[table].get(id), after[table].get(id))) add(table, id);
    const current = this.pictureVersions(projectId);
    let lost = false;
    for (const id of new Set([...pictures.keys(), ...current.keys()])) {
      if (pictures.get(id) === current.get(id)) continue;
      const old = removed.get(id) ?? null;
      if (pictures.has(id) && !old) lost = true;
      step.pictures.push({ id, before: old, after: this.picture(projectId, id) });
      if (!step.changes.some(change => change.table === 'whiteboard_nodes' && change.id === id)) add('whiteboard_nodes', id);
    }
    if (!step.changes.length) return { result, step: null };
    // A start dependency also changed cards. It is confirmed and removed on its own terms.
    if (lost || dependencies !== this.dependencies(projectId)) return { result, step: 'lost' };
    const kept = this.links(projectId);
    step.links = {
      edgeCards: links.edgeCards.filter(link => !kept.edgeCards.some(item => item.edge_id === link.edge_id)),
      importCards: links.importCards.filter(link => !kept.importCards.some(item => item.card_id === link.card_id)),
    };
    return { result, step };
  }

  /** For a change that also reaches cards or ideas. Earlier steps must not skip past it. */
  settle<T>(projectId: string, action: () => T): T {
    const result = action();
    this.projects.delete(projectId);
    return result;
  }

  step({ projectId, direction }: { projectId: string; direction: 'undo' | 'redo' }): void {
    if (direction !== 'undo' && direction !== 'redo') throw new Error('Unknown Whiteboard step.');
    const stacks = this.isShared(projectId) ? undefined : this.projects.get(projectId);
    const step = stacks?.[direction].at(-1);
    if (!stacks || !step) return;
    try { this.store.db.transaction(() => this.apply(projectId, step, direction)).immediate(); }
    catch (reason) {
      this.projects.delete(projectId);
      throw reason;
    }
    stacks[direction].pop();
    // An approval is given once by a person. Taking it back is fine, repeating it needs a new look.
    const approved = step.changes.some(({ before, after }) => before?.plan_state === 'draft' && after?.plan_state === 'accepted');
    if (direction === 'redo') stacks.undo.push(step);
    else if (approved) stacks.redo = [];
    else stacks.redo.push(step);
  }

  /** Needs a transaction around it. Throws when something in these rows, or on top of them, is newer than the step. */
  apply(projectId: string, step: WhiteboardRowStep, direction: 'undo' | 'redo'): void {
    const { db } = this.store;
    const [from, to] = direction === 'undo' ? ['after', 'before'] as const : ['before', 'after'] as const;
    const expected = this.rows(projectId);
    const pictures = this.pictureVersions(projectId);
    const conflict = () => new Error(WHITEBOARD_STEP_CONFLICT);
    if (step.changes.some(change => !same(expected[change.table].get(change.id), change[from]))
      || step.pictures.some(item => pictures.get(item.id) !== item[from]?.updated_at)) throw conflict();
    const changes = step.changes.map(change => {
      const current = expected[change.table].get(change.id);
      const target = change[to] && this.withoutLostLinks(change[to]);
      const versions = [current, change.before, change.after].filter(row => row != null);
      const row: Row | null = target && { ...target,
        updated_at: new Date(Math.max(Date.now(), ...versions.map(item => Date.parse(String(item.updated_at)) + 1))).toISOString(),
        ...('content_revision' in target && { content_revision: Math.max(...versions.map(item => Number(item.content_revision))) + 1 }) };
      if (row) expected[change.table].set(change.id, row); else expected[change.table].delete(change.id);
      return { ...change, current, row };
    });
    if (TABLES.some(table => expected[table].size > LIMITS[table])) throw conflict();
    const of = (table: Table) => changes.filter(change => change.table === table);
    const remove = (table: Table) => { for (const change of of(table)) if (!change.row)
      db.prepare(`DELETE FROM ${table} WHERE id = ? AND project_id = ?`).run(change.id, projectId); };
    // Connections go first so that a pair can be joined again within the same step.
    remove('whiteboard_free_lines'); remove('whiteboard_edges');
    for (const table of TABLES) for (const { id, current, row } of of(table)) {
      if (!row) continue;
      const columns = Object.keys(row);
      if (current) db.prepare(`UPDATE ${table} SET ${columns.map(column => column + ' = ?').join(', ')} WHERE id = ? AND project_id = ?`)
        .run(...Object.values(row), id, projectId);
      else db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row));
    }
    remove('whiteboard_nodes'); remove('whiteboard_sections');
    for (const item of step.pictures) {
      db.prepare('DELETE FROM whiteboard_images WHERE node_id = ? AND project_id = ?').run(item.id, projectId);
      const picture = item[to];
      if (picture) db.prepare(`INSERT INTO whiteboard_images (node_id, project_id, png_data, created_at, updated_at)
        VALUES (@node_id, @project_id, @png_data, @created_at, @updated_at)`).run(picture);
    }
    if (direction === 'undo') this.restoreLinks(step.links);
    // Nothing beyond this step may have changed, for example a newer connection to a box that goes away.
    const saved = this.rows(projectId);
    if (TABLES.some(table => saved[table].size !== expected[table].size
      || [...expected[table]].some(([id, row]) => !same(saved[table].get(id), row)))) throw conflict();
  }

  /** Cards and ideas may have been deleted since. The box returns without them, as if it had stayed. */
  private withoutLostLinks(row: Row): Row {
    const next = { ...row };
    for (const [column, table] of [['card_id', 'cards'], ['idea_id', 'ideas']] as const)
      if (next[column] != null && !this.store.db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(next[column])) next[column] = null;
    return next;
  }

  private restoreLinks(links: Links): void {
    for (const link of links.edgeCards) this.store.db.prepare(`INSERT OR IGNORE INTO whiteboard_edge_cards (edge_id, card_id, created_at)
      SELECT @edge_id, id, @created_at FROM cards WHERE id = @card_id`).run(link);
    for (const link of links.importCards) this.store.db.prepare(
      'UPDATE whiteboard_import_cards SET node_id = @node_id WHERE card_id = @card_id AND node_id IS NULL').run(link);
  }

  private remember(projectId: string, step: WhiteboardRowStep): void {
    const stacks = this.projects.get(projectId) ?? { undo: [], redo: [] };
    // Keep the projects used last.
    this.projects.delete(projectId);
    this.projects.set(projectId, stacks);
    if (this.projects.size > MAX_PROJECTS) this.projects.delete(this.projects.keys().next().value!);
    stacks.redo = [];
    const last = stacks.undo.at(-1);
    const typed = typedIn(step);
    if (last && typed && typedIn(last) === typed && step.at - last.at < TYPING_PAUSE_MS) {
      last.changes[0]!.after = step.changes[0]!.after;
      last.at = step.at;
      return;
    }
    stacks.undo.push(step);
    const size = () => stacks.undo.reduce((sum, item) => sum + item.pictures.reduce((bytes, picture) =>
      bytes + (picture.before?.png_data.length ?? 0) + (picture.after?.png_data.length ?? 0), 0), 0);
    while (stacks.undo.length > MAX_WHITEBOARD_STEPS || (stacks.undo.length > 1 && size() > MAX_PICTURE_BYTES)) stacks.undo.shift();
  }

  private isShared(projectId: string): boolean {
    return Boolean(this.store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId));
  }

  private rows(projectId: string): Rows {
    return Object.fromEntries(TABLES.map(table => [table, new Map((this.store.db.prepare(`SELECT * FROM ${table} WHERE project_id = ?`)
      .all(projectId) as Row[]).map(row => [String(row.id), row]))])) as Rows;
  }

  private pictureVersions(projectId: string): Map<string, string> {
    return new Map((this.store.db.prepare('SELECT node_id, updated_at FROM whiteboard_images WHERE project_id = ?')
      .all(projectId) as Array<{ node_id: string; updated_at: string }>).map(row => [row.node_id, row.updated_at]));
  }

  private picture(projectId: string, id: string): Picture | null {
    return this.store.db.prepare('SELECT * FROM whiteboard_images WHERE node_id = ? AND project_id = ?').get(id, projectId) as Picture | undefined ?? null;
  }

  private withContents(projectId: string, ids: string[]): string[] {
    return this.store.db.prepare(`WITH RECURSIVE inside(id) AS (SELECT value FROM json_each(?)
      UNION SELECT node.id FROM whiteboard_nodes node JOIN inside ON node.board_id = inside.id WHERE node.project_id = ?) SELECT id FROM inside`)
      .pluck().all(JSON.stringify(ids), projectId) as string[];
  }

  private links(projectId: string): Links {
    return {
      edgeCards: this.store.db.prepare(`SELECT link.edge_id, link.card_id, link.created_at FROM whiteboard_edge_cards link
        JOIN whiteboard_edges edge ON edge.id = link.edge_id WHERE edge.project_id = ?`).all(projectId) as Links['edgeCards'],
      importCards: this.store.db.prepare('SELECT card_id, node_id FROM whiteboard_import_cards WHERE project_id = ? AND node_id IS NOT NULL')
        .all(projectId) as Links['importCards'],
    };
  }

  private dependencies(projectId: string): string {
    return JSON.stringify(this.store.db.prepare(`SELECT dependency.edge_id FROM whiteboard_edge_dependencies dependency
      JOIN whiteboard_edges edge ON edge.id = dependency.edge_id WHERE edge.project_id = ? ORDER BY dependency.edge_id`).all(projectId));
  }
}
