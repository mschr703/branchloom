import type Database from 'better-sqlite3';
import { heldManagerCards } from './manager-action-store';
import { cardSessionOccupied, occupiedSessions } from './local-session-occupancy';

const limit = 'Eine Karte kann auch nach der Aufteilung höchstens acht Vorgänger haben.';

/** Some decisions belong to the whole card. Its parts cannot stand in for them. */
const splitHold = (live = false) => `CASE
  WHEN p.archived_at IS NOT NULL OR p.id IN (SELECT card_id FROM local_card_trash) OR EXISTS (
    SELECT 1 FROM card_splits s JOIN cards c ON c.id=s.child_card_id WHERE s.parent_card_id=p.id
      AND (c.archived_at IS NOT NULL OR c.id IN (SELECT card_id FROM local_card_trash)))
    THEN 'Stelle die Ausgangskarte und ihre Teilkarten wieder her oder archiviere alle Teile.'
  WHEN p.id IN (SELECT id FROM card_references) THEN 'Die Ausgangskarte ist eine Referenz.'
  WHEN p.id IN (${heldManagerCards}) THEN 'Gib zuerst die Ausgangskarte des Managers frei.'
  WHEN EXISTS (SELECT 1 FROM workflows w WHERE w.project_id=p.project_id AND w.state NOT IN ('done','cancelled')
      AND p.id IN (SELECT value FROM json_each(w.card_ids_json)))
    THEN 'Die Ausgangskarte hat einen eigenen Ablauf. Kläre zuerst diesen Ablauf.'
  WHEN EXISTS (SELECT 1 FROM ${live ? occupiedSessions : "(SELECT card_id FROM sessions WHERE state='running')"} WHERE card_id=p.id)
    THEN 'Auf der Ausgangskarte läuft noch ein Agent.'
  WHEN p.wireframe_required=1 AND NOT EXISTS (SELECT 1 FROM card_wireframes WHERE card_id=p.id AND approved_revision=revision)
    THEN 'Gib zuerst den Entwurf der Ausgangskarte frei.'
  WHEN EXISTS (SELECT 1 FROM card_needs WHERE card_id=p.id AND wait=1 AND (creation_id IS NULL OR creation_id IN (SELECT creation_id FROM creation_checks)))
    THEN 'Der Ausgangskarte fehlt noch Material.'
  WHEN EXISTS (SELECT 1 FROM board_reviews WHERE card_id=p.id AND required=1)
    THEN 'Die verpflichtende Prüfung der Ausgangskarte muss erhalten bleiben. Prüfe zuerst die Aufteilung.'
END`;

/** Read the saved prerequisites for the card IDs in the targets CTE.
 * Split steps take precedence over manual links, then whiteboard links.
 * A workflow plan owns its own links while active. */
function savedLinks(includePlanLinks: boolean, targets: 'targets' | 'origins') {
  return `SELECT split.child_card_id, split.depends_on_card_id AS prerequisite_id, prerequisite.title,
      prerequisite.content_revision, prerequisite.project_id, 'split' AS source, split.created_at
    FROM card_splits split JOIN cards prerequisite ON prerequisite.id = split.depends_on_card_id
    WHERE split.child_card_id IN ${targets} AND split.depends_on_card_id IS NOT NULL
    UNION ALL
    SELECT relation.child_card_id, relation.prerequisite_card_id AS prerequisite_id, prerequisite.title,
      prerequisite.content_revision, prerequisite.project_id, 'manual' AS source, relation.created_at
    FROM card_run_dependencies relation JOIN cards prerequisite ON prerequisite.id = relation.prerequisite_card_id
    WHERE relation.child_card_id IN ${targets} AND (${includePlanLinks ? 1 : 0} OR NOT EXISTS (
      SELECT 1 FROM workflow_active_links active WHERE active.child=relation.child_card_id AND active.parent=relation.prerequisite_card_id))
    AND NOT EXISTS (
      SELECT 1 FROM card_splits split WHERE split.child_card_id = relation.child_card_id
        AND split.depends_on_card_id = relation.prerequisite_card_id)
    UNION ALL
    SELECT relation.child_card_id, relation.prerequisite_card_id AS prerequisite_id, prerequisite.title,
      prerequisite.content_revision, prerequisite.project_id, 'whiteboard' AS source, relation.created_at
    FROM whiteboard_edge_dependencies relation JOIN cards prerequisite ON prerequisite.id = relation.prerequisite_card_id
    WHERE relation.child_card_id IN ${targets} AND NOT EXISTS (
      SELECT 1 FROM card_splits split WHERE split.child_card_id = relation.child_card_id
        AND split.depends_on_card_id = relation.prerequisite_card_id)
      AND NOT EXISTS (SELECT 1 FROM card_run_dependencies manual WHERE manual.child_card_id = relation.child_card_id
        AND manual.prerequisite_card_id = relation.prerequisite_card_id)`;
}

