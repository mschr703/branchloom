import type Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import type { RunDependency } from '../shared/parallel-runs';
import type { MissingPredecessorCode } from '../shared/start-package';
import { cardBase, commitOf, git } from './git-defaults';
import { cardRunGate } from './parallel-runs';
import { includes, pastRuns } from './run-handoff';
import type { StudioStore } from './store';
import { coordinationForCard } from './team-coordination';
import { memberCode } from './team-member-code';
import { cleanStatus } from './worktree-basis-guards';
import { standingExtras } from './worktree-extras';

export function installPredecessorCode(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS missing_code_confirmations (
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    prerequisite_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    state TEXT NOT NULL, confirmed_at TEXT NOT NULL,
    PRIMARY KEY (card_id, prerequisite_card_id)
  );`);
}

export interface Predecessor {
  cardId: string;
  title: string;
  revision: number;
  /** What let the next card go on. */
  by: Exclude<RunDependency['status'], 'blocked'>;
}

/** The cards this one waits for directly and that are done. Whatever came before them is in the code and in their own handoff. */
export function predecessors(store: StudioStore, cardId: string): Predecessor[] {
  const done = new Map<string, Predecessor['by']>();
  for (const { prerequisiteCardId, status } of cardRunGate(store, cardId).dependencies) if (status !== 'blocked') done.set(prerequisiteCardId, status);
  // While a plan is open it holds its links itself. The step before counts once its whole route is through.
  const planned = store.db.prepare(`SELECT source.card_id FROM workflow_plan_members member
    JOIN workflows child ON child.id = member.workflow_id AND child.state NOT IN ('done','cancelled')
    JOIN json_each(member.after_json) link
    JOIN workflows parent ON parent.id = link.value AND parent.state = 'done' AND parent.current_step >= json_array_length(parent.steps_json)
    JOIN workflow_plan_members source ON source.workflow_id = parent.id AND source.run_id = member.run_id
    WHERE member.card_id = ? AND source.card_id <> member.card_id`).pluck().all(cardId) as string[];
  for (const id of planned) if (!done.has(id)) done.set(id, 'workflow');
  const read = store.db.prepare('SELECT title, content_revision AS revision FROM cards WHERE id = ? AND id NOT IN (SELECT card_id FROM local_card_trash)');
  return [...done].flatMap(([id, by]) => {
    const card = read.get(id) as Pick<Predecessor, 'title' | 'revision'> | undefined;
    return card ? [{ cardId: id, ...card, by }] : [];
  });
}

export interface PredecessorCode {
  /** The commit that holds its work, if it made one. */
  commit: string | null;
  /** Why its code is not where this start works. Null when it is there, or when there is none. */
  reason: MissingPredecessorCode['reason'] | null;
  /** This start works in the project folder too and finds changes there that have no commit yet. */
  loose?: true;
}

/** Where a start works. `base` is what a folder of its own is made from. */
export interface Place { project: string; commit: string; base: string; own: boolean }

/** Null when there is nothing to compare. A broken base is named by the start itself. */
function startPlace(store: StudioStore, cardId: string, ownFolder: boolean): Place | null {
  const { projectId } = store.card(cardId), project = store.project(projectId).path, head = commitOf(project, 'HEAD');
  if (!head) return null;
  if (!ownFolder) return { project, commit: head, base: head, own: false };
  let base: string;
  try { base = cardBase(store, projectId, cardId)?.commit ?? head; } catch { return null; }
  const tree = store.cardWorktree(cardId);
  return { project, commit: (tree && commitOf(project, `refs/heads/${tree.branch}`)) ?? base, base, own: true };
}

const literal = (path: string) => [`:(top,literal)${path}`, `:(literal)${path}`];

export function codeOf(store: StudioStore, cardId: string, place: Place): PredecessorCode {
  const elsewhere = memberCode(store, cardId, place);
  if (elsewhere) return elsewhere;
  const runs = pastRuns(store, cardId, 5), last = runs.find((run) => run.git)?.git ?? null, tree = store.cardWorktree(cardId);
  const head = tree ? commitOf(place.project, `refs/heads/${tree.branch}`) : last?.head ?? null;
  const commit = head && (head !== last?.head || runs.some((run) => run.git?.committed)) ? head : null;
  const there = commit === null || includes(place.project, commit, place.commit);
  if (there === null) return { commit, reason: 'unknown' };
  if (!there) return { commit, reason: place.commit !== place.base && includes(place.project, commit!, place.base) ? 'behind' : 'apart' };
  if (tree) {
    // Without its folder nothing is left that could still be taken over.
    if (!existsSync(tree.path)) return { commit, reason: null };
    try { return { commit, reason: git(tree.path, ...cleanStatus('project', standingExtras(store, cardId, tree.path))) ? 'uncommitted' : null }; }
    catch { return { commit, reason: 'unknown' }; }
  }
  if (!last?.dirty) return { commit, reason: null };
  // It worked in the project folder. A folder of its own starts from a commit and has none of those changes.
  const files = last.fileCount > last.files.length ? [] : last.files.flatMap(literal);
  try {
    if (!git(place.project, 'status', '--porcelain=v1', '--untracked-files=all', ...(files.length ? ['--', ...files] : []))) return { commit, reason: null };
    return place.own ? { commit, reason: 'project' } : { commit, reason: null, loose: true };
  } catch { return { commit, reason: 'unknown' }; }
}

/** Compares with the folder this start works in, also when that folder does not exist yet. Reads only. */
export function predecessorCode(store: StudioStore, cardId: string, ownFolder: boolean, cards = predecessors(store, cardId)): Map<string, PredecessorCode> {
  const place = cards.length ? startPlace(store, cardId, ownFolder) : null;
  return new Map(place ? cards.map((card) => [card.cardId, codeOf(store, card.cardId, place)]) : []);
}

const stateOf = ({ reason, commit }: PredecessorCode) => `${reason}:${commit ?? ''}`;

/** The cards before whose code this start would not find. */
export function missingPredecessorCode(store: StudioStore, cardId: string, ownFolder: boolean, cards = predecessors(store, cardId),
  code = predecessorCode(store, cardId, ownFolder, cards)): MissingPredecessorCode[] {
  const confirmed = store.db.prepare('SELECT state FROM missing_code_confirmations WHERE card_id = ? AND prerequisite_card_id = ?').pluck();
  return cards.flatMap((card) => {
    const found = code.get(card.cardId);
    return found?.reason ? [{ cardId: card.cardId, title: card.title, reason: found.reason, accepted: confirmed.get(cardId, card.cardId) === stateOf(found) }] : [];
  });
}

/** Before a single start the person decides. `withoutCode` names the cards they agreed to go on without, and that holds until those cards change. */
export function assertPredecessorCode(store: StudioStore, cardId: string, ownFolder: boolean, withoutCode: readonly string[] = []): void {
  reviewPredecessorCode(store, cardId, ownFolder, withoutCode)?.remember();
}

/** A queued request may accept only the missing commits and reasons seen when it was made. */
export function reviewPredecessorCode(store: StudioStore, cardId: string, ownFolder: boolean, withoutCode: readonly string[] = []) {
  // A team agreement decides about the order of its cards itself.
  if (coordinationForCard(store, cardId)) return;
  const cards = predecessors(store, cardId), code = predecessorCode(store, cardId, ownFolder, cards);
  const open = missingPredecessorCode(store, cardId, ownFolder, cards, code).filter((item) => !item.accepted);
  const refused = open.find((item) => !withoutCode.includes(item.cardId));
  if (refused) throw new Error(`Der Code der Vorgängerkarte „${refused.title}“ fehlt im Arbeitsordner. Übernimm ihn zuerst oder starte diese Karte in ihrem Kartenfenster ohne ihn.`);
  if (!open.length) return;
  const states = new Map(open.map(item => [item.cardId, stateOf(code.get(item.cardId)!)] as const));
  return { states, remember: store.db.transaction(() => {
    const save = store.db.prepare(`INSERT INTO missing_code_confirmations (card_id, prerequisite_card_id, state, confirmed_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(card_id, prerequisite_card_id) DO UPDATE SET state = excluded.state, confirmed_at = excluded.confirmed_at`);
    for (const [id, state] of states) save.run(cardId, id, state, new Date().toISOString());
  }) };
}
