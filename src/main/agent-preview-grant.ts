import { createHash } from 'node:crypto';
import type { PreviewLaunch } from '../shared/agent-preview';
import { agentBrowserPolicy } from './agent-browser-policy';
import { supportsDesignDelivery } from './card-check-delivery';
import { devEnvironmentProfile } from './dev-environment';
import type { StudioStore } from './store';

export function previewApproval(store: StudioStore, cardId: string, agentId: string): PreviewLaunch | null {
  const agent = store.agent(agentId);
  if (!supportsDesignDelivery(agent)) return null;
  const row = store.db.prepare(`SELECT c.content_revision revision, c.project_id projectId, d.id previewId, d.port,
      d.worktree_path worktreePath, a.profile_fingerprint fingerprint
    FROM cards c JOIN dev_environment_runs d ON d.card_id=c.id AND d.project_id=c.project_id
    JOIN dev_environment_actions a ON a.run_id=d.id AND a.project_id=c.project_id AND a.card_id=c.id
    WHERE c.id=? AND c.archived_at IS NULL AND d.state='ready'
      AND a.kind='start' AND a.source='card-button' AND a.outcome='started'
      AND NOT EXISTS (SELECT 1 FROM team_projects WHERE project_id=c.project_id)
      AND NOT EXISTS (SELECT 1 FROM project_run_pauses WHERE project_id=c.project_id)`)
    .get(cardId) as { revision: number; projectId: string; previewId: string; port: number;
      worktreePath: string; fingerprint: string } | undefined;
  if (!row) return null;
  const policy = agentBrowserPolicy(store, row.projectId);
  if (!policy.enabled || policy.origin !== 'http://127.0.0.1:' + row.port ||
      devEnvironmentProfile(store, row.projectId)?.fingerprint !== row.fingerprint) return null;
  const approval = createHash('sha256').update(JSON.stringify([cardId, agent, row, policy.origin])).digest('hex');
  return { origin: policy.origin, previewId: row.previewId, approval };
}