/** A split changes the endpoints of a local run, never the saved links. An entry part
 * inherits the inputs of its source. Each terminal part supplies its own result.
 * UNION also bounds traversal of old malformed data. Keep the saved endpoints for
 * editing, exports and teams. In particular a plan must never acquire a new owner. */
export function runDependencyQuery(includePlanLinks = false, resolveSplits = !includePlanLinks, mode?: 'proposed' | 'live') {
  if (!resolveSplits) return savedLinks(includePlanLinks, 'targets');
  return `SELECT * FROM (
    WITH RECURSIVE parts(parent,child,previous,at) AS NOT MATERIALIZED (
      SELECT s.parent_card_id,s.child_card_id,s.depends_on_card_id,s.created_at
      FROM card_splits s JOIN cards c ON c.id=s.child_card_id JOIN cards p ON p.id=s.parent_card_id
      WHERE c.project_id=p.project_id AND c.archived_at IS NULL AND c.id NOT IN (SELECT card_id FROM local_card_trash)
        AND c.project_id NOT IN (SELECT project_id FROM team_projects)
        AND s.depends_on_card_id IS NOT s.parent_card_id
    ), entries(child,origin,at) AS (
      SELECT id,id,'' FROM cards WHERE id IN targets
      UNION SELECT e.child,s.parent,max(e.at,s.at) FROM entries e JOIN parts s ON s.child=e.origin WHERE s.previous IS NULL
    ), origins AS (SELECT origin FROM entries),
    saved AS (${savedLinks(includePlanLinks, 'origins')}${mode === 'proposed' ? `
      UNION ALL SELECT @child,id,title,content_revision,project_id,'manual','' FROM cards WHERE id=@first` : ''}),
    ends AS NOT MATERIALIZED (
      SELECT s.* FROM parts s WHERE NOT EXISTS (SELECT 1 FROM parts t WHERE t.parent=s.parent AND t.previous=s.child)
    ), links(child,first,source,at) AS (
      SELECT e.child,d.prerequisite_id,CASE WHEN e.origin=e.child THEN d.source ELSE 'split' END,max(d.created_at,e.at)
      FROM entries e JOIN saved d ON d.child_card_id=e.origin
      UNION SELECT l.child,s.child,'split',max(l.at,s.at) FROM links l JOIN ends s ON s.parent=l.first
    ), boundaries(child,parent) AS (
      -- Only entry parts inherit inputs. Every part remains subject to holds
      -- on the entire original, even after its own predecessor was accepted.
      SELECT s.child,s.parent FROM parts s WHERE s.child IN targets
      UNION SELECT l.child,l.first FROM links l WHERE EXISTS (SELECT 1 FROM parts s WHERE s.parent=l.first)
      UNION SELECT b.child,s.parent FROM boundaries b JOIN parts s ON s.child=b.parent
    ), holds AS MATERIALIZED (
      SELECT b.child,b.parent,${splitHold(mode === 'live')} AS reason FROM boundaries b JOIN cards p ON p.id=b.parent
    ), resolved AS (
      SELECT child,first,source,at,NULL AS reason FROM links WHERE NOT EXISTS (SELECT 1 FROM ends WHERE parent=first)
      UNION ALL SELECT child,parent,'split','',reason FROM holds WHERE reason IS NOT NULL
    )
    SELECT r.child AS child_card_id,r.first AS prerequisite_id,c.title,c.content_revision,c.project_id,
      CASE WHEN max(r.source='split') THEN 'split' ELSE min(r.source) END AS source,max(r.at) AS created_at,
      -- A reason alone blocks a start, but is not a link. Count each real endpoint
      -- once even when several paths reach it or it also carries a hold.
      max(r.reason IS NULL)=0 AS hold_only,
      CASE WHEN sum(max(r.reason IS NULL)) OVER (PARTITION BY r.child)>8 THEN '${limit}' ELSE max(r.reason) END AS split_block
    FROM resolved r JOIN cards c ON c.id=r.first GROUP BY r.child,r.first
  )`;
}

