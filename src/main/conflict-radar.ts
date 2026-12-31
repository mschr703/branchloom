import type { ConflictRadarPeer, ConflictRadarResult, ProjectConflictIssue, ProjectConflictPair, ProjectConflictRadarResult } from '../shared/conflict-radar';
import type { Session } from '../shared/types';
import { cardBases } from './git-defaults';
import type { CardWorktree, StudioStore } from './store';
import { changedPaths, CHECK_BUDGET_MS, git, head, overlap, samePath, verifiedCardWorktree, verifiedWorktree } from './worktree-inspection';
import { inspectBasis, localProject } from './worktree-basis';
import { removedFolder } from './worktree-removal';
import type { CardBasis } from '../shared/worktree-basis';

export { changedPaths };
const MAX_PROJECT_RUNS = 20;
const MAX_VISIBLE_PAIRS = 12;

/** A folder that somebody else deleted has no sentence of its own. The system would name it with its path, in English. */
function failed(error: unknown): string {
  if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return 'Gespeicherter Karten-Worktree fehlt.';
  return error instanceof Error ? error.message : 'Git-Prüfung fehlgeschlagen.';
}

/** Compares a card with every other card folder, also after its agent has stopped. A folder that Branchloom took away
 * holds nothing any more. Cards with a running agent come first, then the newest, in case the time is too short for all. */
