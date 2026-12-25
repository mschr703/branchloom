import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { BasisBlock, BasisOutcome, CardBasisApproval, CardBasisPreview, CardBasisTarget } from '../shared/worktree-basis';
import { cardBase } from './git-defaults';
import type { StudioStore } from './store';
import { dropLinks, LINK_STAYS } from './linked-folders';
import { inspectBasis, localProject } from './worktree-basis';
import { activity, checkoutBlock, checkoutStamp, cleanStatus, isClean } from './worktree-basis-guards';
import { reserveBasisAdvance, settleBasisAdvance } from './worktree-basis-receipts';
import { standingExtras } from './worktree-extras';
import { removedFolder } from './worktree-removal';
import { CHECK_BUDGET_MS, diffPaths, git, gitEnvironment, gitOptions, head, verifiedCardWorktree } from './worktree-inspection';

interface Offer { token: string; expires: number; snapshot: string }
const offers = new WeakMap<StudioStore, Map<string, Offer>>();

function resolveCard(store: StudioStore, input: CardBasisTarget) {
  if (!input || typeof input.projectId !== 'string' || typeof input.cardId !== 'string'
    || !localProject(store, input.projectId)) throw new Error('Lokale Karte erforderlich.');
  const card = store.card(input.cardId);
  const record = store.cardWorktree(input.cardId);
  if (card.projectId !== input.projectId || card.archivedAt || (record && record.projectId !== card.projectId))
    throw new Error('Karte nicht verfügbar.');
  return record;
}