export function hasSplits(db: Database.Database, projectId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM cards c JOIN card_splits s ON s.child_card_id=c.id
    WHERE c.project_id=? AND c.project_id NOT IN (SELECT project_id FROM team_projects) LIMIT 1`).get(projectId);
}

/** Test only the two endpoints that could change: a part waiting on its source's
 * inputs, or a card waiting on an original that has been split. */
export function splitEndpoints(db: Database.Database, targets: readonly string[], inputs: readonly string[]): boolean {
  if (!db.prepare('SELECT 1 FROM card_splits LIMIT 1').get()) return false;
  return !!db.prepare(`SELECT 1 FROM card_splits s JOIN cards c ON c.id=s.child_card_id
    WHERE (s.child_card_id IN (SELECT value FROM json_each(?)) OR s.parent_card_id IN (SELECT value FROM json_each(?)))
    AND c.project_id NOT IN (SELECT project_id FROM team_projects) LIMIT 1`).get(JSON.stringify(targets), JSON.stringify(inputs));
}

/** Include both sides in the preview token. A new outgoing link does not touch the
 * original card's timestamp, but the split will change what its successor waits for. */
export function splitBasis(db: Database.Database, projectId: string, id: string) {
  const reason = db.prepare(`SELECT ${splitHold()} FROM cards p WHERE p.id=?`).pluck().get(id);
  if (typeof reason === 'string') throw Error(reason);
  if (cardSessionOccupied(db, id)) throw Error('Warte, bis der Agent der Ausgangskarte beendet ist.');
  return db.prepare(`WITH targets AS (SELECT id FROM cards WHERE project_id=?)
    SELECT child_card_id,prerequisite_id,source,created_at FROM (${savedLinks(true, 'targets')})
    WHERE child_card_id=? OR prerequisite_id=? ORDER BY child_card_id,prerequisite_id`).all(projectId, id, id);
}

/** Editing a board link after a split must not introduce a cycle through an entry or terminal part. */
export function checkSplitOrder(db: Database.Database, projectId: string, proposed?: { child: string; first: string }): void {
  if (!hasSplits(db, projectId)) return;
  const rows = db.prepare(`WITH targets AS (SELECT id FROM cards WHERE project_id=@projectId)
    ${runDependencyQuery(true, true, proposed && 'proposed')}`).all({ projectId, ...proposed }) as { child_card_id: string; prerequisite_id: string; split_block: string | null; hold_only: number }[];
  const edges = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.hold_only) continue;
    if (row.split_block === limit) throw Error(limit);
    const parents = edges.get(row.child_card_id) ?? new Set<string>();
    edges.set(row.child_card_id, parents.add(row.prerequisite_id));
  }
  const complete = new Set<string>(), open = new Set<string>();
  const visit = (id: string) => {
    if (complete.has(id)) return;
    if (open.has(id)) throw Error('Diese Abhängigkeit würde über eine Teilkarte einen Zyklus erzeugen.');
    open.add(id);
    for (const parent of edges.get(id) ?? []) visit(parent);
    open.delete(id);
    complete.add(id);
  };
  for (const id of edges.keys()) visit(id);
}
