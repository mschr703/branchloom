import type { ProjectCheckObservation, ProjectCheckScope, ProjectCheckStep, ProjectCheckTarget } from '../shared/project-check';
import { validSiteRoute } from '../shared/project-check-site';
import type { JointProjectFrame } from '../shared/team-joint-project';
import { validManagerId } from '../shared/team-manager-check-validation';
import { repositoryKey, sameDirectory } from './git-worktree';
import { projectPauseRequested } from './project-pause';
import { staticSnapshot } from './project-static-preview';
import type { StudioStore } from './store';
import { disjointPaths, jointHash, jointPath } from './team-joint-files';
import { StaticSite } from './team-joint-project';
import { isGitBlob, webType } from './team-joint-project-base';
import { localProject } from './worktree-basis';
import { git, oid } from './worktree-inspection';

const entry = 'index.html';
const unavailable = 'Die übernommene Website ist nicht mehr sicher prüfbar. Wähle die aktuelle Fassung erneut.';
const unknown = (detail: string): ProjectCheckObservation => ({ status: 'untested', detail });

type Basis = { path: string; head: string; branch: string; repository: string; tree: string };
function localPath(store: StudioStore, scope: ProjectCheckScope) {
  const { projectId } = scope;
  if ('binding' in scope || scope.workspaceId !== undefined || scope.expectedMemberId !== undefined || !validManagerId(projectId) ||
    !localProject(store, projectId) || projectPauseRequested(store, projectId)) throw Error(unavailable);
  return store.project(projectId).path;
}

function targetFor(store: StudioStore, scope: ProjectCheckScope, basis: Basis): ProjectCheckTarget {
  const { path, head, branch, repository } = basis;
  if (localPath(store, scope) !== path) throw Error(unavailable);
  // An old ancestor, a terminal exit, a preview, and a member's unadopted upload are insufficient.
  const receipts = store.db.prepare(`SELECT id, card_id, target_head, card_fingerprint, preview_token, approval_mode, review_mode
    FROM integration_items WHERE project_id=? AND repository_key=? AND target_branch=?
      AND state='integrated' AND source_kind='local-run' AND transfer_id IS NULL AND manifest_sha256 IS NULL
      AND integrated_head=? AND source_head=integrated_head AND length(preview_token)>0
      AND approval_mode IS NOT NULL AND review_mode IS NOT NULL ORDER BY id`).all(scope.projectId, repository, branch, head);
  if (!receipts.length) throw Error(unavailable);
  return { kind: 'site', id: jointHash([scope.projectId, basis, receipts]), name: 'Statische Website · ' + head.slice(0, 12) };
}

/** A listing reads Git identity and the entry blob ID only. No file contents or local paths go to the renderer. */
async function selected(store: StudioStore, scope: ProjectCheckScope, signal: AbortSignal) {
  signal.throwIfAborted();
  const path = localPath(store, scope);
  const deadline = Date.now() + 10000;
  const values = (await git(path, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir',
    'HEAD', 'HEAD^{tree}', '--symbolic-full-name', 'HEAD'], deadline)).trimEnd().split(/\r?\n/);
  const [root, common, head, tree, ref] = values;
  if (values.length !== 5 || !root || !common || !head || !tree || !oid.test(head) || !oid.test(tree) ||
    !ref?.startsWith('refs/heads/') || !sameDirectory(path, root)) throw Error(unavailable);
  const basis = { path, head, tree, repository: repositoryKey(common), branch: ref.slice('refs/heads/'.length) };
  signal.throwIfAborted();
  return { basis, target: targetFor(store, scope, basis) };
}

async function verifiedSite(basis: Basis, signal: AbortSignal) {
  // Pin all bytes to the chosen commit, including styles and images. Neither working files nor
  // a development server are consulted. Validate Git object IDs before offline rendering.
  const { path, head } = basis;
  const snapshot = await staticSnapshot(path, head, signal);
  signal.throwIfAborted();
  const listing = await git(path, ['ls-tree', '-r', '-z', head], Date.now() + 5000, 8 * 1024 * 1024);
  const site = new StaticSite(), checked = new Set<string>();
  for (const row of listing.split('\0')) {
    const match = /^100(?:644|755) blob ([a-f0-9]{40,64})\t(.+)$/u.exec(row);
    if (!match) continue;
    const name = match[2]!, file = snapshot.files.get(name);
    if (!file) continue;
    if (!isGitBlob(match[1]!, file.bytes) || checked.has(name)) throw Error(unavailable);
    checked.add(name);
    // The existing offline sandbox has no icon decoder. Unused favicons do not affect a route.
    // Any actual request for one still makes the capture incomplete.
    if (file.mime === 'image/x-icon' && jointPath(name)) continue;
    const mime = webType(name);
    if (!mime) throw Error(unavailable);
    site.put(name, mime, file.bytes);
  }
  if (site.incomplete || checked.size !== snapshot.files.size || !site.files.has(entry) ||
      !disjointPaths([...checked])) throw Error(unavailable);
  return site;
}

