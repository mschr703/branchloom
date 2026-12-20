import { latestJointChecks } from '../shared/team-joint-check-status';
import type { JointScope } from '../shared/team-joint-result';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { MAX_MANUAL_STEPS, MAX_ROUTE_PAGES, type JointCheck, type JointCheckRequest,
  type JointChecks, type ManualStep, type RouteCheck, type RouteStepState } from '../shared/team-joint-checks';
import type { JointProjectFrame } from '../shared/team-joint-project';
import { jointMessage } from '../shared/team-joint-messages';
import type { JointReceipt } from './team-joint-checkout';
import { checkedCoordinationText } from './team-coordination';
import { jointHash, jointPath } from './team-joint-files';

type Evidence = RouteCheck | { source: 'manual'; steps: ManualStep[] };
type Frame = (page: string, viewport: 'desktop' | 'mobile') => Promise<JointProjectFrame>;

function invalid(): never { throw Error(jointMessage.checkInput); }

function steps(input: ManualStep[]): ManualStep[] {
  try {
    if (!Array.isArray(input) || !input.length || input.length > MAX_MANUAL_STEPS ||
      !input.some(step => step.state !== 'open')) invalid();
    return Array.from(input, ({ expected, observed, state }) => {
      if (!['passed', 'failed', 'open'].includes(state)) invalid();
      return { expected: checkedCoordinationText(expected, 240), state,
        observed: state === 'open' && observed === '' ? '' : checkedCoordinationText(observed, 240) };
    });
  } catch { return invalid(); }
}

/** Only an observed static link and a renderable target count. No script, click or runtime behavior is inferred. */
async function trace(pages: string[], viewport: 'desktop' | 'mobile', frame: Frame) {
  const values: RouteStepState[] = [];
  let stopped = false;
  for (const [index, page] of pages.entries()) {
    if (stopped) { values.push('skipped'); continue; }
    const current = await frame(page, viewport);
    const target = pages[index + 1];
    let state: RouteStepState;
    if (current.kind === 'missing') state = 'missing-page';
    else if (current.kind !== 'image' || current.clipped || current.incomplete ||
      !current.linkCheck || current.linkCheck.limited) state = 'inconclusive';
    else if (!target) state = 'visible';
    else if (current.linkCheck.missing.includes(target)) state = 'missing-target';
    else if (!current.linkCheck.present.includes(target)) state = 'missing-link';
    else state = current.links.some(link => link.page === target) ? 'visible' : 'inconclusive';
    values.push(state);
    stopped = state !== 'visible';
  }
  return values;
}

export async function inspectJointCheck(input: JointCheckRequest, inventory: string[], frame: Frame): Promise<Evidence | null> {
  if (input.localOnly !== undefined || input.confirmed !== true) invalid();
  if (input.action === 'list') return null;
  if (input.action === 'manual' && input.witnessed === true) return { source: 'manual', steps: steps(input.steps) };
  if (input.action !== 'route' || !Array.isArray(input.pages) || input.pages.length < 2 ||
      input.pages.length > MAX_ROUTE_PAGES) invalid();
  const pages = Array.from(input.pages);
  if (!pages.every((page, i) => jointPath(page) && inventory.includes(page) && pages[i - 1] !== page)) invalid();
  // Sequential, keeping only the outcome. A rendered frame may be several megabytes.
  const desktop = await trace(pages, 'desktop', frame);
  const mobile = await trace(pages, 'mobile', frame);
  return { source: 'route', pages, desktop, mobile };
}

/** The visible history is capped at twenty entries. A newer run of one kind must never hide
 * the latest result of the other kind on the same combination. */
export function localCheckSelection(db: Database.Database, scope: JointScope, receipt: JointReceipt) {
  const key = jointHash([scope.workspaceId, scope.projectId, scope.memberId, scope.groupId]);
  const query = db.prepare(`SELECT attempt FROM local_joint_checks WHERE scope = ?
    AND json_extract(attempt, '$.revision') = ? AND json_extract(attempt, '$.fingerprint') = ?
    AND json_extract(attempt, '$.commit') = ? AND json_extract(attempt, '$.baseCommit') = ?
    AND json_extract(attempt, '$.source') = ? ORDER BY id DESC LIMIT 1`).pluck();
  const recent = ['route', 'manual'].flatMap(source => {
    const row = query.get(key, scope.revision, receipt.fingerprint, receipt.commit, receipt.baseCommit, source);
    return typeof row === 'string' ? [JSON.parse(row) as JointCheck] : [];
  });
  return latestJointChecks(recent, scope.revision, receipt);
}

/** Append only after the service's second owner, scope and checkout check. No report is sent to the team. */
export function jointCheckHistory(db: Database.Database, input: JointCheckRequest, receipt: JointReceipt,
  pages: string[], evidence: Evidence | null): JointChecks {
  const key = jointHash([input.workspaceId, input.projectId, input.memberId, input.groupId]);
  if (evidence) {
    const attempt: JointCheck = { id: randomUUID(), revision: input.revision, checkedAt: new Date().toISOString(),
      commit: receipt.commit, baseCommit: receipt.baseCommit, fingerprint: receipt.fingerprint,
      contributions: receipt.contributions, ...evidence };
    db.prepare('INSERT INTO local_joint_checks(scope, attempt) VALUES (?,?)').run(key, JSON.stringify(attempt));
  }
  const rows = db.prepare('SELECT attempt FROM local_joint_checks WHERE scope=? ORDER BY id DESC LIMIT 20')
    .all(key) as Array<{ attempt: string }>;
  return { pages, commit: receipt.commit, fingerprint: receipt.fingerprint, localChecks: localCheckSelection(db, input, receipt),
    history: rows.map(row => JSON.parse(row.attempt) as JointCheck) };
}
