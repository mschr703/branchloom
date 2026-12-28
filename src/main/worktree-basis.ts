import type { BasisChange, CardBasis } from '../shared/worktree-basis';
import type { CardWorktree, StudioStore } from './store';
import { inspectFileLinks } from './project-file-links';
import { diffPaths, git, head, normalize, observePaths, oid, overlap } from './worktree-inspection';

export function localProject(store: Pick<StudioStore, 'db'>, projectId: string): boolean {
  if (store.db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId)) return false;
  // The transfer service installs this table only in desktop stores. A pending
  // transfer and the local backup of a finished transfer are both reserved.
  return !store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_team_transfers'").get()
    || !store.db.prepare('SELECT 1 FROM project_team_transfers WHERE project_id=?').get(projectId);
}

function launchHead(store: StudioStore, record: CardWorktree, sessionId?: string): string | null {
  const row = store.db.prepare("SELECT s.id,s.worktree_path,e.git_head,e.git_scope FROM sessions s LEFT JOIN session_run_evidence e ON e.session_id=s.id WHERE s.card_id=? AND s.project_id=? AND s.started_at>=? ORDER BY s.started_at DESC,s.rowid DESC LIMIT 1")
    .get(record.cardId, record.projectId, record.createdAt) as { id: string; worktree_path: string; git_head: string | null; git_scope: string } | undefined;
  if (sessionId && row?.id !== sessionId) throw new Error('Der laufende Auftrag hat sich geändert.');
  if (!row || row.worktree_path !== record.path || row.git_scope !== 'card-worktree' || !row.git_head || !oid.test(row.git_head)) return null;
  return row.git_head;
}

async function classify(store: StudioStore, record: CardWorktree, prefix: string, incoming: string[], edits: Set<string>,
  from: string, to: string, deadline: number) {
  const refs = store.db.prepare("SELECT kind,target FROM card_context_refs WHERE card_id=? AND project_id=? AND kind IN ('file','folder') ORDER BY kind,target LIMIT 101")
    .all(record.cardId, record.projectId) as Array<{ kind: 'file' | 'folder'; target: string }>;
  if (refs.length > 100) throw new Error('Zu viele Kartenbezüge.');
  const sources = refs.map(ref => ({ ...ref, key: ref.target === '.' && ref.kind === 'folder'
    ? prefix ? normalize(prefix.slice(0, -1)) + '/' : ''
    : normalize(prefix + ref.target) + (ref.kind === 'folder' ? '/' : '') }));
  const common = new Set(overlap(new Set(incoming.map(normalize)), edits));
  const related = new Map<string, string>();
  if (incoming.length && (sources.length || edits.size)) {
    const folder = store.project(record.projectId).path;
    const preferred = refs.filter(ref => ref.kind === 'file').map(ref => ref.target);
    // Both sides matter. A rename can remove the only import visible on one of them.
    for (const at of [from, to]) {
      const view = await inspectFileLinks(folder, at, preferred, deadline);
      for (const [path, links] of view.links) {
        const key = normalize(prefix + path);
        if (!edits.has(key) && !sources.some(source => source.kind === 'file' ? source.key === key : key.startsWith(source.key))) continue;
        for (const link of links) related.set(normalize(prefix + link.to), path);
      }
    }
  }
  const relevant: BasisChange[] = [];
  const other: BasisChange[] = [];
  for (const path of incoming) {
    const key = normalize(path);
    const ref = sources.find(item => item.kind === 'file' ? item.key === key : key.startsWith(item.key));
    if (common.has(key)) relevant.push({ path, source: 'edit', reference: null });
    else if (ref) relevant.push({ path, source: ref.kind, reference: ref.target });
    else if (related.has(key)) relevant.push({ path, source: 'file', reference: related.get(key)! });
    else other.push({ path, source: null, reference: null });
  }
  return { changes: [...relevant, ...other].slice(0, 20), changedCount: incoming.length, relevantCount: relevant.length };
}

/** Called only after checking the project and the worktree links. The common ancestor
 * isn't necessarily the revision a running agent actually saw when it started. */
export async function inspectBasis(store: StudioStore, record: CardWorktree, projectHead: string,
  prefix: string, deadline: number, sessionId?: string): Promise<{ paths: Set<string>; basis: CardBasis }> {
  const { paths, sourceHead, common } = await observePaths(record.path, projectHead, deadline);
  const launch = launchHead(store, record, sessionId);
  let comparedFrom = common;
  if (sessionId && launch && launch !== sourceHead && launch !== common) {
    const ancestor = (await git(record.path, ['merge-base', '--all', launch, common], deadline)).trim();
    if (!oid.test(ancestor)) throw new Error('Laufstart nicht mehr eindeutig vergleichbar.');
    if (ancestor === launch) comparedFrom = launch;
  }
  const incoming = comparedFrom === projectHead ? [] : await diffPaths(record.path, comparedFrom, projectHead, deadline);
  const changes = await classify(store, record, prefix, incoming, paths, comparedFrom, projectHead, deadline);
  const card = store.card(record.cardId);
  if (card.projectId !== record.projectId || !localProject(store, record.projectId)
    || (sessionId && store.session(sessionId).state !== 'running')
    || await head(record.path, deadline) !== sourceHead) throw new Error('Kartenstand hat sich während der Prüfung geändert.');
  return { paths, basis: {
    cardId: card.id, cardTitle: card.title, launchHead: launch, sourceHead, projectHead,
    commonHead: common, comparedFrom, relation: common === projectHead ? 'current' : common === sourceHead ? 'behind' : 'diverged',
    ...changes,
  } };
}
