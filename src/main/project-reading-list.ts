import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { Card } from '../shared/types';
import { questionFitsCard } from './agent-questions';
import { cardContextReferences } from './card-context';
import { cardBase, git } from './git-defaults';
import { pathsInCommit } from './git-paths';
import { sameDirectory, verifiedCardWorktreePath } from './git-worktree';
import { draftChanges, projectFileLinks, readingHints, withOwnDrafts, type ReadingHint } from './project-file-links';
import type { StudioStore } from './store';
import { localProject } from './worktree-basis';
import { names, oid } from './worktree-inspection';

interface Checkout { path: string; ownFolder: boolean; creates?: boolean }
interface Folder { path: string; at?: string }
interface Draft { path: string; card: string }
interface HandoffPaths { withheld?: ReadonlySet<string>; reported?: readonly string[]; previewHead?: string }
const unreadable = 'Some linked sources cannot be verified here. Check with the owner before relying on them.';
const refOf = (folder: Folder) => folder.at ?? git(folder.path, 'rev-parse', '--verify', 'HEAD');

/** Git and Windows can spell the same parent with long or 8.3 names. Only Git knows the project prefix. */
function projectFolder(tree: string, prefix: string) {
  const root = realpathSync.native(tree);
  if (!prefix) return root;
  const parts = prefix.replace(/\/$/, '').split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[:\\]/.test(part))) throw Error();
  const cwd = join(root, ...parts);
  if (realpathSync.native(cwd) !== cwd) throw Error();
  return cwd;
}

/** Never use a peer's name, task, text or new filenames. Only flag paths already in the approved snapshot. */
function parallelEdits(store: StudioStore, card: Card, project: string, commit: string, paths: string[]) {
  const running = store.db.prepare(`SELECT DISTINCT w.card_id AS id FROM card_worktrees w
    JOIN cards c ON c.project_id=w.project_id AND c.id=w.card_id
    JOIN sessions s ON s.card_id=w.card_id AND s.project_id=w.project_id AND s.worktree_path=w.path
    WHERE w.project_id=? AND w.card_id<>? AND s.state='running' AND c.archived_at IS NULL
      AND c.id NOT IN (SELECT card_id FROM local_card_trash) ORDER BY w.card_id LIMIT 9`).all(card.projectId, card.id) as { id: string }[];
  const drafts: Draft[] = [];
  if (!running.length) return { drafts, incomplete: false };
  const prefix = git(project, 'rev-parse', '--show-prefix');
  let incomplete = running.length > 8;
  for (const { id } of running.slice(0, 8)) {
    try {
      const tree = verifiedCardWorktreePath(store, { projectId: card.projectId, cardId: id });
      if (!tree) throw Error();
      const cwd = projectFolder(tree, prefix);
      const changed = draftChanges(cwd, commit, paths);
      for (const path of changed) if (paths.includes(path)) drafts.push({ path, card: id.slice(0, 8) });
    } catch { incomplete = true; }
  }
  return { drafts, incomplete };
}

function location(hint: ReadingHint) {
  const { path, reason, via, line } = hint;
  if (!via) return JSON.stringify(path) + (line ? ':' + line : '') + ' (' + reason + ')';
  const backwards = hint.reverse;
  return JSON.stringify(path) + (backwards ? ':' + line : '') + ' (' + reason + ' of '
    + JSON.stringify(via) + (backwards ? '' : ':' + line) + ')';
}

/** A reading suggestion is not evidence that the agent read anything. No excerpts leave the checkout here. */
export function projectReadingList(folder: Folder, references: string[], task: string,
  local?: { store: StudioStore; card: Card; own?: string }, { withheld, reported }: HandoffPaths = {}) {
  const unavailable = references.length ? unreadable : '';
  try {
    const commit = refOf(folder);
    let view = projectFileLinks(folder.path, commit, references);
    let changed: string[] | null = [];
    if (local?.own && [...view.files.keys()].some(path => !path.endsWith('.md'))) {
      try { ({ view, changed } = withOwnDrafts(view, local.own)); }
      catch { changed = null; }
    }
    const { hints, clipped } = readingHints(view, references, task, 10, withheld);
    // Drop redundant name matches after traversal so their dependencies and parallel edits still surface.
    const extra = hints.filter(hint => hint.reason !== 'linked' && !(hint.reason === 'possible match' && reported?.includes(hint.path)));
    const paths = hints.map(hint => hint.path);
    if (!paths.length) return references.some(path => changed?.includes(path)) ? unreadable : '';
    const observation = local ? parallelEdits(local.store, local.card, folder.path, commit, paths) : null;
    const tips: string[] = [];
    if (!changed) tips.push('Only the committed snapshot could be checked.');
    else if (changed.some(path => paths.includes(path))) tips.push('Includes uncommitted changes from this working folder. Recheck them before use.');
    for (const draft of observation?.drafts.slice(0, 3) ?? [])
      tips.push('- Parallel draft on card ' + draft.card + ' differs at ' + JSON.stringify(draft.path) + '. Confirm the interface with that card before relying on it.');
    if (observation?.incomplete) tips.push('Other active edits could not all be checked.');
    if (!references.length && !extra.length && !tips.length) return '';
    let shown = 0;
    for (const hint of extra) {
      const row = '- ' + location(hint);
      if (tips.join('\n').length + row.length > 1_100) break;
      tips.push(row);
      shown++;
    }
    const short = clipped || view.incomplete || shown < extra.length;
    return [
      'Possible sources at Git ' + commit.slice(0, 12) + '. Check originals and other uses. No match does not prove independence.',
      ...tips,
      short && 'Coverage is partial. Check other uses before finishing.',
      'Outside a sparse checkout, if allowed use git show <commit>:./<path> from the project folder. Report inaccessible sources and unresolved questions. No extra permissions.',
    ].filter(Boolean).join('\n');
  } catch { return unavailable; }
}

