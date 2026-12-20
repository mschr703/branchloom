import type Database from 'better-sqlite3';
import type { BrowserRun } from '../shared/agent-preview';

export interface PreviewContext extends BrowserRun {
  agentName: string;
  source: {
    id: string; cardId: string; projectId: string; state: 'ready'; managed: true;
    worktreePath: string; url: string; port: number;
  };
}

interface ScopeRow extends BrowserRun {
  origin: string; agentName: string; worktreePath: string; port: number;
}

/** Cheap recheck used before each IPC and CLI step. The initial fetch must also verify the listener twice. */
export function localPreviewContext(db: Database.Database, sessionId: string, cardId: string,
  granted: (id: string, origin: string) => boolean, approvedProfile: (id: string) => boolean,
  managed: (cardId: string, runId: string) => boolean): PreviewContext | null {
  const row = db.prepare(`SELECT s.id sessionId,s.card_id cardId,s.project_id projectId,s.agent_id agentId,
      s.worktree_path worktreePath,r.content_revision revision,e.agent_name agentName,v.id previewId,v.port,p.origin
    FROM sessions s
    JOIN cards c ON c.id=s.card_id AND c.project_id=s.project_id AND c.archived_at IS NULL
    JOIN session_card_revisions r ON r.session_id=s.id AND r.card_id=c.id AND r.content_revision=c.content_revision
    JOIN session_usage_origins o ON o.session_id=s.id AND o.origin='direct'
    JOIN session_run_evidence e ON e.session_id=s.id
    JOIN agents a ON a.id=s.agent_id AND a.kind=e.agent_kind AND a.name=e.agent_name AND a.enabled=1
    JOIN agent_browser_policy p ON p.project_id=s.project_id AND p.enabled=1
    JOIN dev_environment_runs v ON v.card_id=c.id AND v.project_id=s.project_id
      AND v.worktree_path=s.worktree_path AND v.state='ready'
    WHERE s.id=? AND c.id=? AND s.state='running' AND e.profile_argument_count=0
      AND e.mode IN ('interactive','one-shot') AND e.prompt_delivery IN ('argv','pty-written')
      AND e.git_scope='card-worktree'
      AND NOT EXISTS(SELECT 1 FROM session_finalizations WHERE session_id=s.id)
      AND NOT EXISTS(SELECT 1 FROM team_projects WHERE project_id=s.project_id)
      AND NOT EXISTS(SELECT 1 FROM project_run_pauses WHERE project_id=s.project_id)
      AND NOT EXISTS(SELECT 1 FROM sessions WHERE card_id=s.card_id AND id <> s.id AND state='running')
      AND s.id=(SELECT id FROM sessions WHERE card_id=s.card_id ORDER BY started_at DESC,rowid DESC LIMIT 1)
      AND NOT EXISTS(SELECT 1 FROM team_member_runs WHERE card_id=s.card_id AND state IN ('reserved','dispatching','running'))`)
    .get(sessionId,cardId) as ScopeRow | undefined;
  if (!row || row.origin !== 'http://127.0.0.1:' + row.port || !granted(sessionId, row.origin) ||
      !approvedProfile(row.agentId) || !managed(cardId, row.previewId)) return null;
  const { projectId, previewId, agentName, agentId, revision, port, worktreePath } = row;
  return { sessionId, cardId, projectId, previewId, agentName, agentId, revision,
    source: { id: previewId, cardId, projectId, port, worktreePath, state: 'ready', managed: true, url: row.origin + '/' } };
}
