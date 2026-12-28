import { TASK_REFERENCES, TASK_RULES, type TeamTaskList } from '../shared/team-card-task';
import { cardContextReferences } from './card-context';
import { pathsInCommit } from './git-paths';
import { projectRules } from './review-rules';
import type { StudioStore } from './store';
import { hostedPaths, hostedRules } from './team-agent-context';
import { resolveCardRunBase } from './team-card-base';
import { sensitivePath } from './team-member-content-scan';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

const listed = (entries: string[], most: number): TeamTaskList | undefined => entries.length ? { entries: entries.slice(0, most), total: entries.length } : undefined;

/** The rules the owner switched on for the project. One that may name credentials or private paths stays on the device. */
export const releasedRules = (db: StudioStore['db'], projectId: string, hosted: boolean) =>
  hosted ? hostedRules(db, projectId) : projectRules(db, projectId).filter(({ enabled, body }) => enabled && !suspiciousTeamPlanText(body)).map(({ body }) => body);

export const teamRules = (store: StudioStore, projectId: string, hosted: boolean): TeamTaskList | undefined =>
  listed(releasedRules(store.db, projectId, hosted), TASK_RULES);

/** The files and folders a card names, as far as every device finds them in the commit the run starts from. What lies in the folder of the owner does not count.
 * Links and design captures stay on the device. A hosted team server has no files to look at, there the device that starts the agent does. */
export function teamReferences(store: StudioStore, cardId: string, hosted: boolean): TeamTaskList | undefined {
  if (hosted) return listed(hostedPaths(store.db, cardId), TASK_REFERENCES);
  const { projectId } = store.card(cardId);
  const paths = cardContextReferences(store, cardId).filter(({ kind, target }) => (kind === 'file' || kind === 'folder')
    && !sensitivePath(target) && !suspiciousTeamPlanText(target));
  if (!paths.length) return undefined;
  try {
    const { commit } = resolveCardRunBase(store, projectId, cardId, hosted);
    if (!commit) return undefined;
    return listed(pathsInCommit(store.project(projectId).path, commit, paths.map(({ kind, target }) => kind === 'folder' ? `${target}/` : target)) ?? [], TASK_REFERENCES);
  } catch { return undefined; }
}
