import type { CardWorkspaceChoice, CardWorkspaceView } from '../shared/card-workspace';
import { TEAM_BASE_OWN_FOLDER } from '../shared/team-card-base';
import { cardWorkspace, saveCardWorkspace, savedCardWorkspace } from './card-workspace';
import { branchExists, branchName, branchOverview, cardBase, checkedOutRef, defaultsOf, git, gitDefaults, isBranch, movedBranch,
  repositoryOf, standardOwnFolder, unlessSlow, type Repository } from './git-defaults';
import { repositoryRequired } from './project-repository-run';
import type { StudioStore } from './store';

const nothing: CardWorkspaceChoice = { folder: null, baseRef: null };
const inTeam = (store: StudioStore, projectId: string) => Boolean(store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId));

/** What the next run of this card would do. It reads Git and creates neither a folder nor a branch. */
export function cardWorkspaceView(store: StudioStore, cardId: string): CardWorkspaceView {
  const card = store.card(cardId), choice = cardWorkspace(store.db, cardId) ?? nothing;
  let repository: Repository | null;
  try { repository = repositoryOf(store.project(card.projectId).path); } catch (error) { repository = unlessSlow(error, null); }
  const defaults = repository && defaultsOf(store, repository.id);
  const last = store.latestSession(cardId), standardOwn = defaults ? standardOwnFolder(store, cardId, defaults) : false;
  const own = choice.folder ? choice.folder === 'own' : standardOwn;
  const view: CardWorkspaceView = { cardId, repository: false, choice, own, standardOwn,
    ranBefore: last !== null && standardOwn === (last.worktreePath !== null), standardBase: null, base: null, baseMissing: null, checkedOut: null, existing: store.cardWorktree(cardId) !== null, branches: [],
    inTeam: inTeam(store, card.projectId), repositoryBases: repositoryRequired(store.db, card.projectId), earlierBase: null, moved: null };
  if (!repository || !defaults) return view;
  const repositoryPath = repository.root;
  let overview: ReturnType<typeof branchOverview>;
  try { overview = branchOverview(repositoryPath); } catch (error) { return unlessSlow(error, view); }
  const { branches, current } = overview;
  // Detached, unborn, hidden or beyond the branch list limit. Ask Git directly in these cases.
  const ref = current?.ref ?? checkedOutRef(repositoryPath);
  const checkedOut = ref && branchName(ref);
  const wanted = choice.baseRef ?? defaults.baseRef;
  const earlier = view.inTeam && !choice.team && !choice.baseRef ? savedCardWorkspace(store.db, cardId)?.baseRef ?? null : null;
  Object.assign(view, { repository: true, checkedOut, branches, earlierBase: earlier, moved: choice.team ? movedBranch(repositoryPath, choice.team, branches) : null, standardBase: defaults.baseRef ? branchName(defaults.baseRef) : checkedOut });
  try {
    const selected = choice.team || (wanted && wanted !== ref) ? cardBase(store, card.projectId, cardId) : null;
    view.base = selected ?? { name: checkedOut ?? 'HEAD', commit: current?.commit ?? git(repositoryPath, 'rev-parse', '--verify', 'HEAD') };
  } catch (error) { view.baseMissing = unlessSlow(error, choice.team ? choice.team.branch : wanted ? branchName(wanted) : checkedOut ?? 'HEAD'); }
  return view;
}

/** Saves where later runs of this card work. It starts nothing, and folders and branches stay as they are. */
export function setCardWorkspace(store: StudioStore, input: { projectId: string; cardId: string; choice: CardWorkspaceChoice }): CardWorkspaceView {
  if (!input || typeof input.cardId !== 'string' || typeof input.projectId !== 'string') throw new Error('Diese Karte ist nicht verfügbar.');
  const { folder, baseRef } = input.choice ?? {};
  if (![null, 'own', 'project'].includes(folder) || (baseRef !== null && !isBranch(baseRef))) throw new Error('Diese Arbeitsumgebung ist ungültig.');
  const card = store.card(input.cardId);
  if (card.projectId !== input.projectId) throw new Error('Die Karte gehört nicht zum gewählten Projekt.');
  if (card.archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
  const before = cardWorkspace(store.db, card.id) ?? nothing;
  if (inTeam(store, card.projectId)) {
    // Here only the folder belongs to this device. The base goes through the team.
    if (folder === 'project' && before.team) throw new Error(TEAM_BASE_OWN_FOLDER);
    if (folder === 'own') gitDefaults(store, card.projectId);
    saveCardWorkspace(store.db, card.id, { folder, baseRef: savedCardWorkspace(store.db, card.id)?.baseRef ?? null });
    return cardWorkspaceView(store, card.id);
  }
  if (folder === 'own' || baseRef) {
    const { repositoryPath } = gitDefaults(store, card.projectId);
    if (baseRef && baseRef !== before.baseRef && !branchExists(repositoryPath, baseRef)) throw new Error('Diesen Branch gibt es nicht.');
  }
  // A folder keeps its base. Only when that branch is gone, comparing and updating need another one.
  if (baseRef !== before.baseRef && store.cardWorktree(card.id) && !cardWorkspaceView(store, card.id).baseMissing) throw new Error('Diese Karte hat schon einen Arbeitsordner. Seine Basis bleibt.');
  saveCardWorkspace(store.db, card.id, { folder, baseRef });
  return cardWorkspaceView(store, card.id);
}