type Viewport = 'desktop' | 'mobile';
function observe(frame: JointProjectFrame, next: string | undefined, viewport: Viewport): ProjectCheckObservation {
  const label = viewport === 'desktop' ? 'Desktop' : 'Mobil';
  if (frame.kind === 'script-shell') return unknown(label + ' benötigt JavaScript für den Seiteninhalt.');
  if (frame.kind !== 'image' || frame.incomplete || frame.clipped || !frame.linkCheck || frame.linkCheck.limited)
    return unknown(label + ' konnte die Seite oder ihre Links nicht vollständig erfassen.');
  if (next) {
    if (frame.linkCheck.missing.includes(next)) return { status: 'fail', detail: label + ' zeigt einen Link ohne zugehörige Zieldatei.' };
    if (!frame.linkCheck.present.includes(next)) return { status: 'fail', detail: label + ' zeigt keinen statischen Link zur nächsten Seite.' };
    if (!frame.links.some(link => link.page === next)) return unknown(label + ' konnte die sichtbare Linkfläche nicht bestätigen.');
  }
  return { status: 'pass', detail: label + (next ? ' zeigt den statischen Link zur nächsten Seite.' : ' konnte die Seite statisch darstellen.') };
}

/** Count only an unbroken path, measured independently at both widths. Images stay local. */
export async function traceSite(pages: readonly string[], capture: (page: string, viewport: Viewport) => Promise<JointProjectFrame>) {
  const results: ProjectCheckObservation[] = [];
  for (const [index, page] of pages.entries()) {
    if (results.length && results.at(-1)?.status !== 'pass') {
      results.push(unknown('Die vorherige Seite konnte nicht bestätigt werden.'));
      continue;
    }
    const measure = async (viewport: Viewport) => observe(await capture(page, viewport), pages[index + 1], viewport);
    const desktop = await measure('desktop'), mobile = await measure('mobile');
    const status = desktop.status === 'fail' || mobile.status === 'fail' ? 'fail' :
      desktop.status === 'pass' && mobile.status === 'pass' ? 'pass' : 'untested';
    results.push({ status, detail: desktop.detail + ' ' + mobile.detail });
  }
  return results;
}

export function createSiteChecks(store: StudioStore) {
  return {
    async targets(scope: ProjectCheckScope, signal: AbortSignal): Promise<ProjectCheckTarget[]> {
      try {
        const { target, basis } = await selected(store, scope, signal);
        const listing = await git(basis.path, ['ls-tree', '-l', basis.head, '--', entry], Date.now() + 5000);
        const size = Number(/^100(?:644|755) blob [a-f0-9]{40,64} +(\d+)\tindex\.html\r?\n$/u.exec(listing)?.[1]);
        signal.throwIfAborted();
        return size > 0 && size <= 256 * 1024 && targetFor(store, scope, basis).id === target.id ? [target] : [];
      } catch {
        signal.throwIfAborted();
        return [];
      }
    },
    async run(scope: ProjectCheckScope, target: ProjectCheckTarget, steps: readonly ProjectCheckStep[],
      signal: AbortSignal): Promise<ProjectCheckObservation[]> {
      const withheld = () => Array.from(steps, () => unknown(unavailable));
      if (target?.kind !== 'site' || !validSiteRoute(steps) || steps.some(s => !jointPath(s.target))) return withheld();
      const pages = steps.map(s => s.target), selection = { ...target }, owner = { ...scope };
      const active = AbortSignal.any([signal, AbortSignal.timeout(145000)]);
      const verify = async () => {
        const current = await selected(store, owner, active);
        if (current.target.id !== selection.id || current.target.name !== selection.name) throw Error(unavailable);
        return current.basis;
      };
      try {
        const basis = await verify();
        const site = await verifiedSite(basis, active);
        await verify();
        const results = await traceSite(pages, async (page, viewport) => {
          active.throwIfAborted();
          if (targetFor(store, owner, basis).id !== selection.id) throw Error(unavailable);
          return site.frame(page, viewport);
        });
        await verify();
        return results;
      } catch {
        signal.throwIfAborted();
        return withheld();
      }
    }
  };
}
