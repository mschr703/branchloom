import { execFileSync } from 'node:child_process';
import { TASK_REFERENCES, TASK_RULES, type TeamTaskList } from '../shared/team-card-task';
import { cardContextReferences } from './card-context';
import { listReviewRules } from './review-rules';
import type { StudioStore } from './store';
import { resolveCardRunBase } from './team-card-base';
import { sensitivePath } from './team-member-content-scan';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

const listed = (entries: string[], most: number): TeamTaskList | undefined => entries.length ? { entries: entries.slice(0, most), total: entries.length } : undefined;

/** The rules the owner switched on for the project. One that may name credentials or private paths stays on the device. */
export const teamRules = (store: StudioStore, projectId: string): TeamTaskList | undefined =>
  listed(listReviewRules(store, projectId).filter(({ enabled, body }) => enabled && !suspiciousTeamPlanText(body)).map(({ body }) => body), TASK_RULES);

/** The files and folders a card names, as far as every device finds them in the commit the run starts from. What lies in the folder of the owner does not count.
 * Links and design captures stay on the device. */
export function teamReferences(store: StudioStore, cardId: string, hosted: boolean): TeamTaskList | undefined {
  const { projectId } = store.card(cardId);
  const paths = cardContextReferences(store, cardId).filter(({ kind, target }) => (kind === 'file' || kind === 'folder')
    && !sensitivePath(target) && !suspiciousTeamPlanText(target));
  if (!paths.length) return undefined;
  try {
    const { commit } = resolveCardRunBase(store, projectId, cardId, hosted);
    if (!commit) return undefined;
    const known = new Set(execFileSync('git', ['--literal-pathspecs', 'ls-tree', '-t', '-z', '--name-only', commit, '--', ...paths.map(({ target }) => target)],
      { cwd: store.project(projectId).path, encoding: 'utf8', timeout: 5_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } }).split('\0'));
    return listed(paths.filter(({ target }) => known.has(target)).map(({ kind, target }) => kind === 'folder' ? `${target}/` : target), TASK_REFERENCES);
  } catch { return undefined; }
}