export function cardReadingList(store: StudioStore, card: Card, checkout: Checkout, references: string[], task: string, handoff?: HandoffPaths) {
  const path = store.project(card.projectId).path;
  try {
    let at: string | undefined, draft = checkout.creates ? undefined : path;
    if (checkout.ownFolder) {
      const own = verifiedCardWorktreePath(store, { projectId: card.projectId, cardId: card.id });
      if (!own || !sameDirectory(checkout.path, own)) throw Error();
      at = refOf({ path: own });
      draft = projectFolder(own, git(path, 'rev-parse', '--show-prefix'));
    } else if (checkout.creates) at = cardBase(store, card.projectId, card.id)?.commit;
    else if (checkout.path === path) at = handoff?.previewHead;
    return projectReadingList({ path, at }, references, task, localProject(store, card.projectId) ? { store, card, own: draft } : undefined, handoff);
  } catch { return references.length ? unreadable : ''; }
}

function changes(folder: string, from: string, to: string) {
  if (!oid.test(from) || !oid.test(to)) throw Error('Cannot verify context revisions.');
  return names(git(folder, 'diff', '--relative', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', from, to, '--', '.'));
}

/** Additional guard for automatic integration only. Existing review, tests and coordination checks remain mandatory. */
export function requireCurrentContext(store: StudioStore, cardId: string, source: string, target: string): void {
  const card = store.card(cardId), folder = store.project(card.projectId).path;
  if (store.db.prepare(`SELECT 1 FROM agent_questions q JOIN cards c ON c.id=q.card_id AND c.project_id=q.project_id
    WHERE q.card_id=? AND q.answer_id IS NULL AND q.delivery='open' AND ${questionFitsCard}`).get(cardId))
    throw Error('Resolve the open question on this card before automatic integration.');
  const linked = cardContextReferences(store, cardId).filter(entry => entry.kind === 'file' || entry.kind === 'folder');
  const refs = linked.map(entry => entry.kind === 'folder' ? entry.target + '/' : entry.target).filter(path => path !== './');
  if (linked.some(entry => !entry.available || entry.projectId !== card.projectId)
    || (refs.length && pathsInCommit(folder, source, refs)?.length !== refs.length))
    throw Error('A linked project source is unavailable. Review the card context before automatic integration.');
  const launch = store.db.prepare(`SELECT e.git_head FROM sessions s LEFT JOIN session_run_evidence e ON e.session_id=s.id
    WHERE s.card_id=? AND s.project_id=? ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`).pluck().get(cardId, card.projectId) as string | null;
  if (!launch || launch === target) return;
  if (!oid.test(launch) || !oid.test(target)) throw Error('Cannot verify the original project context.');
  const common = git(folder, 'merge-base', launch, target);
  if (common === target) return;
  const incoming = changes(folder, common, target);
  if (!incoming.length) return;
  const edited = changes(folder, target, source);
  const related = new Set([...edited, ...refs]);
  // Check both versions so removing an import or renaming its destination cannot hide an old dependency.
  for (const at of [launch, source]) {
    const view = projectFileLinks(folder, at, [...related]);
    if (view.incomplete) throw Error('The project changed and its references could only be checked in part. Review the combined result.');
    for (const path of [...related]) for (const link of view.links.get(path) ?? []) related.add(link.to);
  }
  if (incoming.some(path => related.has(path) || refs.some(ref => ref.endsWith('/') && path.startsWith(ref))))
    throw Error('A related project source changed during this run. Check the current interface before automatic integration.');
}