export async function reviewCardWorktreeConflicts(store: StudioStore, cardId: string): Promise<ConflictRadarResult> {
  const card = store.card(cardId);
  const checkedAt = new Date().toISOString();
  const records = store.cardWorktreesForProject(card.projectId).filter((item) => !removedFolder(store, item));
  const own = records.find((item) => item.cardId === cardId);
  const base = { cardId, sessionId: null, checkedAt, ownChangedCount: null, peers: [] as ConflictRadarPeer[], scope: 'all-worktrees' as const };
  if (!own) return { ...base, state: 'idle', reason: 'Für diese Karte gibt es noch keinen Git-Worktree.' };
  const running = new Set(store.runningSessionsForProject(card.projectId).map((item) => item.cardId));
  const others = records.filter((item) => item.cardId !== cardId).reverse()
    .sort((left, right) => Number(running.has(right.cardId)) - Number(running.has(left.cardId)));

  const deadline = Date.now() + CHECK_BUDGET_MS;
  const project = store.project(card.projectId);
  let targetRoot = '';
  let targetCommon = '';
  let ownPaths: Set<string>;
  let ownReason: string | null = null;
  let targetHead = '';
  const baseOf = cardBases(store, card.projectId);
  try {
    targetRoot = (await git(project.path, ['rev-parse', '--show-toplevel'], deadline)).trim();
    targetCommon = (await git(targetRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'], deadline)).trim();
    targetHead = await head(targetRoot, deadline);
    const path = await verifiedCardWorktree(store, own, targetRoot, targetCommon, deadline);
    ownPaths = await changedPaths(path, targetRoot, deadline, baseOf(cardId)?.commit ?? targetHead);
  } catch (error) { return { ...base, state: 'unknown', reason: failed(error) }; }

  const compare = async (record: CardWorktree): Promise<ConflictRadarPeer[]> => {
    let title = 'Unbekannte Karte';
    try {
      title = store.card(record.cardId).title;
      const path = await verifiedCardWorktree(store, record, targetRoot, targetCommon, deadline);
      if (await samePath(own.path, path)) throw new Error('Beide Karten teilen denselben Worktree.');
      const otherPaths = await changedPaths(path, targetRoot, deadline, baseOf(record.cardId)?.commit ?? targetHead);
      const commonPaths = overlap(ownPaths, otherPaths);
      return [{ cardId: record.cardId, cardTitle: title, sessionId: null, state: commonPaths.length ? 'overlap' : 'clear', changedCount: otherPaths.size, commonPaths: commonPaths.slice(0, 30), commonCount: commonPaths.length, reason: null }];
    } catch (error) {
      // Out of time is no finding about this card. All of them are counted together below.
      if (Date.now() >= deadline) return [];
      return [{ cardId: record.cardId, cardTitle: title, sessionId: null, state: 'unknown', changedCount: null, commonPaths: [], commonCount: 0, reason: failed(error) }];
    }
  };
  const peers: ConflictRadarPeer[] = [];
  for (let start = 0; start < others.length; start += 4) peers.push(...(await Promise.all(others.slice(start, start + 4).map(compare))).flat());
  const missed = others.length - peers.length;
  try {
    if (await head(targetRoot, deadline) !== targetHead) ownReason = 'Ziel-Commit hat sich während der Prüfung geändert.';
  } catch { ownReason = 'Ziel-Commit konnte nach der Prüfung nicht erneut gelesen werden.'; }
  if (missed) ownReason = `Die Zeit reichte nicht für alle. ${missed} ${missed === 1 ? 'Karte ist' : 'Karten sind'} nicht verglichen.`;
  const state = peers.some((peer) => peer.state === 'overlap') ? 'overlap' : peers.some((peer) => peer.state === 'unknown') || ownReason ? 'unknown' : 'clear';
  return { ...base, state, ownChangedCount: ownPaths.size, peers, reason: ownReason ?? (others.length ? null : 'Keine weitere Karte hat einen gespeicherten Worktree.') };
}

/** Read-only snapshot. Never starts, stops, merges or changes an agent session. */
export async function reviewCardConflicts(store: StudioStore, cardId: string, running: Session[]): Promise<ConflictRadarResult> {
  const card = store.card(cardId);
  const checkedAt = new Date().toISOString();
  const current = running.find((item) => item.cardId === cardId && item.projectId === card.projectId && item.state === 'running');
  if (!current) return { cardId, sessionId: null, checkedAt, state: 'idle', ownChangedCount: null, peers: [], reason: 'Diese Karte hat derzeit keinen laufenden Agenten.' };
  const otherRuns = running.filter((item) => item.cardId !== cardId && item.projectId === card.projectId && item.state === 'running');
  if (!otherRuns.length) return { cardId, sessionId: current.id, checkedAt, state: 'clear', ownChangedCount: null, peers: [], reason: 'Keine weitere Karte hat gerade einen laufenden Agenten.' };
  if (otherRuns.length > 20) return { cardId, sessionId: current.id, checkedAt, state: 'unknown', ownChangedCount: null, peers: [], reason: 'Mehr als 20 parallele Sitzungen; diese Prüfung wäre unvollständig.' };

  const project = store.project(card.projectId);
  const deadline = Date.now() + CHECK_BUDGET_MS;
  let ownPaths: Set<string> | null = null;
  let ownReason: string | null = null;
  let targetRoot = '';
  let targetCommon = '';
  const baseOf = cardBases(store, card.projectId);
  try {
    targetRoot = (await git(project.path, ['rev-parse', '--show-toplevel'], deadline)).trim();
    targetCommon = (await git(targetRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'], deadline)).trim();
    const path = await verifiedWorktree(store, current, targetRoot, targetCommon, deadline);
    ownPaths = await changedPaths(path, targetRoot, deadline, baseOf(cardId)?.commit);
  } catch (error) { ownReason = error instanceof Error ? error.message : 'Git-Prüfung fehlgeschlagen.'; }

  const peers: ConflictRadarPeer[] = [];
  for (const peer of otherRuns) {
    let cardTitle = 'Unbekannte Karte';
    try {
      cardTitle = store.card(peer.cardId).title;
      if (!ownPaths) throw new Error(ownReason ?? 'Diese Karte konnte nicht geprüft werden.');
      if (!peer.worktreePath) throw new Error('Andere Sitzung verwendet keinen isolierten Worktree.');
      const path = await verifiedWorktree(store, peer, targetRoot, targetCommon, deadline);
      if (await samePath(current.worktreePath!, peer.worktreePath)) throw new Error('Beide Sitzungen teilen denselben Worktree.');
      const otherPaths = await changedPaths(path, targetRoot, deadline, baseOf(peer.cardId)?.commit);
      const commonPaths = overlap(ownPaths, otherPaths);
      peers.push({ cardId: peer.cardId, cardTitle, sessionId: peer.id, state: commonPaths.length ? 'overlap' : 'clear', changedCount: otherPaths.size, commonPaths: commonPaths.slice(0, 30), commonCount: commonPaths.length, reason: null });
    } catch (error) {
      peers.push({ cardId: peer.cardId, cardTitle, sessionId: peer.id, state: 'unknown', changedCount: null, commonPaths: [], commonCount: 0, reason: error instanceof Error ? error.message : 'Git-Prüfung fehlgeschlagen.' });
    }
  }
  const state = peers.some((peer) => peer.state === 'overlap') ? 'overlap' : peers.some((peer) => peer.state === 'unknown') ? 'unknown' : 'clear';
  return { cardId, sessionId: current.id, checkedAt, state, ownChangedCount: ownPaths?.size ?? null, peers, reason: ownReason };
}

/** One bounded project-wide snapshot; each worktree is read once. */
export async function reviewProjectConflicts(store: StudioStore, projectId: string): Promise<ProjectConflictRadarResult> {
  const project = store.project(projectId);
  const checkedAt = new Date().toISOString();
  const running = store.runningSessionsForProject(projectId);
  const base = { projectId, checkedAt, runningCount: running.length, pairCount: 0, pairs: [] as ProjectConflictPair[], issues: [] as ProjectConflictIssue[], reason: null as string | null };
  const local = localProject(store, projectId);
  if (!running.length || (running.length === 1 && (!local || !running[0]!.worktreePath))) return { ...base, state: 'idle' };
  if (running.length > MAX_PROJECT_RUNS) return { ...base, state: 'unknown', reason: `Mehr als ${MAX_PROJECT_RUNS} laufende Sitzungen; projektweite Prüfung wäre unvollständig.` };

  const deadline = Date.now() + CHECK_BUDGET_MS;
  let targetRoot: string;
  let targetCommon: string;
  let projectHead: string;
  let prefix: string;
  const baseOf = cardBases(store, projectId);
  try {
    targetRoot = (await git(project.path, ['rev-parse', '--show-toplevel'], deadline)).trim();
    targetCommon = (await git(targetRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'], deadline)).trim();
    projectHead = await head(targetRoot, deadline);
    prefix = (await git(project.path, ['rev-parse', '--show-prefix'], deadline)).trimEnd();
  } catch (error) {
    return { ...base, state: 'unknown', reason: error instanceof Error ? error.message : 'Projekt-Git-Status konnte nicht gelesen werden.' };
  }

  const inspected: Array<{ session: Session; title: string; path: string | null; paths: Set<string> | null }> = [];
  const issues: ProjectConflictIssue[] = [];
  const basisChanges: CardBasis[] = [];
  const issueKeys = new Set<string>();
  const addIssue = (cardId: string, cardTitle: string, reason: string) => {
    const key = `${cardId}\0${reason}`;
    if (!issueKeys.has(key)) { issueKeys.add(key); issues.push({ cardId, cardTitle, reason }); }
  };
  for (let start = 0; start < running.length; start += 4) {
    const batch = running.slice(start, start + 4);
    const results = await Promise.all(batch.map(async (session) => {
      let title = 'Unbekannte Karte';
      try { title = store.card(session.cardId).title; } catch { /* Report the Git issue below if present. */ }
      try {
        const path = await verifiedWorktree(store, session, targetRoot, targetCommon, deadline);
        const since = baseOf(session.cardId)?.commit;
        if (local) {
          const record = store.cardWorktree(session.cardId);
          if (!record || record.path !== path) throw new Error('Karten-Worktree hat sich geändert.');
          const { paths, basis } = await inspectBasis(store, record, since ?? projectHead, prefix, deadline, session.id);
          return { session, title, path, paths, basis, from: since ?? projectHead, reason: null };
        }
        return { session, title, path, paths: await changedPaths(path, targetRoot, deadline, since ?? projectHead), reason: null };
      } catch (error) {
        return { session, title, path: null, paths: null, reason: error instanceof Error ? error.message : 'Git-Prüfung fehlgeschlagen.' };
      }
    }));
    for (const result of results) {
      inspected.push(result);
      if (result.basis && result.basis.comparedFrom !== result.from) basisChanges.push(result.basis);
      if (result.reason) addIssue(result.session.cardId, result.title, result.reason);
    }
  }

  const pairs: ProjectConflictPair[] = [];
  let pairCount = 0;
  let reason: string | null = null;
  compare: for (let left = 0; left < inspected.length; left += 1) {
    const a = inspected[left]!;
    if (!a.paths || !a.path) continue;
    for (let right = left + 1; right < inspected.length; right += 1) {
      if (Date.now() >= deadline) { reason = 'Zeitlimit für den Vergleich aller Kartenpaare erreicht.'; break compare; }
      const b = inspected[right]!;
      if (!b.paths || !b.path) continue;
      try {
        if (await samePath(a.path, b.path)) {
          addIssue(b.session.cardId, b.title, 'Zwei laufende Sitzungen teilen denselben Worktree.');
          continue;
        }
      } catch {
        addIssue(b.session.cardId, b.title, 'Worktree-Gleichheit konnte nicht geprüft werden.');
        continue;
      }
      const commonPaths = overlap(a.paths, b.paths);
      if (!commonPaths.length) continue;
      pairCount += 1;
      if (pairs.length < MAX_VISIBLE_PAIRS) pairs.push({ leftCardId: a.session.cardId, leftCardTitle: a.title,
        rightCardId: b.session.cardId, rightCardTitle: b.title, commonPaths: commonPaths.slice(0, 12), commonCount: commonPaths.length });
    }
  }
  try {
    if (await head(targetRoot, deadline) !== projectHead || local !== localProject(store, projectId)) {
      return { ...base, state: 'unknown', reason: 'Projektstand hat sich während der Prüfung geändert.' };
    }
  } catch { return { ...base, state: 'unknown', reason: 'Projektstand konnte nicht erneut geprüft werden.' }; }
  return { ...base, state: pairCount ? 'overlap' : issues.length || reason ? 'unknown' : running.length < 2 ? 'idle' : 'clear',
    pairCount, pairs, issues, reason, basisChanges };
}