async function inspect(store: StudioStore, input: CardBasisTarget) {
  const record = resolveCard(store, input);
  if (!record || removedFolder(store, record)) return null;
  const before = activity(store, record);
  const deadline = Date.now() + CHECK_BUDGET_MS;
  const project = store.project(input.projectId);
  const targetRoot = (await git(project.path, ['rev-parse', '--show-toplevel'], deadline)).trim();
  const common = (await git(targetRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'], deadline)).trim();
  await verifiedCardWorktree(store, record, targetRoot, common, deadline);
  // With a chosen base branch the card follows that one. The project folder only has to stand still.
  const base = cardBase(store, input.projectId, input.cardId);
  const [folderHead, prefix, branch] = await Promise.all([
    head(targetRoot, deadline), git(project.path, ['rev-parse', '--show-prefix'], deadline),
    git(targetRoot, ['rev-parse', '--symbolic-full-name', 'HEAD'], deadline),
  ]);
  const projectBranch = branch.trim(), projectHead = base?.commit ?? folderHead;
  const active = store.latestSession(input.cardId);
  const { basis } = await inspectBasis(store, record, projectHead, prefix.trimEnd(), deadline,
    active?.state === 'running' && active.worktreePath === record.path ? active.id : undefined);
  let blockedBy: BasisBlock | null = before.blockedBy;
  let identity: string | null = null;
  if (basis.relation === 'behind' && !blockedBy) {
    if (!projectBranch.startsWith('refs/heads/') || projectBranch === 'refs/heads/' + record.branch) blockedBy = 'manual';
    else {
      try {
        identity = checkoutStamp(record, targetRoot);
        const extras = standingExtras(store, record.cardId, record.path);
        blockedBy = await checkoutBlock(record, targetRoot, common, deadline, extras);
        // Git must never check out into a shared folder or over a copied file.
        const places = [...extras.links, ...extras.copies];
        if (!blockedBy && places.length && (await diffPaths(record.path, basis.sourceHead, basis.projectHead, deadline))
          .some(path => places.some(place => path === place || path.startsWith(`${place}/`) || place.startsWith(`${path}/`)))) blockedBy = 'manual';
        if (identity !== checkoutStamp(record, targetRoot)) blockedBy = 'changed';
      }
      catch { blockedBy = 'manual'; }
    }
  }
  const [newSource, newTarget] = await Promise.all([head(record.path, deadline), head(targetRoot, deadline)]);
  const current = resolveCard(store, input);
  if (!current || newSource !== basis.sourceHead || newTarget !== folderHead) throw new Error('Git-Stand geändert.');
  const after = activity(store, current);
  if (after.blockedBy || before.stamp !== after.stamp) blockedBy = after.blockedBy ?? 'changed';
  const snapshot = JSON.stringify([basis, before.stamp, targetRoot, common, projectBranch, identity, folderHead, base?.ref ?? null]);
  return { basis, base, folderHead, record, targetRoot, projectBranch, blockedBy, snapshot, identity, stamp: before.stamp };
}

export async function reviewCardBasis(store: StudioStore, input: CardBasisTarget): Promise<CardBasisPreview | null> {
  const open = offers.get(store) ?? new Map<string, Offer>();
  offers.set(store, open);
  open.delete(input?.cardId);
  const checked = await inspect(store, input);
  if (!checked) return null;
  const { basis, blockedBy, snapshot } = checked;
  const confirmation = !blockedBy && basis.relation === 'behind' ? randomUUID() : null;
  if (confirmation) {
    if (open.size >= 32) open.delete(open.keys().next().value!);
    open.set(input.cardId, { token: confirmation, expires: Date.now() + 120_000, snapshot });
  }
  return { ...basis, confirmation, blockedBy };
}

function checkedGit(path: string, args: string[]) {
  const result = spawnSync('git', [...gitOptions, ...args], { cwd: path, env: gitEnvironment(), encoding: 'utf8',
    windowsHide: true, timeout: 8_000, maxBuffer: 2 * 1024 * 1024 });
  if (result.status !== 0 || result.error || (args[0] === 'status' && result.stderr.trim())) throw new Error('Git-Stand manuell prüfen.');
  return result.stdout.trimEnd();
}

/** The renderer supplies only a single-use receipt. The checkout and commit come
 * entirely from a new inspection. A failed Git command never triggers a reset.
 * Links to other folders go before Git writes, because Git for Windows would write through them. */
export async function advanceCardBasis(store: StudioStore, input: CardBasisApproval): Promise<BasisOutcome> {
  const open = offers.get(store);
  const offer = open?.get(input?.cardId);
  if (input?.confirmed !== true || !offer || offer.token !== input.confirmation) return 'changed';
  open!.delete(input.cardId);
  let attempted = false;
  let reserved: string | null = null;
  try {
    if (Date.now() >= offer.expires) return 'changed';
    const current = await inspect(store, input);
    if (!current || current.blockedBy || current.basis.relation !== 'behind' || current.snapshot !== offer.snapshot) return 'changed';
    const { basis, base, folderHead, record, targetRoot, projectBranch } = current;
    const attempt = randomUUID();
    reserveBasisAdvance(store.db, record, basis.sourceHead, basis.projectHead, attempt);
    reserved = attempt;
    // Keep the small final check and checkout synchronous under the local writer
    // lock so a second app window cannot start a job between them.
    return store.db.transaction((): BasisOutcome => {
      const stable = (side: 'card' | 'project', path: string, branch: string, oid: string) => {
        const extras = side === 'card' ? standingExtras(store, record.cardId, record.path) : undefined;
        return checkedGit(path, ['symbolic-ref', '--no-recurse', 'HEAD']) === branch
          && isClean(checkedGit(path, cleanStatus(side, extras)), extras) && checkedGit(path, ['rev-parse', '--verify', 'HEAD']) === oid;
      };
      const baseStands = !base || checkedGit(targetRoot, ['rev-parse', '--verify', `${base.ref}^{commit}`]) === base.commit;
      const binding = resolveCard(store, input);
      const guard = binding && activity(store, binding);
      if (Date.now() >= offer.expires || !guard || guard.blockedBy || guard.stamp !== current.stamp
        || !current.identity || current.identity !== checkoutStamp(record, targetRoot)
        || !baseStands || !stable('project', targetRoot, projectBranch, folderHead)
        || !stable('card', record.path, 'refs/heads/' + record.branch, basis.sourceHead)
        || current.identity !== checkoutStamp(record, targetRoot)) {
        settleBasisAdvance(store.db, attempt, false);
        return 'changed';
      }
      attempted = true;
      try {
        // The folder is clean here, so this only puts the files of the last commit where a link was.
        if (dropLinks(record.path, { keep: standingExtras(store, record.cardId, record.path).links }).length)
          checkedGit(record.path, ['reset', '--quiet', '--hard', 'HEAD']);
      } catch (reason) {
        if (!(reason instanceof Error) || reason.message !== LINK_STAYS) throw reason;
        settleBasisAdvance(store.db, attempt, false);
        return 'linked';
      }
      checkedGit(record.path, ['merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-stat', '--no-edit', basis.projectHead]);
      // The committed reservation remains unresolved on *any* failed post-check.
      if (current.identity !== checkoutStamp(record, targetRoot)
        || !stable('card', record.path, 'refs/heads/' + record.branch, basis.projectHead)
        || !stable('project', targetRoot, projectBranch, folderHead)
        || current.identity !== checkoutStamp(record, targetRoot)) return 'inspect';
      settleBasisAdvance(store.db, attempt, true);
      return 'advanced';
    }).immediate();
  } catch {
    if (reserved && !attempted) {
      try { settleBasisAdvance(store.db, reserved, false); } catch { return 'inspect'; }
    }
    return attempted ? 'inspect' : 'changed';
  }
}
